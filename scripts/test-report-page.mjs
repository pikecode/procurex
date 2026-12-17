import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

function loadModule(path) {
  const module = { exports: {} };
  vm.runInNewContext(readFileSync(path, 'utf8'), { module });
  return module.exports;
}
const period = loadModule('apps/miniprogram/utils/report-period.js');
const view = loadModule('apps/miniprogram/utils/store-view.js');
const totals = { generatedAmount: '100.00', generatedCount: 1, completedAmount: '0.00', completedCount: 0,
  inProgressAmount: '100.00', inProgressCount: 1, termForecastAmount: '100.00' };
const order = id => ({ id, supplierOrderNo: id, createdAt: '2026-10-10T00:00:00Z', items: [{ id: id + '-item', quantity: '2.000000' }] });

function page(request, overrides = {}) {
  let instance;
  const api = { currentUser: () => ({ id: 'user1', roles: ['STORE'], scope: { storeId: 'store1' } }), request, ...overrides };
  vm.runInNewContext(readFileSync('apps/miniprogram/pages/reports/index.js', 'utf8'), {
    Page: definition => { instance = definition; }, wx: { redirectTo() {}, stopPullDownRefresh() {} },
    require: path => path.includes('report-period') ? period : path.includes('store-view') ? view : api,
  });
  instance.setData = function (value) { Object.assign(this.data, value); };
  instance.onLoad();
  return instance;
}
const tap = (id, extra = {}) => ({ currentTarget: { dataset: { id, ...extra } } });

test('calendar periods handle leap months and cross-year quarters', () => {
  assert.equal(period.month('2024-02').to, '2024-02-29');
  assert.equal(period.quarter(2026, 4).to, '2026-12-31');
  assert.equal(period.quarters('2026-01-01')[1].from, '2025-10-01');
  assert.throws(() => period.month('2026-13'));
  assert.equal(view.reportRangeError(period.quarter(2026, 1)), '');
});

test('shared report applies filters explicitly and paginates complete orders', async () => {
  const paths = [];
  const instance = page(async path => {
    paths.push(path);
    if (path === '/reports/options') return { stores: [{ id: 'store1', name: '门店1' }, { id: 'store2', name: '门店2' }], suppliers: [] };
    if (path.startsWith('/reports/overview')) return { totals };
    return { orders: [order(path.includes('cursorId') ? 'order2' : 'order1')], nextCursor: path.includes('cursorId') ? null : { id: 'order1', date: '2026-10-10T00:00:00.000Z' } };
  });
  await instance.onShow();
  assert.equal(instance.data.tiles.length, 4);
  assert.equal(instance.data.orders[0].items[0].quantityText, '2');
  instance.chooseEntity({ currentTarget: { dataset: { field: 'storeIndex' } }, detail: { value: '2' } });
  assert.equal(instance.data.filters.storeId, '');
  await instance.query();
  assert.equal(instance.data.filters.storeId, 'store2');
  assert.ok(paths.at(-1).includes('storeId=store2'));
  await instance.nextOrders();
  assert.deepEqual(Array.from(instance.data.orders, row => row.id), ['order1', 'order2']);
  await instance.chooseMetric(tap('completed'));
  assert.equal(instance.data.metric, 'completed');
  assert.ok(paths.at(-1).includes('metric=completed'));
});

test('role switching or hiding page discards stale totals and orders', async () => {
  const pendingResolutions = [];
  let user = { id: 'one', roles: ['SUPPLIER'] };
  const instance = page(() => new Promise(done => { pendingResolutions.push(done); }), { currentUser: () => user });
  const pending = instance.query();
  user = { id: 'two', roles: ['STORE'] };
  for (const resolve of pendingResolutions.splice(0)) resolve({ totals, orders: [], nextCursor: null });
  await pending;
  assert.equal(instance.data.overview, null);
  const other = page(() => new Promise(done => { pendingResolutions.push(done); }));
  const request = other.query();
  other.onHide();
  for (const resolve of pendingResolutions) resolve({ totals, orders: [], nextCursor: null });
  await request;
  assert.equal(other.data.overview, null);
});

test('scope option failure stays visible without replacing it with an unfiltered query', async () => {
  let requests = 0;
  const instance = page(async () => { requests++; throw new Error('授权范围读取失败'); });
  await instance.onShow();
  assert.equal(requests, 1);
  assert.equal(instance.data.error, '授权范围读取失败');
  assert.equal(instance.data.optionsLoading, false);
});

