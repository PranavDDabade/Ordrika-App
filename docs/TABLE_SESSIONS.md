# Table sessions: several phones ordering at one table

Every phone that scans a table's QR code joins that table's **session** as its own guest. Each
guest orders, tracks and pays on their own phone. The session ties the group's orders together
for the kitchen, the waiter and the owner, and it closes safely when the group leaves.

```
Table 05 · Session #1042
  Guest 1 (Asha)  #101  Pizza        ₹250  preparing  paid online
  Guest 2         #102  2 × Coffee   ₹160  new        pay at counter
  Guest 3         #103  Sandwich     ₹180  new        pay at counter
  Total ₹590 · paid ₹250 · to collect ₹340
```

## 1. Architecture

The feature builds on the existing parts of the app. There is no second socket system or payment
path.

| Piece | What it does |
|---|---|
| `TableSession` model | One open session per table. Holds the participants (hashed credentials), counts and close details. |
| `tableSessionService` | Opens and joins sessions (safe under simultaneous scans), links orders, finds what blocks closing, closes sessions and writes the audit log. |
| Order creation (`createPublicOrder`) | Reads the phone's credential, attaches the order to that guest's session and counts it in the same PostgreSQL transaction. The transaction fails if the session closed a moment earlier. |
| Places the table is freed | Waiter **Clear table**, the last order completed by staff, an admin setting the table to Available, and deleting a table all close the session. |
| Socket.IO | One new guest event (`customer:join_table_session`). The server works out the rooms from the credentials and never trusts room names, session ids or order numbers from the client. |
| Payments | Unchanged flow. `Payment`, `UpiPayment` and `BillPayment` also record `tableSessionId`, so a future shared or split bill can find a session's payments. |

The earlier "sitting" timestamp on the table (`Table.sittingStartedAt`) is still reset whenever a
table is freed. Phones use it to forget the previous group's orders, and the table bill uses it.
Sessions close at the same moments, so the two always agree.

### Trust boundaries

- **Cafe and table**: always taken from the cafe slug plus the table QR token (`x-qr-token`), as
  before.
- **Session and guest**: taken from the participant credential (`X-Table-Participant` header),
  looked up only within that table's open session. A credential from another table, another cafe
  or a closed session finds nothing.
- **Order**: still authorised by its own tracking token. The participant credential only lists the
  guest's own orders.
- Prices, taxes, discounts, totals, order status and payment status are always worked out on the
  server.

### Groups and independent bills

One table session can hold several **billing parties** (groups or single guests). Each has its own
orders, bill and 8-character access code.

- **New phone:** starts its own, empty group.
- **Phone that was in a group at this table and scans again:** nothing opens by itself, because
  someone else may be holding it. The phone asks "Start a New Group" or "Continue My Earlier Order".
- **Group cookie:** holds this phone's own participant credential for one table, never the access
  code. It lasts 3 hours from the last use of the app (`GROUP_COOKIE_HOURS` in
  `client/src/utils/customerStorage.js`). While it lasts, the question shows the group's orders and
  total, and one tap continues them. The server checks the credential each time and refuses it once
  the table is closed. "Start a New Group" replaces it. After it expires, or on another phone,
  no details are shown and continuing takes the access code, which gives a fresh credential. The app reads the
  cookie itself; an HttpOnly cookie needs the app and the API on one domain.
- **Reloading** the page keeps the same guest without a question. Scanning another table leaves the
  first table's group on the server, and its cookie runs out by itself.
- **Access code:** kept as a hash plus an encrypted copy, so the group's phones and the staff
  screens can show it. It works for open groups, with payment pending or partly paid, and also for a
  paid group (to look at it) until the table is closed or was unused for 12 hours. Every failure gets
  the same answer. Ten wrong codes at a table stop further codes for 10 minutes.
- **Invitations:** a link or QR with its own secret, not the access code. It joins the group
  directly. It works for `INVITE_LIFETIME_MINUTES` (default 120) and ends early when a member makes a
  new link, or when the bill is paid or the table closes. If the friend's phone was in another group, that
  group keeps its orders and bill.
- **Names:** when a phone joins, other groups at the table hear only the new number of guests.
- **Privacy:** a phone sees and pays only its own group's bill. Without a guest credential, the bill
  endpoints cover only orders that belong to no group, and never include names.
- **Calling the waiter:** a call belongs to the caller's group. Only that group's phones see the answer,
  the waiter sees which bill is calling, and other groups can call at the same time.
- **Locking:** a bill locks when the *whole bill* is paid (online, by confirmed UPI, or settled by
  staff) and nothing on it is unpaid. Paying for one order does not lock it. To order more after a
  bill locks, guests start a new bill.
