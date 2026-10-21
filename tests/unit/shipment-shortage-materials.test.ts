import assert from 'node:assert/strict';
import test from 'node:test';
import { SupplierOrdersService } from '../../apps/api/src/supplier-orders/supplier-orders.service.js';

test('short shipment requires a note including omitted product rows, while images are optional', async () => {
  const reachedTransaction = new Error('passed-shortage-validation');
  const service = new SupplierOrdersService({ client: { supplierOrder: { findUniqueOrThrow: async () => ({
    items: [{ id: 'one', quantity: '5', shippedQuantity: '0', replenishmentGaps: [] }, { id: 'two', quantity: '3', shippedQuantity: '0', replenishmentGaps: [] }], shipments: []
  }) }, $transaction: async () => { throw reachedTransaction; } } } as never);
  service.shipmentPreview = async () => ({ items: [{ orderItemId: 'one', remainingQuantityAfter: '0', gapAllocations: [] }] }) as never;
  await assert.rejects(service.createShipment('order', 1, {
    freight: '0', items: [{ orderItemId: 'one', shipQuantity: '5', permanentlyReduceQuantity: '0' }]
  }), /填写备注/);
  for (const materials of [{ evidenceFileIds: ['proof'] }, { note: '   ', evidenceFileIds: ['proof'] }]) {
    await assert.rejects(service.createShipment('order', 1, {
      freight: '0', ...materials, items: [{ orderItemId: 'one', shipQuantity: '5', permanentlyReduceQuantity: '0' }]
    }), /填写备注/);
  }
  await assert.rejects(service.createShipment('order', 1, { note: '库存不足', freight: '0', items: [{ orderItemId: 'one', shipQuantity: '5', permanentlyReduceQuantity: '0' }] }), error => error === reachedTransaction);
});

test('submitted shipment quantities are locked for the supplier regardless of receipt progress', async () => {
  const service = new SupplierOrdersService({ client: { shipment: { findFirst: async () => ({ id: 'batch' }) } } } as never);
  await assert.rejects(service.reviseShipment('order', 'batch', { expectedOrderVersion: 1, expectedRevision: 0, items: [] }, { type: 'SUPPLIER', supplierId: 'supplier' }), (error: any) => error.getResponse?.().code === 'SHIPMENT_QUANTITY_LOCKED');
});
