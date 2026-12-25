import { changeCompletedOrderPrices } from '../../apps/api/src/supplier-orders/manual-order-prices.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { SupplierOrdersService } from '../../apps/api/src/supplier-orders/supplier-orders.service.js';
import { ShipmentsService } from '../../apps/api/src/shipments/shipments.service.js';
import { reviewDelivery, transitionDelivery, type DeliveryAction, type DeliveryInput } from '../../apps/api/src/supplier-orders/delivery-workflow.js';
import { lockFundingRequest, synchronizeRequestFunding } from '../../apps/api/src/purchase-requests/request-funding.js';
import { DirectStatementsService } from '../../apps/api/src/direct-statements/direct-statements.service.js';
import { StoreStatementsService } from '../../apps/api/src/store-statements/store-statements.service.js';
import { SupplierStatementsService } from '../../apps/api/src/supplier-statements/supplier-statements.service.js';

type Mode = 'STORED_VALUE' | 'CREDIT' | 'COMPANY_TERM' | 'SUPPLIER_TERM';
const connectionString = process.env.DATABASE_URL ?? 'postgresql://procurex:procurex_local_only@127.0.0.1:55438/procurex?schema=public';
async function fixture(mode: Mode, run: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const code = `BD${randomUUID().slice(0, 8)}`;
  try { await run(await setup(db, code, mode)); }
  finally {
    const ids = (await db.store.findMany({ where: { code }, select: { id: true } })).map(row => row.id);
    const own = { storeId: { in: ids } };
    await db.userScope.deleteMany({ where: { user: { username: code } } });
    await db.fileObject.deleteMany({ where: { owner: { username: code } } });
    await db.adjustmentDocument.deleteMany({ where: { storeId: { in: ids } } });
    await db.priceChangeAdjustment.deleteMany({ where: { orderItem: { supplierOrder: own } } });
    await db.clearingItem.deleteMany({ where: { clearing: own } });
    await db.clearingDocument.deleteMany({ where: own });
    await db.fundingAllocation.deleteMany({ where: own });
    await db.accountLedger.deleteMany({ where: { account: own } });
    await db.shipmentGapAllocation.deleteMany({ where: { shipmentItem: { shipment: { supplierOrder: own } } } });
    await db.replenishmentGap.deleteMany({ where: { orderItem: { supplierOrder: own } } });
    await db.discrepancyReturn.deleteMany({ where: { orderItem: { supplierOrder: own } } });
    await db.discrepancy.deleteMany({ where: { orderItem: { supplierOrder: own } } });
    await db.receiptExceptionReply.deleteMany({ where: { receipt: { shipment: { supplierOrder: own } } } });
    await db.receipt.deleteMany({ where: { shipment: { supplierOrder: own } } });
    await db.shipmentRevisionItem.deleteMany({ where: { shipmentItem: { shipment: { supplierOrder: own } } } });
    await db.shipmentRevision.deleteMany({ where: { shipment: { supplierOrder: own } } });
    await db.shipmentItem.deleteMany({ where: { shipment: { supplierOrder: own } } });
    await db.shipment.deleteMany({ where: { supplierOrder: own } });
    await db.supplierOrder.deleteMany({ where: own });
    await db.purchaseRequest.deleteMany({ where: own });
    await db.priceScope.deleteMany({ where: { supplier: { code } } });
    await db.orderTemplate.deleteMany({ where: { code } });
    await db.product.deleteMany({ where: { category: { code } } });
    await db.supplier.deleteMany({ where: { code: { in: [code, code + '-other'] } } });
    await db.storeAccount.deleteMany({ where: own });
    await db.store.deleteMany({ where: { code } });
    await db.category.deleteMany({ where: { code } });
    await db.unit.deleteMany({ where: { code } });
    await db.user.deleteMany({ where: { username: code } });
    await db.$disconnect();
  }
}

async function setup(db: PrismaClient, code: string, mode: Mode) {
  const actor = await db.user.create({ data: { username: code, displayName: code } });
  const proof = async (purpose = 'SHIPMENT_ADJUSTMENT') => db.fileObject.create({ data: { filename: 'shipment.jpg', mimeType: 'image/jpeg', sizeBytes: 1, objectKey: randomUUID(), uploadTokenHash: 'fixture', purpose, status: 'READY', ownerId: actor.id } });
  const store = await db.store.create({ data: { code, name: code } });
  const supplier = await db.supplier.create({ data: { code, name: code, deliveryMode: 'SELF', defaultSettlementMode: mode, defaultSettlementCycle: 'MONTHLY' } });
  const category = await db.category.create({ data: { code, name: code } });
  const unit = await db.unit.create({ data: { code, name: code } });
  const template = await db.orderTemplate.create({ data: { code, name: code } });
  const products = [];
  for (let i = 0; i < 2; i++) {
    const product = await db.product.create({ data: { sku: `${code}${i}`, name: `${code}${i}`, categoryId: category.id, baseUnitId: unit.id } });
    products.push(product);
    const scope = await db.priceScope.create({ data: { productId: product.id, supplierId: supplier.id } });
    await db.priceVersion.create({ data: { scopeId: scope.id, salesPrice: '10', supplyPrice: '8', effectiveAt: new Date('2000-01-01') } });
  }
  await db.storeAccount.create({ data: { storeId: store.id, balance: '1000', creditLimit: '1000' } });
  const lines = products.map(product => ({ productId: product.id, quantity: '10', salesUnitPrice: '10', supplyUnitPrice: '8', salesLineAmount: '100', supplyLineAmount: '80' }));
  const request = await db.purchaseRequest.create({ data: { requestNo: code, storeId: store.id, templateId: template.id, status: 'CONFIRMED', storedValueOnReceipt: true,
    salesGoodsAmount: '200', supplyGoodsAmount: '160', items: { create: lines.map(line => ({ ...line, supplierId: supplier.id })) } } });
  const order = await db.supplierOrder.create({ data: { supplierOrderNo: code, requestId: request.id, storeId: store.id, supplierId: supplier.id, settlementMode: mode,
    status: 'PUSHED', salesGoodsAmount: '200', supplyGoodsAmount: '160', items: { create: lines } }, include: { items: true } });
  await db.$transaction(async tx => { await lockFundingRequest(tx, store.id, request.id); await synchronizeRequestFunding(tx, request.id, { initial: true, sourceId: request.id }); });
  const shipping = new SupplierOrdersService({ client: db } as never);
  const receiving = new ShipmentsService({ client: db } as never);
  const current = () => db.supplierOrder.findUniqueOrThrow({ where: { id: order.id } });
  const act = async (action: DeliveryAction, input: Omit<DeliveryInput, 'expectedVersion'> = {}) => {
    const row = await current();
    return db.$transaction(tx => transitionDelivery(tx, order.id, action, { expectedVersion: row.version, ...input }, undefined, actor.id));
  };
  const ship = async (indices: number[], amount = '10', completeDelivery = true, note?: string) => {
    const row = await current();
    return shipping.createShipment(order.id, row.version, { completeDelivery, freight: '0', note, ...(note ? { evidenceFileIds: [(await proof()).id] } : {}),
      items: indices.map(index => ({ orderItemId: order.items[index]!.id, shipQuantity: amount, permanentlyReduceQuantity: '0' })) }, undefined, undefined, actor.id);
  };
  const receive = async (batch: Awaited<ReturnType<typeof ship>>, amount = '10') => receiving.createReceipt(batch.id, {
    note: '到货核对', evidenceFileIds: [(await proof('RECEIPT')).id],
    ...(batch.items.some(item => Number(amount) < Number(item.quantity)) ? { hasException: true, evidenceFileIds: [(await proof('RECEIPT')).id] } : {}),
    expectedOrderVersion: (await current()).version, expectedReceiptRevision: 0,
    items: batch.items.map(item => ({ shipmentItemId: item.id, receivedQuantity: amount })),
  }, undefined, actor.id);
  return { db, store, supplier, order, request, shipping, receiving, current, act, ship, receive, proof, actor };
}