test('custom invalid dates never issue report requests', async () => {
  let count = 0;
  const instance = page(async () => { count++; });
  instance.setData({ draft: { from: '2026-99-01', to: '2026-99-02' } });
  await instance.query();
  assert.equal(count, 0);
  assert.ok(instance.data.error);
});

test('product section aggregates all results and filters parent categories and status without mixing dates', async () => {
  const paths = [];
  const instance = page(async path => {
    paths.push(path);
    if (path.startsWith('/reports/product-activity')) return { products: [
      { key: 'p:bag', productId: 'p', productName: '大米', unitId: 'bag', unitName: '袋', categoryId: 'child', categoryName: '大米', parentCategoryId: 'root', parentCategoryName: '粮油', completedQuantity: '8', inProgressQuantity: '2', totalQuantity: '10' },
      { key: 'q:box', productId: 'q', productName: '纸巾', unitName: '箱', categoryId: 'other', categoryName: '日用', completedQuantity: '0', inProgressQuantity: '4', totalQuantity: '4' } ] };
    return { orders: [order('trace')], nextCursor: null };
  });
  await instance.changeSection(tap('products'));
  assert.equal(instance.data.visibleProducts.length, 2);
  instance.chooseCategory({ detail: { value: '1' } });
  assert.equal(instance.data.visibleProducts.length, 1);
  instance.chooseProductState(tap('completed'));
  await instance.traceProduct(tap('p:bag'));
  assert.ok(paths.at(-1).includes('metric=generated'));
  assert.ok(paths.at(-1).includes('productState=completed'));
  assert.ok(paths.at(-1).includes('productUnitId=bag'));
});

test('statement detail preserves list filters and opens a readonly source order', async () => {
  const paths = [];
  const instance = page(async path => {
    paths.push(path);
    if (path.startsWith('/reports/statements?')) return { statements: [{ id: 'bill', kind: 'DIRECT', supplierName: '供应商1', periodStart: '2026-10-01', periodEndExclusive: '2026-10-16', cycle: 'HALF_MONTHLY', settlementStatus: 'OPEN' }], inTransitOrders: [], payableAmount: '70.00' };
    if (path.startsWith('/reports/statements/')) return { lines: [{ supplierOrderId: 'order1' }], products: [] };
    return { id: 'order1', items: [] };
  });
  await instance.changeSection(tap('statements'));
  instance.chooseStatementState(tap('OPEN'));
  await instance.openStatement(tap('DIRECT:bill'));
  await instance.openOrder(tap('order1'));
  assert.equal(instance.data.detailOrder.id, 'order1');
  instance.closeOrder(); assert.equal(instance.data.selectedStatement.id, 'bill');
  instance.closeStatement(); assert.equal(instance.data.statementState, 'OPEN');
  assert.ok(paths.every(path => !path.includes('payments')));
});

test('profit tab is limited to existing company permissions, never store or supplier roles', async () => {
  const request = async path => path === '/reports/options' ? { stores: [], suppliers: [] } : path.includes('/overview') ? { totals } : { orders: [], nextCursor: null };
  const instance = page(request);
  await instance.onShow();
  assert.equal(instance.data.sections.some(row => row.id === 'profit'), false);
  const company = page(request, { currentUser: () => ({ id: 'finance', roles: ['HQ_FINANCE'] }) });
  await company.onShow(); assert.equal(company.data.sections.some(row => row.id === 'profit'), true);
});

function ledgerPage(request, currentUser = () => ({ id: 'one', roles: ['STORE'], scope: { type: 'STORE', storeId: 's1' } })) {
  let instance;
  vm.runInNewContext(readFileSync('apps/miniprogram/pages/settlement-ledgers/index.js', 'utf8'), {
    Page: definition => { instance = definition; }, wx: { redirectTo() {}, stopPullDownRefresh() {} },
    require: path => path.includes('report-period') ? period : path.includes('store-view') ? view : { request, currentUser },
  });
  instance.setData = function(value) { Object.assign(this.data, value); };
  instance.onLoad();
  return instance;
}

test('ledger option failure prevents an unrestricted follow-up query', async () => {
  const paths = [];
  const instance = ledgerPage(async path => { paths.push(path); throw new Error('范围不可用'); });
  await instance.onShow(); await instance.query();
  assert.deepEqual(paths, ['/reports/options']); assert.equal(instance.data.error, '范围不可用');
});

