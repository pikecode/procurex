import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const origin = process.env.ADMIN_BASE_URL || 'http://127.0.0.1:4174';
const response = await fetch(`${origin}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: '12345678', client: 'ADMIN_MASTER_DATA_VERIFY' }) });
assert.equal(response.status, 201);
const { data: session } = await response.json();
const directory = 'var/admin-master-data-updates';
await mkdir(directory, { recursive: true });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(session => sessionStorage.setItem('procurex-react-admin-session-v1', JSON.stringify(session)), session);
  await page.goto(`${origin}/suppliers`);
  await page.getByRole('button', { name: '编辑供应商1', exact: true }).waitFor();
  for (const name of ['配送联系人', '配送联系号码']) await page.getByRole('columnheader', { name, exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: /^更多操作/ }).count(), 0);
  for (const name of ['编辑供应商1', '关联商品供应商1', '删除供应商1']) assert.ok(await page.getByRole('button', { name, exact: true }).isVisible());
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 }); await page.waitForTimeout(250);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: `${directory}/suppliers-${width}.png` });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: '编辑供应商1', exact: true }).click();
  await page.getByLabel('配送联系人', { exact: true }).waitFor();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.goto(`${origin}/templates`);
  await page.getByRole('button', { name: '结算配置模板3', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: /^更多操作/ }).count(), 0);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 }); await page.waitForTimeout(250);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: `${directory}/templates-${width}.png` });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: '结算配置模板3', exact: true }).click();
  await page.getByRole('dialog').waitFor();
  let saved;
  await page.route('**/templates/*/settlement-cycles', async route => {
    assert.equal(route.request().method(), 'PUT'); saved = route.request().postDataJSON();
    await route.fulfill({ json: { data: { version: Date.now() } } });
  });
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.ok(saved.rows.length > 0 && saved.rows.every(row => row.settlementCycle));
  await page.goto(`${origin}/stores`);
  for (const action of ['查看', '编辑', '删除']) {
    await page.getByRole('button', { name: `${action}门店1`, exact: true }).waitFor();
  }
  assert.equal(await page.getByRole('button', { name: '更多操作门店1', exact: true }).count(), 0);
  await page.getByRole('button', { name: '编辑门店1', exact: true }).click();
  await page.getByLabel('联系电话', { exact: true }).fill('123');
  await page.getByLabel('联系电话', { exact: true }).blur();
  await page.getByText('请填写正确的11位手机号码', { exact: true }).waitFor();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.goto(`${origin}/products`);
  await page.getByLabel('搜索商品管理', { exact: true }).fill('商品1');
  await page.getByRole('button', { name: '删除商品1', exact: true }).waitFor();
  await page.getByRole('button', { name: '编辑商品1', exact: true }).click();
  await page.getByLabel('商品名称', { exact: true }).fill('商品2');
  await page.getByLabel('商品名称', { exact: true }).blur();
  await page.getByText('商品名称已存在，请使用其他名称', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS: flat supplier/template actions, delivery contacts, mobile validation, duplicate product validation, cycle payload and desktop/mobile screenshots. No business writes.');
} finally {
  await browser.close();
  await fetch(`${origin}/api/v1/auth/logout`, { method: 'POST', headers: { authorization: `Bearer ${session.accessToken}` } });
}
