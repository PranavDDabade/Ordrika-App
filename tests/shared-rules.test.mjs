// Rules the browser and the server both apply: they must be the same file, and sensible.
import { guestError, guestLabel } from '../client/src/i18n/guestText.js';
import { STRINGS } from '../client/src/i18n/strings.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { passwordProblem } from '../server/src/utils/passwordPolicy.js';
import { LIMITS, amountProblem } from '../server/src/utils/limits.js';
import { SECURITY_HEADERS } from '../client/securityHeaders.js';
import { MAX_LINE_QUANTITY } from '../client/src/utils/cartLines.js';
import { parseRupees } from '../client/src/utils/currency.js';

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('the browser and the server apply the same rules', () => {
  for (const file of ['passwordPolicy.js', 'limits.js', 'policies.js']) {
    assert.equal(read(`client/src/utils/${file}`), read(`server/src/utils/${file}`), file);
  }
  assert.equal(MAX_LINE_QUANTITY, LIMITS.itemQuantity);
});

test('passwords everyone tries first are refused', () => {
  const weak = [
    '12345678', '1234567890', '0987654321', 'password', 'password123', 'Password123!', 'P@ssw0rd2026!', 'passwordpassword',
    'qwerty12345', 'qwertyuiop', '1q2w3e4r5t', 'aaaaaaaaaaaa', '1212121212', 'abcdefghij', 'iloveyou123', 'Welcome@2026',
    'admin12345', 'cafeflow2026', 'Coffee12345', '9876543210', '15081947151', '          ', 'short', '', 'x'.repeat(129),
    'administrator1', 'India@12345', 'letmein!!!!',
  ];
  for (const password of weak) assert.notEqual(passwordProblem(password), '', password);
  for (const value of [undefined, null, 1234567890, {}, ['a'], true]) assert.notEqual(passwordProblem(value), '');
});

test('passwords close to what others know about the person are refused', () => {
  const about = { email: 'meera.nair@example.com', personal: ['Meera Nair', 'Blue Tokai'] };
  for (const password of ['meera.nair123', 'MeeraNair2026', 'bluetokai#12']) {
    assert.notEqual(passwordProblem(password, about), '', password);
    assert.equal(passwordProblem(password), '', `${password} is fine for somebody else`);
  }
});

test('long and unusual passwords are accepted without rules about symbols', () => {
  for (const password of [
    'lantern river tuesday', 'correct horse battery staple', 'mango-train-violin', 'q7Vr2xLm9Tzp', 'मेरा पसंदीदा गाना है', 'x9$Kpw!27Qa',
    'coffee lantern violin', 'CafeFlowDev!2026',
  ]) {
    assert.equal(passwordProblem(password), '', password);
  }
});

test('amounts are whole paise within the limits', () => {
  assert.equal(amountProblem(0, 100), '');
  assert.equal(amountProblem(100, 100), '');
  for (const value of [101, -1, 1.5, NaN, Infinity, '50', null, undefined, {}, 1e300]) {
    assert.notEqual(amountProblem(value, 100), '', String(value));
  }
  assert.match(amountProblem(2_00_000_00, LIMITS.menuPricePaise, 'The price'), /The price can be at most ₹1,00,000\./);
  // Everything must fit the database's whole number columns
  assert.ok(LIMITS.orderTotalPaise * (1 + LIMITS.taxRateBps / 10000) < 2 ** 31);
});

test('typed rupees become paise without rounding errors', () => {
  assert.deepEqual(['99.50', '1,200', '0.1', '19.99', '7'].map(parseRupees), [9950, 120000, 10, 1999, 700]);
  assert.deepEqual(['', '-5', '1.234', 'abc', '1e5', null, '99999999'].map(parseRupees), [0, 0, 0, 0, 0, 0, 0]);
});

test('the live site sends the security headers, and no other site can frame it', () => {
  const sites = read('render.yaml').split('  - type: web\n').filter((part) => part.includes('runtime: static'));
  assert.equal(sites.length, 2);
  for (const site of sites) {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      assert.ok(site.includes(`name: ${name}\n        value: ${JSON.stringify(value)}`), name);
    }
    assert.equal((site.match(/- path: \/\*/g) || []).length, Object.keys(SECURITY_HEADERS).length);
  }
  const csp = SECURITY_HEADERS['Content-Security-Policy'];
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /script-src 'self' https:\/\/\*\.razorpay\.com;/);
  assert.equal(SECURITY_HEADERS['X-Frame-Options'], 'DENY');
});

test('every guest text exists in all three languages, once, with the same placeholders', () => {
  const keys = [...read('client/src/i18n/strings.js').matchAll(/^ {2}'([^']+)':/gm)].map((m) => m[1]);
  assert.deepEqual(keys.filter((key, i) => keys.indexOf(key) !== i), []);
  const placeholders = (text) => (text.match(/\{\w+\}/g) || []).sort().join();
  for (const [key, texts] of Object.entries(STRINGS)) {
    assert.equal(texts.length, 3, key);
    assert.ok(texts.every((text) => text.trim()), key);
    for (const text of texts) assert.equal(placeholders(text), placeholders(texts[0]), key);
  }
  for (const [, key] of read('client/src/i18n/guestText.js').matchAll(/, '([\w.]+)'\]/g)) assert.ok(STRINGS[key], key);
});

test('names and messages from the server appear in the guest’s language', () => {
  const t = (key, { n } = {}) => STRINGS[key][1].replace('{n}', n);
  assert.equal(guestLabel('Bill 2', t), 'बिल 2');
  assert.equal(guestLabel('Open until 8 pm', t), '8 pm तक खुला है');
  assert.equal(guestLabel('Office Team', t), 'Office Team', 'a name somebody typed');
  assert.equal(guestError(new Error('This coupon has expired.'), t), STRINGS['error.couponExpired'][1]);
  assert.equal(guestError(null, t, 'fallback'), 'fallback');
});
