import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { PeriodicStatementsService } from '../../apps/api/src/periodic-statements/periodic-statements.service.js';
import type { StatementActor } from '../../apps/api/src/periodic-statements/periodic-policy.js';

test('due periodic statements freeze once, route all confirmations, isolate scopes and preserve supplements and payment facts', async () => {
  const connectionString = process.env.DATABASE_URL ?? 'postgresql://procurex:procurex_local_only@127.0.0.1:55438/procurex?schema=public';
  assert.ok(['127.0.0.1', 'localhost'].includes(new URL(connectionString).hostname));
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const rollback = new Error('rollback-periodic-statements');
  try {
    await db.$transaction(async tx => {
      const code = 'PS' + randomUUID().replaceAll('-', '').slice(0, 12);
      const store = await tx.store.create({ data: { code, name: code } });
      const other = await tx.store.create({ data: { code: code + 'B', name: code + 'B' } });
      const supplier = await tx.supplier.create({ data: { code, name: code, deliveryMode: 'SELF', defaultSettlementMode: 'COMPANY_TERM', defaultSettlementCycle: 'HALF_MONTHLY' } });
      const unit = await tx.unit.create({ data: { code, name: '件' } });
      const category = await tx.category.create({ data: { code, name: code } });
      const product = await tx.product.create({ data: { sku: code, name: code, categoryId: category.id, baseUnitId: unit.id } });
      const template = await tx.orderTemplate.create({ data: { code, name: code } });
      const request = await tx.purchaseRequest.create({ data: { requestNo: code, storeId: store.id, templateId: template.id, status: 'CONFIRMED' } });
      const orders = [];
      for (const [index, mode] of ['COMPANY_TERM', 'SUPPLIER_TERM', 'COMPANY_TERM'].entries()) {
        const order = await tx.supplierOrder.create({ data: { supplierOrderNo: code + '-' + index, requestId: request.id, storeId: store.id, supplierId: supplier.id,
          status: index === 2 ? 'SHIPPED' : 'COMPLETED', firstShippedAt: new Date('2026-10-10T00:00:00+08:00'), completedAt: index === 2 ? null : new Date('2026-10-11T00:00:00+08:00'),
          settlementMode: mode as 'COMPANY_TERM' | 'SUPPLIER_TERM', settlementCycleSnapshot: 'HALF_MONTHLY', salesGoodsAmount: 120, supplyGoodsAmount: 80,
          items: { create: { productId: product.id, quantity: 10, receivedQuantity: index === 2 ? 0 : 8, salesUnitPrice: 15, supplyUnitPrice: 10, salesLineAmount: 120, supplyLineAmount: 80, unitSnapshot: { salesUnitId: unit.id, salesUnitName: '件' } } } }, include: { items: true } });
        await tx.shipment.create({ data: { shipmentNo: code + '-SH-' + index, supplierOrderId: order.id, sequence: 1, kind: 'INITIAL', freight: 5 } });
        orders.push(order);
      }
      const createActor = async (role: string, type: 'COMPANY' | 'STORE' | 'MULTI_STORE', storeId?: string) => {
        const roleRow = await tx.role.upsert({ where: { code: role }, create: { code: role, name: role }, update: {} });
        const user = await tx.user.create({ data: { username: code + '-' + role, displayName: role, roles: { create: { roleId: roleRow.id } }, scopes: { create: { scopeType: type, ...(type === 'STORE' ? { storeId } : {}), ...(type === 'MULTI_STORE' ? { stores: { create: { storeId: storeId! } } } : {}) } } } });
        return { id: user.id, displayName: role, roles: [role], scope: { type, ...(type === 'STORE' ? { storeId } : {}), ...(type === 'MULTI_STORE' ? { storeIds: [storeId!] } : {}) } } as StatementActor;
      };
      const procurement = await createActor('PURCHASE_FOLLOWER', 'MULTI_STORE', store.id);
      const chef = await createActor('STORE', 'STORE', store.id);
      const finance = await createActor('REGION_FINANCE', 'MULTI_STORE', store.id);
      const storeFinance = await createActor('STORE_FINANCE', 'MULTI_STORE', store.id);
      const director = await createActor('GENERAL_MANAGER', 'COMPANY');
      const client = new Proxy(tx, { get(target, key) { return key === '$transaction' ? (operation: (tx: typeof target) => Promise<unknown>) => operation(target) : Reflect.get(target, key); } });
      const service = new PeriodicStatementsService({ client } as never);
      assert.equal((await service.generateLegacy(procurement, new Date('2026-10-15T15:59:59Z'))).createdCount, 0);
      assert.equal((await service.generateLegacy(procurement, new Date('2026-10-15T16:00:00Z'))).createdCount, 2);
      assert.equal((await service.generateLegacy(procurement, new Date('2026-10-16T00:00:00Z'))).createdCount, 0);
      assert.equal((await service.generate(procurement, new Date('2026-10-16T00:00:00Z'))).createdCount, 0, 'new generator must retain legacy periods without restarting them');
      const docs = await service.list(procurement, { todo: true }); assert.equal(docs.length, 2);
      const selected = docs.find(row => row.kind === 'STORE')!; assert.equal(selected.totalAmount, '125.00');
      assert.equal(await tx.settlementItemSnapshot.count({ where: { supplierOrderId: { in: orders.map(order => order.id) } } }), 3);
      const foreign = { ...chef, scope: { type: 'STORE', storeId: other.id } };
      assert.equal((await service.list(foreign)).length, 0); await assert.rejects(service.get(foreign, selected.id));
      const beforePaymentCount = await tx.paymentRecord.count();
      const initial = await service.get(procurement, selected.id);
      assert.equal(initial.content.lines[0]?.items[0]?.quantity, '8');
      const approve = async (who: StatementActor, version: number, action = 'CONFIRM', key = randomUUID(), evidenceFileIds: string[] = []) => service.decide(who, selected.id, { expectedVersion: version, action, note: '核对完成', evidenceFileIds }, key);
      await assert.rejects(approve(director, 1));
      const key = randomUUID(); const first = await approve(procurement, 1, 'CONFIRM', key);
      assert.deepEqual(await approve(procurement, 1, 'CONFIRM', key), first);
      await assert.rejects(service.decide(procurement, selected.id, { expectedVersion: 1, action: 'CONFIRM', note: 'different', evidenceFileIds: [] }, key));
      await assert.rejects(approve(procurement, 1));
      const returned = await approve(chef, 2, 'RETURN'); assert.equal(returned.stage, 'RETURNED');
      assert.equal((await approve(procurement, 3)).stage, 'CHEF');
      const file = await tx.fileObject.create({ data: { filename: 'proof.png', mimeType: 'image/png', sizeBytes: 8, objectKey: code, uploadTokenHash: 'a'.repeat(64), purpose: 'STATEMENT_CONFIRMATION', status: 'READY', ownerId: chef.id } });
      assert.equal((await approve(chef, 4, 'CONFIRM', randomUUID(), [file.id])).stage, 'COMPANY_FINANCE');
      assert.equal((await approve(finance, 5)).stage, 'STORE_FINANCE');
      assert.equal((await approve(storeFinance, 6)).stage, 'DIRECTOR');
      assert.equal((await approve(director, 7)).stage, 'APPROVED');
      const complete = await service.get(chef, selected.id); assert.equal(complete.canConfirm, false); assert.equal(complete.confirmations.length, 7);
      assert.equal(complete.confirmations[3]?.evidenceFiles.length, 1);
      assert.equal(await tx.paymentRecord.count(), beforePaymentCount);
      await tx.product.update({ where: { id: product.id }, data: { name: code + '-renamed' } });
      assert.equal((await service.get(chef, selected.id)).content.lines[0]?.items[0]?.productName, code);
      await tx.$executeRawUnsafe('SAVEPOINT immutable_snapshot_test');
      await assert.rejects(tx.periodicStatement.update({ where: { id: selected.id }, data: { goodsAmount: 121, totalAmount: 126 } }));
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT immutable_snapshot_test');
      await tx.supplierOrder.update({ where: { id: orders[2]!.id }, data: { status: 'COMPLETED', completedAt: new Date('2026-10-20T00:00:00Z') } });
      await tx.orderItem.update({ where: { id: orders[2]!.items[0]!.id }, data: { receivedQuantity: 8 } });
      assert.equal((await service.generateLegacy(procurement, new Date('2026-10-21T00:00:00Z'))).createdCount, 1);
      const all = await service.list(procurement); const supplement = all.find(row => row.kind === 'STORE' && row.batch === 2)!;
      assert.ok(supplement); assert.equal(supplement.totalAmount, '125.00'); assert.equal((await service.get(procurement, selected.id)).relatedStatements.length, 1);
      assert.equal((await service.get(procurement, selected.id)).content.lines.length, 1);
      assert.equal((await service.get(procurement, selected.id)).stage, 'APPROVED');
      throw rollback;
    }, { timeout: 60000 });
  } catch (error) { if (error !== rollback) throw error; }
  finally { await db.$disconnect(); }
});