- **Ordering while someone pays:** the new order stays on the bill, which remains open with only
  that amount due.
- **Switching bills:** the guest's own unpaid orders move with them. Paid orders and other members'
  orders stay. Switching waits while staff are checking that guest's UPI payment.
- **Settling:** staff cannot settle a bill while a UPI payment on it is unchecked; they confirm or
  reject it first. Settling the last open bill frees the table and ends the session if every order
  has been served.

| Method & path | Who | What |
|---|---|---|
| `POST /api/public/:cafeSlug/table-session/party` | Guest | Body `{ joinCode }` joins a group; `{ mode: 'new_bill', kind, partyName }` starts a new bill. **404 `INVALID_JOIN_CODE`** (also for a paid group), **409 `UPI_CHECK_PENDING`**. |
| `POST /api/public/:cafeSlug/table-session/recover` | Guest | Body `{ accessCode }` opens an earlier group: `{ session, participantToken }`. **404 `INVALID_JOIN_CODE`**, **429** after ten wrong codes. |
| `POST /api/public/:cafeSlug/table-session/invite` | Guest in the group | `{ inviteToken, expiresAt }`; body `{ replace: true }` ends earlier links. **409 `GROUP_NOT_OPEN`**. |
| `POST /api/public/:cafeSlug/table-session/join` | Guest | Body `{ inviteToken }` follows an invitation. **404 `INVITE_INVALID`**. |
| `GET /api/waiter/tables/:tableId/parties/:partyId/bill` | Waiter (also under `/api/admin`) | One group's bill. |
| `POST /api/waiter/tables/:tableId/parties/:partyId/pay` | Waiter (also under `/api/admin`) | Marks everything unpaid on the bill as collected. **409 `UPI_CHECK_PENDING`**, **409 `NOTHING_TO_COLLECT`**. |

Data: tables `billing_parties` and `billing_party_invites`, plus `billing_party_id` on `table_session_participants`, `orders`,
`bill_payments` and `upi_payments`.

## 2. Database schema

### New tables `table_sessions` & `table_session_participants`

| Field | Type | Notes |
|---|---|---|
| `cafeId`, `tableId`, `tableNumber` | UUID, UUID, String | Owner cafe and table. |
| `number` | Int | Short per-cafe number staff can read out, from the `Counter` named `tableSession`. |
| `status` | `active` \| `closing` \| `closed` | `closing` means staff paused new orders. |
| `isOpen` | `true` or `null` | `true` only while active or closing (enforced by partial unique index). |
| `participants` (`table_session_participants`) | `{ participantId, tokenHash, displayName, joinedAt, lastSeenAt }` | `tokenHash` is a SHA-256 of a 256-bit random token. The raw token exists only on the phone. |
| `orderCount` | Int | Incremented inside each order's transaction. |
| `startedAt`, `lastActivityAt`, `closeRequestedAt`, `closedAt` | DateTime | |
| `closeReason` | `staff`, `override`, `cleared`, `completed`, `table_freed`, `expired`, `table_deleted` | |
| `closedBy` | `{ userId, name, role }` | |
| `overrideReason` | String | Required for an override. |

Indexes:
- **unique partial** `table_sessions_open_unique` on `(cafe_id, table_id)` where `is_open = true` (one open session per table)
- `(cafe_id, token_hash)` on `table_session_participants`
- `(cafe_id, table_id, started_at)`
- `(cafe_id, status, last_activity_at)`

### Columns on existing tables

| Table | Columns |
|---|---|
| `orders` | `table_session_id`, `participant_id`, `participant_label`, plus index `(cafe_id, table_session_id, created_at)` |
| `payments`, `upi_payments`, `bill_payments` | `table_session_id` |

All new columns default to `null` or `''`.

## 3. API

Guest endpoints take the table QR token in `x-qr-token`, as all guest endpoints do. Errors use the
existing shape `{ ok: false, error: { message, code, details } }`.

