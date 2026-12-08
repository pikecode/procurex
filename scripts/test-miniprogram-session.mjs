import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';

function client(entries = {}, reply = { statusCode: 200, data: { data: { user: { id: 'u', roles: ['STORE'] } } } }) {
  const storage = new Map(Object.entries(entries));
  const calls = [];
  const module = { exports: {} };
  vm.runInNewContext(readFileSync('apps/miniprogram/utils/api.js', 'utf8'), {
    module, getApp: () => ({ globalData: { apiBase: 'https://example.test/api/v1' } }),
    getCurrentPages: () => [], getTabBar: () => null,
    wx: {
      getStorageSync: key => storage.get(key), setStorageSync: (key, value) => storage.set(key, value),
      removeStorageSync: key => storage.delete(key),
      request: options => { calls.push(options); reply.failure ? options.fail(reply.failure) : options.success(reply); },
    },
  });
  return { api: module.exports, storage, calls };
}

test('cold entry restores a stored session with bearer token and no password', async () => {
  const c = client({ procurexToken: 'valid' });
  assert.equal((await c.api.restoreSession()).id, 'u');
  assert.equal(c.calls[0].header.authorization, 'Bearer valid');
  assert.equal(c.calls[0].url, 'https://example.test/api/v1/me');
  assert.equal(c.calls[0].data, undefined);
});
test('missing session does not attempt authentication', async () => {
  const c = client(); assert.equal(await c.api.restoreSession(), null); assert.equal(c.calls.length, 0);
});
test('expired or revoked session clears cached identity', async () => {
  const c = client({ procurexToken: 'expired', procurexUser: { id: 'u' } }, { statusCode: 401, data: {} });
  assert.equal(await c.api.restoreSession(), null);
  assert.equal(c.storage.has('procurexToken'), false); assert.equal(c.storage.has('procurexUser'), false);
});
test('temporary network failure preserves the session for retry', async () => {
  const c = client({ procurexToken: 'valid' }, { failure: { errMsg: 'request:fail timeout' } });
  await assert.rejects(c.api.restoreSession()); assert.equal(c.storage.get('procurexToken'), 'valid');
});
test('explicit logout removes local authorization and requests revocation', async () => {
  const c = client({ procurexToken: 'valid', procurexUser: { id: 'u' }, procurexAccountHistory: ['alice'] });
  await c.api.logout();
  assert.equal(c.storage.has('procurexToken'), false); assert.equal(c.storage.has('procurexUser'), false);
  assert.equal(c.calls[0].url, 'https://example.test/api/v1/auth/logout');
  assert.equal(c.calls[0].header.authorization, 'Bearer valid');
  assert.equal(c.storage.get('procurexAccountHistory')[0], 'alice');
});
