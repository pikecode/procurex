import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const origin = process.env.ADMIN_BASE_URL || 'http://127.0.0.1:4174';
const response = await fetch(`${origin}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: '12345678', client: 'GROUP_AUTHORIZATION_UI_CHECK' }) });
assert.equal(response.status, 201);
const { data: session } = await response.json();
const groups = await (await fetch(`${origin}/api/v1/store-groups`, { headers: { authorization: `Bearer ${session.accessToken}` } })).json();
const group = groups.data.find(row => row.status === 'ACTIVE'); assert.ok(group, 'A local enabled store group is required');
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  await mkdir('var/user-group-authorization', { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(value => sessionStorage.setItem('procurex-react-admin-session-v1', JSON.stringify(value)), session);
  await page.goto(`${origin}/users`);
  await page.getByRole('button', { name: '新增', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('账号', { exact: true }).fill('ui_group_check');
  await dialog.getByLabel('姓名', { exact: true }).fill('界面校验');
  await dialog.getByLabel('密码', { exact: true }).fill('12345678');
  await dialog.getByLabel('角色', { exact: true }).click();
  await page.locator('.ant-select-dropdown:visible').getByText('区域厨政经理', { exact: true }).click();
  await dialog.getByLabel('授权门店分组', { exact: true }).click();
  await page.locator('.ant-select-dropdown:visible').getByText(group.name, { exact: true }).click();
  await dialog.getByText('新增用户', { exact: true }).click();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await dialog.getByLabel('直接授权门店', { exact: true }).isVisible());
    await page.screenshot({ path: `var/user-group-authorization/users-${width}.png` });
  }
  let saved;
  await page.route('**/api/v1/users', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    saved = route.request().postDataJSON();
    await route.fulfill({ json: { data: { id: 'intercepted-ui-only' } } });
  });
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(saved.role, 'REGION_CHEF');
  assert.deepEqual(saved.storeIds, []); assert.deepEqual(saved.storeGroupIds, [group.id]);
  assert.deepEqual(errors, []);
  console.log('PASS: regional chef role, group-only form submission, desktop/mobile layout; user write intercepted');
} finally {
  await browser.close();
  await fetch(`${origin}/api/v1/auth/logout`, { method: 'POST', headers: { authorization: `Bearer ${session.accessToken}` } });
}
