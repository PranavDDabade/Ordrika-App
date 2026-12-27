import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildKitchenTicketHtml } from '../client/src/features/kitchen/utils/printKitchenTicket.js';
import { normalizeKitchenOrder } from '../client/src/services/kitchenService.js';

const ticket = (order) =>
  buildKitchenTicketHtml(
    normalizeKitchenOrder({
      orderNumber: 7,
      status: 'new',
      paymentMethod: 'pay_at_counter',
      paymentStatus: 'Pending',
      items: [{ name: 'Tea', quantity: 2 }],
      ...order,
    })
  );

test('A table ticket names its table', () => {
  const html = ticket({ orderType: 'dine_in', tableNumber: '05' });
  assert.ok(html.includes('>TABLE 05<'));
  assert.ok(html.includes('PAY AT COUNTER'));
  // Orders saved before order types existed are table orders
  assert.ok(ticket({ tableNumber: '05' }).includes('>TABLE 05<'));
});

test('Takeaway and counter tickets show the order type and the customer, never a table', () => {
  const html = ticket({ orderType: 'takeaway', tableNumber: null, customerName: 'Asha <b>' });
  assert.ok(html.includes('>TAKEAWAY<'));
  assert.ok(html.includes('Asha &lt;b&gt;'));
  assert.ok(!html.includes('TABLE'));
  assert.ok(ticket({ orderType: 'counter', tableNumber: null }).includes('>COUNTER SALE<'));
});

test('A paid ticket never asks for the money again', () => {
  for (const orderType of ['dine_in', 'takeaway', 'counter']) {
    const html = ticket({ orderType, tableNumber: '05', paymentStatus: 'Paid' });
    assert.ok(html.includes('>PAID<'));
    assert.ok(!html.includes('PAY AT COUNTER'));
  }
  assert.ok(ticket({ paymentMethod: 'razorpay', paymentStatus: 'Paid' }).includes('PAID ONLINE'));
});
