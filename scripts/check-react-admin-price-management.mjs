import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const user = { id: 'actor', displayName: '价格管理员', roles: ['ADMIN'], scope: { type: 'ADMIN' } };
  const templates = Array.from({ length: 13 }, (_, i) => ({ id: `t${i}`, name: `模板${String(i + 1).padStart(2, '0')}`, associated: i < 12, enabled: true, salesPrice: i < 12 ? '11' : null, inherited: true, scheduled: false }));
  const product = { id: 'p1', name: '测试大米', sku: 'RICE', unit: '袋', referencePrice: '11', isActive: true, suppliers: [{ id: 's1', name: '供应商甲', enabled: true, supplyPrice: '8', templates }, { id: 's2', name: '供应商乙', enabled: true, supplyPrice: '9', templates }] };
  const errors = []; const previews = []; const publishes = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(user => sessionStorage.setItem('procurex-react-admin-session-v1', JSON.stringify({ accessToken: 'fixture', expiresAt: new Date(Date.now() + 3600000).toISOString(), user })), user);
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const fulfill = data => route.fulfill({ json: { data } });
    if (path.endsWith('/me')) return fulfill({ user, session: { expiresAt: new Date(Date.now() + 3600000).toISOString() } });
    if (path.endsWith('/notifications')) return fulfill({ unreadCount: 0, notifications: [] });
    if (path.endsWith('/price-management/history')) return fulfill([]);
    if (path.endsWith('/price-management/preview')) {
      const input = route.request().postDataJSON(); previews.push(input);
      return fulfill({ id: 'batch1', expiresAt: new Date(Date.now() + 900000).toISOString(), templateCount: input.templateIds.length, storeCount: 18, product, warnings: [], nextEffectiveAt: null, changes: input.templateIds.map(id => ({ kind: 'SALES', templateId: id, name: templates.find(t => t.id === id).name, before: '11', after: input.salesPrice, effectiveAt: 'IMMEDIATE' })) });
    }
    if (path.endsWith('/batch1/publish')) {
      publishes.push(path);
      if (publishes.length === 1) return route.fulfill({ status: 503, json: { error: { code: 'RETRY', message: '临时连接失败，请重试' } } });
      return fulfill({ id: 'batch1', status: 'PUBLISHED' });
    }
    if (path.endsWith('/price-management')) return fulfill({ total: 1, templates, products: [product] });
    if (path.endsWith('/categories')) return fulfill([{ id: 'root', name: '食品', parentId: null }, { id: 'child', name: '粮油', parentId: 'root' }]);
    if (path.endsWith('/suppliers')) return fulfill(product.suppliers);
    return fulfill([]);
  });
  await page.goto('http://127.0.0.1:4174/prices');
  await page.getByRole('heading', { name: '统一价格管理', exact: true }).waitFor();
  const navigation = page.getByRole('complementary', { name: '商品分类导航' });
  await navigation.getByRole('button', { name: '展开全部', exact: true }).click();
  await Promise.all([page.waitForResponse(r => r.url().includes('categoryId=child')), navigation.getByText('粮油', { exact: true }).click()]);
  const navBounds = await navigation.boundingBox();
  const productsBounds = await page.locator('.price-products').boundingBox();
  assert.ok(navBounds.x + navBounds.width <= productsBounds.x);
  await page.screenshot({ path: '/private/tmp/price-category-layout.png', fullPage: true });
  assert.equal(await page.locator('.price-matrix .ant-table-tbody > tr[data-row-key]').count(), 2);
  await page.getByText('供应商乙', { exact: true }).waitFor();
  await page.getByRole('button', { name: '修改 测试大米 供应商甲 模板01 售价', exact: true }).click();
  let single = page.getByRole('dialog', { name: /^(修改单个模板售价|统一多个模板价格|调整价格)/ });
  await single.getByText('仅修改：模板01', { exact: true }).waitFor();
  assert.equal(await single.getByRole('checkbox', { name: '商品参考价', exact: true }).count(), 0);
  const priceInput = single.getByLabel('该模板新售价', { exact: true });
  await priceInput.fill('12.34');
  for (const invalid of ['abc', '1e3', '-1', '1.123', '1a2', '123456789012345']) {
    await priceInput.fill(invalid);
    assert.equal(await priceInput.inputValue(), '12.34');
  }
  await single.getByLabel('该模板新售价', { exact: true }).fill('14');
  await single.locator('.ant-drawer-close').click();
  const confirmation = page.getByRole('dialog', { name: '保留未提交的修改？' });
  await confirmation.getByRole('button', { name: '继续编辑', exact: true }).click();
  assert.equal(Number(await single.getByLabel('该模板新售价', { exact: true }).inputValue()), 14);
  await single.locator('.ant-drawer-close').click();
  await page.getByRole('dialog', { name: '保留未提交的修改？' }).getByRole('button', { name: '放弃修改', exact: true }).click();
  await single.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '统一多个模板价格', exact: true }).first().click();
  const drawer = page.getByRole('dialog', { name: /^(修改单个模板售价|统一多个模板价格|调整价格)/ });
  await drawer.getByLabel('所选模板统一新售价', { exact: true }).fill('12.12');
  await drawer.getByLabel('调价原因', { exact: true }).fill('跨页统一售价');
  await drawer.getByRole('checkbox', { name: '全选当前筛选结果（含所有分页）', exact: true }).check();
  await drawer.getByText('已选 12 / 12 个适用模板', { exact: true }).waitFor();
  await drawer.locator('.ant-pagination-item-2').click();
  await drawer.getByText('模板12', { exact: true }).waitFor();
  assert.equal(await drawer.getByText('模板13', { exact: true }).count(), 0);
  await drawer.getByRole('button', { name: '预览修改', exact: true }).click();
  await drawer.getByText('将修改 12 个模板，涉及 18 家门店。已确认订单不受影响。', { exact: true }).waitFor();
  assert.equal(previews.length, 1);
  assert.equal(previews[0].templateIds.length, 12);
  assert.equal(previews[0].supplierId, 's1');
  assert.equal(previews[0].salesPrice, '12.12');
  assert.equal(Object.hasOwn(previews[0], 'supplyPrice'), false);
  await drawer.getByRole('button', { name: '确认发布', exact: true }).click();
  await drawer.getByRole('alert').filter({ hasText: '提交结果暂未确认' }).waitFor();
  await page.waitForFunction(() => !document.querySelector('.ant-drawer .ant-btn-loading'));
  await drawer.getByRole('button', { name: '确认发布', exact: true }).click();
  await drawer.waitFor({ state: 'hidden' });
  assert.equal(publishes.length, 2);
  assert.equal(publishes[0], publishes[1]);
  assert.equal(await page.locator('.price-recently-edited').count(), 2);
  await page.getByText('粮油', { exact: true }).first().waitFor();
  await page.screenshot({ path: '/private/tmp/price-compact-tested.png', fullPage: true });
  assert.deepEqual(errors, []);
  console.log('PASS: multi-supplier expansion, 12-template cross-page selection, unlinked exclusion, two decimals, preview and same-batch retry');
} finally { await browser.close(); }
