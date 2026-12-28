import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import {
  GROUP_COOKIE_HOURS,
  forgetGuest,
  keepOrdersOfVisit,
  readCustomerCart,
  readGroupCookie,
  readGuestCheck,
  readGuestDetails,
  readOrderSessions,
  readTableParticipant,
  writeCustomerCart,
  writeGroupCookie,
  writeGuestCheck,
  writeGuestDetails,
  writeOrderSessions,
  writeTableParticipant,
} from '../client/src/utils/customerStorage.js';
import { cleanGroupCode, isGroupCode } from '../client/src/utils/groupCode.js';

function storage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    keys: () => [...values.keys()],
  };
}
/** A browser's cookies, with a clock the test can move. */
function cookieJar() {
  const jar = new Map();
  let now = 0;
  return {
    lines: [],
    passHours(hours) {
      now += hours * 3600;
    },
    get cookie() {
      return [...jar].filter(([, c]) => c.until > now).map(([name, c]) => `${name}=${c.value}`).join('; ');
    },
    set cookie(line) {
      this.lines.push(line);
      const [, name, value] = line.match(/^([^=]+)=([^;]*)/);
      jar.set(name, { value, until: now + Number(line.match(/Max-Age=(\d+)/)[1]) });
    },
  };
}
const openTab = () => {
  globalThis.window.sessionStorage = storage();
  return globalThis.window.sessionStorage;
};
const useTab = (tab) => {
  globalThis.window.sessionStorage = tab;
};
const token = (letter) => letter.repeat(64);
const order = (orderNumber) => ({ cafeSlug: 'willow', orderNumber, trackingToken: 't', savedAt: Date.now() });
const numbers = () => readOrderSessions().map((s) => s.orderNumber);

beforeEach(() => {
  globalThis.window = {
    localStorage: storage(),
    sessionStorage: storage(),
    location: { protocol: 'https:' },
  };
  globalThis.document = cookieJar();
});
afterEach(() => {
  delete globalThis.window;
  delete globalThis.document;
});

function groupAOrders() {
  const tab = openTab();
  writeTableParticipant('willow', '08', token('a'));
  writeOrderSessions([order(1)]);
  writeGuestDetails({ name: 'Asha' });
  writeCustomerCart('willow::08', [{ lineId: '1' }]);
  return tab;
}

test('Two groups in one browser keep their own orders and details', () => {
  const tabA = groupAOrders();
  const tabB = openTab();
  forgetGuest();
  assert.equal(readTableParticipant('willow', '08'), '');
  assert.deepEqual(numbers(), []);
  assert.equal(readGuestDetails().name, '');

  writeTableParticipant('willow', '08', token('b'));
  writeOrderSessions([order(2)]);
  writeGuestDetails({ name: 'Bilal' });

  useTab(tabA);
  assert.equal(readTableParticipant('willow', '08'), token('a'));
  assert.deepEqual(numbers(), [1]);
  assert.equal(readGuestDetails().name, 'Asha');

  // Group A's table ends: Group B is still remembered
  writeTableParticipant('willow', '08', '');
  useTab(tabB);
  assert.equal(readTableParticipant('willow', '08'), token('b'));
  openTab();
  assert.equal(readTableParticipant('willow', '08'), token('b'));
});

test('A new group in the same tab starts with nothing, also after a reload', () => {
  groupAOrders();
  forgetGuest();
  assert.equal(readTableParticipant('willow', '08'), '');
  assert.deepEqual(numbers(), []);
  assert.deepEqual(readCustomerCart('willow::08'), []);
});

test('The same guest keeps the order after closing the tab', () => {
  groupAOrders();
  openTab();
  assert.equal(readTableParticipant('willow', '08'), token('a'));
  assert.deepEqual(numbers(), [1]);
});