test('quality receipt stores an exception at full quantity and exposes its remark and evidence to supplier', () => fixture('COMPANY_TERM', async f => {
  const role = await f.db.role.upsert({where:{code:'SUPPLIER'},update:{},create:{code:'SUPPLIER',name:'供应商'}});
  await f.db.userRole.create({ data: { userId: f.actor.id, roleId: role.id } });
  await f.db.userScope.create({ data: { userId: f.actor.id, scopeType: 'SUPPLIER', supplierId: f.supplier.id } });
  const batch = await f.ship([0, 1]);
  const proof = await f.proof('RECEIPT');
  const input = { expectedOrderVersion: (await f.current()).version, expectedReceiptRevision: 0, hasException: true,
    items: batch.items.map(item => ({ shipmentItemId: item.id, receivedQuantity: '10' })), evidenceFileIds: [proof.id] };
  await assert.rejects(f.receiving.createReceipt(batch.id, input, undefined, f.actor.id), /异常收货备注/);
  await assert.rejects(f.receiving.createReceipt(batch.id, { ...input, note: '包装破损', evidenceFileIds: [] }, undefined, f.actor.id), /上传收货凭证/);
  const receipt = await f.receiving.createReceipt(batch.id, { ...input, note: '数量齐全，包装破损' }, undefined, f.actor.id);
  assert.equal(receipt.hasException, true);
  assert.equal(receipt.exceptionStatus, 'SUBMITTED');
  const notices = await f.db.notification.findMany({ where: { recipientId: f.actor.id, eventKey: `RECEIPT_DISCREPANCY:${receipt.id}` } });
  assert.equal(notices.length, 1);
  assert.equal((notices[0]!.payload as { supplierOrderId: string }).supplierOrderId, f.order.id);
  assert.equal((await f.shipping.list({ supplierId: f.supplier.id }))[0]!.pendingSupplierReceiptExceptionCount, 1);
  assert.ok(receipt.items.every(item => item.receivedQuantity === '10'));
  const detail = await f.receiving.get(batch.id);
  assert.equal(detail.receiptHasException, true);
  assert.equal(detail.receiptNote, '数量齐全，包装破损');
  const order = await f.shipping.get(f.order.id, { type: 'SUPPLIER', supplierId: f.supplier.id });
  assert.equal(order.shipments[0]!.receiptHasException, true);
  assert.equal(order.shipments[0]!.receiptEvidenceFiles?.[0]?.id, proof.id);
  assert.equal((await f.current()).salesGoodsAmount.toFixed(2), '200.00');
  await assert.rejects(f.act('confirm-receipt'), /未解决的收货异常/);
  const submit = { receiptId: receipt.id, reason: '请核实包装破损并说明处理措施' };
  const staleVersion = (await f.current()).version;
  await assert.rejects(f.act('submit-receipt-exception', { ...submit, receiptId: randomUUID() }), /没有这条/);
  await assert.rejects(f.db.$transaction(tx => transitionDelivery(tx, f.order.id, 'submit-receipt-exception', { expectedVersion: staleVersion, ...submit }, { type: 'STORE', storeId: randomUUID() })), /无权访问/);
  const replyProof = await f.proof('RECEIPT_EXCEPTION_REPLY');
  const invalidProof = await f.proof('RECEIPT');
  await assert.rejects(f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'HANDLED', reason: '图片过多', evidenceFileIds: Array.from({ length: 7 }, () => randomUUID()) }), /最多上传6张/);
  await f.db.fileObject.update({ where: { id: replyProof.id }, data: { status: 'UPLOADING' } });
  await assert.rejects(f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'HANDLED', reason: '上传未完成', evidenceFileIds: [replyProof.id] }), /未上传完成/);
  const otherOwner = await f.db.user.create({data:{username:`${f.actor.username}-foreign`,displayName:'他人凭证测试'}});
  await f.db.fileObject.update({ where: { id: replyProof.id }, data: { status: 'READY', ownerId: otherOwner.id } });
  try { await assert.rejects(f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'HANDLED', reason: '他人图片', evidenceFileIds: [replyProof.id] }), /不属于当前账号/); }
  finally { await f.db.fileObject.update({ where: { id: replyProof.id }, data: { ownerId: f.actor.id } }); await f.db.user.delete({where:{id:otherOwner.id}}); }
  await assert.rejects(f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'HANDLED', reason: '错误用途凭证', evidenceFileIds: [invalidProof.id] }), /处理凭证无效/);
  assert.equal(await f.db.receiptExceptionReply.count({ where: { receiptId: receipt.id } }), 0);
  await assert.rejects(f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'HANDLED', reason: '重复凭证', evidenceFileIds: [replyProof.id, replyProof.id] }), /不同的处理凭证/);
  await f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'DECLINED', reason: '暂时无法处理', evidenceFileIds: [replyProof.id] });
  await f.act('submit-receipt-exception', submit);
  const replyHistory = (await f.shipping.get(f.order.id)).shipments[0]!.receiptExceptionReplies!;
  assert.equal(replyHistory.length, 1);
  assert.equal(replyHistory[0]!.evidenceFiles[0]!.id, replyProof.id);
  await assert.rejects(f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'HANDLED', reason: '重复使用图片', evidenceFileIds: [replyProof.id] }), /已使用/);
  await assert.rejects(f.db.$transaction(tx => transitionDelivery(tx, f.order.id, 'submit-receipt-exception', { expectedVersion: staleVersion, ...submit })), /订单已变化/);
  assert.equal((await f.shipping.list({ supplierId: f.supplier.id }))[0]!.pendingSupplierReceiptExceptionCount, 1);
  await assert.rejects(f.act('submit-receipt-exception', submit), /不能重复提交/);
  await assert.rejects(f.act('confirm-receipt-exception', { receiptId: receipt.id, reason: '解决' }), /等待供应商回复/);
  await assert.rejects(f.receiving.createReceipt(batch.id, { ...input, expectedOrderVersion: (await f.current()).version, expectedReceiptRevision: 1, note: '覆盖异常' }, undefined, f.actor.id), /异常已提交/);
  await assert.rejects(f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'HANDLED' }), /填写处理说明/);
  await f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'DECLINED', reason: '暂不能安排现场处理' });
  await assert.rejects(f.act('confirm-receipt'), /未解决的收货异常/);
  await f.act('submit-receipt-exception', { receiptId: receipt.id, reason: '请提供后续处理方案' });
  await f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'HANDLED', reason: '已现场核查并更换包装，商品可正常使用' });
  await f.act('confirm-receipt-exception', { receiptId: receipt.id, reason: '已核查，认可处理结果' });
  const history = (await f.shipping.get(f.order.id)).shipments[0]!.receiptExceptionReplies!;
  assert.equal(history.length, 3);
  assert.equal(history[0]!.evidenceFiles[0]!.id, replyProof.id);
  assert.equal(history[2]!.note, '已现场核查并更换包装，商品可正常使用');
  assert.equal((await f.shipping.list({ storeId: f.store.id }))[0]!.openReceiptExceptionCount, 0);
  await f.act('confirm-receipt');
  assert.equal((await f.current()).status, 'COMPLETED');
  assert.equal((await f.current()).salesGoodsAmount.toFixed(2), '200.00');
}));

test('ending a short delivery requires a remark and validates evidence when supplied', () => fixture('COMPANY_TERM', async f => {
  await f.ship([0], '8', false);
  const proof = await f.proof();
  await assert.rejects(f.act('finish-delivery', { evidenceFileIds: [proof.id] }), /说明不再发货/);
  await f.act('finish-delivery', { reason: '库存不足', evidenceFileIds: [proof.id] });
  assert.equal((await f.current()).deliveryState, 'FINISHED');
  assert.ok((await f.db.fileObject.findUniqueOrThrow({ where: { id: proof.id } })).shipmentRevisionId);
}));

test('ending a short delivery accepts a required remark without optional image evidence', () => fixture('COMPANY_TERM', async f => {
  await f.ship([0], '8', false);
  await f.act('finish-delivery', { reason: '库存不足，余量不再发货' });
  assert.equal((await f.current()).deliveryState, 'FINISHED');
}));

test('normal batches remain normal and require supplier finish and store final confirmation', () => fixture('COMPANY_TERM', async f => {
  const first = await f.ship([0], '10', false);
  assert.equal(first.kind, 'INITIAL');
  const ownPending = await f.receiving.pendingReceipts({ type: 'STORE', storeId: f.store.id });
  assert.equal(ownPending.length, 1);
  assert.equal(ownPending[0]!.id, first.id);
  assert.equal((await f.receiving.pendingReceipts({ type: 'STORE', storeId: randomUUID() })).length, 0);
  assert.equal((await f.shipping.list({ storeId: f.store.id }))[0]!.pendingReceiptCount, 1);
  assert.equal((await f.current()).deliveryState, 'IN_PROGRESS');
  await f.receive(first);
  assert.equal((await f.receiving.pendingReceipts({ type: 'STORE', storeId: f.store.id })).length, 0);
  assert.equal((await f.shipping.list({ storeId: f.store.id }))[0]!.pendingReceiptCount, 0);
  await assert.rejects(f.act('confirm-receipt'), /供应商尚未结束发货/);
  const second = await f.ship([1]);
  assert.equal(second.kind, 'INITIAL');
  await assert.rejects(f.act('confirm-receipt'), /请先核对所有发货批次/);
  await f.receive(second);
  assert.equal((await f.current()).status, 'SHIPPED');
  await f.act('confirm-receipt');
  assert.equal((await f.current()).status, 'COMPLETED');
  await assert.rejects(f.act('confirm-receipt'), /当前订单不能/);
}));

for (const mode of ['STORED_VALUE', 'CREDIT', 'COMPANY_TERM', 'SUPPLIER_TERM'] as Mode[]) {
  test(`${mode}: store accepts reduced deliveries at actual quantity without double charging`, () => fixture(mode, async f => {
    await assert.rejects(f.ship([0, 1], '8'), /异常发货.*备注/);
    const batch = await f.ship([0, 1], '8', true, '库存不足，余量不发');
    const receipt = await f.receive(batch, '8');
    assert.equal(receipt.note, '到货核对');
    assert.equal((await f.current()).salesGoodsAmount.toFixed(2), '200.00');
    if (mode === 'STORED_VALUE') assert.equal((await f.db.storeAccount.findUniqueOrThrow({ where: { storeId: f.store.id } })).balance.toFixed(2), '1000.00');
    await f.act('confirm-receipt');
    const completed = await f.current();
    assert.equal(completed.status, 'COMPLETED');
    assert.equal(completed.salesGoodsAmount.toFixed(2), '160.00');
    assert.equal(completed.supplyGoodsAmount.toFixed(2), '128.00');
    const lines = await f.db.orderItem.findMany({ where: { supplierOrderId: completed.id } });
    assert.ok(lines.every(line => line.quantity.toString() === '10' && line.receivedQuantity.toString() === '8' && line.closedQuantity.toString() === '2'));
    const account = await f.db.storeAccount.findUniqueOrThrow({ where: { storeId: f.store.id } });
    if (mode === 'STORED_VALUE') assert.equal(account.balance.toFixed(2), '840.00');
    if (mode === 'CREDIT') assert.equal(account.creditUsed.toFixed(2), '160.00');
    await assert.rejects(f.ship([0], '1'), /发货已结束|不能/);
  }));
}

test('short receipt automatically submits an exception and replenishment requires final store agreement', () => fixture('STORED_VALUE', async f => {
  const batch = await f.ship([0, 1]);
  const receipt = await f.receive(batch, '8');
  const detail = await f.shipping.get(f.order.id);
  assert.equal(detail.shipments[0]!.receiptHasException, true);
  assert.equal(detail.shipments[0]!.receiptDifferences?.length, 2);
  assert.equal(detail.shipments[0]!.receiptDifferences?.[0]?.missingQuantity, '2');
  assert.equal(receipt.exceptionStatus, 'SUBMITTED');
  await assert.rejects(f.act('raise-objection', { reason: '重复提交', items: f.order.items.map(item => ({ orderItemId: item.id, quantity: '2' })) }), /无需重复提交/);
  await assert.rejects(f.act('confirm-receipt'), /未解决的收货异常/);
  await f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'REPLENISH', reason: '每种补发2件' });
  await assert.rejects(f.act('confirm-receipt-exception', { receiptId: receipt.id, reason: '尚未收到不能解决' }), /补发尚未收齐/);
  const gaps = await f.db.replenishmentGap.findMany({ where: { orderItem: { supplierOrderId: f.order.id } } });
  assert.equal(gaps.length, 2);
  const row = await f.current();
  const replacement = await f.shipping.createShipment(f.order.id, row.version, { completeDelivery: true, freight: '0',
    items: gaps.map(gap => ({ orderItemId: gap.orderItemId, shipQuantity: '2', permanentlyReduceQuantity: '0', gapAllocations: [{ gapId: gap.id, quantity: '2' }] })) });
  assert.equal(replacement.kind, 'REPLENISHMENT');
  await f.receive(replacement, '2');
  await assert.rejects(f.act('confirm-receipt'), /未解决的收货异常/);
  await f.act('confirm-receipt-exception', { receiptId: receipt.id, reason: '补发已收齐，问题已解决' });
  await f.act('confirm-receipt');
  assert.equal((await f.current()).salesGoodsAmount.toFixed(2), '200.00');
  assert.equal((await f.db.storeAccount.findUniqueOrThrow({ where: { storeId: f.store.id } })).balance.toFixed(2), '800.00');
}));

