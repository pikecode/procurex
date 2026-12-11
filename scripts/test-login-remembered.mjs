import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
function page(apiOverrides = {}, confirm = true) {
  let definition; const navigations = [], calls = [];
  const user = { username: 'alice', roles: ['STORE'] };
  const api = { rememberedAccount: name => name === 'alice' ? { token: 'never-render-this' } : null,
    restoreSession: async () => null, workspaceNames: () => ['store'], checkHealth: async () => {},
    login: async (...args) => { calls.push(['password', ...args]); return user; },
    loginRemembered: async username => { calls.push(['remembered', username]); return user; },
    forgetAccount: async username => { calls.push(['forget', username]); }, ...apiOverrides };
  vm.runInNewContext(readFileSync('apps/miniprogram/pages/login/index.js', 'utf8'), {
    require: () => api, Page: value => { definition = value; },
    wx: { getStorageSync: key => key === 'procurexAccountHistory' ? ['alice', 'bob'] : '', setStorageSync: () => {},
      switchTab: value => navigations.push(value.url), reLaunch: value => navigations.push(value.url),
      showModal: options => options.success({ confirm }) },
  });
  definition.setData = value => Object.assign(definition.data, value);
  return { view: definition, calls, navigations };
}
const choose = username => ({ currentTarget: { dataset: { username } } });
test('history renders only account name and availability, never the device token', () => {
  const { view } = page(); view.onLoad();
  assert.equal(view.data.accountOptions[0].remembered, true);
  assert.equal(view.data.accountOptions[1].remembered, false);
  assert.ok(!JSON.stringify(view.data).includes('never-render-this'));
  assert.equal(view.data.rememberAccount, false);
});
test('saved account selection logs in and navigates without entering a password', async () => {
  const { view, calls, navigations } = page();
  await view.chooseAccount(choose('alice'));
  assert.equal(calls[0].join(','), 'remembered,alice');
  assert.equal(navigations[0], '/pages/store/index');
  assert.equal(view.data.password, ''); assert.equal(view.data.loading, false);
});
test('history without authorization only fills the username', async () => {
  const { view, calls } = page(); await view.chooseAccount(choose('bob'));
  assert.equal(view.data.username, 'bob'); assert.equal(calls.length, 0);
  assert.equal(view.data.rememberAccount, false);
});
test('password submission passes explicit consent and clears password after success', async () => {
  const { view, calls } = page();
  view.setData({ username: 'alice', password: 'test-password' });
  view.rememberChanged({ detail: { value: ['remember'] } });
  await view.submit();
  assert.equal(calls[0][3], true); assert.equal(view.data.password, '');
});
test('forget cancellation preserves authorization, confirmed forget removes the selected form', async () => {
  const canceled = page({}, false); await canceled.view.forgetAccount(choose('alice')); assert.equal(canceled.calls.length, 0);
  const { view, calls } = page(); view.setData({ username: 'alice' });
  await view.forgetAccount(choose('alice'));
  assert.equal(calls[0].join(','), 'forget,alice'); assert.equal(view.data.username, '');
});
test('failed quick login gives recovery feedback and never navigates', async () => {
  const { view, navigations } = page({ loginRemembered: async () => { throw new Error('授权已失效，请输入密码'); } });
  await view.chooseAccount(choose('alice'));
  assert.match(view.data.error, /输入密码/); assert.equal(view.data.loading, false); assert.equal(navigations.length, 0);
});
