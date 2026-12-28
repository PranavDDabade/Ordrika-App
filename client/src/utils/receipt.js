import { formatPaise } from './currency.js';
import { ORDER_TYPE_NAMES } from './orderDisplay.js';
import { printHtml } from './printHtml.js';

function escapeHtml(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
}

/**
 * Splits total GST taxPaise evenly into CGST and SGST (50/50),
 * deriving the half-rate percentage cleanly from taxRateBps or subtotalPaise.
 */
export function computeGstSplit({ taxPaise = 0, taxRateBps = 0, taxablePaise = 0 } = {}) {
  const tax = Math.max(0, Number(taxPaise || 0));
  const cgstPaise = Math.floor(tax / 2);
  const sgstPaise = tax - cgstPaise;

  let totalPct = Number(taxRateBps || 0) / 100;
  if (totalPct <= 0 && tax > 0 && taxablePaise > 0) {
    totalPct = (tax / taxablePaise) * 100;
  }
  const halfPct = totalPct / 2;
  const formatPct = (pct) => {
    if (!Number.isFinite(pct) || pct <= 0) return '0%';
    return `${Number(pct.toFixed(2))}%`;
  };

  return {
    cgstPaise,
    sgstPaise,
    cgstRateLabel: formatPct(halfPct),
    sgstRateLabel: formatPct(halfPct),
    totalRateLabel: formatPct(totalPct),
  };
}

