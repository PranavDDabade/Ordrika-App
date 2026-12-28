# Policies and GST Invoices: What You Still Have to Decide

CafeFlow has the screens and records. The legal texts are **drafts**, and the tax rules are choices that a lawyer and an accountant have to confirm. Nothing here is legal or tax advice.

## The four policies

`/legal/terms`, `/legal/privacy`, `/legal/refunds` and `/legal/billing`, linked from the website, sign-up and the plan checkout. Text: `client/src/features/legal/policyContent.js`. Open points are in [brackets] on the pages.

### For the lawyer

| Topic | Where | To decide or check |
|---|---|---|
| Who the contract is with | Terms 1 | Legal name, address, who may sign for a cafe |
| Payments by guests | Terms 4 | Who receives and settles online payments, and whether that needs a licence or agreement |
| Availability | Terms 6 | Promise a level or exclude it |
| **Liability** | Terms 7 | Not written at all yet |
| Ending, copies of data | Terms 8 | Period |
| Law, courts, disputes | Terms 9 | City; courts or arbitration |
| **Data protection** | Privacy, all | Digital Personal Data Protection Act, 2023 and its rules: consent text, contact person, children, transfers abroad, reporting leaks |
| Who handles data, how long | Privacy 6, 7 | Hosting country, email and message providers, periods |
| **Refund of subscriptions** | Refunds 4, 5 | Whether, how much, within how many days |
| Cancellation | Refunds 3 | Matches the app: use continues to the end of the paid period |
| Prices and GST on plans | Billing 2, 7 | Prices with or without GST, CafeFlow's own invoice to cafes, notice of price changes |
| Guest notice | shown while ordering | The cafe's own notice to guests |

### How agreement is recorded

The owner ticks a box; it is never ticked for them. `policy_acceptances` stores the account, the cafe, which document and version, the time, and whether it was at sign-up or after an update. No internet address or device is stored.

**After a real change** (also from draft to final): change the text, the two dates in `policyContent.js`, and the version in **both** `client/src/utils/policies.js` and `server/src/utils/policies.js`. Owners then see a request on their dashboard. It doesn't block the cafe.

## GST invoices

Off until the owner turns them on in **Admin → Settings**. That needs a GSTIN, an address, and a tick that the accountant agreed.

| Document | When | Number |
|---|---|---|
| Bill (not paid yet) | Before payment | Order number |
| Payment receipt | Paid, no tax invoice exists | Order number |
| Tax invoice | Invoices are on and the order is paid (or completed) | `INV/26-27/00001` |
| Credit note | A refund or cancellation after the tax invoice | `CN/26-27/00001` |

A bill for a whole group lists its orders and any invoice numbers. It is never a tax invoice itself, so nothing is invoiced twice.

Numbers run without gaps, per cafe, and start again on 1 April. An issued invoice keeps the cafe's name, address, GSTIN and rate of that day and is never changed. Orders from before the switch get none. The list for the accountant: **Admin → Reports → Export tax invoices**.

### For the accountant

What the app assumes, to confirm **before** turning it on:

1. One GST rate for the whole cafe, added to the price; CGST and SGST are each half of it.
2. No IGST, cess, HSN/SAC codes, service charge or prices that already contain tax.
3. No composition scheme: such cafes issue a bill of supply, so leave invoices off.
4. One invoice per order, not per table or group, without the guest's name or GSTIN. A business guest who needs their GSTIN on it needs a separate invoice.
5. The moment: on payment or on completion.
6. A refund lowers the tax by its share of the bill, through a credit note.
7. The number format, and that it starts at 1. If the cafe already has another series this year, clear that first.
8. No e-invoicing (IRN, QR code) and no transfer to the GST portal.
9. How long to keep the records.
