import { formatPaise } from './currency.js';

function escapeHtml(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
}

export function buildReceiptHtml(order) {
  const rows = (order.items || [])
    .map((item) => {
      const addOns = (item.selectedAddOns || []).map((a) => a.label).join(', ');
      return `<tr><td>${item.quantity} × ${escapeHtml(item.name)}${
        addOns ? `<br><small>+ ${escapeHtml(addOns)}</small>` : ''
      }</td><td>${escapeHtml(formatPaise(item.lineTotalPaise))}</td></tr>`;
    })
    .join('');
  const method = order.paymentMethod === 'razorpay' ? 'Paid online' : 'Pay at counter';
  const title = `Order #${order.orderNumber} – ${order.cafeName}`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:420px;margin:24px auto;padding:0 16px;color:#242a27}
table{width:100%;border-collapse:collapse;margin:16px 0}td{padding:8px 0;border-bottom:1px solid #e5e8e2;vertical-align:top}
td:last-child{text-align:right;white-space:nowrap}small,.muted{color:#66716b}.total td{font-weight:700;border:0}</style></head><body>
<h1>${escapeHtml(order.cafeName)}</h1>
<p class="muted">Order #${order.orderNumber} · Table ${escapeHtml(order.tableNumber)}<br>
${escapeHtml(new Date(order.createdAt).toLocaleString())}</p>
<table>${rows}<tr><td>Subtotal</td><td>${escapeHtml(formatPaise(order.subtotalPaise))}</td></tr>
<tr><td>Tax</td><td>${escapeHtml(formatPaise(order.taxPaise))}</td></tr>
<tr class="total"><td>Total</td><td>${escapeHtml(formatPaise(order.totalPaise))}</td></tr></table>
<p>${method} · ${escapeHtml(order.paymentStatus)}</p>
<p class="muted">Order summary. Ask the cafe if you need a tax invoice.</p></body></html>`;
}

export function downloadReceipt(order) {
  const url = URL.createObjectURL(new Blob([buildReceiptHtml(order)], { type: 'text/html' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `order-${order.orderNumber}.html`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