test('supplier acceptance of a whole-order objection completes actual-received settlement without another store action', () => fixture('COMPANY_TERM', async f => {
  const batch = await f.ship([0, 1]);
  await f.receive(batch);
  // Historical receipt shortage recorded before exception-status workflow.
  await f.db.receiptItem.updateMany({ where: { receipt: { shipmentId: batch.id } }, data: { receivedQuantity: '8' } });
  await f.db.orderItem.updateMany({ where: { supplierOrderId: f.order.id }, data: { receivedQuantity: '8' } });
  await f.act('raise-objection', { reason: '请补齐', items: f.order.items.map(item => ({ orderItemId: item.id, quantity: '2' })) });
  await assert.rejects(f.act('respond-objection', { response: 'DECLINE' }), /处理说明/);
  const version = (await f.current()).version;
  await f.act('respond-objection', { response: 'DECLINE', reason: '接受少发异议，按已收8件结算' });
  assert.equal((await f.current()).deliveryState, 'COMPLETED');
  assert.equal((await f.current()).version, version + 1);
  const row = await f.current();
  await assert.rejects(f.db.$transaction(tx => transitionDelivery(tx, f.order.id, 'confirm-receipt', { expectedVersion: row.version }, { type: 'STORE', storeId: randomUUID() })), /无权访问/);
  await assert.rejects(f.act('confirm-receipt'), /当前订单不能/);
  assert.equal((await f.current()).salesGoodsAmount.toFixed(2), '160.00');
}));

for (const mode of ['STORED_VALUE', 'CREDIT', 'COMPANY_TERM', 'SUPPLIER_TERM'] as Mode[]) {
  test(`${mode}: supplier acceptance settles the recorded shortage exactly once without a second store approval`, () => fixture(mode, async f => {
    const batch = await f.ship([0, 1]);
    const receipt = await f.receive(batch, '9');
    assert.equal(receipt.exceptionStatus, 'SUBMITTED');
    const detail = await f.shipping.get(f.order.id);
    assert.equal(detail.shortageAgreementRequired, true);
    assert.equal(detail.shipments[0]!.canRevise, false);
    assert.equal(detail.pendingSupplierReceiptExceptionCount, 1);
    await assert.rejects(f.act('confirm-receipt'), /未解决的收货异常/);
    await assert.rejects(f.act('confirm-receipt-exception', { receiptId: receipt.id, reason: '自行结单' }), /等待供应商回复/);
    await assert.rejects(f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'HANDLED', reason: '不能模糊处理数量异常' }), /请选择安排补发/);
    await assert.rejects(f.receiving.createReceipt(batch.id, { expectedOrderVersion: (await f.current()).version, expectedReceiptRevision: 1,
      items: batch.items.map(item => ({ shipmentItemId: item.id, receivedQuantity: '10' })) }), /收货记录已锁定/);
    assert.equal((await f.current()).salesGoodsAmount.toFixed(2), '200.00');
    const previousVersion = (await f.current()).version;
    await f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'ACCEPT_SHORTAGE', reason: '确认每种少收1件，不再补发' });
    assert.equal((await f.current()).status, 'COMPLETED');
    assert.equal((await f.current()).version, previousVersion + 1);
    assert.equal((await f.db.receipt.findUniqueOrThrow({ where: { id: receipt.id } })).exceptionStatus, 'RESOLVED');
    assert.equal((await f.shipping.get(f.order.id)).shortageAgreementRequired, false);
    await assert.rejects(f.act('confirm-receipt'), /当前订单不能/);
    await assert.rejects(f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'ACCEPT_SHORTAGE', reason: '重复处理' }), /当前订单不能/);
    assert.equal((await f.current()).salesGoodsAmount.toFixed(2), '180.00');
    const account = await f.db.storeAccount.findUniqueOrThrow({ where: { storeId: f.store.id } });
    if (mode === 'STORED_VALUE') assert.equal(account.balance.toFixed(2), '820.00');
    if (mode === 'CREDIT') assert.equal(account.creditUsed.toFixed(2), '180.00');
    const database = { client: f.db } as never;
    if (mode === 'SUPPLIER_TERM') {
      const bills = await new DirectStatementsService(database).list({ supplierId: f.supplier.id });
      assert.equal(bills[0]!.totalAmount, '180.00');
      assert.equal((await new SupplierStatementsService(database).list({ supplierId: f.supplier.id })).length, 0);
    } else {
      assert.equal((await new SupplierStatementsService(database).list({ supplierId: f.supplier.id }))[0]!.totalAmount, '144.00');
      if (mode === 'COMPANY_TERM') assert.equal((await new StoreStatementsService(database).list({ storeId: f.store.id }))[0]!.totalAmount, '180.00');
    }
  }));
}

test('concurrent supplier acceptance preserves freight and charges the stored account only once', () => fixture('STORED_VALUE', async f => {
  const batch = await f.shipping.createShipment(f.order.id, (await f.current()).version, { completeDelivery: true, freight: '7.25',
    items: f.order.items.map(item => ({ orderItemId: item.id, shipQuantity: '10', permanentlyReduceQuantity: '0' })) }, undefined, undefined, f.actor.id);
  const receipt = await f.receive(batch, '9');
  const version = (await f.current()).version;
  const input = { expectedVersion: version, receiptId: receipt.id, decision: 'ACCEPT_SHORTAGE' as const, reason: '接受门店每种少收1件' };
  await assert.rejects(f.db.$transaction(tx => transitionDelivery(tx, f.order.id, 'respond-receipt-exception', input, { type: 'SUPPLIER', supplierId: randomUUID() }, f.actor.id)), /无权访问/);
  const outcomes = await Promise.allSettled([0, 1].map(() => f.db.$transaction(tx => transitionDelivery(tx, f.order.id, 'respond-receipt-exception', input, { type: 'SUPPLIER', supplierId: f.supplier.id }, f.actor.id))));
  assert.equal(outcomes.filter(item => item.status === 'fulfilled').length, 1);
  assert.equal(outcomes.filter(item => item.status === 'rejected').length, 1);
  assert.equal((await f.current()).version, version + 1);
  assert.equal((await f.db.storeAccount.findUniqueOrThrow({ where: { storeId: f.store.id } })).balance.toFixed(2), '812.75');
  const detail = await f.shipping.get(f.order.id);
  assert.equal(detail.salesTotalAmount, '187.25'); assert.equal(detail.supplyTotalAmount, '151.25');
  assert.equal(await f.db.receiptExceptionReply.count({ where: { receiptId: receipt.id } }), 1);
}));

test('acceptance of the final shortage ends fully dispatched batches without another finish or store approval', () => fixture('COMPANY_TERM', async f => {
  const batch = await f.ship([0, 1], '10', false);
  const receipt = await f.receive(batch, '9');
  await f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'ACCEPT_SHORTAGE', reason: '本单均已发出，接受每种少收1件' });
  assert.equal((await f.current()).status, 'COMPLETED');
  assert.equal((await f.current()).salesGoodsAmount.toFixed(2), '180.00');
}));

test('accepting one batch never completes unreceived or unshipped products and needs no repeat exception confirmation', () => fixture('STORED_VALUE', async f => {
  const first = await f.ship([0], '10', false);
  const receipt = await f.receive(first, '9');
  await f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'ACCEPT_SHORTAGE', reason: '接受商品一少收1件，商品二继续发货' });
  assert.notEqual((await f.current()).status, 'COMPLETED');
  const second = await f.ship([1], '10', true);
  assert.equal((await f.db.receipt.findUniqueOrThrow({ where: { id: receipt.id } })).exceptionStatus, 'RESOLVED');
  assert.notEqual((await f.current()).status, 'COMPLETED');
  assert.equal((await f.current()).salesGoodsAmount.toFixed(2), '200.00');
  assert.equal((await f.shipping.get(f.order.id)).pendingReceiptCount, 1);
  await f.receive(second);
  await f.act('confirm-receipt');
  assert.equal((await f.current()).salesGoodsAmount.toFixed(2), '190.00');
  assert.equal((await f.db.storeAccount.findUniqueOrThrow({ where: { storeId: f.store.id } })).balance.toFixed(2), '810.00');
}));

test('whole-order acceptance preserves earlier accepted products while later shortages are handled', () => fixture('COMPANY_TERM', async f => {
  const batch = await f.ship([0, 1]); await f.receive(batch);
  await f.db.receiptItem.updateMany({ where: { receipt: { shipmentId: batch.id } }, data: { receivedQuantity: '8' } });
  await f.db.orderItem.updateMany({ where: { supplierOrderId: f.order.id }, data: { receivedQuantity: '8' } });
  await f.act('raise-objection', { reason: '商品一少发', items: [{ orderItemId: f.order.items[0]!.id, quantity: '2' }] });
  await f.act('respond-objection', { response: 'DECLINE', reason: '接受商品一异议' });
  assert.notEqual((await f.current()).status, 'COMPLETED');
  const pending = await f.shipping.get(f.order.id);
  assert.deepEqual(pending.unagreedShortageItems, [{ orderItemId: f.order.items[1]!.id, quantity: '2' }]);
  await assert.rejects(f.act('raise-objection', { reason: '重复商品一', items: [{ orderItemId: f.order.items[0]!.id, quantity: '2' }] }), /尚未接受/);
  await f.act('raise-objection', { reason: '商品二少发', items: [{ orderItemId: f.order.items[1]!.id, quantity: '2' }] });
  await f.act('respond-objection', { response: 'DECLINE', reason: '接受商品二异议' });
  assert.equal((await f.current()).status, 'COMPLETED');
  assert.equal((await f.current()).salesGoodsAmount.toFixed(2), '160.00');
}));

