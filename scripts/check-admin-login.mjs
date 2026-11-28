import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const base = process.env.ADMIN_UI_TEST_URL || 'http://127.0.0.1:4176';
const output = 'var/admin-login-evidence'; await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--disable-gpu'], timeout: 20000 });
const errors = [], calls = [], checks = [];
try {
 const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); page.setDefaultTimeout(10000);
 page.on('pageerror', error => errors.push(error.message));
 await page.addInitScript(() => {
   Object.defineProperty(AbortSignal, 'timeout', { value: undefined, configurable: true });
   Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true });
   Object.hasOwn = undefined;
   const original = window.setTimeout;
   window.setTimeout = (callback, delay, ...args) => original(callback, delay === 30000 ? 50 : delay, ...args);
 });
 let mode = 'network';
 const session = { accessToken: 'DO_NOT_LOG_TOKEN', expiresAt: '2099-01-01', user: { id: 'admin', displayName: '测试管理员', roles: ['ADMIN'], scope: { type: 'ADMIN' } } };
 await page.route('**/api/v1/**', async route => {
   const req = route.request(), path = new URL(req.url()).pathname.replace('/api/v1', '');
   if (path === '/auth/login') {
     calls.push({ mode, traceId: req.headers()['x-trace-id'] });
     if (mode === 'network') return route.abort('failed');
     if (mode === 'timeout') { await new Promise(resolve => setTimeout(resolve, 200)); return route.fulfill({ json: { data: session } }).catch(() => {}); }
     if (mode === '401' || mode === '503') return route.fulfill({ status: Number(mode), json: { code: 'TEST_ERROR', message: 'backend-text', traceId: 'server-trace' } });
     if (mode === 'invalid') return route.fulfill({ json: { data: null } });
     return route.fulfill({ json: { data: session } });
   }
   assert.equal(req.method(), 'GET', `Unexpected write: ${path}`);
   return route.fulfill({ json: { data: path === '/me' ? { user: session.user, session: { expiresAt: session.expiresAt } } : [] } });
 });
 for (const [scenario, message] of [['network', '登录连接失败'], ['401', '账号或密码不正确'], ['503', '登录服务暂时不可用'], ['invalid', '登录服务返回异常'], ['timeout', '登录请求超时']]) {
   mode = scenario; await page.goto(base + '/');
   await page.getByLabel('用户名').fill('DO_NOT_LOG_USERNAME'); await page.getByLabel('密码', { exact: true }).fill('DO_NOT_LOG_PASSWORD');
   const before = calls.length;
   if (mode === 'timeout') await page.locator('form').evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
   else await page.getByRole('button', { name: '登录', exact: true }).click();
   await page.getByRole('alert').filter({ hasText: message }).waitFor();
   assert.equal(calls.length, before + 1, 'Single submit, no automatic retries');
   assert.ok(calls.at(-1).traceId.startsWith('login-'));
   await page.getByText('查看登录排查信息', { exact: true }).click();
   const diagnostic = await page.locator('.login-diagnostic pre').innerText();
   assert.doesNotMatch(diagnostic, /DO_NOT_LOG_USERNAME|DO_NOT_LOG_PASSWORD|DO_NOT_LOG_TOKEN|backend-text/);
   assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
   checks.push(scenario);
   if (mode === 'timeout') await page.screenshot({ path: output + '/login-timeout-mobile.png' });
 }
 mode = 'success'; await page.goto(base + '/');
 await page.getByLabel('用户名').fill('DO_NOT_LOG_USERNAME'); await page.getByLabel('密码', { exact: true }).fill('DO_NOT_LOG_PASSWORD');
 await page.getByRole('button', { name: '登录', exact: true }).click(); await page.getByRole('heading', { name: '门店管理', exact: true }).waitFor();
 await page.reload(); await page.getByRole('heading', { name: '门店管理', exact: true }).waitFor();
 checks.push('login and session restore without modern AbortSignal methods or Object.hasOwn');
 assert.deepEqual(errors, []);
 await writeFile(output + '/result.json', JSON.stringify({ status: 'PASSED', mode: 'Mock APIs; actual React UI. No business writes.', checks, errors }, null, 2));
 console.log('PASS admin login browser regression: ' + checks.join(', '));
} finally { await browser.close(); }
