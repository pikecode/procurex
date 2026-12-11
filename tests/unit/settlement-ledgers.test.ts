import assert from 'node:assert/strict';
import test from 'node:test';
import { Decimal } from 'decimal.js';
import { SettlementLedgersService } from '../../apps/api/src/reports/settlement-ledgers.service.js';
function fixture(mode = 'COMPANY_TERM') {
  let query: any;
  const orders = [{ id: 'order', supplierOrderNo: 'SO-1210', storeId: 'store', supplierId: 'supplier', settlementMode: mode, settlementCycleSnapshot: mode === 'COMPANY_TERM' ? 'MONTHLY' : 'IMMEDIATE', status: 'COMPLETED', createdAt: new Date('2026-12-02'), completedAt: new Date('2026-12-05'), firstShippedAt: new Date('2026-12-03'),
    store: { name: '门店' }, supplier: { name: '供应商' }, shipments: [], settlementItemSnapshots: [], fundingAllocations: [{ netPaid: '20' }], paymentAllocations: [],
    items: [{ id: 'item', productId: 'product', quantity: '2', shippedQuantity: '2', receivedQuantity: '2', normalLossQuantity: '0', salesUnitPrice: new Decimal('10'), supplyUnitPrice: new Decimal('8'), product: { name: '菌子', category: { name: '菌类' } }, shipmentItems: [] }] }];
  const service = new SettlementLedgersService({ client: { periodicStatement: {findMany:async()=>[]}, supplierOrder: { findMany: async (value: any) => { query = value; return orders; } }, shipment: { findMany: async () => [] }, auditLog: { findMany: async () => [] } } } as never);
  return { service, query: () => query, orders };
}
test('term view explicitly excludes immediate, balance and credit orders and separates transit amounts', async () => {
  const f = fixture(); const rows = await f.service.list({ from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(f.query().where.settlementMode.in, ['COMPANY_TERM', 'SUPPLIER_TERM']);
  assert.equal(f.query().where.settlementCycleSnapshot.not, 'IMMEDIATE');
  assert.equal(rows[0]!.confirmedAmount, '20.00'); assert.equal(rows[0]!.estimatedAmount, '0.00'); assert.equal(rows[0]!.category, 'TERM');
  f.orders[0]!.status = 'SHIPPED';
  const transit = await f.service.list({ from: '2026-12-01', to: '2026-12-31' });
  assert.equal(transit[0]!.confirmedAmount, '0.00'); assert.equal(transit[0]!.estimatedAmount, '20.00');
});
test('other settlement view includes immediate and account-funded orders without creating payments', async () => {
  const f = fixture('STORED_VALUE');
  const rows = await f.service.list({ from: '2026-12-01', to: '2026-12-31' }, false, 'OTHER');
  assert.deepEqual(f.query().where.OR, [{ settlementMode: { in: ['STORED_VALUE', 'CREDIT'] } }, { settlementCycleSnapshot: 'IMMEDIATE' }]);
  assert.equal(rows[0]!.cycle, 'IMMEDIATE'); assert.equal(rows[0]!.confirmedPaidAmount, '20.00'); assert.equal(rows[0]!.paymentStatus, 'SETTLED');
});
test('account funding is not double-counted with payment allocations and supplier view uses supply amounts', async () => {
  const f = fixture('CREDIT');
  (f.orders[0]!.paymentAllocations as any[]).push({ settlementItemId: Buffer.from(JSON.stringify({ kind: 'STORE_RECEIVABLE' })).toString('base64url'), state: 'CONFIRMED', amount: '20' });
  const store = await f.service.list({ from: '2026-12-01', to: '2026-12-31' }, false, 'OTHER');
  assert.equal(store[0]!.confirmedPaidAmount, '20.00');
  const supplier = await f.service.list({ from: '2026-12-01', to: '2026-12-31', amountBasis: 'SUPPLIER_RECEIVABLE' }, false, 'OTHER');
  assert.equal(supplier[0]!.confirmedAmount, '16.00'); assert.equal(supplier[0]!.confirmedPaidAmount, '0.00');
});
