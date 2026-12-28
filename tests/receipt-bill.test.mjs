import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildGroupBillHtml,
  buildReceiptHtml,
  buildTableBillHtml,
  canPrintOrderBill,
  combineBillItems,
  computeGstSplit,
  documentKind,
} from '../client/src/utils/receipt.js';

test('computeGstSplit divides GST evenly into CGST and SGST without losing a paisa', () => {
  const even = computeGstSplit({ taxPaise: 7360, taxRateBps: 500, taxablePaise: 147200 });
  assert.equal(even.cgstPaise, 3680);
  assert.equal(even.sgstPaise, 3680);
  assert.equal(even.cgstRateLabel, '2.5%');
  assert.equal(even.sgstRateLabel, '2.5%');

  const odd = computeGstSplit({ taxPaise: 101, taxRateBps: 500, taxablePaise: 2020 });
  assert.equal(odd.cgstPaise + odd.sgstPaise, 101);
});

test('buildReceiptHtml matches GST bill layout with GSTIN, address, 4-col table, and CGST/SGST', () => {
  const html = buildReceiptHtml({
    orderNumber: 4284,
    tableNumber: '18',
    cafeName: 'The Garden Restaurant',
    cafeAddress: 'Urban Estate, Phase II, Jalandhar-144001',
    cafeGstin: '03AABCU9603R1ZM',
    customerName: 'Dinank',
    taxRateBps: 500,
    subtotalPaise: 147200,
    discountPaise: 0,
    taxPaise: 7360,
    totalPaise: 154560,
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Paid',
    createdAt: '2024-12-04T07:08:00.000Z',
    items: [
      {
        name: 'Cheese Omelette',
        unitPricePaise: 24900,
        quantity: 2,
        lineTotalPaise: 49800,
      },
    ],
  });

  assert.ok(html.includes('The Garden Restaurant'));
  assert.ok(html.includes('Urban Estate, Phase II, Jalandhar-144001'));
  assert.ok(html.includes('GSTIN: 03AABCU9603R1ZM'));
  // A GSTIN alone does not make it a tax invoice
  assert.ok(html.includes('PAYMENT RECEIPT'));
  assert.ok(!html.includes('TAX INVOICE'));
  assert.ok(html.includes('Order No: 4284'));
  assert.ok(!html.includes('Invoice No'));
  assert.ok(html.includes('Table: #18'));
  assert.ok(html.includes('Name: Dinank'));
  assert.ok(html.includes('CHEESE OMELETTE'));
  assert.ok(html.includes('CGST (2.5%)'));
  assert.ok(html.includes('SGST (2.5%)'));
  assert.ok(html.includes('**SAVE PAPER SAVE NATURE !!'));
});

test('buildTableBillHtml formats multi-order table bill with GSTIN and CGST/SGST', () => {
  const html = buildTableBillHtml({
    tableNumber: '08',
    cafeName: 'Willow & Oak',
    cafeAddress: '128 Atlantic Ave',
    cafeGstin: '27AABCU9603R1ZM',
    taxRateBps: 500,
    subtotalPaise: 20000,
    discountPaise: 0,
    taxPaise: 1000,
    totalPaise: 21000,
    orders: [
      {
        orderNumber: 101,
        createdAt: '2026-12-25T10:00:00.000Z',
        items: [{ name: 'Avocado Toast', unitPricePaise: 10000, quantity: 2, lineTotalPaise: 20000 }],
      },
    ],
  });

  assert.ok(html.includes('GSTIN: 27AABCU9603R1ZM'));
  assert.ok(html.includes('CGST (2.5%)'));
  assert.ok(html.includes('SGST (2.5%)'));
  assert.ok(html.includes('AVOCADO TOAST'));
});

