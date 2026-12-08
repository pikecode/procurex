import assert from 'node:assert/strict';
import test from 'node:test';
import { Decimal } from 'decimal.js';
import { resolveSupplierOrderFulfillmentStatus, effectiveOrderItemQuantity, settledReceiptQuantity, regularShipmentCapacity } from '../../apps/api/src/supplier-orders/fulfillment-status.js';
import { isReceiptItemLocked } from '../../apps/api/src/shipments/shipments.service.js';
import { pendingReceiptKind } from '../../apps/api/src/shipments/receipt-progress.js';

test('pending receipt batches depend on live receipts, returned decisions and order locks', () => {
  const order = { status: 'SHIPPED', fulfillmentStatus: 'SHIPPED', deliveryState: 'FINISHED', deliveryReview: null as unknown };
  const batch = { shippedAt: new Date('2026-10-17T00:00:00Z'), receipts: [] as Array<{ items: Array<{ discrepancy: { status: string; returnRecord?: unknown } | null }> }> };
  assert.equal(pendingReceiptKind(order, batch), 'PENDING');
  batch.receipts = [{ items: [{ discrepancy: null }] }];
  assert.equal(pendingReceiptKind(order, batch), null);
  batch.receipts = [{ items: [{ discrepancy: { status: 'OPEN' } }] }];
  assert.equal(pendingReceiptKind(order, batch), null);
  batch.receipts[0]!.items[0]!.discrepancy = { status: 'RESOLVED', returnRecord: { id: 'return' } };
  assert.equal(pendingReceiptKind(order, batch), 'RETURNED');
  for (const deliveryState of ['DISPUTED', 'DECLINED', 'COMPLETED']) assert.equal(pendingReceiptKind({ ...order, deliveryState }, batch), null);
  assert.equal(pendingReceiptKind({ ...order, deliveryReview: { requestedAt: '2026-10-17T01:00:00Z' } }, batch), null);
  assert.equal(pendingReceiptKind({ ...order, status: 'COMPLETED' }, { ...batch, receipts: [] }), null);
});

test('explicit delivery lifecycle cannot complete from a single full receipt', () => {
  const item = { quantity: new Decimal(10), shippedQuantity: new Decimal(10), receivedQuantity: new Decimal(10), shipmentItems: [], discrepancies: [] };
  assert.equal(resolveSupplierOrderFulfillmentStatus([item], 'IN_PROGRESS'), 'PARTIAL_SHIPPED');
  for (const state of ['FINISHED', 'DISPUTED', 'DECLINED']) assert.equal(resolveSupplierOrderFulfillmentStatus([item], state), 'SHIPPED');
  assert.equal(resolveSupplierOrderFulfillmentStatus([item], 'REPLENISHING'), 'PARTIAL_SHIPPED');
  assert.equal(resolveSupplierOrderFulfillmentStatus([item], 'COMPLETED'), 'COMPLETED');
  assert.equal(effectiveOrderItemQuantity({ ...item, closedQuantity: '2' }).toString(), '8');
});

test('returned receipt blocks completion and cannot reduce the accepted fulfillment target', () => {
  const item = { quantity: new Decimal(3), shippedQuantity: new Decimal(3), receivedQuantity: new Decimal(2), shipmentItems: [],
    discrepancies: [{ missingQuantity: new Decimal(1), status: 'RESOLVED' as const, returnRecord: { id: 'return' } }] };
  assert.equal(resolveSupplierOrderFulfillmentStatus([item]), 'PARTIAL_SHIPPED');
  assert.equal(resolveSupplierOrderFulfillmentStatus([{ ...item, discrepancies: [{ ...item.discrepancies[0]!, returnRecord: undefined }] }]), 'COMPLETED');
  assert.equal(resolveSupplierOrderFulfillmentStatus([{ ...item, receivedQuantity: new Decimal(3), discrepancies: [{ ...item.discrepancies[0]!, status: 'SUPERSEDED' }] }]), 'COMPLETED');
});

test('receipt revisions unlock returned/open items but keep accepted and replenishment rows fixed', () => {
  assert.equal(isReceiptItemLocked([{ discrepancy: { status: 'RESOLVED', returnRecord: { id: 'return' } } }]), false);
  assert.equal(isReceiptItemLocked([{ discrepancy: { status: 'OPEN' } }]), false);
  assert.equal(isReceiptItemLocked([]), false);
  assert.equal(isReceiptItemLocked([{ discrepancy: null }]), true);
  assert.equal(isReceiptItemLocked([{ discrepancy: { status: 'SUPERSEDED', returnRecord: {} } }, { discrepancy: null }]), true);
  assert.equal(isReceiptItemLocked([{ discrepancy: { status: 'RESOLVED' } }]), true);
  assert.equal(isReceiptItemLocked([{ discrepancy: { status: 'REPLENISH_PENDING' } }]), true);
  assert.equal(isReceiptItemLocked([{ discrepancy: { status: 'SUPERSEDED', returnRecord: {} } }]), false);
});


test('billing quantity is capped while exact shipment capacity retains negative overdelivery',()=>{assert.equal(settledReceiptQuantity({quantity:'5',receivedQuantity:'5.5'}).toString(),'5');assert.equal(settledReceiptQuantity({quantity:'5',receivedQuantity:'4',normalLossQuantity:'1.5'}).toString(),'5');assert.equal(settledReceiptQuantity({quantity:'5',receivedQuantity:'4'}).toString(),'4');assert.equal(regularShipmentCapacity({quantity:'5',shippedQuantity:'5.5',shipmentItems:[]}).toString(),'-0.5');});

test('accepted shortages consume free overdelivery before reducing the bill',()=>{const base={quantity:new Decimal(5),freeOverdeliveryQuantity:'0.5',shipmentItems:[],discrepancies:[{missingQuantity:new Decimal('0.5'),status:'RESOLVED' as const}]};assert.equal(effectiveOrderItemQuantity(base).toString(),'5');base.discrepancies[0]!.missingQuantity=new Decimal('1');assert.equal(effectiveOrderItemQuantity(base).toString(),'4.5');});

test('explicit supplier RETURN unlocks the pending queue even without a legacy return record',()=>{
 const order={status:'SHIPPED',fulfillmentStatus:'SHIPPED',deliveryState:'FINISHED',deliveryReview:null};
 assert.equal(pendingReceiptKind(order,{shippedAt:new Date(),receipts:[{exceptionStatus:'RETURNED',items:[{discrepancy:{status:'OPEN'}}]}]}),'RETURNED');
});

test('paid overdelivery requires explicit opt-in and remains bounded by dispatched extra quantity', () => {
  const item = { quantity: '4', receivedQuantity: '4.8', freeOverdeliveryQuantity: '0.8' };
  assert.equal(settledReceiptQuantity(item).toString(), '4');
  assert.equal(settledReceiptQuantity({ ...item, paidOverdelivery: false }).toString(), '4');
  assert.equal(settledReceiptQuantity({ ...item, paidOverdelivery: true }).toString(), '4.8');
  assert.equal(settledReceiptQuantity({ ...item, paidOverdelivery: true, receivedQuantity: '5.2' }).toString(), '4.8');
  assert.equal(settledReceiptQuantity({ ...item, paidOverdelivery: true, receivedQuantity: '3.7' }).toString(), '3.7');
  assert.equal(settledReceiptQuantity({ ...item, paidOverdelivery: true, receivedQuantity: '4.5', normalLossQuantity: '0.3' }).toString(), '4.8');
});
