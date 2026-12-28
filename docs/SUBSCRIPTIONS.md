# Subscriptions and billing

How CafeFlow charges cafes. For developers and for whoever runs the platform.

## The rules

- **Free trial.** Signup starts one 7-day trial with every feature and no payment details. The length is set in Platform → Subscriptions → Settings and applies to new signups. An owner email gets one trial: a second cafe with the same email must pick a plan first. Cafes that existed before subscriptions get one trial the first time the new server runs.
- **Paying.** Each purchase is one Razorpay payment for one month or one year. Nothing is charged automatically; owners get reminders and renew themselves.
- **Buying early.** Buying during the trial, or renewing the same plan, adds the new period after the current end date. Switching to another paid plan starts it now, and the unused value of the old plan becomes extra days.
- **Cancelling.** The owner keeps access until the paid period ends. A super admin can also end access at once.
- **After the end.** For 3 more days everything works and every screen counts them down (`SUBSCRIPTION_GRACE_DAYS`, 0 to 14). Then no new orders, tables, dishes or staff can be added, but orders already placed can be cooked, served, billed, cancelled and refunded, and records can be read. No cafe data is deleted. A cancelled or suspended subscription gets no extra days.
- **Renewing late.** The new period starts on the day of payment, not when the old one ended.
- **Prices.** Subscribers keep the plan name and price they paid. A new price applies to later purchases. Feature changes on a plan apply to its subscribers at once.
- **Refunds.** Make refunds in the Razorpay dashboard. The webhook records them and lowers revenue, but access is not removed: cancel or suspend the cafe yourself if you want that.

## How access is enforced

`server/src/services/subscription/subscriptionAccessPolicy.js` is the one place that decides what a cafe may do: `full`, `grace`, `finish_only` or `none`. A new route that changes something is blocked after the grace days until it is added to the list there.

`requireSubscription` (`server/src/middleware/subscription.js`) runs on every admin, kitchen and waiter route. It compares the stored end date with the server clock on each request, so access ends on time even if the background job never runs. The React app only uses the answer to choose a screen.

| Response | Code | Meaning |
|---|---|---|
| 402 | `SUBSCRIPTION_REQUIRED` | The grace days are over and this would start something new |
| 403 | `FEATURE_NOT_IN_PLAN` | The plan doesn’t include this feature or level |
| 403 | `PLAN_LIMIT_REACHED` | The plan’s table or staff limit is reached |
| 403 | `ORDERING_UNAVAILABLE` | A guest tried to order at a cafe without a subscription |

To lock a new feature: add it to `FEATURE_CATALOG` in `server/src/utils/planFeatures.js` and put `requireFeature('key', 'level')` on its route.

AI automation, AI insights and multi-branch are not sold: CafeFlow has no such features yet. Plans saved with them no longer list them, but a description you wrote yourself keeps its text until you edit it. Basic reports cover the last 31 days; the popular-items report needs advanced analytics.

## Statuses

`Trial`, `Active`, `Past due`, `Pending`, `Payment failed`, `Cancelled`, `Expired`, `Suspended`. The API also returns them as `statusCode` (`TRIAL`, `ACTIVE`, `PAYMENT_FAILED`, …).

## PostgreSQL tables (Prisma)

| Model | Purpose | Main fields | Unique constraints / indexes |
|---|---|---|---|
| `Subscription` | One record per cafe | `cafeId`, `planId`, `status`, `billingCycle`, `source` (trial, payment, admin, complimentary), `startDate`, `renewalDate` (when access ends), `planSnapshot`, `trial`, `cancellations`, `terminatedAt`, `suspendedAt` | `cafeId`; partial unique `trial_owner_email` |
| `SubscriptionPlan` | Plans on sale | `monthlyPricePaise`, `yearlyPricePaise`, `description`, `entitlements`, `limits`, `isActive`, `isFeatured` | `slug`, `name` |
| `SubscriptionPayment` | One payment attempt | `cafeId`, `ownerId`, `planSnapshot`, `amountPaise`, `status` (created, pending, captured, failed, cancelled, refunded), `providerOrderId`, `providerPaymentId`, `periodStart`, `periodEnd`, plus `SubscriptionPaymentWebhookEvent` | Razorpay order id; payment id; webhook event id |
| `SubscriptionNotification` | Messages for owners | `type`, `severity`, `message`, `readAt` | `dedupeKey` |
| `BillingSettings` | Singleton row | `trialDays`, `supportEmail` | `key` |
| `Invoice`, `SecurityEvent` | Invoices and the audit log | `SecurityEvent` stores `reason`, `subscriptionId` | |