test('accepting a shortage cannot settle a different batch that is still in transit', () => fixture('STORED_VALUE', async f => {
  const first = await f.ship([0], '10', false); const receipt = await f.receive(first, '9');
  await f.ship([1], '10', true);
  await f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'ACCEPT_SHORTAGE', reason: '接受已收批次少收1件' });
  assert.equal((await f.db.receipt.findUniqueOrThrow({ where: { id: receipt.id } })).exceptionStatus, 'RESOLVED');
  assert.notEqual((await f.current()).status, 'COMPLETED');
  assert.equal((await f.shipping.get(f.order.id)).pendingReceiptCount, 1);
  assert.equal((await f.db.storeAccount.findUniqueOrThrow({ where: { storeId: f.store.id } })).balance.toFixed(2), '1000.00');
}));

test('accepting a shortage does not silently resolve a different quality exception', () => fixture('COMPANY_TERM', async f => {
  const first = await f.ship([0], '10', false); const short = await f.receive(first, '9');
  const second = await f.ship([1], '10', true);
  const quality = await f.receiving.createReceipt(second.id, { expectedOrderVersion: (await f.current()).version, expectedReceiptRevision: 0,
    hasException: true, note: '数量齐全，包装破损', evidenceFileIds: [(await f.proof('RECEIPT')).id],
    items: second.items.map(item => ({ shipmentItemId: item.id, receivedQuantity: '10' })) }, undefined, f.actor.id);
  await f.act('respond-receipt-exception', { receiptId: short.id, decision: 'ACCEPT_SHORTAGE', reason: '接受少收' });
  assert.notEqual((await f.current()).status, 'COMPLETED');
  assert.equal((await f.db.receipt.findUniqueOrThrow({ where: { id: quality.id } })).exceptionStatus, 'SUBMITTED');
  await assert.rejects(f.act('confirm-receipt'), /未解决/);
}));

test('partial batch shortage is handled without treating unshipped products as missing', () => fixture('COMPANY_TERM', async f => {
  const first = await f.ship([0], '10', false);
  const receipt = await f.receive(first, '9');
  await f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'REPLENISH', reason: '补发商品一1件，商品二正常后续发货' });
  const gaps = await f.db.replenishmentGap.findMany({ where: { orderItem: { supplierOrderId: f.order.id } } });
  assert.equal(gaps.length, 1); assert.equal(gaps[0]!.quantity.toString(), '1');
  assert.equal(gaps[0]!.orderItemId, f.order.items[0]!.id);
  const second = await f.ship([1], '10', false); await f.receive(second);
  const extra = await f.shipping.createShipment(f.order.id, (await f.current()).version, { completeDelivery: true, freight: '0',
    items: [{ orderItemId: f.order.items[0]!.id, shipQuantity: '1', permanentlyReduceQuantity: '0', gapAllocations: [{ gapId: gaps[0]!.id, quantity: '1' }] }] });
  await f.receive(extra, '1');
  await f.act('confirm-receipt-exception', { receiptId: receipt.id, reason: '补发已收到' });
  await f.act('confirm-receipt'); assert.equal((await f.current()).salesGoodsAmount.toFixed(2), '200.00');
}));

test('a short replenishment is a new exception and accepted shortage unblocks the original case', () => fixture('STORED_VALUE', async f => {
  const first = await f.ship([0, 1]); const original = await f.receive(first, '8');
  await f.act('respond-receipt-exception', { receiptId: original.id, decision: 'REPLENISH', reason: '每种补发2件' });
  const gaps = await f.db.replenishmentGap.findMany({ where: { orderItem: { supplierOrderId: f.order.id } } });
  const extra = await f.shipping.createShipment(f.order.id, (await f.current()).version, { completeDelivery: true, freight: '0',
    items: gaps.map(gap => ({ orderItemId: gap.orderItemId, shipQuantity: '2', permanentlyReduceQuantity: '0', gapAllocations: [{ gapId: gap.id, quantity: '2' }] })) });
  const repeated = await f.receive(extra, '1'); assert.equal(repeated.exceptionStatus, 'SUBMITTED');
  await assert.rejects(f.act('confirm-receipt-exception', { receiptId: original.id, reason: '仍少收' }), /补发尚未收齐/);
  await f.act('respond-receipt-exception', { receiptId: repeated.id, decision: 'ACCEPT_SHORTAGE', reason: '确认补发仍每种少1件，不再补发' });
  assert.equal((await f.current()).status, 'COMPLETED');
  assert.equal((await f.db.receipt.findUniqueOrThrow({ where: { id: original.id } })).exceptionStatus, 'RESOLVED');
  assert.equal((await f.current()).salesGoodsAmount.toFixed(2), '180.00');
}));

test('supplier accepting a shortage instead of remaining replenishment resolves the case without another approval', () => fixture('COMPANY_TERM', async f => {
  const first = await f.ship([0, 1]); const receipt = await f.receive(first, '8');
  await f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'REPLENISH', reason: '安排补齐' });
  await f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'ACCEPT_SHORTAGE', reason: '暂时缺货，申请不再补发' });
  assert.equal(await f.db.replenishmentGap.count({ where: { orderItem: { supplierOrderId: f.order.id }, status: 'PENDING' } }), 0);
  assert.equal((await f.current()).status, 'COMPLETED');
  assert.equal((await f.current()).salesGoodsAmount.toFixed(2), '160.00');
  assert.equal(await f.db.receiptExceptionReply.count({ where: { receiptId: receipt.id } }), 2);
  await assert.rejects(f.act('submit-receipt-exception', { receiptId: receipt.id, reason: '重复提交' }), /当前订单不能/);
}));

test('unflagged short receipts cannot bypass mandatory remark and evidence', () => fixture('CREDIT', async f => {
  const batch = await f.ship([0, 1]); const before = await f.current();
  const input = { expectedOrderVersion: before.version, expectedReceiptRevision: 0, items: batch.items.map(item => ({ shipmentItemId: item.id, receivedQuantity: '9' })) };
  await assert.rejects(f.receiving.createReceipt(batch.id, input), /异常收货备注/);
  await assert.rejects(f.receiving.createReceipt(batch.id, { ...input, note: '少收' }), /上传收货凭证/);
  assert.equal(await f.db.receipt.count({ where: { shipmentId: batch.id } }), 0);
  assert.equal((await f.current()).version, before.version);
}));

test('supplier cannot use permanent quantity reduction to bypass bilateral completion', () => fixture('COMPANY_TERM', async f => {
  const input = { completeDelivery: true, freight: '0', items: f.order.items.map(item => ({ orderItemId: item.id, shipQuantity: '8', permanentlyReduceQuantity: '2' })) };
  await assert.rejects(f.shipping.shipmentPreview(f.order.id, (await f.current()).version, input), /不能直接核减订单数量/);
  await assert.rejects(f.shipping.createShipment(f.order.id, (await f.current()).version, input), /不能直接核减订单数量/);
  assert.equal(await f.db.shipment.count({ where: { supplierOrderId: f.order.id } }), 0);
  assert.equal((await f.current()).salesGoodsAmount.toFixed(2), '200.00');
}));

test('normal loss preserves real receipts, settles shipment quantity, ignores unchanged products and reports scoped loss', () => fixture('COMPANY_TERM', async f => {
  const { ReportsService } = await import('../../apps/api/src/reports/reports.service.js');
  const batch = await f.ship([0, 1]);
  const body = { evidenceFileIds: [(await f.proof('RECEIPT')).id], normalLossOrder: true, note: '菌子运输水分损耗，确认按发货量结算', expectedOrderVersion: (await f.current()).version, expectedReceiptRevision: 0,
    items: batch.items.map((item, i) => ({ shipmentItemId: item.id, receivedQuantity: i === 0 ? '8' : '10' })) };
  await assert.rejects(f.receiving.createReceipt(batch.id, { ...body, note: '' }, undefined, f.actor.id), /损耗说明/);
  await assert.rejects(f.receiving.createReceipt(batch.id, { ...body, hasException: true }, undefined, f.actor.id), /真实异常/);
  const receipt = await f.receiving.createReceipt(batch.id, body, undefined, f.actor.id);
  assert.equal(receipt.normalLossOrder, true); assert.equal(receipt.hasException, false);
  assert.equal(receipt.items[0]!.normalLossQuantity, '2'); assert.equal(receipt.items[1]!.normalLossQuantity, '0');
  assert.equal(await f.db.discrepancy.count({ where: { orderItem: { supplierOrderId: f.order.id } } }), 0);
  await assert.rejects(f.receiving.createReceipt(batch.id, body, undefined, f.actor.id));
  await f.act('confirm-receipt');
  const order = await f.current(); assert.equal(order.status, 'COMPLETED'); assert.equal(order.salesGoodsAmount.toString(), '200'); assert.equal(order.supplyGoodsAmount.toString(), '160');
  const items = await f.db.orderItem.findMany({ where: { supplierOrderId: order.id } });
  assert.equal(items.reduce((n, i) => n + Number(i.receivedQuantity), 0), 18);
  assert.equal(items.reduce((n, i) => n + Number(i.normalLossQuantity), 0), 2);
  const reports = new ReportsService({ client: f.db } as never);
  const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const report = await reports.normalLosses({ storeId: f.store.id, from: date, to: date });
  assert.equal(report.rows.length, 1); assert.equal(report.rows[0]!.lossRate, '20.00'); assert.equal(report.products.length, 1);
  assert.equal((await reports.normalLosses({ storeIds: [], from: date, to: date })).rows.length, 0);
  const money = await reports.orderAmounts({ storeId: f.store.id, from: date, to: date });
  assert.equal(money.orders[0]!.goodsAmount, '200.00');
}));

