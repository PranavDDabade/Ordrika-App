# CafeFlow Phase 11 — Multi-Role Browser Testing Guide

This guide documents how to run isolated, multi-session browser E2E verification across all five CafeFlow roles (**Customer**, **Kitchen**, **Waiter**, **Cafe Owner Admin**, **Platform Admin**) without touching normal dev/shared data.

---

## 1. Prerequisites (One-Time Setup)

1. Copy `.env.test.example` to `.env.test` in the project root:
   - `VITE_API_BASE_URL=http://localhost:5050/api`
   - `VITE_SOCKET_URL=http://localhost:5050`
   - `VITE_TEST_PORT=5174`
2. Copy `server/.env.test.example` to `server/.env.test` and configure:
   - Dedicated `DATABASE_URL` pointing to an isolated PostgreSQL test database (e.g., `postgresql://cafeflow:cafeflow@localhost:5432/cafeflow_e2e_test?schema=public`, **never** the normal shared/dev database).
   - `PORT=5050`, `NODE_ENV=test`, `CORS_ORIGIN=http://localhost:5174,http://127.0.0.1:5174`
   - Test-only `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `E2E_FIXTURE_PASSWORD`
   - Razorpay **Test Mode** credentials (`RAZORPAY_KEY_ID=rzp_test_...`)
3. (Optional for automated Playwright runs in Phase 11.2): install Playwright in devDependencies or run using the local Microsoft Edge channel via `browserSessionConfig.mjs`.

---

## 2. Start the Isolated Test Stack

1. Seed isolated E2E fixtures (`server/`):
   ```powershell
   npm --prefix server run seed:e2e
   ```
   This writes fixture metadata to `tests/e2e/.generated/fixtures-manifest.json` (gitignored).
2. Start the isolated test backend (Terminal 1):
   ```powershell
   npm --prefix server run start:test
   ```
3. Start the isolated test frontend on port `5174` (Terminal 2):
   ```powershell
   npm run dev:test
   ```

---

## 3. Five Independent Browser Sessions

A browser remembers one staff sign-in per area and one guest per table, so open **5 separate browser profiles or Incognito/InPrivate windows** (or 5 distinct Playwright `BrowserContext`s):

1. **Customer (Mobile viewport 390×884)**:
   - Open `http://localhost:5174/customer/welcome?cafe=e2e-cedar-roasters&table=01&token=e2e-qr-e2e-cedar-roasters-table-01`
   - Verify Cafe welcome, menu categories (`Breakfast & Toast`, `Specialty Coffee`; `Hidden Seasonal` omitted), add-ons, and cart creation.
   - Verify Table 01 Pay-at-counter checkout and Table 02 Razorpay test-mode flow (`/customer/welcome?cafe=e2e-cedar-roasters&table=02&token=e2e-qr-e2e-cedar-roasters-table-02`).
   - Verify Request Waiter Assistance and live tracking page.
2. **Kitchen (`kitchen@e2e-cedar.test.local`)**:
   - Sign in at `http://localhost:5174/login` -> lands on `/kitchen/dashboard`.
   - Confirm Pay-at-counter order appears live in `New`, while unpaid Razorpay order remains hidden until captured.
   - Transition `New -> Accepted -> Preparing -> Ready`.
3. **Waiter (`waiter@e2e-cedar.test.local`)**:
   - Sign in in a separate window at `http://localhost:5174/login` -> lands on `/waiter/tables`.
   - Confirm Ready order appears on `/waiter/ready`, serve order (`Ready -> Served`), and acknowledge Table assistance request.
4. **Cafe Owner Admin (`owner@e2e-cedar.test.local`)**:
   - Sign in in a separate window at `http://localhost:5174/login` -> lands on `/admin/dashboard`.
   - Verify Live Orders completion (`Served -> Completed`) releases the table back to `Available`.
   - Verify tenant isolation against `E2E Birch Espresso` (`owner@e2e-birch.test.local`).
5. **Platform Admin (`e2e-superadmin@cafeflow-test.local` & `e2e-support@cafeflow-test.local`)**:
   - Sign in in a separate window at `http://localhost:5174/login` -> lands on `/platform/overview`.
   - Verify cross-cafe overview, cafe suspension/activation confirmation, subscription plan & invoice views, audit logs, and `support_admin` financial restrictions.

---

## 4. Cleanup Test-Owned Records

After completing E2E runs:
```powershell
npm --prefix server run cleanup:e2e
```
Only fixture-owned records for `e2e-cedar-roasters`, `e2e-birch-espresso`, `@cafeflow-test.local`, and `e2e-*` plans are deleted. Normal/dev data is untouched.