Money is stored in integer paise.

## API

Owner endpoints always use the cafe of the signed-in user.

| Endpoint | Who |
|---|---|
| `GET /api/subscriptions/plans`, `GET /api/subscriptions/plans/:planId` | Public |
| `GET /api/subscriptions/access` | Any cafe staff |
| `GET /api/subscriptions/my-subscription`, `/payment-history`, `/notifications`; `PATCH /notifications/read` | Owner, manager |
| `GET /api/subscriptions/quote?planId&billingCycle` | Owner |
| `POST /api/subscriptions/create-order` `{planId, billingCycle}`, `POST /renew` | Owner |
| `POST /api/subscriptions/verify-payment`, `POST /payment-outcome`, `POST /cancel` | Owner |
| `POST /api/webhooks/razorpay` | Razorpay (signed) |
| `GET /api/platform/subscriptions/overview`, `/payments`, `/audit-logs`, `/settings`; `PATCH /settings` | Super admin |
| `POST /api/platform/subscriptions/:id/{activate, extend, change-plan, cancel, suspend, reactivate, complimentary}` (a `reason` is required) | Super admin |
| `POST`, `PATCH`, `DELETE /api/platform/subscription-plans[/:planId]` | Super admin |
| `GET /api/platform/subscriptions` (`search`, `status`, `planId`, `billingCycle`, `page`), `GET /:id` | Super admin, support admin |

Plans with subscribers or payments can’t be deleted, only deactivated.

## Razorpay setup

Subscriptions use the same three variables as guest orders, in `server/.env` or the host’s environment:

```env
RAZORPAY_KEY_ID=rzp_test_...
RAZORPAY_KEY_SECRET=...
RAZORPAY_WEBHOOK_SECRET=...
```

Only the key ID ever reaches the browser.

1. In the Razorpay dashboard choose Test Mode, then create an API key and copy the ID and secret.
2. Set payment capture to automatic.
3. Add a webhook:
   - URL: `https://<your-backend>/api/webhooks/razorpay`
   - Secret: any long random text; put the same text in `RAZORPAY_WEBHOOK_SECRET`
   - Events: `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`, `refund.processed`. If guest orders already use this webhook, keep their events ticked and add the missing ones.
4. Restart the server.
5. Make a test payment, then repeat these steps in Live Mode with live keys.

Razorpay can’t reach `localhost`, so to test webhooks locally use a tunnel and its https address. Without one, payments are still confirmed by the checkout response and by the background check.

A payment activates a plan only after the server has checked the signature, fetched the payment from Razorpay, and matched its order, amount and currency. Checkout, webhook and background check may all report the same payment: it counts once.

## Background jobs

`server/src/services/subscription/subscriptionJobs.js` runs at startup and every 5 minutes inside the API server:

1. creates the three starting plans, once per database;
2. gives older cafes their trial;
3. marks ended subscriptions as expired and notifies the owner;
4. sends reminders at 3 days and 1 day (also 7 days for paid plans);
5. asks Razorpay about unfinished payments and closes abandoned ones.

Every step can safely run twice or on several servers. On a host that puts idle servers to sleep, jobs pause too: reminders arrive late, but access still ends on time. Notifications appear inside the app, and the important ones also reach the owner by email if [email is set up](EMAIL.md).

## Tests

```powershell
npm --prefix server run test:subscription
```

The suite uses PostgreSQL (`DATABASE_URL`) and a fake Razorpay, so no real payment is made. It writes to the database in `DATABASE_URL` and removes its own records, so use a test database.
