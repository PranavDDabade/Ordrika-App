// What the app does when the connection is slow, breaks halfway, or is gone.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { apiClient } from '../client/src/services/apiClient.js';
import { checkConnection, isOnline, reportReached, subscribeConnection } from '../client/src/utils/connection.js';
import { outcomeUnknown } from '../client/src/hooks/useOrderSending.js';
import {
  readHandledTickets,
  withoutTicket,
  writeHandledTickets,
} from '../client/src/features/kitchen/utils/printedTickets.js';

const realFetch = globalThis.fetch;
const answer = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const isCheck = (url) => String(url).endsWith('/api/health');
const refuse = () => Promise.reject(new TypeError('Failed to fetch'));

afterEach(() => {
  globalThis.fetch = realFetch;
  delete globalThis.localStorage;
  reportReached();
});

test('a request that gets no answer is given up, and its outcome counts as unknown', async () => {
  globalThis.fetch = (url, { signal }) =>
    isCheck(url)
      ? Promise.resolve(answer({}))
      : new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
        });
  const err = await apiClient.post('/public/x/orders', {}, { timeoutMs: 20 }).catch((e) => e);
  assert.equal(err.name, 'ApiError');
  assert.equal(err.isNetworkError, true);
  assert.equal(outcomeUnknown(err), true);
});

test('a connection that breaks while the answer comes in is a connection problem', async () => {
  globalThis.fetch = async (url) =>
    isCheck(url)
      ? answer({})
      : { ok: true, status: 200, headers: new Headers(), text: () => refuse() };
  const err = await apiClient.get('/auth/me').catch((e) => e);
  assert.equal(err.isNetworkError, true, 'otherwise staff would be signed out');
});

test('nothing is ever sent again by itself', async () => {
  let sent = 0;
  globalThis.fetch = (url) => {
    if (!isCheck(url)) sent += 1;
    return refuse();
  };
  await assert.rejects(apiClient.post('/waiter/tables/1/parties/1/pay', {}));
  await checkConnection();
  assert.equal(sent, 1);
});

test('a caller that cancels a request does not get a connection error', async () => {
  globalThis.fetch = (_url, { signal }) =>
    new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    });
  const controller = new AbortController();
  const request = apiClient.get('/x', { signal: controller.signal }).catch((e) => e);
  controller.abort();
  assert.equal((await request).name, 'AbortError');
});

test('one failed request shows no warning while the server still answers', async () => {
  globalThis.fetch = (url) => (isCheck(url) ? Promise.resolve(answer({})) : refuse());
  await assert.rejects(apiClient.get('/x'));
  await checkConnection();
  assert.equal(isOnline(), true);
});

test('the warning appears when nothing answers and goes at the next answer, even an error', async () => {
  const seen = [];
  const stop = subscribeConnection(() => seen.push(isOnline()));
  globalThis.fetch = refuse;
  await assert.rejects(apiClient.get('/x'));
  await checkConnection();
  assert.equal(isOnline(), false);
  globalThis.fetch = async () => answer({ message: 'No' }, 403);
  await assert.rejects(apiClient.get('/x'));
  stop();
  assert.deepEqual(seen, [false, true]);
});

test('only unfinished orders without a ticket are offered for printing', () => {
  const orders = ['new', 'accepted', 'preparing', 'ready', 'new'].map((status, i) => ({ id: String(i + 1), status }));
  assert.deepEqual(
    withoutTicket(orders, new Set(['1'])).map((o) => o.id),
    ['2', '3', '5']
  );
});

test('printed tickets are remembered per cafe, and storage does not grow for ever', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  assert.equal(readHandledTickets('cafe-1'), null);
  writeHandledTickets('cafe-1', new Set(Array.from({ length: 500 }, (_, i) => String(i))));
  const kept = readHandledTickets('cafe-1');
  assert.equal(kept.size, 400);
  assert.ok(kept.has('499'));
  assert.equal(readHandledTickets('cafe-2'), null);
  writeHandledTickets('cafe-1', null);
  assert.equal(readHandledTickets('cafe-1'), null);
});
