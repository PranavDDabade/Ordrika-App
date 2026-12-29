# Render: Reference

**To put Ordrika online, follow [GO_LIVE.md](GO_LIVE.md).** This page explains the choices in [`render.yaml`](../render.yaml).

| Part | Render service | Notes |
|---|---|---|
| Database | `ordrika-pg` (PostgreSQL 16) | Closed to the internet; the server reaches it inside Render |
| Server | `Ordrika-api` (`server/`) | Health check: `/api/health` |
| App for guests and staff | `ordrika` (`client/`) | https://ordrika.onrender.com. Every address opens `index.html` |
| The same app, first address | `Ordrika-app` (`client/`) | https://cafeflow-app.onrender.com, for links and QR codes already in use |

- **Singapore:** every database question travels between server and database, so they must be in the same region, close to the cafe. Render can't move a service later.
- **Limits on amounts** (dish ₹1,00,000, order ₹10,00,000, 50 of one dish) are in `server/src/utils/limits.js` and the same file in `client/src/utils/`.
- **Free plans, for testing:** the server sleeps after 15 minutes and then needs about a minute to wake up. The database expires after 30 days and has no backups. Real guests need the [paid plans](GO_LIVE.md#switch-to-paid-plans).
- **Database updates** run just before the new version starts (part of `startCommand`; paid plans have a separate step for it, `preDeployCommand`). If one fails, the old version stays online.
- **Names:** Render finds a service by the `name` in `render.yaml`. Rename one in the dashboard and the file together, or the next push creates a new, empty copy. A new name never changes an `onrender.com` address.
- **Two app addresses:** `CORS_ORIGIN` lists both, separated by a comma. `PUBLIC_APP_URL` is the one used in emails.
- **`production` branch:** the live site changes only when this branch does, and only after its GitHub tests pass.
- **Address of the server:** the app gets it from `VITE_API_HOST` while it is built, and uses it for live updates too. For your own server address set `VITE_API_BASE_URL=https://api.yourcafe.com/api` on `Ordrika-app` and publish it again.
- **Razorpay webhook:** `https://<server>/api/webhooks/razorpay`, with the same secret as `RAZORPAY_WEBHOOK_SECRET`. Needed for subscriptions, and for guests when `GUEST_ONLINE_PAYMENTS=on` ([details](SUBSCRIPTIONS.md#razorpay-setup)).
- **Request limits** (`server/src/middleware/rateLimit.js`) are kept in memory: they start again with each new version, and they need the server to stay on one instance. Live updates need that too.
- **Another PostgreSQL provider** works as well: set `DATABASE_URL`, with `?sslmode=require` if the provider asks for it.
