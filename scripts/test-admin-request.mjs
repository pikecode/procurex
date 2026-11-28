import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const code = ts.transpileModule(readFileSync('apps/admin/src/lib/api.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const session = { accessToken: 'private-token', expiresAt: '2099-01-01', user: { id: 'u', roles: ['ADMIN'] } };
const reply = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data });
function fixture(fetch, extra = {}) {
  const exports = {}, store = new Map(), timers = new Map(); let counter = 0;
  const context = { exports, fetch, AbortSignal: {}, AbortController, DOMException, navigator: { userAgent: 'embedded-browser', onLine: true },
    setTimeout: (fn, ms) => { const id = ++counter; timers.set(id, { fn, ms }); return id; }, clearTimeout: id => timers.delete(id),
    sessionStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) }, ...extra };
  vm.runInNewContext(code, context);
  return { api: exports, store, timers, timeout: () => { for (const timer of [...timers.values()]) timer.fn(); } };
}

test('login works without AbortSignal.timeout/any, and also without AbortController', async () => {
  for (const controller of [AbortController, undefined]) {
    const calls = []; const f = fixture(async (url, options) => { calls.push({ url, options }); return reply({ data: session }); }, { AbortController: controller });
    assert.equal((await f.api.login('user', 'secret')).id, 'u');
    assert.equal(calls.length, 1); assert.equal(f.api.getSession().accessToken, 'private-token');
    assert.match(calls[0].options.headers['x-trace-id'], /^login-/); assert.equal(f.timers.size, 0);
    assert.equal(f.api.getLoginDiagnostic(), null);
  }
});

test('network/offline failures show login guidance and diagnostics never include credentials or exception text', async () => {
  for (const offline of [false, true]) {
    const f = fixture(async () => { throw new Error('sensitive user-name password-value private-token'); }, {
      navigator: { userAgent: 'embedded-browser', onLine: !offline }
    });
    await assert.rejects(f.api.login('user-name', 'password-value'), e => e.code === (offline ? 'LOGIN_OFFLINE' : 'LOGIN_CONNECTION_FAILED') && !e.message.includes('刷新列表'));
    assert.match(f.api.getLoginDiagnostic().reason, /^LOGIN_/); assert.equal(f.timers.size, 0);
    const diagnostic = f.store.get('procurex-login-diagnostics-v1');
    assert.doesNotMatch(diagnostic, /user-name|password-value|private-token|sensitive/);
  }
});

test('login deadline covers response body and works even when fetch cannot be aborted', async () => {
  for (const pendingBody of [false, true]) {
    const f = fixture(async () => pendingBody ? { ok: true, status: 200, json: () => new Promise(() => {}) } : new Promise(() => {}), { AbortController: undefined });
    const pending = f.api.login('user', 'secret');
    assert.equal([...f.timers.values()][0].ms, 30000); f.timeout();
    await assert.rejects(pending, e => e.code === 'LOGIN_TIMEOUT' && e.message.includes('登录请求超时'));
    assert.equal(f.api.getSession(), null); assert.equal(f.timers.size, 0);
  }
});

test('401, 429 and 503 remain distinct login failures with bounded trace metadata', async () => {
  for (const [status, message] of [[401, /账号或密码/], [429, /过于频繁/], [503, /登录服务暂时不可用/]]) {
    const f = fixture(async () => reply({ code: 'INTERNAL_ERROR', message: 'backend text', traceId: 'server-trace' }, status));
    await assert.rejects(f.api.login('user', 'secret'), message);
    assert.equal(f.api.getLoginDiagnostic().traceId, 'server-trace'); assert.equal(f.api.getLoginDiagnostic().status, status);
    assert.equal(f.timers.size, 0);
  }
});

test('invalid JSON/session responses never persist a broken login', async () => {
  for (const response of [reply(null), reply({ data: null }), reply({ data: { user: session.user } }), reply({ data: { ...session, expiresAt: 'invalid' } }),
    { ok: true, status: 200, json: async () => { throw new Error('HTML response'); } }]) {
    const f = fixture(async () => response);
    await assert.rejects(f.api.login('user', 'secret'), /登录服务返回异常/);
    assert.equal(f.api.getSession(), null); assert.equal(f.timers.size, 0);
  }
});

test('business POST timeout and 5xx retain uncertain-result protection without automatic retry', async () => {
  let calls = 0; const f = fixture(async () => { calls++; return new Promise(() => {}); });
  const pending = f.api.request('/payment-records', { method: 'POST', body: { amount: '1' } });
  assert.equal([...f.timers.values()][0].ms, 15000); f.timeout();
  await assert.rejects(pending, /提交结果暂未确认/); assert.equal(calls, 1); assert.equal(f.timers.size, 0);
  const server = fixture(async () => reply({ code: 'INTERNAL_ERROR' }, 503));
  await assert.rejects(server.api.request('/payment-records', { method: 'POST' }), /提交结果暂未确认/);
  await assert.rejects(server.api.request('/products', { method: 'GET' }), e => !e.message.includes('提交结果暂未确认'));
});

test('caller abort cancels reads, removes listeners and clears deadlines; pre-aborted reads never send', async () => {
  let calls = 0; const f = fixture(async () => { calls++; return new Promise(() => {}); });
  const controller = new AbortController();
  const pending = f.api.request('/products', { signal: controller.signal }); controller.abort();
  await assert.rejects(pending, e => e.name === 'AbortError'); assert.equal(calls, 1); assert.equal(f.timers.size, 0);
  await assert.rejects(f.api.request('/products', { signal: controller.signal }), e => e.name === 'AbortError'); assert.equal(calls, 1);
});

test('login diagnostics are bounded, storage errors do not mask failures, and success clears current diagnostic', async () => {
  let succeed = false; const f = fixture(async () => { if (succeed) return reply({ data: session }); throw new Error('offline'); });
  for (let i = 0; i < 7; i++) await assert.rejects(f.api.login('user', 'secret'));
  assert.equal(JSON.parse(f.store.get('procurex-login-diagnostics-v1')).length, 5);
  succeed = true; await f.api.login('user', 'secret'); assert.equal(f.api.getLoginDiagnostic(), null);
  const blocked = fixture(async () => { throw new Error('offline'); }, { sessionStorage: { getItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } } });
  await assert.rejects(blocked.api.login('user', 'secret'), /登录连接失败/);
});