test('supplier short supply with explicit finish settles only supplied quantity without anomaly or transport loss', () => fixture('COMPANY_TERM', async f => {
  const batch = await f.ship([0, 1], '4', true, '库存不足，其余不再发货');
  await f.receive(batch, '4');
  await f.act('confirm-receipt');
  const order = await f.current(); assert.equal(order.status, 'COMPLETED'); assert.equal(order.salesGoodsAmount.toString(), '80'); assert.equal(order.supplyGoodsAmount.toString(), '64');
  assert.equal(await f.db.discrepancy.count({ where: { orderItem: { supplierOrderId: order.id } } }), 0);
  assert.equal(await f.db.receipt.count({ where: { shipment: { supplierOrderId: order.id }, hasException: true } }), 0);
  const items = await f.db.orderItem.findMany({ where: { supplierOrderId: order.id } });
  assert.ok(items.every(item => item.normalLossQuantity.eq(0) && item.closedQuantity.eq(6)));
}));

test('mixed receipt excludes normal-loss product from supplier shortage and settles it at shipped quantity', () => fixture('COMPANY_TERM', async f => {
 const batch=await f.ship([0,1]);
 const receipt=await f.receiving.createReceipt(batch.id,{normalLossOrder:true,note:'首项正常损耗，次项少收请处理',evidenceFileIds:[(await f.proof('RECEIPT')).id],expectedOrderVersion:(await f.current()).version,expectedReceiptRevision:0,items:batch.items.map((row,index)=>({shipmentItemId:row.id,receivedQuantity:'8',hasException:index===1}))},undefined,f.actor.id);
 assert.equal(receipt.hasException,true);
 const detail=await f.shipping.get(f.order.id);
 assert.ok(detail.orderEvidence?.some(group=>group.note==='首项正常损耗，次项少收请处理'));
 assert.equal(detail.shipments[0]!.receiptDifferences!.length,1);
 const loss=await f.db.receiptItem.findUniqueOrThrow({where:{receiptId_shipmentItemId:{receiptId:receipt.id,shipmentItemId:batch.items[0]!.id}}});
 assert.equal(loss.normalLossQuantity.toString(),'2');assert.equal(loss.hasException,false);
 const real=await f.db.receiptItem.findUniqueOrThrow({where:{receiptId_shipmentItemId:{receiptId:receipt.id,shipmentItemId:batch.items[1]!.id}}});
 assert.equal(real.normalLossQuantity.toString(),'0');assert.equal(real.hasException,true);
 await f.act('respond-receipt-exception',{receiptId:receipt.id,decision:'ACCEPT_SHORTAGE',reason:'仅次项按实收结算'});
 if((await f.current()).status!=='COMPLETED')await f.act('confirm-receipt');
 const order=await f.current();assert.equal(order.status,'COMPLETED');assert.equal(order.salesGoodsAmount.toString(),'180');assert.equal(order.supplyGoodsAmount.toString(),'144');
 const items=await f.db.orderItem.findMany({where:{supplierOrderId:order.id}});
 assert.equal(items.reduce((sum,row)=>sum+Number(row.normalLossQuantity),0),2);
}));

test('mixed receipt can flag a full-quantity quality issue while keeping a different normal loss', () => fixture('COMPANY_TERM', async f => {
 const batch=await f.ship([0,1]);
 const result=await f.receiving.createReceipt(batch.id,{normalLossOrder:true,note:'首项损耗，次项足量但质量异常',evidenceFileIds:[(await f.proof('RECEIPT')).id],expectedOrderVersion:(await f.current()).version,expectedReceiptRevision:0,items:batch.items.map((row,index)=>({shipmentItemId:row.id,receivedQuantity:index===0?'8':'10',hasException:index===1}))},undefined,f.actor.id);
 const detail=await f.shipping.get(f.order.id);assert.equal(detail.shipments[0]!.receiptDifferences!.length,1);assert.equal(detail.shipments[0]!.receiptDifferences![0]!.missingQuantity,'0');
 await f.act('respond-receipt-exception',{receiptId:result.id,decision:'HANDLED',reason:'质量问题已处理'});
 await f.act('confirm-receipt-exception',{receiptId:result.id,reason:'门店确认质量问题解决'});
 await f.act('confirm-receipt');
 assert.equal((await f.current()).salesGoodsAmount.toString(),'200');
}));

test('normal receipts require a new ready proof, and no-evidence rejection leaves order and receipt unchanged', () => fixture('COMPANY_TERM', async f => {
 const batch=await f.ship([0,1]);const before=await f.current();
 await assert.rejects(f.receiving.createReceipt(batch.id,{expectedOrderVersion:before.version,expectedReceiptRevision:0,items:batch.items.map(row=>({shipmentItemId:row.id,receivedQuantity:'10'}))},undefined,f.actor.id),/收货凭证/);
 assert.equal(await f.db.receipt.count({where:{shipmentId:batch.id}}),0);assert.equal((await f.current()).version,before.version);
 await f.receive(batch);
 assert.equal(await f.db.receipt.count({where:{shipmentId:batch.id}}),1);
}));


test('supplier returns an unprocessed receipt exception and store corrects only exception rows',()=>fixture('COMPANY_TERM',async f=>{
 const batch=await f.ship([0,1]);
 const receipt=await f.receiving.createReceipt(batch.id,{expectedOrderVersion:(await f.current()).version,expectedReceiptRevision:0,normalLossOrder:true,note:'首项正常，次项少收',evidenceFileIds:[(await f.proof('RECEIPT')).id],items:batch.items.map((row,index)=>({shipmentItemId:row.id,receivedQuantity:index?'9':'10',hasException:index===1}))},undefined,f.actor.id);
 const amount=(await f.current()).salesGoodsAmount.toString();
 await f.act('respond-receipt-exception',{receiptId:receipt.id,decision:'RETURN',reason:'请门店重新清点'});
 assert.equal((await f.current()).salesGoodsAmount.toString(),amount);
 const returned=await f.receiving.get(batch.id);assert.equal(returned.receiptExceptionStatus,'RETURNED');assert.equal(returned.items[1]!.receiptLocked,false);assert.equal(returned.items[0]!.receiptLocked,true);
 const corrected=await f.receiving.createReceipt(batch.id,{expectedOrderVersion:(await f.current()).version,expectedReceiptRevision:1,note:'重新清点无异常',evidenceFileIds:[(await f.proof('RECEIPT')).id],items:batch.items.map(row=>({shipmentItemId:row.id,receivedQuantity:'10'}))},undefined,f.actor.id);
 assert.equal(corrected.revision,2);assert.equal(corrected.exceptionStatus,null);assert.equal(await f.db.receiptExceptionReply.count({where:{receiptId:receipt.id,decision:'RETURN'}}),1);
 assert.equal((await f.current()).receiptReviewState,'PENDING');
 assert.equal((await f.current()).completedAt,null);
 await assert.rejects(f.act('confirm-receipt'),/收货审核/);
 await f.db.$transaction(async tx=>reviewDelivery(tx,f.order.id,{id:f.actor.id,roles:['PURCHASER']},{expectedVersion:(await f.current()).version,decision:'APPROVED'}));
 assert.equal((await f.current()).status,'COMPLETED');
}));


test('full-quantity quality exception can be returned and reclassified as normal without quantity changes',()=>fixture('COMPANY_TERM',async f=>{
 const batch=await f.ship([0,1]);const receipt=await f.receiving.createReceipt(batch.id,{expectedOrderVersion:(await f.current()).version,expectedReceiptRevision:0,hasException:true,note:'误报包装异常',evidenceFileIds:[(await f.proof('RECEIPT')).id],items:batch.items.map(row=>({shipmentItemId:row.id,receivedQuantity:'10'}))},undefined,f.actor.id);
 await f.act('respond-receipt-exception',{receiptId:receipt.id,decision:'RETURN',reason:'双方核实包装正常，请重新确认'});assert.ok((await f.receiving.get(batch.id)).items.every(row=>!row.receiptLocked));
 const corrected=await f.receiving.createReceipt(batch.id,{expectedOrderVersion:(await f.current()).version,expectedReceiptRevision:1,note:'核实无异常',evidenceFileIds:[(await f.proof('RECEIPT')).id],items:batch.items.map(row=>({shipmentItemId:row.id,receivedQuantity:'10'}))},undefined,f.actor.id);assert.equal(corrected.hasException,false);assert.equal(corrected.exceptionStatus,null);
 assert.equal((await f.current()).receiptReviewState,'PENDING');
 await f.db.$transaction(async tx=>reviewDelivery(tx,f.order.id,{id:f.actor.id,roles:['PURCHASER']},{expectedVersion:(await f.current()).version,decision:'APPROVED'}));
 assert.equal((await f.current()).salesGoodsAmount.toString(),'200');
}));

for(const mode of ['COMPANY_TERM','SUPPLIER_TERM','STORED_VALUE','CREDIT'] as const)test(`free overdelivery ${mode}: actual receipt preserved and both settlement sides capped`,()=>fixture(mode,async f=>{
 const batch=await f.ship([0,1],'10.5');assert.ok(batch.items.every(row=>row.quantity==='10.5'&&row.salesLineAmount==='100.00'&&row.supplyLineAmount==='80.00'));
 await f.receive(batch,'10.5');await f.act('confirm-receipt');const order=await f.current();assert.equal(order.status,'COMPLETED');assert.equal(order.salesGoodsAmount.toString(),'200');assert.equal(order.supplyGoodsAmount.toString(),'160');const rows=await f.db.orderItem.findMany({where:{supplierOrderId:f.order.id}});assert.ok(rows.every(row=>row.receivedQuantity.eq('10.5')&&row.freeOverdeliveryQuantity.eq('0.5')&&row.quantity.eq('10')));
}));

test('free overdelivery with normal loss keeps the real loss and caps settlement',()=>fixture('COMPANY_TERM',async f=>{
 const batch=await f.ship([0,1],'10.5');await f.receiving.createReceipt(batch.id,{expectedOrderVersion:(await f.current()).version,expectedReceiptRevision:0,normalLossOrder:true,note:'运输损耗，超发部分免费',evidenceFileIds:[(await f.proof('RECEIPT')).id],items:batch.items.map(row=>({shipmentItemId:row.id,receivedQuantity:'9'}))},undefined,f.actor.id);await f.act('confirm-receipt');assert.equal((await f.current()).salesGoodsAmount.toString(),'200');const rows=await f.db.orderItem.findMany({where:{supplierOrderId:f.order.id}});assert.ok(rows.every(row=>row.receivedQuantity.eq(9)&&row.normalLossQuantity.eq('1.5')));
}));

