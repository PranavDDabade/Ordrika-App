import { printHtml } from '../../../utils/printHtml.js';
import { describeOrderPlace } from '../../../utils/orderDisplay.js';

/**
 * Prints a kitchen order ticket (KOT) sized for 80 mm thermal printers.
 * Tip: Chrome started with --kiosk-printing prints straight to the default printer
 * without a dialog, which suits a kitchen tablet with auto-print on.
 */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildKitchenTicketHtml(order, { cafeName = '', reprint = false } = {}) {
  const when = order.createdAt || order.receivedAt;
  const time = when
    ? new Date(when).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
    : '';
  const items = (order.items || [])
    .map((item) => {
      const addOns = item.selectedAddOns?.length
        ? `<div class="sub">+ ${escapeHtml(item.selectedAddOns.map((a) => a.label).join(', '))}</div>`
        : '';
      const note = item.specialInstructions ? `<div class="note">** ${escapeHtml(item.specialInstructions)}</div>` : '';
      return `<tr><td class="qty">${escapeHtml(item.quantity)}</td><td>${escapeHtml(item.name)}${addOns}${note}</td></tr>`;
    })
    .join('');
  const totalQty = (order.items || []).reduce((n, i) => n + (Number(i.quantity) || 0), 0);
  const isAllergy = order.noteTag === 'ALLERGY';
  const orderNote =
    order.noteText || isAllergy
      ? `<div class="box${isAllergy ? ' allergy' : ''}">${isAllergy ? '!! ALLERGY' : 'WHOLE ORDER'}: ${escapeHtml(order.noteText)}</div>`
      : '';
  const pay =
    order.paymentMethod === 'razorpay' ? 'PAID ONLINE' : order.paymentStatus === 'Paid' ? 'PAID' : 'PAY AT COUNTER';
  const place = order.place || describeOrderPlace(order);

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>KOT #${escapeHtml(order.orderNumber)}</title>
<style>
  @page { size: 80mm auto; margin: 3mm; }
  * { box-sizing: border-box; }
  body { margin: 0; width: 74mm; font-family: "Courier New", ui-monospace, monospace; font-size: 13px; color: #000; }
  .c { text-align: center; }
  .cafe { font-size: 13px; font-weight: 700; text-transform: uppercase; }
  .kot { font-size: 12px; letter-spacing: 2px; margin-top: 2px; }
  .big { font-size: 26px; font-weight: 800; margin: 4px 0 0; }
  .table { font-size: 18px; font-weight: 800; }
  .name { font-size: 15px; font-weight: 700; overflow-wrap: anywhere; }
  .meta { display: flex; justify-content: space-between; font-size: 11px; margin-top: 4px; }
  hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
  table { width: 100%; border-collapse: collapse; }
  td { vertical-align: top; padding: 3px 0; font-size: 15px; font-weight: 700; }
  td.qty { width: 9mm; font-size: 16px; }
  .sub { font-size: 12px; font-weight: 400; }
  .note { font-size: 15px; font-weight: 700; overflow-wrap: anywhere; }
  .box { border: 1px solid #000; padding: 4px; margin-bottom: 6px; font-size: 15px; font-weight: 700; overflow-wrap: anywhere; }
  .allergy { border-width: 3px; font-size: 17px; }
  .foot { font-size: 11px; margin-top: 6px; display: flex; justify-content: space-between; }
</style></head><body>
  <div class="c">
    ${cafeName ? `<div class="cafe">${escapeHtml(cafeName)}</div>` : ''}
    <div class="kot">KITCHEN ORDER${reprint ? ' · REPRINT' : ''}</div>
    <div class="big">#${escapeHtml(order.orderNumber)}</div>
    <div class="table">${escapeHtml(place.toUpperCase())}</div>
    ${order.customerName ? `<div class="name">${escapeHtml(order.customerName)}</div>` : ''}
  </div>
  <div class="meta"><span>${escapeHtml(time)}</span><span>${escapeHtml(pay)}</span></div>
  <hr>
  ${orderNote}
  <table>${items}</table>
  <hr>
  <div class="foot"><span>Items: ${totalQty}</span><span>Printed ${escapeHtml(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</span></div>
</body></html>`;
}

export function printKitchenTicket(order, options = {}) {
  printHtml(buildKitchenTicketHtml(order, options));
}
