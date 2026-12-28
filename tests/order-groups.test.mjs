import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupOrdersByBill } from '../client/src/utils/orderGroups.js';

const item = (name, unitPricePaise) => ({ name, unitPricePaise, quantity: 1, selectedAddOns: [], lineTotalPaise: unitPricePaise });
const order = (orderNumber, bill, items, extra = {}) => ({
  id: `o${orderNumber}`,
  orderNumber,
  orderType: 'dine_in',
  tableNumber: '05',
  createdAt: new Date(Date.UTC(2026, 11, 28, 10, orderNumber)).toISOString(),
  status: 'new',
  paymentMethod: 'pay_at_counter',
  paymentStatus: 'Pending',
  totalPaise: items.reduce((sum, i) => sum + i.lineTotalPaise, 0),
  items,
  ...(bill && { billingPartyId: bill.id, billingPartyLabel: bill.name, groupBill: bill.totals }),
  ...extra,
});
const totals = (orderCount, totalPaise, paidPaise = 0) => ({ orderCount, totalPaise, paidPaise, outstandingPaise: totalPaise - paidPaise });
const coffee = item('Coffee', 10000);
const pizza = item('Pizza', 30000);

test('Two groups at one table: one entry and one total for each', () => {
  const g1 = { id: 'g1', name: 'Bill 1', totals: totals(2, 40000) };
  const g2 = { id: 'g2', name: 'Bill 2', totals: totals(2, 20000) };
  const bills = groupOrdersByBill([
    order(1, g1, [coffee]),
    order(2, g2, [coffee]),
    order(3, g1, [pizza], { status: 'ready' }),
    order(4, g2, [coffee]),
  ]);
  assert.deepEqual(
    bills.map((b) => [b.place, b.name, b.totalPaise, b.unpaidPaise, b.items.map((i) => `${i.quantity} ${i.name}`)]),
    [
      ['Table 05', 'Bill 1', 40000, 40000, ['1 Coffee', '1 Pizza']],
      ['Table 05', 'Bill 2', 20000, 20000, ['2 Coffee']],
    ]
  );
  assert.deepEqual(bills[0].statuses, [['ready', 1], ['new', 1]]);
});

test('The total also counts paid orders that are no longer in the list', () => {
  const [bill] = groupOrdersByBill([order(2, { id: 'g1', name: 'Bill 1', totals: totals(2, 40000, 10000) }, [pizza])]);
  assert.equal(bill.totalPaise, 40000);
  assert.equal(bill.unpaidPaise, 30000);
  assert.equal(bill.billOrderCount, 2);
});

test('Cancelled and unfinished online orders do not change the total', () => {
  const g1 = { id: 'g1', name: 'Bill 1', totals: totals(1, 10000) };
  const [bill] = groupOrdersByBill([
    order(1, g1, [coffee]),
    order(2, g1, [pizza], { paymentMethod: 'razorpay' }),
  ]);
  assert.equal(bill.totalPaise, 10000);
  assert.deepEqual(bill.awaitingOnline.map((o) => o.orderNumber), [2]);

  const [cancelled] = groupOrdersByBill([order(3, g1, [pizza], { status: 'cancelled' })]);
  assert.equal(cancelled.totalPaise, 30000, 'on its own it shows its own amount');
  assert.equal(cancelled.unpaidPaise, 0);
});

test('Takeaway orders stay separate', () => {
  const takeaway = { orderType: 'takeaway', tableNumber: '' };
  const bills = groupOrdersByBill([order(1, null, [coffee], takeaway), order(2, null, [pizza], takeaway)]);
  assert.deepEqual(bills.map((b) => [b.place, b.partyId, b.totalPaise]), [['Takeaway', null, 10000], ['Takeaway', null, 30000]]);
});