| Method & path | Who | What |
|---|---|---|
| `POST /api/public/:cafeSlug/table-session/join` | Guest. Body `{ displayName? }`; header `X-Table-Participant` optional | Joins or starts the table's session. A new phone gets **201** with `participantToken` (sent only once). A phone already in the session gets **200** with `rejoined: true` and no token. An old credential from a closed session joins the new session as a new guest. **409 `TABLE_SESSION_CLOSING`** while staff have paused orders; **409 `TABLE_SESSION_FULL`** at 30 phones. Rate limited per table. |
| `GET /api/public/:cafeSlug/table-session` | Guest with `X-Table-Participant` | The session (number, status, table, phone count, own label, own bill) and **only the orders of this guest and their group**, each with its tracking token, so a phone that lost its storage gets them back. **401 `TABLE_SESSION_ENDED`** if the session closed. |
| `POST /api/public/:cafeSlug/orders` | Guest | Unchanged, plus the optional `X-Table-Participant` header. With it, the order belongs to that guest (**401 `TABLE_SESSION_ENDED`** if the session closed, **409 `TABLE_SESSION_CLOSING`** if paused). Without it (older app versions), the order joins the table's open session with no guest attached. The idempotency key still prevents duplicates. |
| `GET /api/waiter/tables` | Waiter | Each table now has `session`: number, status, guest and order counts, `totals { totalPaise, paidPaise, outstandingPaise }`, `counts { pending, preparing, ready, served, completed }`, `paymentStatus`. Open orders also carry `participantLabel`. |
| `GET /api/waiter/tables/:tableId/session` | Waiter (own and unassigned tables only) | Every order in the session with the guest who placed it, the money, `canClose` and `blockers`. |
| `POST /api/waiter/tables/:tableId/session/close` | Waiter | Closes the session if nothing blocks it. Otherwise **409 `TABLE_SESSION_HAS_BLOCKERS`** with `details.blockers`. `override` is refused with **403**. |
| `POST /api/waiter/tables/:tableId/session/closing` | Waiter. Body `{ closing: true \| false }` | "Last orders": pauses or resumes new orders and new phones joining. |
| `GET /api/admin/tables` | Owner or manager | Each table now has `session { number, status, participantCount, orderCount }`. |
| `GET\|POST /api/admin/tables/:tableId/session[/close\|/closing]` | Owner or manager | The same as the waiter endpoints, plus override: `POST …/close { override: true, reason }` closes despite blockers, resolves the table's open waiter calls and writes `table.session.override_closed` to the audit log, including the reason and what was still open. |
| `GET /api/kitchen/orders` | Kitchen | Orders now carry `participantLabel` and `tableSessionId`. |

**Closing is blocked by:**
- an order that is not finished (completed, cancelled or rejected)
- a finished order that is not paid
- a UPI payment waiting for staff to check it
- an open waiter call from this session

Unpaid online orders never reached the kitchen and expire on their own, so they don't block.

## 4. Socket.IO events

| Event | Direction | Rooms / who receives |
|---|---|---|
| `customer:join_table_session` `{ cafeSlug, qrToken, participantToken }` | client → server, with ack | The server checks the QR and credential, then joins the socket to the session room, the guest's private room, the table room and the guest's own order rooms. Ack: `{ ok, session, orderNumbers }` or `{ ok: false, code: 'TABLE_SESSION_ENDED' }`. Send it again after a reconnect. Staff sockets are refused. |
| `table:participant_joined` | server → session room, admin, table's waiter | Guests get `{ number, status, tableNumber, participantCount, label }`, never other guests' ids. Staff also get `participantId`. |
| `table:session_updated` | server → session room, admin, table's waiter | The session opened, or staff paused or resumed orders. |
| `table:close_requested` | server → session room | Staff paused new orders. |
| `table:session_closed` | server → session room, admin, table's waiter | After sending, the server removes all sockets from the session and guest rooms. |
| `order:created`, `order:status_updated`, … | server → order room (as before) | When a guest orders, their other open sockets are added to the new order's room on the server, so updates arrive once, with no duplicates. Kitchen and waiter payloads now include `participantLabel`. |

Clients that send any of these server event names get the existing "not permitted" error.

## 5. Screens changed

- **Guest top bar** (`CustomerTopBar`):
  - "You're Guest 2 · 3 at this table" under the cafe and table name
  - a notice when staff pause orders ("Staff are settling this table…") or the session ended
- **Tracking page**: a note that only the guest's own orders are shown, when more than one phone joined.
- **Checkout**: sends the credential. If the session closed meanwhile, it joins the new one and retries with the same idempotency key.
- **Customer context**: joins on scan, rejoins after a reload, restores the guest's orders from the server, and reacts to session events. Credential storage: `utils/customerStorage.js` (`cafeflow_table_participant` in localStorage).
- **Kitchen board**: every column groups tickets under **TABLE 05 · 3 orders**, and each ticket shows which guest ordered. Status buttons work per order, as before.
- **Waiter table row**: only the table number, seats and status. Tapping it opens a popup with the guests, every order by bill, allergy and other notes, total and amount due, **Take order** and **Clear table**, with **Pause new orders** and **Close session** (it shows what still blocks closing).
- **Admin → Tables**: a **Session #… · guests · orders** button opens the same panel, with **Close session anyway** (reason required).
- Hindi and Marathi text is included for all guest strings.

