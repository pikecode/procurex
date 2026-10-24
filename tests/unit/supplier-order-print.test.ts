import assert from 'node:assert/strict';
import test from 'node:test';
import { supplierOrderPrint } from '../../apps/api/src/supplier-orders/supplier-order-print.js';
import { supplierPriceView } from '../../apps/api/src/supplier-orders/supplier-price-privacy.interceptor.js';
import { SupplierOrdersController } from '../../apps/api/src/supplier-orders/supplier-orders.controller.js';

const fixture = (): any => ({ id: '11111111-1111-4111-8111-111111111111', supplierOrderNo: 'SO1', supplierName: '供应商1', storeName: '门店1',
  status: 'SHIPPED', supplierContact: { deliveryContactPhone: '13800000001' }, destination: { address: '收货地址', contactName: '收货人', contactPhone: '13800000002' },
  items: [{ id: 'i1', productName: '商品1', quantity: '10', effectiveQuantity: '10', receivedQuantity: '8', unitName: '袋', salesUnitPrice: '12.345', salesLineAmount: '123.45', supplyUnitPrice: '6', supplyLineAmount: '60' }],
  shipments: [{ id: 'b1', shipmentNo: 'SH1', sequence: 1, shippedAt: '2026-10-24T00:00:00Z', freight: '3.25', items: [{ orderItemId: 'i1', quantity: '4', salesLineAmount: '49.38' }] },
    { id: 'b2', shipmentNo: 'SH2', sequence: 2, shippedAt: '2026-10-24T01:00:00Z', freight: '4.75', items: [{ orderItemId: 'i1', quantity: '6', salesLineAmount: '74.07' }] }] });

test('print uses order sales snapshots, exact batch amounts, freight and a narrow projection', () => {
  const result = supplierOrderPrint(fixture());
  assert.equal(result.total, '131.45'); assert.equal(result.freight, '8.00');
  assert.equal(result.items[0]?.unitPrice, '12.35');
  assert.equal(result.batches[0]?.items[0]?.amount, '49.38');
  assert.equal(result.batches[1]?.items[0]?.quantity, '6');
  assert.equal(result.splitDelivery, true);
  assert.equal(JSON.stringify(result).includes('supplyUnitPrice'), false);
  assert.deepEqual(supplierPriceView(result), result);
  assert.deepEqual(supplierPriceView({ salesUnitPrice: '12', supplyUnitPrice: '6' }), { supplyUnitPrice: '6' });
});
test('completed print totals use received quantities; undispatched orders have no invented shipping date', () => {
  const order = fixture(); order.status = 'COMPLETED';
  order.items[0].salesLineAmount = '98.76';
  assert.equal(supplierOrderPrint(order).total, '106.76');
  order.shipments = []; order.status = 'PUSHED';
  const sheet = supplierOrderPrint(order);
  assert.deepEqual(sheet.batches, []); assert.equal(sheet.freight, '0.00'); assert.equal(sheet.splitDelivery, false);
});
test('whole-order print respects permanent reductions before receipt completion', () => {
  const order = fixture();
  order.deliveryState = 'FINISHED';
  order.items[0].effectiveQuantity = '8'; order.items[0].salesLineAmount = '98.76';
  order.shipments[1].items[0].quantity = '4'; order.shipments[1].items[0].salesLineAmount = '49.38';
  const result = supplierOrderPrint(order);
  assert.equal(result.items[0]?.quantity, '8');
  assert.equal(result.items[0]?.amount, '98.76');
  assert.equal(result.total, '106.76');
  assert.equal(result.batches[0]?.items[0]?.quantity, '4');
  assert.equal(result.batches[0]?.items[0]?.amount, '49.38');
});
test('whole-order print never charges replacement shipment goods a second time', () => {
  const order = fixture();
  order.shipments.push({ ...order.shipments[0], id: 'b3', sequence: 3, freight: '1.00', items: [{ orderItemId: 'i1', quantity: '2', salesLineAmount: '24.69' }] });
  const result = supplierOrderPrint(order);
  assert.equal(result.items[0]?.quantity, '10');
  assert.equal(result.total, '132.45');
  assert.equal(result.freight, '9.00');
});
test('print controller preserves supplier scope and rejects missing binding or foreign order', async () => {
  let scope: unknown;
  const controller = new SupplierOrdersController({ get: async (_: string, value: unknown) => { scope = value; return fixture(); } } as never, {} as never, {} as never, {} as never);
  const req: any = { auth: { user: { roles: ['SUPPLIER'], scope: { type: 'SUPPLIER', supplierId: 's1' } } } };
  await controller.print(req, fixture().id);
  assert.deepEqual(scope, req.auth.user.scope);
  delete req.auth.user.scope.supplierId;
  await assert.rejects(controller.print(req, fixture().id), /Supplier scope/);
  const foreign = new SupplierOrdersController({ get: async () => { throw new Error('Supplier order was not found'); } } as never, {} as never, {} as never, {} as never);
  req.auth.user.scope.supplierId = 's1';
  await assert.rejects(foreign.print(req, fixture().id), /not found/);
});
