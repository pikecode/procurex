import assert from 'node:assert/strict';
import test from 'node:test';
import { PurchaseRequestsService } from '../../apps/api/src/purchase-requests/purchase-requests.service.js';
import { SupplierOrdersService } from '../../apps/api/src/supplier-orders/supplier-orders.service.js';
import { ShipmentsService } from '../../apps/api/src/shipments/shipments.service.js';

test('order APIs sort timestamp and id descending without changing scope filters', async () => {
  let query: any;
  const read = async (input: unknown) => { query = input; return []; };
  const database = { client: { purchaseRequest: { findMany: read }, supplierOrder: { findMany: read }, shipment: { findMany: read } } } as never;
  await new SupplierOrdersService(database).list({ storeId: 'store' });
  assert.deepEqual(query.orderBy, [{ createdAt: 'desc' }, { id: 'desc' }]);
  assert.equal(query.where.storeId, 'store');
  await new PurchaseRequestsService(database, {} as never, {} as never).list({ storeId: 'store' });
  assert.deepEqual(query.orderBy, [{ submittedAt: 'desc' }, { id: 'desc' }]);
  await new ShipmentsService(database).pendingReceipts({ type: 'STORE', storeId: 'store' });
  assert.deepEqual(query.orderBy, [{ shippedAt: 'desc' }, { id: 'desc' }]);
  assert.equal(query.where.supplierOrder.storeId, 'store');
});

test('purchase request detail orders use descending creation time without reversing product or shipment sequence', async () => {
  let query: any;
  const database = { client: { purchaseRequest: { findUnique: async (input: unknown) => { query = input; return null; } } } } as never;
  await assert.rejects(new PurchaseRequestsService(database, {} as never, {} as never).get('missing'));
  assert.deepEqual(query.include.supplierOrders.orderBy, [{ createdAt: 'desc' }, { id: 'desc' }]);
  assert.deepEqual(query.include.items.orderBy, { createdAt: 'asc' });
  assert.deepEqual(query.include.supplierOrders.include.shipments.orderBy, { sequence: 'asc' });
});
