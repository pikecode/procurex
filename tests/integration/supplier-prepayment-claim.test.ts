import { synchronizePrepaymentSettlement } from '../../apps/api/src/supplier-prepayments/prepayment-settlement.js';
import { PaymentRecordsService } from '../../apps/api/src/payment-records/payment-records.service.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { SupplierConfirmationService } from '../../apps/api/src/supplier-prepayments/supplier-confirmation.service.js';
import { AuditService } from '../../apps/api/src/audit/audit.service.js';
import { PURCHASE_PREPAYMENT_RULE } from '../../apps/api/src/supplier-prepayments/payment-policy.js';

test('supplier confirmation and payment claim enforce scope, concurrency, explicit release and audited takeover', async () => {
 const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
 const database = { client: db } as never;
 const service = new SupplierConfirmationService(database, new AuditService(database));
 const code = randomUUID();
 try {
  const users = await Promise.all([0,1].map(i => db.user.create({ data: { username: `${code}-${i}`, displayName: code } })));
  const context = (i: number, role = 'PURCHASER') => ({ actorUserId: users[i]!.id, activeScope: { roles: [role] }, traceId: randomUUID() });
  const store = await db.store.create({ data: { code, name: code } });
  const supplier = await db.supplier.create({ data: { code, name: code, deliveryMode: 'SELF', defaultSettlementMode: 'COMPANY_TERM', defaultSettlementCycle: 'IMMEDIATE' } });
  const template = await db.orderTemplate.create({ data: { code, name: code } });
  const request = await db.purchaseRequest.create({ data: { requestNo: code, storeId: store.id, templateId: template.id, status: 'CONFIRMED' } });
  const order = await db.supplierOrder.create({ data: { supplierOrderNo: code, requestId: request.id, storeId: store.id, supplierId: supplier.id, status: 'PUSHED', supplyGoodsAmount: '100', prepaymentRuleSnapshot: PURCHASE_PREPAYMENT_RULE } });
  await assert.rejects(service.confirm(order.id, 1, '5', randomUUID(), context(0)));
  const confirmed = await service.confirm(order.id, 1, '5', supplier.id, context(0));
  assert.equal(confirmed.confirmedPaymentAmount, '105.00');
  await assert.rejects(service.claim(order.id, confirmed.version, [], context(0)));
  const claims = await Promise.allSettled([0,1].map(i => service.claim(order.id, confirmed.version, [store.id], context(i))));
  assert.equal(claims.filter(r => r.status === 'fulfilled').length, 1);
  const claimed = await db.supplierOrder.findUniqueOrThrow({ where: { id: order.id } });
  const winner = claimed.paymentClaimedBy === users[0]!.id ? 0 : 1;
  const other = 1 - winner;
  await assert.rejects(service.changeClaim(order.id, claimed.version, false, '尚未转账', [store.id], context(other)));
  await assert.rejects(service.changeClaim(order.id, claimed.version, true, '接管', [store.id], context(other, 'PURCHASE_FOLLOWER')));
  const takeover = await service.changeClaim(order.id, claimed.version, true, '核实未转账后接管', [store.id], context(other));
  assert.equal(takeover.claimedBy, users[other]!.id);
  const released = await service.changeClaim(order.id, takeover.version, false, '确认尚未转账', [store.id], context(other));
  assert.equal(released.claimedBy, null);
  assert.equal(await db.auditLog.count({ where: { entityId: order.id } }), 4);
  const renewed = await service.claim(order.id, released.version, [store.id], context(other));
  await assert.rejects(service.register(order.id, renewed.version, [randomUUID()], '2026-11-11', '', [store.id], context(other)));
  assert.equal((await db.supplierOrder.findUniqueOrThrow({ where: { id: order.id } })).prepaymentPaymentId, null);
  const file = await db.fileObject.create({ data: { filename: 'proof.png', mimeType: 'image/png', sizeBytes: 100, objectKey: randomUUID(), uploadTokenHash: 'hash', purpose: 'PURCHASE_PREPAYMENT', status: 'READY', ownerId: users[other]!.id } });
  const results = await Promise.all([0,1].map(() => service.register(order.id, renewed.version, [file.id], '2026-11-11', '线下转账', [store.id], context(other))));
  assert.equal(results[0]!.paymentId, results[1]!.paymentId);
  const payment = await db.paymentRecord.findUniqueOrThrow({ where: { id: results[0]!.paymentId }, include: { allocations: true } });
  assert.equal(payment.amount.toString(), '105');
  assert.equal(payment.status, 'PENDING');
  assert.equal(payment.allocations.length, 1);
  assert.equal(payment.allocations[0]!.state, 'RESERVED');
  const paid = await db.supplierOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(paid.status, 'ACCEPTED');
  const payments = new PaymentRecordsService(database);
  await assert.rejects(payments.cancel(payment.id, payment.version, '撤销'), (error: any) => error.getResponse?.().code === 'PREPAYMENT_FACT_IMMUTABLE');
  await assert.rejects(payments.reject(payment.id, payment.version, '拒收'), (error: any) => error.getResponse?.().code === 'PREPAYMENT_FACT_IMMUTABLE');
  assert.ok(paid.prepaymentRegisteredAt);
  assert.equal(await db.auditLog.count({ where: { entityId: order.id, action: 'supplier-order.register-prepayment' } }), 1);
  await assert.rejects(service.changeClaim(order.id, paid.version, true, '不能覆盖付款事实', undefined, context(winner)));
  await db.supplierOrder.update({where:{id:order.id},data:{status:'COMPLETED',supplyGoodsAmount:'80'}});
  await db.$transaction(tx=>synchronizePrepaymentSettlement(tx,order.id));
  await db.$transaction(tx=>synchronizePrepaymentSettlement(tx,order.id));
  const differences=await db.overpayment.findMany({where:{paymentId:payment.id,sourceRevision:-1}});
  assert.equal(differences.length,1);assert.equal(differences[0]!.amount.toFixed(2),'25.00');


 } finally { await db.$disconnect(); }
});
