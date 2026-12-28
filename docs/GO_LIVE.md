# Going Live

How to put CafeFlow online for a real cafe, keep it safe, and undo a mistake. The live setup is described in [`render.yaml`](../render.yaml): a server, the guest and staff app, and a **PostgreSQL** database, all in Singapore.

The old site (`cafeflow-server` and `cafeflow-client`, with MongoDB) is separate. It keeps running until you delete it, and nothing here changes it. **Don't merge into `main` while the old site is running:** it publishes `main` automatically, and the new version can't start without PostgreSQL.

## Before you start
- [ ] **Address of the app.** Table QR codes contain it, so settle it before printing. With your own domain (e.g. `app.yourcafe.com`) you can change hosting later without new QR codes.
- [ ] **Plan.** The setup starts on Render's free plans. They are for testing only: the server sleeps, and the database expires after 30 days and has no backups. [Switch to paid plans](#switch-to-paid-plans) before real guests order.
- [ ] **Old data.** The new database starts empty. Copying a cafe over from MongoDB is separate work.
- [ ] **Development database.** Yours needs the newest updates too: `npm --prefix server run prisma:deploy`.

## 1. Publish the code
The live site follows the `production` branch, not `main`. A push goes live only after all tests pass on GitHub.

## 2. Create the services
1. On Render choose **New → Blueprint**, pick this repository and the branch `production`.
2. Check the list before you confirm: `cafeflow-api`, `cafeflow-app`, `cafeflow-pg`, all new. If it wants to change an existing service, stop.
3. Fill in the secrets yourself. Don't send them in a chat or save them in a file of this project.

| Setting | What to enter |
|---|---|
| `CORS_ORIGIN` | Address of the app, e.g. `https://app.yourcafe.com`. No path, no `/` at the end. Several: separate with a comma |
| `PUBLIC_APP_URL` | The same address; used for links in emails |
| `TOKEN_ENCRYPTION_KEY` | 64 characters from the command below. **Keep a copy in a password manager:** without it, printed QR codes can't be shown again |
| `RAZORPAY_*` | Your keys, or leave empty: cash, card and the cafe's own UPI still work. Subscriptions need them ([details](SUBSCRIPTIONS.md#razorpay-setup)) |
| `RESEND_API_KEY`, `EMAIL_FROM` | For password resets and staff invitations ([EMAIL.md](EMAIL.md)) |
| `TWILIO_*` | Optional: WhatsApp and SMS |

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

If Render gives the app a different address than you entered, correct `CORS_ORIGIN` and `PUBLIC_APP_URL`. The server refuses to start with a missing, `http://` or `localhost` address; its log says which setting is wrong.

## 3. First administrator and cafe
1. Create the administrator with your own email. The command asks for the password without showing it.

   **Free plan** (it has no Shell), from your computer: in Render open `cafeflow-pg`, allow your own internet address, and copy the **external** address of the database. Then run these in PowerShell, one after the other, and paste the address when asked:
   ```powershell
   $env:DATABASE_URL = Read-Host "External database address"
   ```
   ```powershell
   npm --prefix server run create-super-admin -- you@example.com "Your Name"
   ```
   ```powershell
   Remove-Item Env:DATABASE_URL
   ```
   Don't skip the last one: other commands in that window would use the live database. Afterwards remove your address from `cafeflow-pg` again.

   **Paid plan:** open `cafeflow-api` → **Shell** and run `npm run create-super-admin -- you@example.com "Your Name"`.
2. Sign the cafe up in the app. Check the time zone (**Asia/Kolkata**): days, reports and opening hours follow it.
3. A trial lasts 7 days. For a longer pilot, extend it in **Platform → Subscriptions** first.

Never run `npm run seed` for the live site. It adds demo staff with a public password, and refuses to.

## 4. Check before the first guest
- [ ] `https://<server>/api/health` shows `"dbState":"connected"`.
- [ ] Scan a QR code on mobile data, order, and see it in the kitchen within seconds, without refreshing.
- [ ] The ticket prints; the waiter serves; both groups at one table get their own bill and pay.
- [ ] A takeaway order is paid and handed over; the day's report matches.
- [ ] A dish photo you uploaded shows on the guest's phone.
- [ ] A password reset email arrives and its link opens the app.
- [ ] Several phones on the cafe's Wi-Fi can order at the same time.
- [ ] A backup works, and a restore into a new database (below).
- [ ] Then print the QR codes.

## Switch to paid plans
Do this before the first real guest, and within 30 days: after that the free database can't be used, and 14 days later Render deletes it with all its data.

1. Check today's prices on [render.com/pricing](https://render.com/pricing) and add a card in Render.
2. In `render.yaml` change the database:
   ```yaml
       plan: 0.1c-256mb
       # Without this line Render may choose 15 GB. It can grow later, but never shrink.
       diskSizeGB: 1
   ```
   and the server:
   ```yaml
       plan: 0.5c-512mb
       preDeployCommand: npx prisma migrate deploy
       startCommand: npm start
   ```
3. Push it to `production`, open the Blueprint `cafeflow-live` on Render, check the changes and the price, and approve them.
4. Delete the test orders, or start with a new cafe. Make a backup.

## Outage alert
Only on the paid plan. On the free plan these checks would keep the server awake and use up the free hours (750 a month for **all** your free services together); Render then suspends all of them, the old site too.

Let a free monitoring service open `https://<server>/api/health` every few minutes and alert the owner's phone. It answers with an error when the server or the database is down. In Render, turn on notifications for failed deploys.

## Daily backup
Render can bring back the last few days ([how long](https://render.com/docs/postgresql-backups)). Keep your own copies as well:

1. Install Docker Desktop on the backup computer and start it.
2. In Render open `cafeflow-pg` and allow only that computer's internet address. Applying `render.yaml` again closes the access; many home connections also change their address now and then.
3. Create `server/.env.backup` with the database's **external** address. Git ignores this file:
   ```text
   BACKUP_DATABASE_URL=postgresql://...
   ```
4. After closing time run:
   ```powershell
   npm --prefix server run backup
   ```

The command only reads the live database. It restores each copy into a temporary database and reports success only if that works. Copies are saved in `CafeFlow-backups` in your user folder; set `BACKUP_DIR` for another place. **They contain guests' names and phone numbers:** keep them on an encrypted disk and delete old ones, for example after 30 days. A guest deleted in the app is still in older copies.

## When something goes wrong
**A new version has a problem.** In Render open `cafeflow-api` → **Deploys**, choose the last good one and **Rollback**; do the same for `cafeflow-app`. Database updates are not undone, so ask before going back past one. New versions then wait until you turn automatic deploys on again.

**Data was lost or damaged.** Restore into a *new* database; never overwrite the live one.
1. Stop taking orders and note the time.
2. In Render: `cafeflow-pg` → **Recovery** → restore to just before the problem. Or create a new, empty database, put its address in `server/.env.backup` as `RESTORE_DATABASE_URL`, and run:
   ```powershell
   npm --prefix server run backup -- --restore "C:\path\to\cafeflow_....dump"
   ```
3. Check the restored orders. Then point `DATABASE_URL` of `cafeflow-api` to the new database.
4. Enter orders made after that moment from the paper copies, and repeat any guest deletions made since.

**No connection in the cafe.** See [When the Connection Drops](HOW_TO_RUN.md#when-the-connection-drops).

## Switching off the old site
When the new one has worked for a while, delete `cafeflow-server` and `cafeflow-client` on Render. Only then can the new version go to `main`.