function formatBillDate(dateInput) {
  const d = dateInput ? new Date(dateInput) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatBillTime(dateInput) {
  const d = dateInput ? new Date(dateInput) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

const PRINTED_TITLES = {
  taxInvoice: 'TAX INVOICE',
  receipt: 'PAYMENT RECEIPT',
  bill: 'BILL (NOT PAID YET)',
  cancelled: 'CANCELLED ORDER',
};
const SETTLED_STATUSES = ['Paid', 'Partially refunded', 'Refunded'];

/**
 * What a printed or shown document really is. Only an order the cafe issued a numbered invoice for
 * is a tax invoice; having a GSTIN is not enough.
 */
export function documentKind({ invoiceNumber, paymentStatus, status } = {}) {
  if (invoiceNumber) return 'taxInvoice';
  if (['cancelled', 'rejected'].includes(status)) return 'cancelled';
  return SETTLED_STATUSES.includes(paymentStatus) ? 'receipt' : 'bill';
}

const COUNTER_METHOD_LABELS = { cash: 'Cash', card: 'Card', upi: 'UPI' };
const GROUP_BILL_STATUS_LABELS = { paid: 'Paid', partial: 'Partly paid', unpaid: 'Pending' };

function resolvePaymentModeLabel(entity) {
  // Staff screens know what the customer really paid with
  const recorded = entity?.counterPayments?.find((entry) => entry.kind === 'payment');
  if (COUNTER_METHOD_LABELS[recorded?.method]) return COUNTER_METHOD_LABELS[recorded.method];
  if (entity?.upiPayment?.status === 'confirmed' || entity?.upi?.chosen) {
    return 'UPI';
  }
  if (entity?.paymentMethod === 'razorpay') {
    return 'Online';
  }
  return 'Cash / Counter';
}

function renderFormattedBillHtml({
  title,
  kind,
  cafeName,
  cafeAddress,
  cafePhone,
  cafeGstin,
  customerName,
  orderType,
  tableNumber,
  references,
  dateValue,
  items,
  subtotalPaise,
  discountPaise,
  taxPaise,
  taxRateBps,
  totalPaise,
  paymentMode,
  paymentStatus,
}) {
  const taxablePaise = Math.max(0, Number(subtotalPaise || 0) - Number(discountPaise || 0));
  const gst = computeGstSplit({ taxPaise, taxRateBps, taxablePaise });
  const headingLabel = PRINTED_TITLES[kind];

  const rowsHtml = (items || [])
    .map((item) => {
      const qty = Math.max(1, Number(item.quantity || 1));
      const unitPaise = Number.isInteger(item.unitPricePaise)
        ? item.unitPricePaise
        : Math.round((item.lineTotalPaise || 0) / qty);
      const addOns = (item.selectedAddOns || []).map((a) => a.label).filter(Boolean).join(', ');
      return `<tr>
        <td class="col-item">
          <div class="item-name">${escapeHtml(String(item.name || '').toUpperCase())}</div>
          ${addOns ? `<div class="item-addon">+ ${escapeHtml(addOns)}</div>` : ''}
        </td>
        <td class="col-price">${escapeHtml(formatPaise(unitPaise))}</td>
        <td class="col-qty">${qty}</td>
        <td class="col-total">${escapeHtml(formatPaise(item.lineTotalPaise))}</td>
      </tr>`;
    })
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px 12px;
      background: #f4f5f4;
      font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #181c1a;
    }
    .receipt {
      max-width: 420px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #dfe3e0;
      border-radius: 6px;
      padding: 22px 20px;
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.05);
    }
    .header {
      text-align: center;
      margin-bottom: 10px;
    }
    .cafe-name {
      margin: 0 0 4px;
      font-size: 17px;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }
    .cafe-meta {
      margin: 2px 0;
      font-size: 13px;
      line-height: 1.4;
      color: #2c332f;
    }
    .gstin-line {
      margin: 4px 0 0;
      font-size: 12.5px;
      font-weight: 700;
      letter-spacing: 0.03em;
      color: #181c1a;
    }
    .divider {
      border: 0;
      border-top: 1.5px dashed #9aa39e;
      margin: 10px 0;
    }
    .section-banner {
      display: flex;
      align-items: center;
      gap: 10px;
      margin: 12px 0 10px;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.08em;
      color: #3e4742;
    }
    .section-banner::before,
    .section-banner::after {
      content: "";
      flex: 1;
      border-top: 1.5px dashed #9aa39e;
    }
    .meta-grid {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      font-size: 12.5px;
      line-height: 1.6;
      margin-bottom: 4px;
    }
    .meta-right {
      text-align: right;
      overflow-wrap: anywhere;
    }
    table.items {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }
    table.items thead th {
      text-align: left;
      font-weight: 600;
      padding: 6px 2px 8px;
      border-bottom: 1.5px dashed #9aa39e;
      color: #181c1a;
    }
    table.items thead th.col-price,
    table.items thead th.col-total,
    table.items tbody td.col-price,
    table.items tbody td.col-total {
      text-align: right;
      white-space: nowrap;
    }
    table.items thead th.col-qty,
    table.items tbody td.col-qty {
      text-align: center;
      white-space: nowrap;
      width: 44px;
    }
    table.items tbody td {
      padding: 7px 2px;
      vertical-align: top;
      line-height: 1.35;
    }
    .item-name {
      font-weight: 500;
      letter-spacing: 0.01em;
    }
    .item-addon {
      font-size: 11px;
      color: #5d6661;
      margin-top: 2px;
    }
    .totals-wrap {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 5px;
      font-size: 13px;
      padding: 4px 0;
    }
    .total-row {
      display: flex;
      justify-content: space-between;
      width: 230px;
      max-width: 100%;
      gap: 12px;
    }
    .total-row.discount {
      color: #15803d;
    }
    .sub-divider {
      width: 230px;
      max-width: 100%;
      border: 0;
      border-top: 1.5px dashed #9aa39e;
      margin: 6px 0;
      margin-left: auto;
    }
    .grand-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      width: 100%;
      font-size: 14px;
      padding-top: 2px;
    }
    .grand-total {
      font-weight: 700;
      font-size: 15px;
    }
    .footer {
      text-align: center;
      margin-top: 6px;
      color: #5d6661;
      font-size: 12.5px;
      line-height: 1.6;
    }
    .footer-tagline {
      font-weight: 600;
      letter-spacing: 0.03em;
    }
    @media print {
      body { background: #ffffff; padding: 0; }
      .receipt { border: 0; box-shadow: none; padding: 8px 4px; max-width: 100%; }
    }
  </style>
</head>
<body>
  <div class="receipt">
    <div class="header">
      <h1 class="cafe-name">${escapeHtml(cafeName || 'CafeFlow')}</h1>
      ${cafeAddress ? `<p class="cafe-meta">${escapeHtml(cafeAddress)}</p>` : ''}
      ${cafePhone ? `<p class="cafe-meta">Ph: ${escapeHtml(cafePhone)}</p>` : ''}
      ${cafeGstin ? `<p class="gstin-line">GSTIN: ${escapeHtml(cafeGstin)}</p>` : ''}
    </div>

    <div class="section-banner">${headingLabel}</div>

    <div class="meta-grid">
      <div>
        <div>Name: ${escapeHtml(customerName || 'Guest')}</div>
        <div>${
          ORDER_TYPE_NAMES[orderType]
            ? `Order: ${escapeHtml(ORDER_TYPE_NAMES[orderType])}`
            : `Table: #${escapeHtml(tableNumber || '-')}`
        }</div>
      </div>
      <div class="meta-right">
        ${references.map(([label, value]) => `<div>${label}: ${escapeHtml(value)}</div>`).join('\n        ')}
        <div>Date: ${escapeHtml(formatBillDate(dateValue))}</div>
      </div>
    </div>

    <hr class="divider">

    <table class="items">
      <thead>
        <tr>
          <th class="col-item">Item</th>
          <th class="col-price">Price</th>
          <th class="col-qty">Qty</th>
          <th class="col-total">Total</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>

    <hr class="divider">

    <div class="totals-wrap">
      <div class="total-row">
        <span>Sub-Total:</span>
        <span>${escapeHtml(formatPaise(subtotalPaise))}</span>
      </div>
      ${
        Number(discountPaise || 0) > 0
          ? `<div class="total-row discount">
              <span>Discount:</span>
              <span>-${escapeHtml(formatPaise(discountPaise))}</span>
            </div>`
          : ''
      }
      <div class="total-row">
        <span>CGST (${escapeHtml(gst.cgstRateLabel)}):</span>
        <span>${escapeHtml(formatPaise(gst.cgstPaise))}</span>
      </div>
      <div class="total-row">
        <span>SGST (${escapeHtml(gst.sgstRateLabel)}):</span>
        <span>${escapeHtml(formatPaise(gst.sgstPaise))}</span>
      </div>
    </div>

    <hr class="sub-divider">

    <div class="grand-row">
      <span>Mode: ${escapeHtml(paymentMode)}${paymentStatus ? ` (${escapeHtml(paymentStatus)})` : ''}</span>
      <span class="grand-total">Total: ${escapeHtml(formatPaise(totalPaise))}</span>
    </div>

    <hr class="divider">

    <div class="footer">
      <div class="footer-tagline">**SAVE PAPER SAVE NATURE !!</div>
      <div>Time: ${escapeHtml(formatBillTime(dateValue))}</div>
    </div>

    <hr class="divider">
  </div>
</body>
</html>`;
}

export function buildReceiptHtml(order, cafe = null) {
  const cafeName = order?.cafeName || cafe?.name || 'CafeFlow';
  const cafeAddress = order?.cafeAddress || cafe?.address || cafe?.location || '';
  const cafePhone = order?.cafePhone || cafe?.phone || '';
  const cafeGstin = order?.cafeGstin || cafe?.gstin || '';
  const taxRateBps = Number.isInteger(order?.taxRateBps)
    ? order.taxRateBps
    : Number.isInteger(cafe?.orderingPreferences?.taxRateBps)
      ? cafe.orderingPreferences.taxRateBps
      : Number.isInteger(cafe?.taxRateBps)
        ? cafe.taxRateBps
        : 0;
  const discountPaise =
    Number(order?.discountPaise || 0) + Number(order?.loyaltyDiscountPaise || 0);

  return renderFormattedBillHtml({
    title: `Bill #${order.orderNumber} – ${cafeName}`,
    kind: documentKind(order),
    cafeName,
    cafeAddress,
    cafePhone,
    cafeGstin,
    customerName: order?.customerName || order?.customerDetails?.name || 'Guest',
    orderType: order?.orderType,
    tableNumber: order?.tableNumber || '-',
    references: [
      ...(order.invoiceNumber ? [['Invoice No', order.invoiceNumber]] : []),
      ['Order No', order.orderNumber],
    ],
    // An invoice carries the date it was issued
    dateValue: order?.invoicedAt || order?.createdAt || new Date(),
    items: order?.items || [],
    subtotalPaise: order?.subtotalPaise || 0,
    discountPaise,
    taxPaise: order?.taxPaise || 0,
    taxRateBps,
    totalPaise: order?.totalPaise || 0,
    paymentMode: resolvePaymentModeLabel(order),
    paymentStatus: order?.paymentStatus || '',
  });
}

