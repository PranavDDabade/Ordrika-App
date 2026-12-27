import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addCartLine,
  cartQuantityByItem,
  cartTotals,
  checkCartBeforeOrder,
  createCartLine,
  decrementCartLine,
  incrementCartLine,
  priceCartLines,
  syncCartWithMenu,
} from '../client/src/utils/cartLines.js';

const tea = { id: 'tea', name: 'Tea', pricePaise: 10000, image: 't.webp', availability: 'Available', addOns: [] };
const cake = {
  id: 'cake',
  name: 'Cake',
  pricePaise: 15050,
  image: 'c.webp',
  availability: 'Available',
  addOns: [
    { id: 'nuts', label: 'Nuts', pricePaise: 1000 },
    { id: 'cream', label: 'Cream', pricePaise: 2500 },
  ],
};
const cart = (...lines) => lines.reduce((entries, line) => addCartLine(entries, line), []);

test('the same dish, add-ons and note share a line; anything else gets its own', () => {
  const entries = cart(
    createCartLine(cake, { selectedAddOns: ['nuts', 'cream'] }),
    createCartLine(cake, { selectedAddOns: ['cream', 'nuts', 'cream'], quantity: 2 }),
    createCartLine(cake),
    createCartLine(cake, { specialInstructions: '  no sugar ' })
  );
  assert.deepEqual(entries.map((e) => e.quantity), [3, 1, 1]);
  assert.deepEqual(entries[0].selectedAddOns, ['cream', 'nuts']);
  assert.equal(entries[1].lineId, 'cake');
  assert.equal(entries[2].specialInstructions, 'no sugar');
  assert.deepEqual(cartQuantityByItem(entries), { cake: 5 });
});

test('sold-out dishes, unknown add-ons and silly quantities cannot get in', () => {
  assert.equal(createCartLine({ ...tea, availability: 'Sold out' }), null);
  assert.equal(createCartLine(undefined), null);
  assert.deepEqual(createCartLine(tea, { selectedAddOns: ['gold'] }).selectedAddOns, []);
  assert.equal(createCartLine(tea, { quantity: 900 }).quantity, 50);
  assert.equal(createCartLine(tea, { quantity: -3 }).quantity, 1);
  let entries = cart(createCartLine(tea, { quantity: 49 }));
  entries = incrementCartLine(incrementCartLine(entries, 'tea'), 'tea');
  assert.equal(entries[0].quantity, 50);
  assert.equal(addCartLine(entries, createCartLine(tea))[0].quantity, 50);
});

test('taking away the last one removes the line, and the input is never changed', () => {
  const entries = Object.freeze(cart(createCartLine(tea, { quantity: 2 })).map(Object.freeze));
  const one = decrementCartLine(entries, 'tea');
  assert.equal(one[0].quantity, 1);
  assert.deepEqual(decrementCartLine(one, 'tea'), []);
  assert.equal(entries[0].quantity, 2);
});

test('totals match what the server charges for the same order', () => {
  // The same order as in server/tests/staffOrders.test.js, before its coupon
  const entries = cart(
    createCartLine(cake, { quantity: 3, selectedAddOns: ['cream'] }),
    createCartLine(tea, { quantity: 2 })
  );
  const totals = cartTotals(priceCartLines(entries, [tea, cake]), 500);
  assert.deepEqual(totals, { totalItems: 5, subtotalPaise: 72650, taxPaise: 3633, totalPaise: 76283 });
  assert.equal(cartTotals([], 500).totalPaise, 0);
});

test('a live menu change marks sold-out and removed dishes and follows prices', () => {
  const entries = cart(createCartLine(tea), createCartLine(cake, { selectedAddOns: ['cream'] }));
  const same = syncCartWithMenu(entries, [tea, cake]);
  assert.equal(same.entries, entries, 'nothing changed, so no re-render');
  assert.deepEqual(same.messages, []);

  const changed = syncCartWithMenu(entries, [{ ...cake, pricePaise: 16000 }]);
  assert.deepEqual(changed.messages, ['Tea is no longer on the menu', 'Cake pricing updated']);
  const [gone, dearer] = priceCartLines(changed.entries, [{ ...cake, pricePaise: 16000 }], 'none.svg');
  assert.equal(gone.isAvailable, false);
  assert.equal(gone.item.name, 'Tea');
  assert.equal(dearer.lineTotalPaise, 18500);

  const back = syncCartWithMenu(changed.entries, [tea, { ...cake, pricePaise: 16000 }]);
  assert.equal(back.entries[0].unavailable, false);
});

test('the check before ordering stops on sold out, new prices and removed add-ons', () => {
  const entries = cart(createCartLine(tea), createCartLine(cake, { selectedAddOns: ['cream'] }));
  assert.equal(checkCartBeforeOrder(entries, [tea, cake]).ok, true);

  const soldOut = checkCartBeforeOrder(entries, [{ ...tea, availability: 'Sold out' }, cake]);
  assert.equal(soldOut.reason, 'unavailable');
  assert.equal(soldOut.details, 'Unavailable: Tea');

  const noCream = checkCartBeforeOrder(entries, [tea, { ...cake, addOns: [] }]);
  assert.equal(noCream.reason, 'price_changed');
  assert.deepEqual(noCream.entries[1].selectedAddOns, []);
  assert.equal(checkCartBeforeOrder(noCream.entries, [tea, { ...cake, addOns: [] }]).ok, true);
});
