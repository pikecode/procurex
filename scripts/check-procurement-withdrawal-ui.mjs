import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const requestId = '11111111-1111-4111-8111-111111111111';
const orderId = '22222222-2222-4222-8222-222222222222';
const user = { id: requestId, displayName: '验收采购', roles: ['PURCHASER'], scope: { type: 'COMPANY' } };
const expiresAt = new Date(Date.now() + 3600000).toISOString();
const directory = 'var/procurement-withdrawal-ui'; await mkdir(directory, { recursive: true });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
let withdrawn = false;
const detail = () => ({ id: requestId, requestNo: 'PR测试下货单', storeId: 'store', templateId: 'template', status: withdrawn ? 'PENDING_PROCUREMENT' : 'CONFIRMED', paymentStatus: 'UNPAID', version: withdrawn ? 4 : 3,
  salesGoodsAmount: '120.00', supplyGoodsAmount: '100.00', paidAmount: '0.00', shortfallAmount: '0.00', submittedAt: new Date().toISOString(),
  receiptContactName: '收货人1', receiptContactPhone: '13800000001', canWithdraw: !withdrawn,
  withdrawnOrders: withdrawn ? [{ id: orderId, supplierOrderNo: 'SO历史订单1', reason: '调整数量' }] : [], items: [],
  supplierOrders: withdrawn ? [] : [{ id: orderId, supplierOrderNo: 'SO历史订单1', supplierName: '供应商1', status: 'PUSHED', fulfillmentStatus: 'PENDING', salesGoodsAmount: '120.00' }] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(session => sessionStorage.setItem('procurex-react-admin-session-v1', JSON.stringify(session)), { accessToken: 'fixture', expiresAt, user });
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    let data = [];
    if (path === '/me') data = { user, session: { expiresAt } };
    else if (path === '/notifications') data = { unreadCount: 0, notifications: [] };
    else if (path === '/stores') data = [{ id: 'store', name: '门店1', status: 'ACTIVE' }];
    else if (path === '/purchase-requests') data = [detail(), { ...detail(), id: 'returned', requestNo: 'PR退回下货单', returnedToStore: true, status: 'CANCELED', rejectedReason: '请调整数量', supplierOrders: [] }];
    else if (path === `/purchase-requests/${requestId}`) data = detail();
    else if (path.endsWith('/confirmation-preview')) data = { funding: { canConfirm: true, stored: { required: '120', available: '1000', shortfall: '0' }, credit: { required: '0', available: '0', shortfall: '0' } } };
    else if (path.endsWith('/withdraw')) {
      assert.equal(route.request().method(), 'POST'); assert.equal(route.request().postDataJSON().reason, '调整数量'); assert.equal(route.request().postDataJSON().expectedVersion, 3);
      withdrawn = true; data = detail();
    } else assert.equal(route.request().method(), 'GET', 'Unexpected business write');
    await route.fulfill({ json: { data } });
  });
  await page.goto(`http://127.0.0.1:4174/purchase-requests?request=${requestId}`);
  await page.getByRole('button', { name: '撤回采购确认', exact: true }).waitFor();
  await page.getByText('收货人1', { exact: true }).waitFor(); await page.getByText('13800000001', { exact: true }).waitFor();
  await page.getByRole('button', { name: '撤回采购确认', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: '确认撤回', exact: true }).isEnabled(), false);
  await page.getByLabel('撤回原因').fill('调整数量');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 960 }); await page.waitForTimeout(200);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: `${directory}/withdraw-${width}.png` });
  }
  await page.getByRole('button', { name: '确认撤回', exact: true }).click();
  await page.getByText('历史撤回订单：SO历史订单1', { exact: true }).waitFor();
  assert.ok(withdrawn);
  await page.goto('http://127.0.0.1:4174/purchase-requests');
  await page.getByRole('cell', { name: '已退回门店', exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS: recipient details, required withdrawal reason, versioned submit, history, returned list, desktop/mobile layout; mocked writes only.');
} finally { await browser.close(); }
