import assert from 'node:assert/strict';

const base = process.env.REPORT_SMOKE_BASE || 'https://pr.moshuo.fun';
const password = process.env.REPORT_SMOKE_PASSWORD;
assert.ok(password, 'REPORT_SMOKE_PASSWORD is required');
const usernames = (process.env.REPORT_SMOKE_USERS || 'admin,store1,supplier1,buyer1,fin1').split(',');
const now = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const from = now.slice(0, 8) + '01';
const range = `from=${from}&to=${now}`;
const request = async (path, options = {}) => fetch(`${base}/api/v1${path}`, { ...options, signal: AbortSignal.timeout(20000) });
const cents = value => BigInt(String(value).replace('.', ''));
assert.equal((await request('/health/ready')).status, 200);
assert.equal((await request(`/reports/overview?${range}`)).status, 401);
for (const username of usernames) {
  const response = await request('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password, client: 'REPORT_DEPLOY_READONLY' }) });
  assert.equal(response.status, 201, `${username}: login`);
  const { data: login } = await response.json();
  const headers = { Authorization: `Bearer ${login.accessToken}` };
  const get = async path => {
    const result = await request(path, { headers });
    assert.equal(result.status, 200, `${username}: ${path}`);
    return (await result.json()).data;
  };
  try {
    const options = await get('/reports/options');
    const supplier = login.user.scope?.type === 'SUPPLIER' && !login.user.roles.some(role => ['ADMIN', 'PURCHASER', 'HQ_FINANCE'].includes(role));
    if (supplier) assert.ok(options.suppliers.every(row => row.id === login.user.scope.supplierId));
    if (login.user.scope?.type === 'STORE') assert.ok(options.stores.every(row => row.id === login.user.scope.storeId));
    const overview = await get(`/reports/overview?${range}`);
    await get(`/reports/product-activity?${range}`);
    const bills = await get(`/reports/statements?${range}`);
    assert.ok(Array.isArray(bills.statements), `${username}: statement list`);
    await get('/periodic-statements?todo=true');
    assert.equal(overview.amountBasis, supplier ? 'SUPPLIER_RECEIVABLE' : 'SALES');
    for (const [metric, amountKey, countKey] of [['generated', 'generatedAmount', 'generatedCount'], ['completed', 'completedAmount', 'completedCount'],
      ['inProgress', 'inProgressAmount', 'inProgressCount'], ['termForecast', 'termForecastAmount', null]]) {
      let cursor = null, amount = 0n;
      const ids = new Set();
      let pages = 0;
      do {
        assert.ok(++pages <= 100, 'Unexpected pagination loop');
        const page = await get(`/reports/activity?${range}&metric=${metric}${cursor ? '&cursorDate=' + encodeURIComponent(cursor.date) + '&cursorId=' + encodeURIComponent(cursor.id) : ''}`);
        assert.ok(page.orders.length <= 10);
        assert.equal(page.amountBasis, supplier ? 'SUPPLIER_RECEIVABLE' : 'SALES');
        for (const order of page.orders) {
          assert.ok(!ids.has(order.id), 'Duplicate order across pages');
          ids.add(order.id);
          amount += cents(order.totalAmount);
          assert.ok(order.items.every(item => /^\d+\.\d{2}$/.test(item.unitPrice)));
          assert.ok(!JSON.stringify(order).includes(supplier ? 'salesUnitPrice' : 'supplyUnitPrice'));
        }
        cursor = page.nextCursor;
      } while (cursor);
      assert.equal(amount, cents(overview.totals[amountKey]), `${username}: ${metric} amount matches summary`);
      if (countKey) assert.equal(ids.size, overview.totals[countKey]);
    }
    assert.equal((await request('/reports/overview?from=2026-99-01&to=2026-99-02', { headers })).status, 400);
    assert.equal((await request(`/reports/activity?${range}&metric=bad`, { headers })).status, 400);
    console.log(`PASS ${username}: scoped overview/options, four paginated metrics, totals, invalid input`);
  } finally {
    assert.equal((await request('/auth/logout', { method: 'POST', headers })).status, 201);
  }
}
console.log('PASS: report deployment read-only checks; no business records created or changed');