test('A scan on a used phone leaves nothing of the group behind, and the question survives a reload', () => {
  groupAOrders();
  forgetGuest();
  writeGuestCheck('ask');
  const left = JSON.stringify([
    globalThis.window.localStorage.keys().map((k) => globalThis.window.localStorage.getItem(k)),
    globalThis.window.sessionStorage.keys().map((k) => globalThis.window.sessionStorage.getItem(k)),
  ]);
  for (const secret of [token('a'), 'Asha', 'orderNumber']) assert.ok(!left.includes(secret), secret);
  assert.equal(readGuestCheck(), 'ask');
  // A new tab finds no credential, so it can only start a new group
  openTab();
  assert.equal(readTableParticipant('willow', '08'), '');
  writeGuestCheck('known');
  assert.equal(readGuestCheck(), '');
});

test('The group cookie outlives a closed page for three hours after the last use', () => {
  writeGroupCookie('willow', '08', token('a'));
  forgetGuest();
  openTab();
  assert.equal(readGroupCookie('willow', '08'), token('a'));
  document.passHours(GROUP_COOKIE_HOURS - 1);
  writeGroupCookie('willow', '08', readGroupCookie('willow', '08'));
  document.passHours(GROUP_COOKIE_HOURS - 1);
  assert.equal(readGroupCookie('willow', '08'), token('a'), 'using the app starts the time again');
  document.passHours(1);
  assert.equal(readGroupCookie('willow', '08'), '', 'expired');
  assert.equal(GROUP_COOKIE_HOURS, 3);
});

test('The group cookie opens only its own table, and a new group takes its place', () => {
  writeGroupCookie('willow', '08', token('a'));
  writeGroupCookie('willow', '8; Path=/x', token('c'));
  assert.equal(readGroupCookie('willow', '09'), '');
  assert.equal(readGroupCookie('other-cafe', '08'), '');
  assert.equal(readGroupCookie('willow', '8; Path=/x'), token('c'));
  writeGroupCookie('willow', '08', token('b'));
  assert.equal(readGroupCookie('willow', '08'), token('b'));
  assert.ok(!document.cookie.includes(token('a')));
  writeGroupCookie('willow', '08', '');
  assert.equal(readGroupCookie('willow', '08'), '');
  assert.match(document.lines[0], /; SameSite=Lax; Secure$/);
});

test('Without cookies, or with a damaged one, the guest just needs the code', () => {
  document.cookie = 'cafeflow_group_willow_08=5AGDESAF; Max-Age=100';
  assert.equal(readGroupCookie('willow', '08'), '');
  delete globalThis.document;
  writeGroupCookie('willow', '08', token('a'));
  assert.equal(readGroupCookie('willow', '08'), '');
});

test('A pasted group code is cleaned, and impossible codes are refused before they are sent', () => {
  assert.equal(cleanGroupCode(' 5agd-esaf\n'), '5AGDESAF');
  assert.ok(isGroupCode('5AGDESAF'));
  for (const bad of ['', '5AGDESA', '5AGDESA0', '5AGDESAO', '5AGDESA1', '5AGDESAI']) {
    assert.ok(!isGroupCode(bad), bad);
  }
});

test('Orders from before the table was freed are left out', () => {
  const at = (orderNumber, createdAt, tableNumber = '08') => ({ cafeSlug: 'willow', orderNumber, order: { tableNumber, createdAt } });
  const list = [at(1, '2026-12-28T10:00:00Z'), at(2, '2026-12-28T12:00:00Z'), at(3, '2026-12-28T10:00:00Z', '09')];
  const visit = { cafeSlug: 'willow', tableNumber: '08', sittingStartedAt: '2026-12-28T11:00:00Z' };
  assert.deepEqual(keepOrdersOfVisit(list, visit).map((s) => s.orderNumber), [2, 3]);
});

test('Guests never touch the staff sign-in', () => {
  const tab = groupAOrders();
  const keys = [...tab.keys(), ...globalThis.window.localStorage.keys()];
  assert.ok(keys.length > 0 && keys.every((key) => !key.includes('staff')));
});
