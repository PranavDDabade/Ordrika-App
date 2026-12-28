import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { clearStoredToken, readStoredToken, writeStoredToken } from '../client/src/utils/staffTokenStorage.js';

function storage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

const newTab = () => {
  globalThis.window.sessionStorage = storage();
};

beforeEach(() => {
  globalThis.window = { localStorage: storage(), sessionStorage: storage(), location: { pathname: '/login' } };
});
afterEach(() => {
  delete globalThis.window;
});

test('One sign-in works in new tabs and after the browser was closed', () => {
  assert.equal(readStoredToken('/admin/orders'), null);
  writeStoredToken('owner-token', 'owner');
  newTab();
  assert.equal(readStoredToken('/admin/orders'), 'owner-token');
  newTab();
  assert.equal(readStoredToken('/login'), 'owner-token');
});

test('Admin and kitchen stay signed in side by side', () => {
  writeStoredToken('owner-token', 'owner');
  newTab();
  assert.equal(readStoredToken('/kitchen'), null, 'the kitchen asks for its own sign-in');
  writeStoredToken('kitchen-token', 'kitchen');
  newTab();
  assert.equal(readStoredToken('/admin'), 'owner-token');
  newTab();
  assert.equal(readStoredToken('/kitchen'), 'kitchen-token');
  newTab();
  assert.equal(readStoredToken('/'), 'kitchen-token', 'the latest one');
});

test('Signing out forgets only that person', () => {
  writeStoredToken('owner-token', 'owner');
  newTab();
  writeStoredToken('kitchen-token', 'kitchen');
  clearStoredToken();
  assert.equal(readStoredToken('/kitchen'), null);
  assert.equal(readStoredToken('/login'), null);
  assert.equal(readStoredToken('/admin'), 'owner-token');
});
