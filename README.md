# Ordrika

Multi-role cafe QR ordering, kitchen display, waiter floor, cafe owner admin, and platform admin application built with React, Vite, Tailwind CSS, Node.js, Express, PostgreSQL (Prisma), and Socket.IO.

## Repository Structure

```text
.
├── client/                         # React + Vite frontend (Static Site root)
│   ├── src/
│   │   ├── App.jsx                 # Central route configuration
│   │   ├── main.jsx                # React entry point
│   │   ├── index.css               # Tailwind base & theme defaults
│   │   ├── assets/                 # Photography & SVG icons
│   │   ├── components/             # Shared auth/route guards
│   │   ├── context/                # Auth & Customer QR session contexts
│   │   ├── hooks/                  # Customer & Staff Socket.IO hooks
│   │   ├── services/               # REST & Socket.IO clients
│   │   ├── shared/                 # Shared UI components
│   │   ├── utils/                  # Currency, QR generation, routing helpers
│   │   └── features/
│   │       ├── home/               # Landing / Home page (/)
│   │       ├── auth/               # Login, Cafe Owner Signup, Invite Acceptance
│   │       ├── customer/           # Welcome, Menu, Cart, Checkout, Live Tracking
│   │       ├── waiter/             # Tables, Ready Orders, Shift Profile
│   │       ├── kitchen/            # 4-Column Real-Time Kitchen Order Board
│   │       ├── admin/              # Cafe Owner Dashboard & Workspace Management
│   │       └── platform/           # Platform Super Admin Workspace
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js
│   ├── tailwind.config.js
│   ├── postcss.config.js
│   ├── .env.example
│   └── .env.test.example
├── server/                         # Node.js + Express + Socket.IO backend (Web Service root)
│   ├── src/
│   │   ├── server.js               # HTTP + Socket.IO entrypoint
│   │   ├── app.js                  # Express middleware & routes
│   │   ├── config/                 # Environment & PostgreSQL (Prisma) setup
│   │   ├── controllers/            # Route handlers
│   │   ├── middleware/             # JWT auth, RBAC, rate limiting
│   │   ├── models/                 # Domain helpers & Prisma-backed model utilities
│   │   ├── routes/                 # API route definitions
│   │   ├── seed/                   # Demo seed script
│   │   ├── services/               # Business logic (orders, QR, payments, admin, platform)
│   │   ├── socket/                 # Socket.IO auth, rooms, events
│   │   ├── testing/                # Isolated E2E environment guard & fixtures
│   │   └── utils/                  # JWT, timezone, token encryption helpers
│   ├── tests/                      # Backend API & Socket.IO test suites
│   ├── package.json
│   ├── .env.example
│   └── .env.test.example
├── tests/                          # Cross-stack integration & E2E verification suites
├── docs/
│   └── HOW_TO_RUN.md               # Local setup, running, and testing guide
├── scripts/
│   └── run-all.mjs                 # Run server & client together from root
├── package.json                    # Root convenience scripts
└── .gitignore
```

## Key Routes

| Role | Route | Page |
|---|---|---|
| Public | `/` | Ordrika Home Page |
| Auth | `/login`, `/signup`, `/accept-invite` | Staff Sign In, Cafe Registration & Invite Acceptance |
| Customer | `/customer/welcome`, `/customer/menu`, `/customer/menu/:itemId` | QR Welcome, Menu & Dish Details |
| Customer | `/customer/cart`, `/customer/checkout`, `/customer/order-confirmation`, `/customer/order-tracking` | Cart, Checkout & Live Tracking |
| Waiter | `/waiter/tables`, `/waiter/ready`, `/waiter/profile` | Assigned Tables, Ready Orders & Profile |
| Kitchen | `/kitchen/dashboard` | 4-Column Kitchen Order Board, Stock tab, out-of-stock rejection, ticket printing |
| Admin | `/admin/dashboard`, `/admin/orders`, `/admin/menu`, `/admin/categories`, `/admin/tables`, `/admin/qr-codes`, `/admin/staff`, `/admin/offers`, `/admin/reports`, `/admin/settings` | Cafe Owner Admin Workspace |
| Admin | `/subscription`, `/subscription/expired`, `/subscription/success`, `/subscription/cancelled` | Plan, trial, payments and renewal (open even after a subscription ends) |
| Platform | `/platform/overview`, `/platform/cafes`, `/platform/subscriptions`, `/platform/users`, `/platform/revenue` | Platform Admin Workspace |

## Features at a Glance