for(const actual of ['10','9'])test(`free overdelivery with agreed actual ${actual} does not discount the free allowance twice`,()=>fixture('COMPANY_TERM',async f=>{
 const batch=await f.ship([0,1],'10.5');const receipt=await f.receive(batch,actual);await f.act('respond-receipt-exception',{receiptId:receipt.id,decision:'ACCEPT_SHORTAGE',reason:'接受实收，免费超发不计费'});const order=await f.current();assert.equal(order.status,'COMPLETED');assert.equal(order.salesGoodsAmount.toString(),actual==='10'?'200':'180');assert.equal(order.supplyGoodsAmount.toString(),actual==='10'?'160':'144');
}));

test('regular capacity is cumulative, strictly below ordered plus one, and previews charge only the original remainder',()=>fixture('COMPANY_TERM',async f=>{
 await f.ship([0],'6',false);const preview=await f.shipping.shipmentPreview(f.order.id,(await f.current()).version,{freight:'0',completeDelivery:false,items:[{orderItemId:f.order.items[0]!.id,shipQuantity:'4.5',permanentlyReduceQuantity:'0'}]});assert.equal(preview.items[0]!.chargeableQuantity,'4');assert.equal(preview.items[0]!.salesLineAmount,'40.00');await f.ship([0],'4.5',false);await assert.rejects(f.ship([0],'0.5',false),/累计普通发货/);await f.ship([0],'0.499999',false);await assert.rejects(f.ship([0],'0.000001',false),/累计普通发货/);assert.equal((await f.db.orderItem.findUniqueOrThrow({where:{id:f.order.items[0]!.id}})).freeOverdeliveryQuantity.toString(),'0.999999');
}));

test('concurrent free-overdelivery batches cannot both consume the same remaining allowance',()=>fixture('COMPANY_TERM',async f=>{
 await f.ship([0],'10.2',false);const version=(await f.current()).version;const input={freight:'0',completeDelivery:false,items:[{orderItemId:f.order.items[0]!.id,shipQuantity:'0.6',permanentlyReduceQuantity:'0'}]};const results=await Promise.allSettled([f.shipping.createShipment(f.order.id,version,input),f.shipping.createShipment(f.order.id,version,input)]);assert.equal(results.filter(row=>row.status==='fulfilled').length,1);assert.equal((await f.db.orderItem.findUniqueOrThrow({where:{id:f.order.items[0]!.id}})).freeOverdeliveryQuantity.toString(),'0.8');
}));

for(const mode of ['COMPANY_TERM','SUPPLIER_TERM','STORED_VALUE','CREDIT'] as const)test(`whole order no-supply ${mode}: close without fake shipments and release only its funding`,()=>fixture(mode,async f=>{
 const result=await f.act('close-no-supply',{reason:'全部商品缺货，不再供货'});assert.equal(result.status,'CANCELED');const order=await f.current();assert.equal(order.deliveryState,'NO_SUPPLY');assert.equal(order.fulfillmentStatus,'CANCELED');assert.equal(order.firstShippedAt,null);assert.equal(await f.db.shipment.count({where:{supplierOrderId:order.id}}),0);assert.equal(await f.db.receipt.count({where:{shipment:{supplierOrderId:order.id}}}),0);assert.equal((await f.db.purchaseRequest.findUniqueOrThrow({where:{id:f.request.id}})).status,'CANCELED');const account=await f.db.storeAccount.findUniqueOrThrow({where:{storeId:f.store.id}});assert.equal(account.balance.toString(),'1000');assert.equal(account.reservedBalance.toString(),'0');assert.equal(account.creditUsed.toString(),'0');assert.equal((await f.shipping.get(order.id)).prepaymentStage,null);
 const items=await f.db.orderItem.findMany({where:{supplierOrderId:order.id}});assert.ok(items.every(row=>row.quantity.eq(10)&&row.closedQuantity.eq(10)&&row.salesLineAmount.eq(100)));const again=await f.act('close-no-supply',{reason:'重复点击'});assert.equal(again.version,result.version);
}));

test('whole-order no supply rejects missing reason, stale version, payment-in-progress and any prior shipment',()=>fixture('COMPANY_TERM',async f=>{
 await assert.rejects(f.act('close-no-supply'),/缺货原因/);await f.db.supplierOrder.update({where:{id:f.order.id},data:{paymentClaimedBy:f.actor.id,paymentClaimedAt:new Date()}});await assert.rejects(f.act('close-no-supply',{reason:'缺货'}),/采购正在处理付款/);await f.db.supplierOrder.update({where:{id:f.order.id},data:{paymentClaimedBy:null,paymentClaimedAt:null}});await f.ship([0],'1',false);await assert.rejects(f.act('close-no-supply',{reason:'缺货'}),/从未发货/);assert.notEqual((await f.current()).status,'CANCELED');
}));

for (const mode of ['COMPANY_TERM','SUPPLIER_TERM','STORED_VALUE','CREDIT'] as Mode[]) test(`withdraw unreceived batch ${mode}: restores capacity, keeps audit and reprices nothing`,()=>fixture(mode,async f=>{
 const batch=await f.ship([0,1]);const before=await f.current();
 await f.act('withdraw-shipment',{shipmentId:batch.id,reason:'数量录入有误，重新发货'});
 const row=await f.current();assert.equal(row.status,'ACCEPTED');assert.equal(row.fulfillmentStatus,'PENDING');assert.equal(row.firstShippedAt?.getTime(),before.firstShippedAt?.getTime());assert.equal(row.salesGoodsAmount.toString(),before.salesGoodsAmount.toString());
 const original=await f.db.shipment.findUniqueOrThrow({where:{id:batch.id},include:{revisions:{include:{items:true}}}});assert.ok(original.withdrawnAt);assert.ok(original.withdrawalSnapshot);assert.ok(original.revisions[0]!.items.every(item=>item.quantity.toString()==='10'));
 const detail=await f.shipping.get(f.order.id);assert.equal(detail.shipments.length,0);assert.equal(detail.withdrawnShipments?.length,1);assert.ok(detail.items.every(item=>item.shippedQuantity==='0'));
 assert.equal((await f.receiving.pendingReceipts({type:'STORE',storeId:f.store.id})).length,0);
 await assert.rejects(f.receive(batch),/Shipment was not found/);
 const duplicate=await f.act('withdraw-shipment',{shipmentId:batch.id,reason:'重复提交'});assert.equal(duplicate.version,row.version);
 const replacement=await f.ship([0,1]);assert.equal((await f.db.shipment.findUniqueOrThrow({where:{id:replacement.id}})).sequence,2);await f.receive(replacement);await f.act('confirm-receipt');assert.equal((await f.current()).status,'COMPLETED');
}));

test('withdrawal respects receipt and newer-batch locks and restores free overdelivery capacity',()=>fixture('COMPANY_TERM',async f=>{
 const first=await f.ship([0],'5',false);const last=await f.ship([0],'5.5',false);
 await assert.rejects(f.act('withdraw-shipment',{shipmentId:first.id,reason:'撤回'}),/较新/);
 await f.act('withdraw-shipment',{shipmentId:last.id,reason:'重新核对数量'});
 const item=await f.db.orderItem.findUniqueOrThrow({where:{id:f.order.items[0]!.id}});assert.equal(item.shippedQuantity.toString(),'5');assert.equal(item.freeOverdeliveryQuantity.toString(),'0');
 const batch=await f.ship([0],'5.5',false);await f.receive(batch,'5.5');
 await assert.rejects(f.act('withdraw-shipment',{shipmentId:batch.id,reason:'撤回'}),/已收货/);
}));

test('returned receipt appears in store pending list, count, and can be corrected',()=>fixture('COMPANY_TERM',async f=>{
 const batch=await f.ship([0,1]);await f.receive(batch,'9');const receipt=await f.db.receipt.findFirstOrThrow({where:{shipmentId:batch.id,isCurrent:true}});
 await f.act('respond-receipt-exception',{receiptId:receipt.id,decision:'RETURN',reason:'请重新称重核对'});
 const rows=await f.receiving.pendingReceipts({type:'STORE',storeId:f.store.id});assert.equal(rows.length,1);assert.equal(rows[0]!.returned,true);
 const detail=await f.shipping.get(f.order.id);assert.equal(detail.returnedReceiptCount,1);assert.equal(detail.pendingReceiptCount,1);
 const list=await f.shipping.list({storeId:f.store.id});assert.equal(list[0]!.returnedReceiptCount,1);
}));

test('concurrent receipt and withdrawal cannot both take effect',()=>fixture('COMPANY_TERM',async f=>{
 const batch=await f.ship([0,1]);
 const results=await Promise.allSettled([f.act('withdraw-shipment',{shipmentId:batch.id,reason:'撤回待复核'}),f.receive(batch)]);
 assert.equal(results.filter(row=>row.status==='fulfilled').length,1);
 const persisted=await f.db.shipment.findUniqueOrThrow({where:{id:batch.id},include:{receipts:true}});
 assert.ok(persisted.withdrawnAt ? persisted.receipts.length===0 : persisted.receipts.length===1);
}));


for (const mode of ['COMPANY_TERM', 'SUPPLIER_TERM', 'STORED_VALUE', 'CREDIT'] as const) test(`explicit paid overdelivery ${mode} charges selected product only`, () => fixture(mode, async f => {
  const batch = await f.ship([0, 1], '10.5');
  await f.receive(batch, '10.5');
  await f.act('confirm-receipt', { paidOverdeliveryItemIds: [f.order.items[0]!.id] });
  const order = await f.current();
  assert.equal(order.status, 'COMPLETED');
  assert.equal(order.salesGoodsAmount.toString(), '205');
  assert.equal(order.supplyGoodsAmount.toString(), '164');
  const items = await f.db.orderItem.findMany({ where: { supplierOrderId: order.id } });
  assert.equal(items.filter(item => item.paidOverdelivery).length, 1);
  assert.ok(items.every(item => item.closedQuantity.eq(0)));
}));

