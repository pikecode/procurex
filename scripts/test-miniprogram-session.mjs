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
      request: options => { calls.push(options); const response = typeof reply === 'function' ? reply(options) : reply; response.failure ? options.fail(response.failure) : options.success(response); },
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

const base = 'https://example.test/api/v1';
const grant = username => ({ base, username, token: (username === 'alice' ? 'a' : 'b').repeat(43), expiresAt: '2099-01-01T00:00:00Z' });
const success = data => ({ statusCode: 200, data: { data } });
test('remember consent stores a device credential, never the password, and logout keeps the credential', async () => {
  const c = client({}, options => options.url.endsWith('/auth/login') ? success({ accessToken: 'session', user: { username: 'alice' }, rememberedCredential: grant('alice') }) : success({ revoked: true }));
  await c.api.login(' alice ', 'private-password', true);
  assert.equal(c.calls[0].data.rememberAccount, true);
  assert.equal(c.storage.get('procurexRememberedDevices')[0].token, 'a'.repeat(43));
  assert.ok(!JSON.stringify([...c.storage]).includes('private-password'));
  await c.api.logout();
  assert.equal(c.api.rememberedAccount('alice').token, 'a'.repeat(43));
});
test('choosing a remembered account uses its own credential and sends no password', async () => {
  const c = client({ procurexRememberedDevices: [grant('alice'), grant('bob')] }, success({ accessToken: 'new-session', user: { username: 'bob' } }));
  assert.equal((await c.api.loginRemembered('bob')).username, 'bob');
  assert.equal(c.calls[0].url, base + '/auth/remembered-login');
  assert.equal(c.calls[0].data.credential, 'b'.repeat(43));
  assert.equal(c.calls[0].data.password, undefined);
});
test('invalid grant is removed only for that account while a transport failure preserves it', async () => {
  const saved = { procurexRememberedDevices: [grant('alice'), grant('bob')] };
  const c = client(saved, { statusCode: 401, data: { message: 'expired' } });
  await assert.rejects(c.api.loginRemembered('alice'));
  assert.equal(c.api.rememberedAccount('alice'), undefined);
  assert.ok(c.api.rememberedAccount('bob'));
  const offline = client(saved, { failure: { errMsg: 'offline' } });
  await assert.rejects(offline.api.loginRemembered('alice'));
  assert.ok(offline.api.rememberedAccount('alice'));
});
test('expired and foreign-server credentials are never submitted for automatic login', async () => {
  const c = client({ procurexRememberedDevices: [{ ...grant('alice'), expiresAt: '2000-01-01' }, { ...grant('bob'), base: 'https://other.test/api/v1' }] });
  await assert.rejects(c.api.loginRemembered('alice'));
  await assert.rejects(c.api.loginRemembered('bob'));
  assert.equal(c.calls.length, 0);
});
test('forgetting requires server revocation before deleting saved authorization and history', async () => {
  const entries = { procurexRememberedDevices: [grant('alice'), grant('bob')], procurexAccountHistory: ['alice', 'bob'] };
  const failed = client(entries, { failure: { errMsg: 'offline' } });
  await assert.rejects(failed.api.forgetAccount('alice'));
  assert.ok(failed.api.rememberedAccount('alice'));
  const c = client(entries, success({ revoked: true }));
  await c.api.forgetAccount('alice');
  assert.equal(c.calls[0].url, base + '/auth/remembered-forget');
  assert.equal(c.api.rememberedAccount('alice'), undefined);
  assert.ok(c.api.rememberedAccount('bob'));
  assert.equal(c.storage.get('procurexAccountHistory').join(','), 'bob');
});
test('a password login without consent replaces an old local grant only after successful authentication', async () => {
  const c = client({ procurexRememberedDevices: [grant('alice')] }, success({ accessToken: 'session', user: { username: 'alice' } }));
  await c.api.login('alice', 'private-password', false);
  assert.equal(c.calls[0].data.previousCredential, 'a'.repeat(43));
  assert.equal(c.api.rememberedAccount('alice'), undefined);
});
