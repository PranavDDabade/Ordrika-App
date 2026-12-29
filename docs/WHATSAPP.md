# WhatsApp messages

> **Coming soon.** WhatsApp is switched off for every cafe: owners see "Coming soon", guests are not offered it and nothing is sent. To switch it on, set `WHATSAPP_MESSAGES=on` on the server (`server/.env`, and `render.yaml` for the live site) and restart it. Everything below describes how it works once it is on.

Each cafe connects **its own WhatsApp Business number**. Guests see the cafe's number and name, and Meta (the company behind WhatsApp) bills the cafe directly. Ordrika pays nothing and needs no Meta account of its own.

| Message | When |
|---|---|
| Order received | A guest left their number at checkout and chose WhatsApp |
| Order ready | The kitchen marks the order ready |
| Order could not be prepared, or was cancelled | With the reason for a refused order, if the cafe gave one |
| Loyalty code | A guest wants to use their points |

## What the cafe owner does
The owner needs a phone number that is not used in WhatsApp and can receive an SMS or a call. A new SIM is easiest.

1. Create a business portfolio for the cafe at [business.facebook.com](https://business.facebook.com).
2. Sign in at [developers.facebook.com](https://developers.facebook.com), create an app in that portfolio and add **WhatsApp**. Meta gives a **test number** to try things with first.
3. Under **WhatsApp → API setup**, add the phone number, use the cafe's name as display name and confirm the code.
4. In **Business settings → System users**, add a system user with full control of the app and the WhatsApp account. Choose **Generate token** with `business_management`, `whatsapp_business_management` and `whatsapp_business_messaging`, and the longest lifetime offered. If it has an end date, note it: messages stop on that day.
5. Add a payment method in Meta's **Billing hub**, with **INR** as the currency.
6. In Ordrika, open **Settings → Notifications**, fill in the WhatsApp Business Account ID, the phone number ID and the token under **Your WhatsApp number**, and press **Connect WhatsApp**. Never send the token in a chat or an email.
7. Turn on **WhatsApp updates**.

Ordrika then submits the five message texts to WhatsApp. **Check again** shows whether they are approved. Guests are offered WhatsApp at checkout once the four order messages are approved.

A new Meta account may message 250 different people in 24 hours. Verifying the business is one way to raise this to 2,000.

## When messages don't arrive
Orders are never affected. Settings → Notifications shows an expired token, or a text that WhatsApp stopped. The server log says `[notify] whatsapp message failed` with WhatsApp's reason. If neither shows anything, WhatsApp accepted the message but may not have delivered it: look in the cafe's WhatsApp Manager. Ordrika does not receive delivery reports.

## For developers
- Texts: `server/src/services/whatsappService.js`. WhatsApp approves each text, so a changed text needs a new template name.
- Connection: `server/src/services/whatsappConnectionService.js`, table `whatsapp_connections`. The token is encrypted with `TOKEN_ENCRYPTION_KEY` and bound to the cafe. If that key is lost or changed, every cafe has to connect again.
- SMS goes through Twilio (`TWILIO_*`). Cafes without their own number also use Twilio for WhatsApp when it is set up, as plain text, which is only good for testing.