test('paid overdelivery rejects invalid choices and creates a difference instead of changing frozen bills', () => fixture('COMPANY_TERM', async f => {
  const batch = await f.ship([0, 1], '10.5');
  await f.receive(batch, '10.5');
  for (const ids of [[f.order.items[0]!.id, f.order.items[0]!.id], [randomUUID()]]) {
    await assert.rejects(f.act('confirm-receipt', { paidOverdeliveryItemIds: ids }), /请选择本订单实际超收/);
  }
  await f.db.settlementItemSnapshot.create({ data: { settlementItemId: randomUUID(), supplierOrderId: f.order.id, kind: 'STORE_RECEIVABLE', goodsAmount: '200', freightAmount: '0', totalAmount: '200', sourceVersion: (await f.current()).version } });
  await f.act('confirm-receipt', { paidOverdeliveryItemIds: [f.order.items[0]!.id] });
  assert.equal(await f.db.orderItem.count({ where: { supplierOrderId: f.order.id, paidOverdelivery: true } }), 1);
  const difference = await f.db.adjustmentDocument.findFirstOrThrow({ where: { supplierOrderId: f.order.id, side: 'STORE', shipmentAdjustmentKind: 'RECEIPT_SETTLEMENT' } });
  assert.equal(difference.amount.toString(), '5');
  assert.equal((await f.db.settlementItemSnapshot.findFirstOrThrow({ where: { supplierOrderId: f.order.id } })).goodsAmount.toString(), '200');
}));


test('paid overdelivery cannot opt in a product with no actual surplus', () => fixture('COMPANY_TERM', async f => {
  const batch = await f.ship([0, 1], '10'); await f.receive(batch, '10');
  await assert.rejects(f.act('confirm-receipt', { paidOverdeliveryItemIds: [f.order.items[0]!.id] }), /请选择本订单实际超收/);
  await f.act('confirm-receipt'); assert.equal((await f.current()).salesGoodsAmount.toString(), '200');
}));


for (const mode of ['COMPANY_TERM', 'SUPPLIER_TERM', 'STORED_VALUE', 'CREDIT'] as const) test(`manual completed price ${mode} reconciles changes and retains original prices`, () => fixture(mode, async f => {
  const batch = await f.ship([0, 1]); await f.receive(batch); await f.act('confirm-receipt');
  const update = async (salesPrice: string, supplyPrice: string) => {
    const order = await f.current();
    return f.db.$transaction(tx => changeCompletedOrderPrices(tx, order.id, { expectedVersion: order.version, reason: '结账核价', items: [{ orderItemId: f.order.items[0]!.id, salesPrice, supplyPrice }] }));
  };
  await update('12', '9');
  assert.equal((await f.current()).salesGoodsAmount.toString(), '220');
  assert.equal((await f.current()).supplyGoodsAmount.toString(), '170');
  await update('9', '7');
  assert.equal((await f.current()).salesGoodsAmount.toString(), '190');
  const item = await f.db.orderItem.findUniqueOrThrow({ where: { id: f.order.items[0]!.id } });
  assert.equal(item.originalSalesUnitPrice?.toString(), '10'); assert.equal(item.originalSupplyUnitPrice?.toString(), '8');
  assert.equal((await f.current()).status, 'COMPLETED');
  const account = await f.db.storeAccount.findUniqueOrThrow({ where: { storeId: f.store.id } });
  if (mode === 'STORED_VALUE') assert.equal(account.balance.toString(), '810');
  if (mode === 'CREDIT') assert.equal(account.creditUsed.toString(), '190');
  assert.equal(await f.db.priceChangeAdjustment.count({ where: { supplierOrderId: f.order.id } }), 2);
}));

test('manual price leaves frozen bill intact and records signed differences', () => fixture('COMPANY_TERM', async f => {
  const batch = await f.ship([0, 1]); await f.receive(batch); await f.act('confirm-receipt');
  for (const [kind, amount] of [['STORE_RECEIVABLE', '200'], ['SUPPLIER_PAYABLE', '160']]) await f.db.settlementItemSnapshot.create({ data: { settlementItemId: randomUUID(), supplierOrderId: f.order.id, kind: kind!, goodsAmount: amount!, freightAmount: '0', totalAmount: amount!, sourceVersion: (await f.current()).version } });
  const order = await f.current(); await f.db.$transaction(tx => changeCompletedOrderPrices(tx, order.id, { expectedVersion: order.version, reason: '议价', items: [{ orderItemId: f.order.items[0]!.id, salesPrice: '9', supplyPrice: '7' }] }));
  const docs = await f.db.adjustmentDocument.findMany({ where: { supplierOrderId: order.id } });
  assert.equal(docs.length, 2); assert.ok(docs.every(document => document.amount.eq(-10)));
  assert.equal((await f.db.settlementItemSnapshot.findFirstOrThrow({ where: { supplierOrderId: order.id, kind: 'STORE_RECEIVABLE' } })).goodsAmount.toString(), '200');
}));

test('manual price rolls back on insufficient balance and rejects stale, old and cash orders', () => fixture('STORED_VALUE', async f => {
  const batch = await f.ship([0, 1]); await f.receive(batch); await f.act('confirm-receipt');
  await f.db.storeAccount.update({ where: { storeId: f.store.id }, data: { balance: 0 } });
  const order = await f.current();
  const update = (version = order.version) => f.db.$transaction(tx => changeCompletedOrderPrices(tx, order.id, { expectedVersion: version, reason: '核价', items: [{ orderItemId: f.order.items[0]!.id, salesPrice: '11' }] }));
  await assert.rejects(update(), /储值不足/); assert.equal((await f.current()).salesGoodsAmount.toString(), '200');
  assert.equal(await f.db.priceChangeAdjustment.count({ where: { supplierOrderId: order.id } }), 0);
  await assert.rejects(update(order.version - 1), /订单已变化/);
  await f.db.supplierOrder.update({ where: { id: order.id }, data: { completedAt: new Date(Date.now() - 31 * 86400000) } });
  await assert.rejects(update(), /30天/);
  await f.db.supplierOrder.update({ where: { id: order.id }, data: { completedAt: new Date(), settlementMode: 'COMPANY_TERM', settlementCycleSnapshot: 'IMMEDIATE' } });
  await assert.rejects(update(), /现结/);
}));


test('manual price discount below cleared credit creates a separate return without rewriting clearing history', () => fixture('CREDIT', async f => {
  const batch = await f.ship([0, 1]); await f.receive(batch); await f.act('confirm-receipt');
  const funding = await f.db.fundingAllocation.findFirstOrThrow({ where: { supplierOrderId: f.order.id } });
  const clearing = await f.db.clearingDocument.create({ data: { clearingNo: randomUUID(), storeId: f.store.id, businessDate: new Date(), amount: '200', items: { create: { fundingAllocationId: funding.id, sourceVersion: funding.version, amount: '200' } } } });
  await f.db.fundingAllocation.update({ where: { id: funding.id }, data: { netPaid: '200', creditOutstanding: 0, active: false } });
  await f.db.storeAccount.update({ where: { storeId: f.store.id }, data: { creditUsed: 0 } });
  const before = await f.db.clearingItem.findMany({ where: { clearingId: clearing.id } });
  const order = await f.current();
  await f.db.$transaction(tx => changeCompletedOrderPrices(tx, order.id, { expectedVersion: order.version, reason: '已清挂账降价', items: [{ orderItemId: f.order.items[0]!.id, salesPrice: '8' }] }));
  assert.deepEqual(await f.db.clearingItem.findMany({ where: { clearingId: clearing.id } }), before);
  const adjustment = await f.db.adjustmentDocument.findFirstOrThrow({ where: { supplierOrderId: order.id, side: 'STORE' } });
  assert.equal(adjustment.amount.toString(), '-20');
  assert.equal((await f.db.fundingAllocation.findUniqueOrThrow({ where: { id: funding.id } })).netPaid.toString(), '200');
  assert.equal((await f.db.storeAccount.findUniqueOrThrow({ where: { storeId: f.store.id } })).creditUsed.toString(), '0');
}));


for (const mode of ['STORED_VALUE', 'CREDIT'] as const) test(`net-zero batch repricing ${mode} does not require temporary extra funds`, () => fixture(mode, async f => {
  const batch = await f.ship([0, 1]); await f.receive(batch); await f.act('confirm-receipt');
  await f.db.storeAccount.update({ where: { storeId: f.store.id }, data: mode === 'STORED_VALUE' ? { balance: 0 } : { creditLimit: '200' } });
  const order = await f.current();
  await f.db.$transaction(tx => changeCompletedOrderPrices(tx, order.id, { expectedVersion: order.version, reason: '两商品价格互调，净额不变', items: [{ orderItemId: f.order.items[0]!.id, salesPrice: '12' }, { orderItemId: f.order.items[1]!.id, salesPrice: '8' }] }));
  assert.equal((await f.current()).salesGoodsAmount.toString(), '200');
  const account = await f.db.storeAccount.findUniqueOrThrow({ where: { storeId: f.store.id } });
  assert.equal(mode === 'CREDIT' ? account.creditUsed.toString() : account.balance.toString(), mode === 'CREDIT' ? '200' : '0');
}));

test('receipt review returns one batch, preserves revisions and completes once after approval', () => fixture('COMPANY_TERM', async f => {
  const id = f.order.id;
  await f.db.supplierOrder.update({ where: { id }, data: { receiptReviewState: 'REQUIRED' } });
  const batch = await f.ship([0,1]);
  const receipt = await f.receive(batch);
  await f.act('confirm-receipt');
  const pending = await f.current();
  assert.equal(pending.receiptReviewState, 'PENDING');
  assert.equal(pending.completedAt, null);
  const review = (expectedVersion: number, decision: 'RETURNED' | 'APPROVED') => f.db.$transaction(tx =>
    reviewDelivery(tx, id, { id: f.actor.id, roles: ['PURCHASER'], scope: { type: 'COMPANY' } },
      { expectedVersion, decision, reason: '核对凭证', receiptId: receipt.id }));
  await assert.rejects(f.act('confirm-receipt'));
  await review(pending.version, 'RETURNED');
  const returned = await f.receiving.get(batch.id);
  assert.ok(returned.items.every(item => !item.receiptLocked));
  await f.receiving.createReceipt(batch.id, { expectedOrderVersion: (await f.current()).version, expectedReceiptRevision: 1,
    evidenceFileIds: [(await f.proof('RECEIPT')).id], items: batch.items.map(item => ({ shipmentItemId: item.id, receivedQuantity: '10' })) }, undefined, f.actor.id);
  assert.equal(await f.db.receipt.count({ where: { shipmentId: batch.id } }), 2);
  assert.equal((await f.current()).receiptReviewState, 'PENDING');
  await assert.rejects(review(pending.version, 'APPROVED'));
  const version = (await f.current()).version;
  await review(version, 'APPROVED');
  assert.equal((await f.current()).status, 'COMPLETED');
  await assert.rejects(review(version, 'APPROVED'));
}));