test('A takeaway or counter bill shows the order type and how it was paid', () => {
  const order = {
    orderNumber: 12,
    orderType: 'takeaway',
    tableNumber: null,
    status: 'completed',
    customerDetails: { name: 'Asha' },
    cafeName: 'Willow & Oak',
    cafeGstin: '27AABCU9603R1ZM',
    taxRateBps: 500,
    subtotalPaise: 20000,
    discountPaise: 2000,
    taxPaise: 900,
    totalPaise: 18900,
    paymentMethod: 'pay_at_counter',
    paymentStatus: 'Paid',
    counterPayments: [{ kind: 'payment', method: 'card' }],
    items: [{ name: 'Tea', unitPricePaise: 10000, quantity: 2, lineTotalPaise: 20000 }],
  };
  const html = buildReceiptHtml(order);
  assert.ok(html.includes('Order: Takeaway'));
  assert.ok(!html.includes('Table:'));
  assert.ok(html.includes('Name: Asha'));
  assert.ok(html.includes('Mode: Card (Paid)'));
  assert.ok(html.includes('Total: ₹189.00'));
  assert.ok(buildReceiptHtml({ ...order, orderType: 'counter' }).includes('Order: Counter sale'));

  assert.equal(canPrintOrderBill(order), true);
  assert.equal(canPrintOrderBill({ ...order, paymentStatus: 'Pending' }), true);
  assert.equal(canPrintOrderBill({ ...order, status: 'rejected' }), false);
  assert.equal(canPrintOrderBill({ ...order, paymentStatus: 'Not collected' }), false);
  assert.equal(canPrintOrderBill({ ...order, orderType: 'dine_in' }), false);
  assert.equal(canPrintOrderBill({ ...order, orderType: 'dine_in', invoiceNumber: 'INV/26-27/00001' }), true);
});

test('Every document is called what it is', () => {
  const order = { orderNumber: 5, status: 'completed', paymentStatus: 'Paid', cafeGstin: '27AABCU9603R1ZM', items: [] };
  assert.equal(documentKind(order), 'receipt');
  assert.equal(documentKind({ ...order, paymentStatus: 'Pending' }), 'bill');
  assert.equal(documentKind({ ...order, status: 'cancelled', paymentStatus: 'Pending' }), 'cancelled');
  assert.ok(buildReceiptHtml({ ...order, paymentStatus: 'Pending' }).includes('BILL (NOT PAID YET)'));

  const invoice = buildReceiptHtml({ ...order, invoiceNumber: 'INV/26-27/00012', invoicedAt: '2026-12-25T10:00:00.000Z', createdAt: '2026-12-20T10:00:00.000Z' });
  assert.ok(invoice.includes('TAX INVOICE'));
  assert.ok(invoice.includes('Invoice No: INV/26-27/00012'));
  assert.ok(invoice.includes('Order No: 5'));
  assert.ok(invoice.includes('Date: 25 Dec 2026'), 'the day it was issued');

  // A combined bill refers to the invoices of its orders and is never one itself
  const combined = buildGroupBillHtml({
    tableNumber: '05', paymentStatus: 'paid', paidWith: ['cash'], cafeGstin: '27AABCU9603R1ZM',
    orders: [{ orderNumber: 7, invoiceNumber: 'INV/26-27/00001', items: [] }, { orderNumber: 9, invoiceNumber: 'INV/26-27/00002', items: [] }],
  });
  assert.ok(combined.includes('PAYMENT RECEIPT'));
  assert.ok(!combined.includes('TAX INVOICE'));
  assert.ok(combined.includes('Tax invoices: INV/26-27/00001, INV/26-27/00002'));
});

test('A group bill adds up the same dishes from all its orders', () => {
  const tea = (quantity, extra = {}) => ({
    name: 'Tea',
    unitPricePaise: 5000,
    quantity,
    lineTotalPaise: 5000 * quantity,
    selectedAddOns: [],
    ...extra,
  });
  const orders = [
    { orderNumber: 7, items: [tea(2), tea(1, { unitPricePaise: 6000, lineTotalPaise: 6000, selectedAddOns: [{ label: 'Ginger' }] })] },
    { orderNumber: 9, items: [tea(1)] },
  ];
  const lines = combineBillItems(orders);
  assert.deepEqual(lines.map((l) => [l.quantity, l.lineTotalPaise]), [[3, 15000], [1, 6000]]);
  assert.equal(orders[0].items[0].quantity, 2, 'the orders themselves stay as they were');

  const bill = {
    tableNumber: '05',
    billingPartyName: 'Bill 2',
    orders,
    subtotalPaise: 21000,
    taxPaise: 0,
    totalPaise: 21000,
  };
  const paid = buildGroupBillHtml({ ...bill, paymentStatus: 'paid', paidWith: ['cash', 'online'] });
  assert.equal(paid.split('<div class="item-name">TEA</div>').length - 1, 2);
  assert.ok(paid.includes('Mode: Cash + Online (Paid)'));
  assert.ok(paid.includes('Total: ₹210.00'));
  assert.ok(buildGroupBillHtml({ ...bill, paymentStatus: 'unpaid', paidWith: [] }).includes('Mode: Pay at Counter (Pending)'));
});
