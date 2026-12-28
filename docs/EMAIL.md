# Emails: password reset, staff invitations, welcome, subscription

CafeFlow sends these emails through [Resend](https://resend.com):

| Email | When | Contains |
|---|---|---|
| **Reset your password** | Someone uses "Forgot password?" on the sign-in page | A one-time link to `/reset-password`. It expires in 30 minutes. If the email belongs to several cafes, there is one link per cafe. |
| **Your password was changed** | Right after a reset | The time of the change, and a link to reset again if it wasn't them |
| **You're invited to join …** | An owner or manager invites staff, or uses **Resend invite** | The `/accept-invite` link (valid 48 hours) |
| **Welcome to CafeFlow** | A new cafe signs up | The first three setup steps and the dashboard link |
| **Subscription notices** | The trial or subscription is ending or has ended, new orders stop, a payment arrived, or the plan was cancelled | The same words the owner sees in CafeFlow, and a link to the subscription page. One email per notice. |

Email is optional. Without a Resend key:
- Development builds print each email, links included, to the server console, so you can try "Forgot password" locally.
- In production, no email is sent, and the invite popup shows the link to copy, as before.

A failed email never blocks signing up, inviting or resetting.

## Set up Resend (about 10 minutes)

1. **Create an account** at [resend.com](https://resend.com). The free plan covers 3,000 emails a month and 100 a day.
2. **Verify your domain:** Resend → **Domains** → **Add domain** (for example `cafeflow.in` or `mail.yourcafe.com`).
   - Add the DNS records it shows (SPF, DKIM and MX for the return path) at your domain registrar.
   - Wait until the domain shows **Verified**. This is usually a few minutes; DNS can take up to a day.
3. **Create an API key:** Resend → **API Keys** → **Create API key**, with permission **Sending access**, limited to your domain. Copy the key (`re_…`); Resend shows it only once.
4. **Add the settings to the server.** On Render, open `cafeflow-server` → **Environment**. Locally, put them in `server/.env`.

   | Variable | Example | Notes |
   |---|---|---|
   | `RESEND_API_KEY` | `re_123…` | Keep it secret. Never commit it. |
   | `EMAIL_FROM` | `CafeFlow <no-reply@cafeflow.in>` | The address must be on the domain you verified |
   | `EMAIL_REPLY_TO` | `support@cafeflow.in` | Optional: where replies go |
   | `PUBLIC_APP_URL` | `https://cafeflow-client.onrender.com` | The **frontend** address. Links in emails use it, so it must be the site staff sign in on. If empty, the first `CORS_ORIGIN` is used. |

5. **Save.** Render restarts the server, and the next reset or invite is emailed.

**Testing before your domain is verified:** set `EMAIL_FROM=CafeFlow <onboarding@resend.dev>`. Resend then delivers **only to the email address of your Resend account**, which is enough to try a reset on your own owner account.

## Try it

1. Open the sign-in page → **Forgot password?** → enter your email → **Send reset link**.
2. Open the email → **Choose a new password**. The page shows the masked email and the cafe.
3. Set a new password. You return to sign in with "Password changed".
4. Your other devices are signed out. A "Your password was changed" email arrives.
5. Open the same link again: it says the link doesn't work any more.

Every email appears in Resend → **Emails**, tagged `password_reset`, `password_changed`, `staff_invite`, `welcome` or `subscription`. If one didn't arrive, look there first: it shows "delivered", "bounced" or the reason it was refused.

## How it works and why it's safe

- **API:**
  - `POST /api/auth/forgot-password { email }` always answers `200` with the same message, whether or not the email has an account. It answers before looking anything up, so neither the reply nor its timing reveals who has an account.
  - `POST /api/auth/reset-password/verify { token }` returns the masked email, cafe and role for the reset page.
  - `POST /api/auth/reset-password { token, password }` sets the password.
  - Invalid, used or expired links get `400` with `error.code = RESET_LINK_INVALID`.
- **Tokens:** a reset token is 256 random bits. The database keeps only its SHA-256 hash (`User.resetTokenHash`, never returned by any endpoint), and the raw token exists only in the email. The reset page removes it from the address bar as soon as it opens.
- **One use, newest only:** a link works once, expires after 30 minutes, and a newer request replaces any older link. Two submissions of the same link at the same moment can't both succeed: the link is claimed atomically first.
- **After a reset:** every session of that account is signed out (the existing session revocation), and the change is written to the audit log (`auth.password.reset_requested`, `auth.password.reset`, with the IP).
- **Several cafes:** when one email signs in to several cafes, each cafe's account has its own password. The email lists a link per cafe, and each link resets only that account.
- **Who can reset:** only accounts that can sign in. Invited staff who haven't accepted yet, and suspended accounts, get no email; invited staff should ask for **Resend invite** instead.
- **Rate limits:**
  - per email: 5 requests an hour
  - per network address: 30 every 15 minutes
  - per account: at most one email a minute
  - reset attempts: 30 every 15 minutes
- **Passwords:** 10–128 characters, not a password everyone tries first, stored with bcrypt as before.
- **Sending:** emails go through Resend's REST API (no extra npm package), with a 10-second timeout. If Resend is busy or unreachable, the server tries twice more with the same `Idempotency-Key`, so an email is never sent twice. A refusal (wrong key, unverified domain) is not repeated; the server log shows the reason. Each email has a plain-text version, and every user-supplied name is HTML-escaped.

## Code

| Where | What |
|---|---|
| `server/src/services/emailService.js` | Sends through Resend; development console fallback; `setEmailTransport` for tests |
| `server/src/services/emailTemplates.js` | All emails (HTML and text) |
| `server/src/services/passwordResetService.js` | Requesting, verifying and using reset links |
| `server/src/services/inviteEmailService.js` | Invitation emails (cafe staff and platform support) |
| `POST /api/admin/staff/:userId/invitation/resend` | New invite link for staff who haven't joined; the old link stops working |
| `client/src/features/auth/pages/ForgotPasswordPage.jsx`, `ResetPasswordPage.jsx` | The two new pages; "Forgot password?" is on the sign-in page |
| `server/tests/email.test.js` | `npm run test:email`: 11 tests, including a fake Resend server checking the exact request |

## Not included yet

- Changing your password while signed in (a "Change password" form in the profile). Today, staff use "Forgot password?", and owners can suspend or restore staff.
- Emailing guests (receipts and order updates still go by WhatsApp/SMS).