## 6. Environment variables

None.

## 7. Tests

`server/tests/tableSession.test.js` (`npm run test:session` in `server/`, after `npm run seed`)
covers all 22 scenarios in 15 tests, over real HTTP and Socket.IO:
- joining
- three guests ordering independently
- privacy between guests
- 12 simultaneous scans (one session)
- duplicate submission
- the kitchen list and live events
- the waiter view
- real-time updates reaching only the right guest, including after a reconnect
- independent online payment, with duplicate verification
- blocked close, staff close and owner override
- old credentials rejected after closing
- a fresh session on the same table
- cross-cafe and cross-table isolation
- unauthorised socket subscriptions

`server/tests/groupAccess.test.js` covers access codes, invitations and isolation between groups.
`server/tests/multiGroupSession.test.js` (`npm run test:groups`) covers groups, join codes, separate
bills, locking, switching bills and settling.

## 8. Manual test with two or three phones

1. `npm run seed` in `server/`, then start the API and the client (see [HOW_TO_RUN.md](HOW_TO_RUN.md)).
   To use real phones, open the client on your computer's LAN address
   (`npx vite --host`) and point `VITE_API_URL` at the computer's IP.
2. Admin → Tables → a free table → **Show QR**. Scan it with phone A. Under the cafe name:
   "You're Guest 1 · first at this table".
3. Scan the same QR with phones B and C. Each shows its own guest number, and A's line changes to
   "3 at this table" without reloading.
4. Add different dishes on each phone. The carts stay separate. Place an order on each phone (any
   payment option).
5. Kitchen (`kitchen@willow-demo.local`): the table's orders appear together under
   **TABLE nn · 3 orders**, each labelled Guest 1, 2 or 3. Accept B's order: only B's phone
   updates.
6. Waiter (`waiter@willow-demo.local`): the table card shows 3 guests, 3 orders, the total and the
   amount due. Tapping the table lists the orders by guest. **Close session** is refused and lists
   what is still open.
7. Tap **Pause new orders**: the phones show "Staff are settling this table…". Tap **Allow orders
   again**.
8. Put phone B in airplane mode for a few seconds, then reconnect. Updates keep coming, and B is
   still Guest 2 after a reload.
9. Kitchen: move all orders to Ready. Waiter: **Serve**, then complete each one after collecting
   the payment. Completing one guest's order does not close the table. When the last one
   completes, the phones show "This table's session has ended".
10. Order again from any phone: a new session starts, and that phone is Guest 1 again.
11. Owner (`owner@willow-demo.local`) → Admin → Tables → **Session #…** on a table with open
    orders → **Close session anyway** with a reason. The audit log records it.

## 9. Known limitations

- **Shared group cart is not built yet.** Independent ordering is the default and only mode. The
  extension points are ready:
  - the session document can hold a versioned `sharedCart`, updated only with
    `findOneAndUpdate({ _id, cartVersion })`
  - a `table:cart_updated` event to the session room
  - submission through the existing `createPublicOrder` with one idempotency key, by one
    participant, so it cannot be sent twice
  - the order's `participantId` stays the submitter
- **The session closes with the table.** It closes when staff finish the last open order. That
  includes a rejection or cancellation of the only open order, even if another guest joined but
  has not ordered yet. That guest's phone simply starts a new session on its next order.
- **Close event timing.** The `table:session_closed` event for an automatic close is sent from
  inside the order's transaction, a moment before it commits. Phones don't rejoin on that event;
  they rejoin on their next order, so this has no visible effect.
- **Abandoned sessions.** A session idle for 12 hours on a table with no open order is closed as
  `expired` the next time someone scans that table.
- **Older app versions.** Orders sent without a participant credential join the table's session
  without a guest label.
- **Three admin and waiter tests fail on 2026-12-25 only** (`waiter.test.js` 29 & 30,
  `admin.test.js` 2 and 8). They hard-code that date as "yesterday or today" boundaries and fail
  the same way on `main` without this change.

## 10. Deployment and migration

1. Deploy the server and client together. The server accepts older clients (orders without a
   credential still work), so the order doesn't matter much.
2. No data migration is needed. Existing orders keep `tableSessionId: null`, and a table's first
   scan after the deploy starts its first session.
3. Schema and indexes are managed by Prisma migrations (`npx prisma migrate deploy` in `server/`).
4. PostgreSQL natively provides ACID transactions for order creation and session updates.
5. Rollback: the previous server version ignores the new fields and collection, so rolling back is
   safe. Drop `tablesessions` only if you won't redeploy.
