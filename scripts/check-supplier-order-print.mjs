import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

// Isolated browser fixtures: no real order or finance mutations.
const output = '/tmp/procurex-supplier-print'; await mkdir(output, { recursive: true });
const user = { id: 'user1', displayName: '供应商1', roles: ['SUPPLIER'], scope: { type: 'SUPPLIER', supplierId: 'supplier1' } };
const line = { id: 'item1', name: '东北大米', unit: '袋', quantity: '10', unitPrice: '20.00', amount: '200.00' };
const order = { id: 'order1', supplierId: 'supplier1', supplierOrderNo: 'SO202610240001', storeId: 'store1', storeName: '门店1', status: 'SHIPPED', fulfillmentStatus: 'SHIPPED', supplyGoodsAmount: '150.00', supplyTotalAmount: '158.00', createdAt: '2026-10-24T00:00:00Z', items: [] };
const sheet = { id: order.id, no: order.supplierOrderNo, supplierName: '供应商1', storeName: '门店1', deliveryPhone: '13800000001', destination: { address: '广东省深圳市南山区门店路1号', contactName: '店长1', contactPhone: '13800000002' }, items: [line], freight: '8.00', total: '208.00', splitDelivery: true,
  batches: [{ id: 'batch1', no: 'SH1', sequence: 1, date: order.createdAt, freight: '3.00', items: [{ ...line, quantity: '4', amount: '80.00' }] }, { id: 'batch2', no: 'SH2', sequence: 2, date: '2026-10-25T00:00:00Z', freight: '5.00', items: [{ ...line, quantity: '6', amount: '120.00' }] }] };
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
let reads = 0, deny = false; const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } }); page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(user => { sessionStorage.setItem('procurex-react-admin-session-v1', JSON.stringify({ accessToken: 'fixture', expiresAt: new Date(Date.now() + 3600000).toISOString(), user })); window.print = () => { window.__printCalls = (window.__printCalls || 0) + 1; }; }, user);
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    assert.equal(route.request().method(), 'GET');
    const data = data => route.fulfill({ json: { data } });
    if (path === '/me') return data({ user, session: { expiresAt: new Date(Date.now() + 3600000).toISOString() } });
    if (path === '/notifications') return data({ unreadCount: 0, notifications: [] });
    if (path === '/supplier-orders') return data([order]);
    if (path === '/supplier-orders/order1/print') { reads++; if (deny) return route.fulfill({ status: 404, json: { message: '订单已不可访问' } }); return data(sheet); }
    throw new Error(`Unexpected ${path}`);
  });
  await page.goto('http://127.0.0.1:4174/supplier-orders');
  await page.getByRole('button', { name: `打印销售单${order.supplierOrderNo}`, exact: true }).click();
  const article = page.locator('.supplier-print-sheet'); await article.getByText('供应商1 销售单', { exact: true }).waitFor();
  await article.getByText('第 2 批 · SH2', { exact: true }).waitFor();
  await page.waitForTimeout(350);
  assert.ok((await article.innerText()).includes('当批合计：¥125.00'));
  assert.equal(await article.locator('tbody td:nth-child(6)').innerText(), '');
  await page.screenshot({ path: `${output}/preview-a4.png`, fullPage: true });
  const beforePrintReads = reads;
  await page.getByRole('button', { name: '打印', exact: true }).click();
  await page.waitForFunction(() => window.__printCalls === 1);
  assert.equal(reads, beforePrintReads + 1); assert.equal(await page.evaluate(() => window.__printCalls), 1);
  await page.emulateMedia({ media: 'print' });
  await page.pdf({ path: `${output}/a4.pdf`, preferCSSPageSize: true });
  await page.emulateMedia({ media: 'screen' });
  await page.getByLabel('打印纸张').click(); await page.getByText('三联纸 241×140mm', { exact: true }).last().click();
  await page.emulateMedia({ media: 'print' }); await page.pdf({ path: `${output}/continuous.pdf`, preferCSSPageSize: true });
  await page.emulateMedia({ media: 'screen' });
  await page.getByLabel('打印范围').click(); await page.getByText('整张订单', { exact: true }).last().click();
  assert.equal(await article.getByText('当批合计：¥125.00').count(), 0);
  assert.ok((await article.innerText()).includes('订单合计：¥208.00'));
  assert.equal(await article.getByRole('columnheader', { name: '订单数量', exact: true }).count(), 1);
  assert.match(await article.locator('dl').innerText(), /2026\/10\/24.*至.*2026\/10\/25/);
  assert.ok((await article.innerText()).includes('共 2 批发货'));
  await page.waitForTimeout(350);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: `${output}/preview-mobile.png`, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1050 });
  sheet.items = Array.from({ length: 45 }, (_, i) => ({ ...line, id: `item${i}`, name: `商品${i + 1}` }));
  await page.getByRole('button', { name: '打印', exact: true }).click();
  await page.waitForFunction(() => window.__printCalls === 2);
  await page.emulateMedia({ media: 'print' }); await page.pdf({ path: `${output}/multipage.pdf`, preferCSSPageSize: true });
  await page.emulateMedia({ media: 'screen' });
  deny = true; await page.getByRole('button', { name: '打印', exact: true }).click();
  await page.getByText('订单已不可访问', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.__printCalls), 2);
  assert.equal(await article.count(), 0); assert.equal(await page.getByRole('button', { name: '打印', exact: true }).isDisabled(), true);
  assert.deepEqual(errors, []);
  await writeFile(`${output}/result.json`, JSON.stringify({ reads, checks: ['default latest batch', 'amounts with freight', 'blank receipt column', 'refresh before print', 'A4 and continuous PDFs', 'whole order', 'failure blocks stale print'], errors }, null, 2));
  console.log(`Supplier print browser checks passed: ${output}`);
} finally { await browser.close(); }
