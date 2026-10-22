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
