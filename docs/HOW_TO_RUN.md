# How to Run CafeFlow

Complete setup, startup, testing, and troubleshooting guide for the **CafeFlow** full-stack application (`React + Vite` frontend and `Node.js + Express + PostgreSQL (Prisma) + Socket.IO` backend).

---

## 1. Prerequisites

- **Node.js** (`v18+` recommended) and **npm**
- **PostgreSQL** (`16+` — local via `docker compose up -d` using the included `docker-compose.yml`, or any hosted PostgreSQL URL)
- **Razorpay Test Mode keys** (`rzp_test_*`) — optional; required only if testing online Razorpay checkout alongside Pay at Counter

> **Windows PowerShell tip:** If `npm` script execution is blocked by PowerShell policy, replace `npm` with `npm.cmd` (for example, `npm.cmd run dev`).

---

## 2. Install Dependencies (One-Time)

From the repository root (`cafeflow-customer-app`):

```powershell
# Frontend dependencies
npm --prefix client install

# Backend dependencies
npm --prefix server install

# Optional: start local PostgreSQL (creates both `cafeflow` and `cafeflow_e2e_test` databases)
docker compose up -d

# Generate Prisma Client and apply migrations
npm --prefix server run prisma:generate
npm --prefix server run prisma:deploy
```

---

## 3. Environment Configuration

### A. Normal Development Environment
1. **Frontend** — Copy `client/.env.example` to `client/.env`:
   ```env
   VITE_API_BASE_URL=http://localhost:5000/api
   VITE_SOCKET_URL=http://localhost:5000
   ```