/** One line per dish across a group's orders; different prices or add-ons stay apart. */
export function combineBillItems(orders = []) {
  const lines = new Map();
  for (const item of orders.flatMap((order) => order.items || [])) {
    const addOns = (item.selectedAddOns || []).map((a) => a.label);
    const key = JSON.stringify([item.name, item.unitPricePaise, [...addOns].sort()]);
    const line = lines.get(key);
    if (line) {
      line.quantity += item.quantity;
      line.lineTotalPaise += item.lineTotalPaise;
    } else {
      lines.set(key, { ...item, selectedAddOns: item.selectedAddOns || [], key });
    }
  }
  return [...lines.values()];
}

export function buildTableBillHtml(bill, cafe = null) {
  const cafeName = bill?.cafeName || cafe?.name || 'CafeFlow';
  const cafeAddress = bill?.cafeAddress || cafe?.address || cafe?.location || '';
  const cafePhone = bill?.cafePhone || cafe?.phone || '';
  const cafeGstin = bill?.cafeGstin || cafe?.gstin || '';
  const taxRateBps = Number.isInteger(bill?.taxRateBps)
    ? bill.taxRateBps
    : Number.isInteger(cafe?.orderingPreferences?.taxRateBps)
      ? cafe.orderingPreferences.taxRateBps
      : Number.isInteger(cafe?.taxRateBps)
        ? cafe.taxRateBps
        : 0;
  const orders = bill?.orders || [];
  const allItems = bill?.items || orders.flatMap((o) => o.items || []);
  // A combined bill only sums up its orders. Each order keeps its own invoice, so no sale is
  // invoiced twice.
  const invoiceNumbers = orders.map((o) => o.invoiceNumber).filter(Boolean);
  const paymentStatus =
    bill?.paymentStatusLabel || (bill?.upiPayment?.status === 'confirmed' ? 'Paid' : 'Pending');
  const latestOrder = orders[orders.length - 1];
  const customerName =
    orders.find((o) => o.customerName && o.customerName !== 'Guest')?.customerName || 'Guest';

  return renderFormattedBillHtml({
    title: `Table #${bill?.tableNumber || ''} Bill – ${cafeName}`,
    kind: documentKind({ paymentStatus }),
    cafeName,
    cafeAddress,
    cafePhone,
    cafeGstin,
    customerName,
    tableNumber: bill?.tableNumber || '-',
    references: [
      [orders.length === 1 ? 'Order No' : 'Orders', orders.map((o) => o.orderNumber).join(', ') || '-'],
      ...(invoiceNumbers.length > 0 ? [['Tax invoices', invoiceNumbers.join(', ')]] : []),
    ],
    dateValue: latestOrder?.createdAt || new Date(),
    items: allItems,
    subtotalPaise: bill?.subtotalPaise || 0,
    discountPaise: bill?.discountPaise || 0,
    taxPaise: bill?.taxPaise || 0,
    taxRateBps,
    totalPaise: bill?.totalPaise || 0,
    paymentMode: bill?.paymentMode || (bill?.upiPayment?.status === 'confirmed' ? 'UPI' : 'Pay at Counter'),
    paymentStatus,
  });
}