test('ledger discards results after hiding or scope changes within the same account', async () => {
  let user = { id: 'one', roles: ['STORE'], scope: { storeId: 's1' } }, resolve;
  const instance = ledgerPage(async path => path === '/reports/options' ? { stores: [], suppliers: [] } : new Promise(done => { resolve = done; }), () => user);
  const loading = instance.onShow(); await new Promise(done => setImmediate(done));
  user = { ...user, scope: { storeId: 's2' } };
  resolve([{ id: 'private-old-scope', orders: [] }]); await loading;
  assert.equal(instance.data.rows.length, 0);
  instance.onHide(); assert.equal(instance.data.selected, null); assert.equal(instance.data.optionsReady, false);
});

test('ledger validates date range and retains complete order details for independent filters', async () => {
  const instance = ledgerPage(async path => path === '/reports/options' ? { stores: [], suppliers: [] } : [{ id: 'bill', cycle: 'MONTHLY', products: [{ productName: '菌子', categoryName: '菌类' }], orders: [{ id: 'a', provisional: false, hasException: false }, { id: 'b', provisional: true, hasException: true }] }]);
  await instance.onShow(); instance.open({ currentTarget: { dataset: { id: 'bill' } } });
  instance.orderFilter({ currentTarget: { dataset: { filter: 'exception' } } });
  assert.deepEqual(Array.from(instance.data.orders, row => row.id), ['b']);
  instance.setData({ from: 'invalid' }); await instance.query(); assert.ok(instance.data.error);
});

test('1210 billing categories query independently and clear prior-category rows', async () => {
  const calls = [];
  const instance = ledgerPage(async path => { calls.push(path); return path === '/reports/options' ? { stores: [], suppliers: [] } : [{ id: path.includes('category=OTHER') ? 'other' : 'term', cycle: 'IMMEDIATE', products: [], orders: [], paymentStatus: 'SETTLED' }]; });
  await instance.onShow(); assert.ok(calls.at(-1).includes('category=TERM'));
  await instance.chooseBillingCategory({ currentTarget: { dataset: { category: 'OTHER' } } });
  assert.ok(calls.at(-1).includes('category=OTHER')); assert.equal(instance.data.visible[0].id, 'other');
  instance.choosePayment({ currentTarget: { dataset: { status: 'OPEN' } } }); assert.equal(instance.data.visible.length, 0);
  instance.choosePayment({ currentTarget: { dataset: { status: 'SETTLED' } } }); assert.equal(instance.data.visible.length, 1);
});

test('1210 ledger details default to product statistics and switch tabs without losing the source data', async () => {
  const instance = ledgerPage(async path => path === '/reports/options' ? { stores: [], suppliers: [] } : [{ id: 'bill', cycle: 'MONTHLY', products: [{ productName: '菌子', categoryName: '菌类' }], orders: [{ id: 'a', provisional: true, hasException: true }] }]);
  await instance.onShow(); instance.open({ currentTarget: { dataset: { id: 'bill' } } });
  assert.equal(instance.data.detailTab, 'products'); assert.equal(instance.data.products.length, 1);
  instance.chooseDetailTab({ currentTarget: { dataset: { tab: 'orders' } } });
  assert.equal(instance.data.detailTab, 'orders'); assert.equal(instance.data.orders.length, 1);
});

test('1212 ledger drill-down respects filters and clears the open order on hide', async () => {
  const instance = ledgerPage(async path => path === '/reports/options' ? { stores: [], suppliers: [] } :
    [{ id: 'bill', products: [], orders: [{ id: 'a', provisional: false }, { id: 'b', provisional: true, hasException: true }] }]);
  instance.onLoad(); await instance.onShow();
  instance.open(tap('bill'));
  instance.chooseDetailTab({ currentTarget: { dataset: { tab: 'orders' } } });
  instance.orderFilter({ currentTarget: { dataset: { filter: 'exception' } } });
  instance.openOrder(tap('a')); assert.equal(instance.data.detailOrder, null);
  instance.openOrder(tap('b')); assert.equal(instance.data.detailOrder.id, 'b');
  instance.closeOrder(); assert.equal(instance.data.orderFilter, 'exception');
  instance.openOrder(tap('b')); instance.onHide();
  assert.equal(instance.data.detailOrder, null);
});