2. **Backend** — Copy `server/.env.example` to `server/.env` and set your values:
   - `PORT=5000`
   - `NODE_ENV=development`
   - `DATABASE_URL=` your development PostgreSQL connection string (for Docker: `postgresql://cafeflow:cafeflow@localhost:5432/cafeflow?schema=public`)
   - `CORS_ORIGIN=http://localhost:5173,http://localhost:5174`
   - `JWT_SECRET=` (minimum 32 characters)
   - `JWT_EXPIRES_IN=7d`
   - `TOKEN_ENCRYPTION_KEY=` (exact 64-character hex string)
   - `GUEST_ONLINE_PAYMENTS=off` (default) or `on` to let guests pay through the Razorpay checkout. Off leaves cash, card at the counter and the cafe's own UPI ID
   - `RAZORPAY_KEY_ID=` / `RAZORPAY_KEY_SECRET=` / `RAZORPAY_WEBHOOK_SECRET=` / `RAZORPAY_CURRENCY=INR`
   - `UNPAID_ORDER_TTL_MINUTES=20` (optional, 5-720: unpaid online orders are cancelled after this many minutes)
   - `INVITE_LIFETIME_MINUTES=120` (optional, 5-720: how long a group's invitation link works)
   - `PUBLIC_APP_URL=` (optional) the guest app address used in message links; defaults to the first `CORS_ORIGIN`
   - `TWILIO_ACCOUNT_SID=` / `TWILIO_AUTH_TOKEN=` / `TWILIO_SMS_FROM=` / `TWILIO_WHATSAPP_FROM=` (optional) — WhatsApp/SMS order updates and loyalty codes. Without them, messages are only logged in development, and in development the loyalty code is shown on screen so the flow can be tried
   - `RESEND_API_KEY=` / `EMAIL_FROM=` / `EMAIL_REPLY_TO=` (optional) — emails through Resend: password reset links, staff invitations and the welcome email. Without a key, development builds print each email, links included, to the server console, so “Forgot password” can be tried locally. See [EMAIL.md](EMAIL.md)

> On its first start against a database, the server creates the three subscription plans and starts a 7-day trial for every cafe that has no subscription. See [SUBSCRIPTIONS.md](SUBSCRIPTIONS.md).

### B. Isolated E2E Test Environment (Optional / Recommended for E2E Tests)
1. **Frontend** — Copy `client/.env.test.example` to `client/.env.test`:
   ```env
   VITE_API_BASE_URL=http://localhost:5050/api
   VITE_SOCKET_URL=http://localhost:5050
   VITE_TEST_PORT=5174
   ```
2. **Backend** — Copy `server/.env.test.example` to `server/.env.test` and set:
   - `PORT=5050`
   - `NODE_ENV=test`
   - `DATABASE_URL=` pointing to a **separate** PostgreSQL database name containing `test` (for example, `postgresql://cafeflow:cafeflow@localhost:5432/cafeflow_e2e_test?schema=public`)
   - `TEST_DB_NAME=cafeflow_e2e_test`
   - `CORS_ORIGIN=http://localhost:5174,http://127.0.0.1:5174`
   - Independent `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY`, and `E2E_FIXTURE_PASSWORD` (8+ chars)

> Never commit `.env` or `.env.test` files to Git.

---

## 4. Running in Development Mode (Ports `5000` & `5173`)

### Step 1 — Seed Demo Data (First Time Only)
Creates the demo cafe (`Willow & Oak`), menu items, 18 tables, sample orders, subscription plans, and demo accounts:

```powershell
npm --prefix server run seed
```

This only works for a development database on this computer. To put CafeFlow online, see [GO_LIVE.md](GO_LIVE.md).

### Step 2 — Start Backend & Frontend Together (One Command from Root)

Run both the Backend (`http://localhost:5000`) and Frontend (`http://localhost:5173`) from the root folder:

```powershell
npm run dev
```

*(Or run them in 2 separate terminals with `npm --prefix server run dev` and `npm --prefix client run dev`.)*

Verify backend health: open `http://localhost:5000/api/health` (should show `"dbState":"connected"`; it answers with status 503 when the database is down).

When a screen shows "error code 1A2B3C4D", search the server log for that code to see what went wrong.

---

## 5. Running the Production Build Locally (`client/dist/`)

1. Start the backend (if not already running):
   ```powershell
   npm --prefix server run start
   ```
2. Build the frontend bundle and preview it on port `5174` (allowed by default `CORS_ORIGIN`):
   ```powershell
   npm --prefix client run build
   npm --prefix client run preview -- --port 5174
   ```
   Open `http://localhost:5174`. *(If port `5173` is free, you can also run `--port 5173`.)*

---

## 6. Running in Isolated E2E Test Mode (Ports `5050` & `5174`)

1. Seed isolated E2E fixtures into `cafeflow_e2e_test`:
   ```powershell
   npm --prefix server run seed:e2e
   ```
2. **Terminal 1** — Start isolated test backend (`PORT=5050`):
   ```powershell
   npm --prefix server run start:test
   ```
3. **Terminal 2** — Start isolated test frontend (`PORT=5174`):
   ```powershell
   npm --prefix client run dev:test
   ```
4. Clean up strictly test-owned E2E records after testing:
   ```powershell
   npm --prefix server run cleanup:e2e
   ```

---

## 7. Accessing Each Role in the Browser

Staff sign in once a day: the browser remembers one sign-in for each area (admin, kitchen, waiter) until 4 am in the cafe's timezone. To test two people of the same role, or several guests, open **separate Incognito / InPrivate windows (or browser profiles)** for each role you want to test simultaneously.

### Demo Mode Accounts (Port `5173` or Preview `5174` against Dev DB)
Default password (`SEED_DEMO_PASSWORD`): `CafeFlowDev!2026`

| Role | Entry URL | Email |
|---|---|---|
| **Customer** (Table 03, Available) | `http://localhost:5173/customer/welcome?cafe=willow-and-oak&table=03&token=dev-qr-willow-and-oak-table-03` | *Guest QR access* |
| **Customer** (Table 09, Available) | `http://localhost:5173/customer/welcome?cafe=willow-and-oak&table=09&token=dev-qr-willow-and-oak-table-09` | *Guest QR access* |
| **Kitchen** (`/kitchen/dashboard`) | `http://localhost:5173/login` | `kitchen@willow-demo.local` |
| **Waiter** (`/waiter/tables`) | `http://localhost:5173/login` | `waiter@willow-demo.local` |
| **Cafe Owner** (`/admin/dashboard`) | `http://localhost:5173/login` | `owner@willow-demo.local` |
| **Cafe Manager** (`/admin/dashboard`) | `http://localhost:5173/login` | `manager@willow-demo.local` |
| **Platform Super Admin** (`/platform/overview`) | `http://localhost:5173/login` | `platform@cafeflow-demo.local` |

*(For `npm run preview -- --port 5174`, replace `:5173` with `:5174`.)*

### Taking an Order as a Waiter
1. Sign in as the waiter, tap a table and press **Take order**.
2. Add dishes, press **View cart**, choose the bill (asked only when the table already has an open one) and press **Send to kitchen**.
3. Tap a table to open its popup. It shows who took each order, adds more to a bill, and cancels an order until the kitchen accepts it.

If the connection drops while sending, press **Send again**: the same order is never placed twice. The waiter's phone shows a red alert when the kitchen rejects an order that staff took.

### Takeaway and Counter Orders
Owners and managers open **Counter** in the menu.

1. Add dishes and choose **Takeaway** or **Counter sale**.
2. Press **Take payment**, check the total, and tap how the customer paid. Tick **Hand over now** first for something given at once, such as a cookie: it skips the kitchen. Or press **Pay later**.
3. **Open orders** shows what is cooking or ready. Take the payment there if it is still due, then press **Hand over**.
4. **Print bill** is on the order after placing it, under **Open orders**, and in **Live orders** for a reprint. Cancelled, rejected and uncollected orders have none. A table's bill is printed from the guest's bill page.

The kitchen screen and its printed tickets say **Takeaway** or **Counter sale**, with the customer's name if one was given, and **Paid** once the money is in. **Reports**, the Excel file and the CSV show sales by order type.

If the connection drops while sending, press **Send again**: the same order is never placed or charged twice, so don't take the money again. A red alert appears when the kitchen rejects one of these orders.

The page uses these server addresses:

| Action | Address |
|---|---|
| Menu | `GET /api/admin/counter/menu` |
| Check the total | `POST /api/admin/counter/total` with `items` and `couponCode`; saves nothing |
| Place an order | `POST /api/admin/counter/orders` with `orderType` (`takeaway` or `counter`), `items` and `idempotencyKey` |
| Pay while ordering | add `paymentCollected: true`, `paymentMethod` (`cash`, `card` or `upi`) and `amountPaise`, which must match the order's total |
| Hand over at once | also add `handedOver: true`; the order is completed and skips the kitchen |
| Pay later | `POST /api/admin/counter/orders/:orderNumber/pay` with `paymentMethod` |
| Hand over a ready order | `POST /api/admin/counter/orders/:orderNumber/hand-over`; if unpaid, send the payment, or `notCollected: true` with a `reason` |
| Find them | `GET /api/admin/orders?orderType=takeaway,counter` |

Cancelling and refunds work as for any other order. Owners and managers can also order for a table with `POST /api/admin/tables/:tableId/orders`.

### Guest Privacy
Guests can read how their details are used from **Privacy** on the welcome page and at checkout. Checkout asks for a name and, for order updates or loyalty points, a mobile number. It never asks for an email address.

**Offers:** once a guest types a mobile number they can tick **Send me offers from this cafe**. It starts unticked and is never needed to order. The date and the exact words are saved with the number. The words are in `client/src/i18n/strings.js` and `server/src/services/privacyService.js`; change both together (a test compares them). CafeFlow does not send offers yet, and numbers typed at checkout are not verified.

**Deleting details (owner only):** open **Settings → Privacy**, find the guest by mobile number, check what is saved and press **Delete guest details**. For an order without a mobile number, open it in **Live orders**. Orders still being prepared must be finished or cancelled first.

- Deleted for good: name, number, email, nickname, order and allergy notes, feedback comment, loyalty points and offer consent.
- Kept: order number, dishes, amounts, tax, payments and star rating, so bills and reports still add up.
- Not reached: bill names chosen for a whole group, copies held by the payment or message provider, and old database backups.

| Action | Address |
|---|---|
| Find a guest | `POST /api/admin/privacy/guests/find` with `phone` |
| Stop offers | `POST /api/admin/privacy/guests/stop-offers` with `phone` |
| Delete a guest | `POST /api/admin/privacy/guests/delete` with `phone` |
| Clear one order | `DELETE /api/admin/privacy/orders/:orderNumber` |

This needs the database update `20261230000000_add_offer_consents`.

### When the Connection Drops
A red bar, **No connection. What you see may be out of date**, appears on every screen and goes away by itself when the connection is back. CafeFlow needs the internet to take orders; it does not work offline.

| Screen | What happens | What to do |
|---|---|---|
| Guest's phone | An order without an answer is kept, also after a refresh | Tap **Check and send again**. It can't place the order twice |
| Waiter or counter order | The unanswered order is kept on that screen | Send the same order again from that screen |
| Payment on a table bill | It is never sent again by itself. If the bill changed, nothing is recorded and the new amount is shown | Check the bill before collecting again |
| Kitchen, **Auto-print tickets** on | Orders that came in during the break print when it is back. After a reload, unprinted orders are listed first | Press **Print** or **Already done** |

- CafeFlow remembers what was *sent* to the printer, on that device only. It can't tell whether the paper came out, so check the board after a paper jam.
- Don't reload a page while the bar is showing: the page can't open without a connection.

**Backup for the cafe**
1. Keep a phone with mobile data ready and connect the kitchen device and one staff device to its hotspot.
2. If that fails too, write each order on paper with the table number, time, dishes and allergies, and hand it to the kitchen.
3. When the connection is back, first look at the board for orders that did arrive. Then enter only the missing paper orders and tick them off.

### Isolated E2E Fixture Accounts (Port `5174` against Test Backend `5050`)
Password = `<your E2E_FIXTURE_PASSWORD in server/.env.test>`

- **Customer (Cedar Table 01)**: `http://localhost:5174/customer/welcome?cafe=e2e-cedar-roasters&table=01&token=e2e-qr-e2e-cedar-roasters-table-01`
- **Customer (Cedar Table 02)**: `http://localhost:5174/customer/welcome?cafe=e2e-cedar-roasters&table=02&token=e2e-qr-e2e-cedar-roasters-table-02`
- **Kitchen**: `kitchen@e2e-cedar.test.local`
- **Waiter**: `waiter@e2e-cedar.test.local`
- **Cafe Owner / Manager**: `owner@e2e-cedar.test.local` / `manager@e2e-cedar.test.local`
- **Platform Super / Support Admin**: `e2e-superadmin@cafeflow-test.local` / `e2e-support@cafeflow-test.local`

---

## 8. Running Automated Tests

### Everything
GitHub runs these on every push (`.github/workflows/tests.yml`). The server command makes temporary databases named `cafeflow_ci_…` on a PostgreSQL server on this computer, runs every suite, and removes them again; your own databases are not touched.

```powershell
$env:TEST_DATABASE_URL = "postgresql://cafeflow:cafeflow@localhost:5432/postgres"
npm --prefix server test
npm test   # shared rules without a database, including the cart used by guests and waiters
```

### Phase 11.1 Foundation Guard & Config Tests (Non-Mutating)
```powershell
node --test tests/phase11-1-foundation.test.mjs
```

### Frontend Integration Regression Suites (Sequential)
Run sequentially so shared test logins do not race on session tokens:
```powershell
node --test --test-concurrency=1 tests/phase10-1-auth.test.mjs tests/phase10-2-customer.test.mjs tests/phase10-3-kitchen-waiter.test.mjs tests/phase10-4-admin.test.mjs tests/phase10-5-platform.test.mjs
```

### Backend Unit & API Test Scripts
```powershell
npm --prefix server run test:auth
npm --prefix server run test:public
npm --prefix server run test:payment
npm --prefix server run test:kitchen
npm --prefix server run test:waiter
npm --prefix server run test:admin
npm --prefix server run test:platform
npm --prefix server run test:socket
npm --prefix server run test:experience
npm --prefix server run test:features   # uploads, themes, coupons, stock, kitchen rejection, loyalty, messages
npm --prefix server run test:operations # waiter table scoping, payment options, online table bill
npm --prefix server run test:subscription # trials, plans, payments, access after expiry
npm --prefix server run test:performance # fewer database round trips, index use, gzip
npm --prefix server run test:safety      # wrong passwords, signing staff out, error log, health check, cafe's day
npm --prefix server run test:staff-orders # orders a waiter takes: prices, stock, bills, cancelling
npm --prefix server run test:counter-orders # takeaway and counter orders: paying, handing over, refunds
npm --prefix server run test:production # live settings, demo data kept out, hosting file
npm --prefix server run test:upi         # direct UPI: settings, guest claims, staff confirm/reject, waiter scope
```

---

## 9. Stopping the Servers

Press `Ctrl + C` in each running backend and frontend terminal. The backend gracefully closes active Socket.IO, HTTP, and PostgreSQL connections.