/** The combined bill staff print for one group: its dishes added up, and how it was paid. */
export function buildGroupBillHtml(bill) {
  const methods = (bill.paidWith || []).map(
    (method) => (method === 'online' ? 'Online' : COUNTER_METHOD_LABELS[method] || 'Counter')
  );
  return buildTableBillHtml({
    ...bill,
    items: combineBillItems(bill.orders),
    paymentMode: [...new Set(methods)].join(' + ') || 'Pay at Counter',
    paymentStatusLabel: GROUP_BILL_STATUS_LABELS[bill.paymentStatus] || '',
  });
}

export function printGroupBill(bill) {
  printHtml(buildGroupBillHtml(bill));
}

function triggerHtmlDownload(html, filename) {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadReceipt(order, cafe = null) {
  triggerHtmlDownload(buildReceiptHtml(order, cafe), `bill-order-${order.orderNumber}.html`);
}

/**
 * Staff print bills for single takeaway and counter orders. A table order can be one part of a
 * shared bill, so it has none of its own unless the cafe issued a tax invoice for it.
 */
export const canPrintOrderBill = (order) =>
  Boolean(order?.invoiceNumber) ||
  Boolean(
    ORDER_TYPE_NAMES[order?.orderType] &&
      !['cancelled', 'rejected'].includes(order.status) &&
      ['Paid', 'Pending'].includes(order.paymentStatus)
  );

export function printReceipt(order, cafe = null) {
  printHtml(buildReceiptHtml(order, cafe));
}

export function downloadTableBill(bill, cafe = null) {
  triggerHtmlDownload(
    buildTableBillHtml(bill, cafe),
    `bill-table-${bill?.tableNumber || 'summary'}.html`
  );
}

export function printTableBill(bill, cafe = null) {
  const html = buildTableBillHtml(bill, cafe);
  const win = window.open('', '_blank', 'width=480,height=720');
  if (!win) {
    window.print();
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  window.setTimeout(() => win.print(), 250);
}
