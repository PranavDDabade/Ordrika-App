# CafeFlow Release Test Report

**Date:** 28 December 2026 · **Version:** `a039572` (branch `production`)

**Verdict before the fixes: not ready to sell yet.** (See "After the fixes" at the end.) Ordering, billing and security are strong. Four blockers and three serious problems must be fixed first.

Heavy tests ran on a throwaway local copy with demo data. The live site was only read, never changed.

## Blockers

| # | Problem | How it was seen | Fix |
|---|---|---|---|
| B1 | **The live site is on free hosting.** The server sleeps and needs 24 seconds or more to wake. The database expires on **27 January 2027** and has no backups. | Server log and Render's database details | Paid plan, daily backup, one practised restore |
| B2 | **Everything locks the second a trial or plan ends**, even with food cooking. The kitchen, waiter and owner screens all refuse, so open orders can't be cooked or billed. | Ended a subscription while a cafe was working: every staff screen answered 402 | Let open orders be finished and paid; add a few days of grace |
| B3 | **A cafe may have no way to continue after its 7-day trial.** Paying needs Razorpay keys, and extending a trial needs a platform administrator, who has not been created yet. | Setup guide and earlier setup; the live keys were not looked at | Set up Razorpay, create the administrator |
| B4 | **No terms, privacy or refund page for cafes who sign up.** Guest checkout says "you agree to the cafe's terms", but there are none to read. | Signup, home page and checkout | Write them (with a lawyer), link them, record agreement at signup |

## Serious

| # | Problem | How to repeat | Fix |
|---|---|---|---|
| H1 | **A finished order can't be refunded or corrected.** Once a bill is paid and the table cleared, a wrong payment or a complaint can't be recorded, so reports stay wrong. | Owner cancels or refunds a completed order: 409 | Owner-only refund with a reason, shown in reports |
| H2 | **Kitchen tickets are unreadable on a tablet held sideways (1024 px).** The order number is cut to "#104" and the text is squashed. At 768 and 1366 px it is fine. | Open the kitchen screen 1024 px wide | Fix the ticket header |
| H3 | **"TAX INVOICE" is shown for every single order the moment it is placed**, before payment, using the order number. The combined table bill is also a tax invoice. | Cafe with a GSTIN: place an order, open tracking | Ask an accountant about GST numbering; probably one invoice per paid bill |

## Medium

| # | Problem | Fix |
|---|---|---|
| M1 | An owner can sign up with the password `12345678`. | Refuse common passwords |
| M2 | A very large dish price or coupon value causes a server error instead of a clear message. | Check the highest allowed value |
| M3 | The guest and staff app can be shown inside another website's page, which can trick staff into clicking. | Add security headers to the app |
| M4 | Password reset and staff invitation emails need an email account (Resend), which had not been set up. | Set it up and test one real email |

## Minor

- Sign-in answers faster for unknown emails (4–19 ms, against 114–300 ms), so someone could find out which emails have accounts.
- Some words stay English in Hindi: "Bill 8", "1 in group", "Group / Split".
- The kitchen board loads the oldest 100 open orders and doesn't say that more are waiting.
- Order numbers that are too large, and hidden "null" characters in notes, names or searches, cause a server error. Nothing is damaged.
- A very long word in a dish note runs out of the kitchen ticket.
- At 1024 px wide, "Across today's eligible orders" runs out of its card on the owner's overview.
- On a phone, four large number cards push the orders off the first screen of Live orders.
- The "Invalid QR code" page doesn't tell the guest to ask the staff.

## What passed

| Area | Result |
|---|---|
| Automated tests | 268 server and 46 shared tests, all passed |
| Packages | No known security holes; no secrets in the project |
| Permissions | 521 checks over 149 API addresses: no login, wrong role, forged sign-in, another cafe's data. All refused correctly |
| Tampered orders | Changed prices, totals and "paid" flags are ignored; 15 invalid orders refused |
| Junk input | 236 of 247 passed; the 11 failures are M2 and the server errors listed under Minor |
| Money | Discount, 5% tax, bills and reports correct to the paisa |
| Same moment | 16 guests for the last 4 portions: 4 orders. One order sent 10 times: 1 order. "Paid" tapped 5 times: 1 payment. Refund tapped 4 times: 1 refund. Kitchen accepts while the guest cancels: always one winner |
| Groups | Another group can't see the orders, bill or tracking |
| Load | 188 orders in 9 seconds from 24 guests with 20 live screens: none lost, all reached the kitchen (typically 0.8 s, at most 2 s). 52 more were refused by the limit of 15 open orders per table |
| Lost connection | "Check and send again" works; no duplicate |
| Screens | 12 owner screens on laptop and phone, 5 platform screens, kitchen, and the guest journey from menu to bill |

## Not tested

These need real devices, accounts or people:

- Real card and UPI payments through Razorpay, and real refunds
- Real WhatsApp, SMS and email messages
- Real iPhone and Android phones, and a real ticket printer
- Load on the live server (the speeds above are from this computer)
- Restoring a backup of the live database
- A reading of the Hindi and Marathi texts by a native speaker
- A full day in a real cafe

## Suggested order

1. Fix B2, H1, H2, M1, M2, M3 and the minor items.
2. Settle H3 with an accountant and B4 with a lawyer.
3. Paid hosting, backups, Razorpay, email and the administrator (B1, B3, M4).
4. Rehearsal, then two weeks in one friendly cafe.
5. Sell to more cafes.

## After the fixes (28 December 2026, branch `qa-fixes`)

The sections above describe version `a039572`, before the fixes. This is where each point stands now. Everything was checked on this computer, not on the live site.

| # | Now |
|---|---|
| B1 | Backup, restore, encryption and two health addresses are ready and rehearsed on test data. **Open:** paid hosting, daily backups of the live database, one practised restore |
| B2 | Fixed. 3 days of grace (`SUBSCRIPTION_GRACE_DAYS`), then no new orders, but open ones can be finished and billed |
| B3 | Code and refusals tested with a stand-in for Razorpay. **Open:** Razorpay keys, one real payment, creating the platform administrator |
| B4 | Four draft policy pages; acceptance is recorded at signup. **Open:** a lawyer, see [LEGAL_AND_TAX.md](LEGAL_AND_TAX.md) |
| H1 | Fixed. The owner can refund a finished order, fully or partly, with a reason. **Open:** one real Razorpay refund |
| H2 | Fixed. No sideways overflow at 320 to 1920 px |
| H3 | Built and off by default. One numbered invoice per paid order, credit notes for refunds. **Open:** an accountant |
| M1, M2, M3 | Fixed |
| M4 | Sending, repeat attempts and texts tested. **Open:** a Resend account and one real email |
| Minor | All eight fixed |

| Check | Result |
|---|---|
| Automated tests | 299 server and 56 shared tests, all passed |
| Permissions | 530 of 530 |
| Junk input | 247 of 247 |
| Money | All 28 checks passed, over several runs. The refund check now uses the new refund |
| Load | 189 orders in 8 seconds; all reached the kitchen |
| Database update | Tried on a copy with 252 orders; every order and total stayed the same |

Screen widths were measured in a real browser by hand. There is no automatic test for them, because that needs a new package.
