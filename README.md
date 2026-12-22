git # CafeFlow

Multi-role cafe QR ordering, kitchen display, waiter floor, cafe owner admin, and platform admin application built with React, Vite, Tailwind CSS, Node.js, Express, MongoDB, and Socket.IO.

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
│   │   ├── config/                 # Environment & MongoDB setup
│   │   ├── controllers/            # Route handlers
│   │   ├── middleware/             # JWT auth, RBAC, rate limiting
│   │   ├── models/                 # Mongoose schemas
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
| Public | `/` | CafeFlow Home Page |
| Auth | `/login`, `/signup`, `/accept-invite` | Staff Sign In, Cafe Registration & Invite Acceptance |
| Customer | `/customer/welcome`, `/customer/menu`, `/customer/menu/:itemId` | QR Welcome, Menu & Dish Details |
| Customer | `/customer/cart`, `/customer/checkout`, `/customer/order-confirmation`, `/customer/order-tracking` | Cart, Checkout & Live Tracking |
| Waiter | `/waiter/tables`, `/waiter/ready`, `/waiter/profile` | Assigned Tables, Ready Orders & Profile |
| Kitchen | `/kitchen/dashboard` | 4-Column Kitchen Order Board |
| Admin | `/admin/dashboard`, `/admin/orders`, `/admin/menu`, `/admin/categories`, `/admin/tables`, `/admin/qr-codes`, `/admin/staff`, `/admin/reports`, `/admin/settings` | Cafe Owner Admin Workspace |
| Platform | `/platform/overview`, `/platform/cafes`, `/platform/subscriptions`, `/platform/users`, `/platform/revenue` | Platform Admin Workspace |

## How Ordering Works

- **Several orders per table.** Guests at one table can each order and can order again. A table holds up to 15 unserved orders.
- **Online payment.** An unpaid order can be paid again, edited, cancelled or switched to pay at counter. If nothing happens it is cancelled after `UNPAID_ORDER_TTL_MINUTES` (default 20).
- **Refunds are automatic.** Cancelling or rejecting a paid online order sends the full refund through Razorpay. A payment that arrives after cancellation is refunded too. If a refund fails, retry it from Admin → Live orders.
- **Business hours.** Customers cannot order while the cafe is closed, unless Admin → Settings → "Orders outside business hours" is on. Check the cafe's hours and timezone first.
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