for (const mode of ['COMPANY_TERM', 'SUPPLIER_TERM', 'STORED_VALUE', 'CREDIT'] as const) {
  for (const automatic of [false, true]) test((automatic ? 'automatic combine ' : 'combine ') + mode + ' keeps one operational order, preserving funds and source numbers', () => fixture(mode, async f => {
    const { mergeOrders } = await import('../../apps/api/src/supplier-orders/merge-orders.js');
    const { db, order, request } = f;
    const destinationSnapshot = { address: '同一地址', contactName: '收货人', contactPhone: '123' };
    const first = await db.supplierOrder.update({ where: { id: order.id }, data: { destinationSnapshot } });
    const { storeId, supplierId } = order;
    const productId = order.items[0]!.productId;
    const item = { productId, quantity: '2', salesUnitPrice: '10', supplyUnitPrice: '8', salesLineAmount: '20', supplyLineAmount: '16' };
    const totals = { salesGoodsAmount: '20', supplyGoodsAmount: '16' };
    const other = await db.purchaseRequest.create({ data: { requestNo: randomUUID(), storeId, templateId: request.templateId, submittedAt: request.submittedAt,
      storedValueOnReceipt: true, status: 'CONFIRMED', ...totals, items: { create: [{ ...item, supplierId }] } } });
    const second = await db.supplierOrder.create({ data: { supplierOrderNo: randomUUID(), storeId, supplierId, requestId: other.id, destinationSnapshot,
      settlementMode: mode, status: 'PUSHED', ...totals, items: { create: [item] } }, include: { items: true } });
    await db.$transaction(async tx => { await lockFundingRequest(tx, storeId, other.id); await synchronizeRequestFunding(tx, other.id, { initial: true }); });
    if (mode === 'COMPANY_TERM') {
      const otherSupplier = await db.supplier.create({ data: { code: f.supplier.code + '-other', name: '另一供应商', deliveryMode: 'SELF', defaultSettlementMode: mode, defaultSettlementCycle: 'MONTHLY' } });
      const extra = { ...item, productId: order.items[1]!.productId };
      await db.purchaseRequest.update({ where: { id: other.id }, data: { salesGoodsAmount: '40', supplyGoodsAmount: '32',
        items: { create: { ...extra, supplierId: otherSupplier.id } } } });
      await db.supplierOrder.create({ data: { supplierOrderNo: randomUUID(), storeId, supplierId: otherSupplier.id, requestId: other.id,
        settlementMode: mode, status: 'PUSHED', ...totals, items: { create: [extra] } } });
    }
    const sources = [first, second].map(({ id, version }) => ({ id, version }));
    const manual = (scope = supplierId) => db.$transaction(tx => mergeOrders(tx, scope, sources));
    const combine = automatic ? () => db.$transaction(async tx => {
      await lockFundingRequest(tx, storeId, other.id);
      const { autoMergeConfirmedOrders } = await import('../../apps/api/src/supplier-orders/auto-merge-orders.js');
      return { id: (await autoMergeConfirmedOrders(tx, [second.id]))[0]! };
    }) : manual;
    await assert.rejects(manual(randomUUID()));
    await db.orderItem.update({ where: { id: second.items[0]!.id }, data: { supplyUnitPrice: '9' } });
    await assert.rejects(manual(), /价格不一致/);
    if (automatic) {
      const count = await db.purchaseRequest.count({where:{storeId}});
      assert.equal((await combine()).id, second.id, '不兼容订单跳过自动合单');
      assert.equal(await db.purchaseRequest.count({where:{storeId}}),count,'跳过不得留下部分新单');
      assert.equal((await db.supplierOrder.findUniqueOrThrow({where:{id:first.id}})).mergedIntoId,null);
    }
    assert.equal((await f.shipping.list({ storeId, supplierId })).length, 2);
    await db.orderItem.update({ where: { id: second.items[0]!.id }, data: { supplyUnitPrice: '8' } });
    const totalsHeld = () => db.fundingAllocation.aggregate({ where: { storeId, active: true }, _sum: { targetAmount: true, netPaid: true, reservedAmount: true, creditOutstanding: true } });
    const before = await totalsHeld();
    const attempts = await Promise.allSettled([combine(), combine()]);
    const success = attempts.filter(r => r.status === 'fulfilled');
    if (!success.length) throw (attempts[0] as PromiseRejectedResult).reason;
    assert.equal(success.length, automatic ? 2 : 1);
    const newId = success[0]!.value.id;
    if (automatic) assert.equal(success[1]!.value.id, newId);
    assert.deepEqual(await totalsHeld(), before);
    assert.deepEqual((await f.shipping.list({ storeId, supplierId })).map(o => o.id), [newId]);
    if (mode === 'COMPANY_TERM') {
      const preserved = await db.purchaseRequest.findUniqueOrThrow({ where: { id: other.id }, include: { items: true } });
      assert.equal(preserved.items.length, 1);
      assert.equal(preserved.salesGoodsAmount.toNumber(), 20);
      assert.equal(preserved.status, 'CONFIRMED');
      assert.equal((await f.shipping.list({ storeId })).length, 2);
    }
    const detail = await f.shipping.get(first.id, { type: 'SUPPLIER', supplierId });
    assert.equal(detail.id, newId);
    assert.equal(detail.redirectedFromId, first.id);
    const { PurchaseRequestsService } = await import('../../apps/api/src/purchase-requests/purchase-requests.service.js');
    const requests = new PurchaseRequestsService({ client: db } as never, undefined as never, undefined as never);
    const summaries = await requests.list({ storeId });
    assert.equal(summaries.length, mode === 'COMPANY_TERM' ? 2 : 1);
    assert.ok(summaries.some(row => row.sourceOrderNumbers?.includes(second.supplierOrderNo)));
    assert.equal((await requests.get(first.requestId)).id, detail.requestId);
    assert.ok(detail.sourceOrderNumbers?.includes(second.supplierOrderNo));
    assert.equal(Number(detail.items.find(row => row.productId === productId)?.quantity), 12);
    assert.equal(Number(detail.salesGoodsAmount), 220);
    await assert.rejects(f.ship([0,1]));
    await f.shipping.createShipment(newId, detail.version, { completeDelivery: true, freight: '0',
      items: detail.items.map(row => ({ orderItemId: row.id, shipQuantity: row.quantity, permanentlyReduceQuantity: '0' })) }, undefined, undefined, f.actor.id);
    assert.equal((await f.shipping.get(newId)).shipments.length, 1);
    assert.deepEqual(await totalsHeld(), before);
  }));
}

test('supplier acceptance of shortages still needs procurement approval before final settlement', () => fixture('STORED_VALUE', async f => {
  const id = f.order.id;
  await f.db.supplierOrder.update({ where: { id }, data: { receiptReviewState: 'REQUIRED' } });
  const receipt = await f.receive(await f.ship([0, 1]), '9');
  await f.act('respond-receipt-exception', { receiptId: receipt.id, decision: 'ACCEPT_SHORTAGE', reason: '同意按实收' });
  const pending = await f.current();
  assert.equal(pending.receiptReviewState, 'PENDING');
  assert.equal(pending.salesGoodsAmount.toNumber(), 200);
  assert.equal((await f.shipping.get(id)).receiptReviewState, 'PENDING');
  const approve = (storeId: string) => f.db.$transaction(tx => reviewDelivery(tx, id, {
    id: f.actor.id, roles: ['PURCHASE_FOLLOWER'], scope: { type: 'MULTI_STORE', storeIds: [storeId] }
  }, { decision: 'APPROVED', expectedVersion: pending.version }));
  await assert.rejects(approve(randomUUID()));
  await approve(f.store.id);
  assert.equal((await f.current()).salesGoodsAmount.toNumber(), 180);
  assert.equal((await f.current()).status, 'COMPLETED');
}));


test('returned correction waits for other batches, then last normal receipt goes directly to procurement',()=>fixture('COMPANY_TERM',async f=>{
 const first=await f.ship([0],'10',false),last=await f.ship([1],'10',true);
 const receipt=await f.receive(first,'9');
 await f.act('respond-receipt-exception',{receiptId:receipt.id,decision:'RETURN',reason:'重新称重'});
 await f.receiving.createReceipt(first.id,{expectedOrderVersion:(await f.current()).version,expectedReceiptRevision:1,note:'核对数量一致',evidenceFileIds:[(await f.proof('RECEIPT')).id],items:first.items.map(item=>({shipmentItemId:item.id,receivedQuantity:'10'}))},undefined,f.actor.id);
 assert.notEqual((await f.current()).receiptReviewState,'PENDING');
 await f.receive(last);
 assert.equal((await f.current()).receiptReviewState,'PENDING');assert.equal((await f.current()).completedAt,null);
}));

test('returned receipt with a remaining shortage submits a new supplier exception instead of procurement approval',()=>fixture('COMPANY_TERM',async f=>{
 const batch=await f.ship([0,1]),receipt=await f.receive(batch,'9');
 await f.act('respond-receipt-exception',{receiptId:receipt.id,decision:'RETURN',reason:'重新核对'});
 const corrected=await f.receiving.createReceipt(batch.id,{expectedOrderVersion:(await f.current()).version,expectedReceiptRevision:1,hasException:true,note:'核对后仍少收',evidenceFileIds:[(await f.proof('RECEIPT')).id],items:batch.items.map(item=>({shipmentItemId:item.id,receivedQuantity:'9'}))},undefined,f.actor.id);
 assert.equal(corrected.exceptionStatus,'SUBMITTED');assert.notEqual((await f.current()).receiptReviewState,'PENDING');assert.equal((await f.current()).completedAt,null);
}));