**Guests (scan the table QR, no app):** menu with search, diet filters and “Only N left” hints · offers strip · cart and checkout (Razorpay, **UPI straight to the cafe**, or pay at counter) · coupon codes · loyalty points (earn on every served order, spend after a one-time code) · SMS order updates (WhatsApp coming soon) · live order tracking with a clear reason if the kitchen can’t make something · call waiter / water / bill · **pay the whole table bill online** from the bill page · split-the-bill calculator · ratings · English, हिन्दी and मराठी.

**Cafe owner:** live orders grouped into **table cards** · menu with **photo upload** and portion counts · categories, tables (assign a waiter to each), QR codes, staff grouped by role (Managers, Kitchen, Waiters) · **Offers & coupons** · reports · Settings → **Brand & theme** (six tested palettes or your own colours, **logo upload** shown on the guest site and dashboard, default guest language) · **Loyalty** · guest message switches · “Orders outside business hours” switch · Settings → **Payments**: pay in advance or at the end, and counter only, online only, or both · **UPI to your own account** (guests pay the cafe's UPI ID, staff tick each payment off in “UPI payments to check”). The cafe’s theme colours the admin, kitchen and waiter screens too.

**Staff accounts:** “Forgot password?” on the sign-in page emails a one-time reset link (30 minutes, signs out every device). Staff invitations are emailed too, with “Resend invite” for anyone who hasn't joined, and new cafes get a welcome email. Emails go through [Resend](https://resend.com); see [docs/EMAIL.md](docs/EMAIL.md).

**Waiters:** see only the tables assigned to them (plus unassigned tables, so none is left uncovered), with alerts sent only to the assigned waiter.

**Kitchen:** four-column live board · **Stock** tab to switch dishes off or count portions (dishes turn off by themselves at 0) · **reject with a reason** — “item out of stock” marks the dish Sold out for everyone and tells the guest which item ran out · 80 mm **kitchen tickets** (print per order, or auto-print new orders).

**Subscriptions:** 7-day free trial at signup, monthly and yearly plans paid through Razorpay, and plan, payment and cafe management for super admins at `/platform/subscriptions`. See [docs/SUBSCRIPTIONS.md](docs/SUBSCRIPTIONS.md).

Uploaded images are stored in PostgreSQL (`bytea`, max 1 MB each, resized in the browser first) and served from `/api/assets/:id`.

## How Ordering Works

- **Several phones per table.** Every phone that scans a table's QR code joins the table's **session** as its own guest ("Guest 2", or a name they choose). Each phone has its own cart, orders, tracking and payment; nobody sees or changes another guest's order. The kitchen sees each table's orders together with who ordered, and the waiter sees the table's guests, orders, total and what is left to collect. A session closes when staff finish the last order or clear the table, or with **Close session** once nothing is open (owners and managers can override, with a reason, in the audit log). See [docs/TABLE_SESSIONS.md](docs/TABLE_SESSIONS.md).
- **Several orders per table.** Guests at one table can each order and can order again. A table holds up to 20 unserved orders.
- **Online payment.** An unpaid order can be paid again, edited, cancelled or switched to pay at counter. If nothing happens it is cancelled after `UNPAID_ORDER_TTL_MINUTES` (default 20).
- **Refunds are automatic.** Cancelling or rejecting a paid online order (including a kitchen rejection) sends the full refund through Razorpay; any coupon use, loyalty points and counted portions are given back too. A payment that arrives after cancellation is refunded too. If a refund fails, retry it from Admin → Live orders.
- **Business hours.** Customers cannot order while the cafe is closed, unless Admin → Settings → "Orders outside business hours" is on. Check the cafe's hours and timezone first.
- **Direct UPI.** When the owner adds their UPI ID, guests pay it from their UPI app (link or QR, with the table and order number in the note) and tap “I’ve paid”, optionally adding the 12-digit UPI reference. The money goes straight to the cafe with no gateway fee. Nothing confirms a UPI payment automatically, so staff check the reference in the cafe's UPI app and tap **Received** or **Not received** on Live orders or the waiter screen; the guest sees the answer at once. Without a reference, staff match the payment by amount, time and the table/order note. A reference can be used only once, and one that was not found can be sent again. UPI orders go to the kitchen straight away, like counter orders.
- **Waiters** can complete a served order, close a call and clear a table after confirming that counter payment was collected.

## Quick Start

See [docs/HOW_TO_RUN.md](docs/HOW_TO_RUN.md) for full environment setup and testing instructions:

```powershell
# Install frontend & backend dependencies
npm run install:all

# Run BOTH server (5000) and client (5173) with one command from root
npm run dev

# Or build client and run BOTH server (5000) + client preview (5174)
npm run build
npm start
```
