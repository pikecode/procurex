import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { AppModule } from '../../apps/api/src/app.module.js';
import { ApiExceptionFilter } from '../../apps/api/src/common/api-exception.filter.js';
import { ResponseEnvelopeInterceptor } from '../../apps/api/src/common/response-envelope.interceptor.js';
import { PeriodicStatementsService } from '../../apps/api/src/periodic-statements/periodic-statements.service.js';
import { PrivateStorage } from '../../apps/api/src/files/private-storage.js';
import { hashPassword } from '../../packages/domain/src/password.js';

test('HTTP confirmations are atomic under retries, support multi-store finance, protect private evidence and restrict director to read/final approval', async () => {
  const connectionString = process.env.DATABASE_URL ?? 'postgresql://procurex:procurex_local_only@127.0.0.1:55438/procurex?schema=public';
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(connectionString).hostname));
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1'); app.useGlobalFilters(new ApiExceptionFilter()); app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
  // Notification routing itself is covered in the rollback-only database test; this committed HTTP fixture must not notify real local accounts.
  (app.get(PeriodicStatementsService) as any).notify = async () => {};
  const code = 'PH' + randomUUID().replaceAll('-', '').slice(0, 12);
  const userIds: string[] = []; let statementId = ''; const objectKeys: string[] = [];
  try {
    const store = await db.store.create({ data: { code, name: code } });
    const other = await db.store.create({ data: { code: code + 'B', name: code + 'B' } });
    const supplier = await db.supplier.create({ data: { code, name: code, deliveryMode: 'SELF', defaultSettlementMode: 'COMPANY_TERM', defaultSettlementCycle: 'HALF_MONTHLY' } });
    const password = '12345678', passwordHash = await hashPassword(password);
    const create = async (role: string, scopeType: 'COMPANY' | 'STORE' | 'MULTI_STORE' | 'SUPPLIER' = 'COMPANY') => {
      const roleRow = await db.role.upsert({ where: { code: role }, create: { code: role, name: role }, update: {} });
      const user = await db.user.create({ data: { username: code + '-' + role, displayName: role, passwordHash, roles: { create: { roleId: roleRow.id } }, scopes: { create: { scopeType, ...(scopeType === 'STORE' ? { storeId: store.id } : {}), ...(scopeType === 'SUPPLIER' ? { supplierId: supplier.id } : {}), ...(scopeType === 'MULTI_STORE' ? { stores: { create: { storeId: store.id } } } : {}) } } } });
      userIds.push(user.id); return user;
    };
    const admin = await create('ADMIN'); const buyer = await create('PURCHASER'); const chef = await create('STORE', 'STORE'); const regional = await create('REGION_FINANCE', 'MULTI_STORE'); const director = await create('GENERAL_MANAGER'); const vendor = await create('SUPPLIER', 'SUPPLIER');
    await app.listen(0, '127.0.0.1'); const server = app.getHttpServer(); const base = `http://127.0.0.1:${server.address().port}/api/v1`;
    const login = async (username: string) => { const response = await fetch(base + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password, client: 'MINIPROGRAM' }) }); assert.equal(response.status, 201); return ((await response.json()) as any).data.accessToken as string; };
    const call = (token: string, path: string, method = 'GET', body?: object, key?: string) => fetch(base + path, { method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const tokens = { admin: await login(admin.username), buyer: await login(buyer.username), chef: await login(chef.username), regional: await login(regional.username), director: await login(director.username), vendor: await login(vendor.username) };
    const financeName = code + '-STORE_FINANCE';
    const created = await call(tokens.admin, '/users', 'POST', { username: financeName, displayName: '多门店财务', password, role: 'STORE_FINANCE', storeIds: [store.id, other.id] });
    assert.equal(created.status, 201, await created.clone().text()); const finance = ((await created.json()) as any).data; userIds.push(finance.id); const financeToken = await login(financeName);
    const statement = await db.periodicStatement.create({ data: { statementNo: code, sourceKey: code, kind: 'STORE', storeId: store.id, supplierId: supplier.id, storeName: code, supplierName: code, cycle: 'HALF_MONTHLY', periodStart: '2026-10-01', periodEndExclusive: '2026-10-16', goodsAmount: 120, freightAmount: 5, adjustmentAmount: 0, totalAmount: 125, content: { lines: [], adjustments: [] } } }); statementId = statement.id;
    for (const path of ['/reports/options', '/reports/overview?from=2026-10-01&to=2026-10-31', '/reports/profit?from=2026-10-01&to=2026-10-31', '/periodic-statements']) assert.equal((await call(tokens.director, path)).status, 200, path);
    for (const path of ['/users', '/stores', '/suppliers', '/payment-records']) assert.equal((await call(tokens.director, path)).status, 403, path);
    assert.equal((await call(tokens.director, '/periodic-statements/generate', 'POST', {})).status, 403);
    const regionalProfit = await call(tokens.regional, '/reports/profit?from=2026-10-01&to=2026-10-31'); assert.equal(regionalProfit.status, 200); const profit = ((await regionalProfit.json()) as any).data; assert.ok(profit.rows.every((row: any) => row.storeId === store.id));
    assert.equal((await call(financeToken, '/reports/profit')).status, 403);
    assert.equal((await call(tokens.vendor, '/periodic-statements/' + statementId)).status, 404);
    const decide = (token: string, version: number, key = randomUUID(), files: string[] = []) => call(token, `/periodic-statements/${statementId}/decide`, 'POST', { expectedVersion: version, action: 'CONFIRM', note: '核对无误', evidenceFileIds: files }, key);
    const firstKey = randomUUID(); const results = await Promise.all([decide(tokens.buyer, 1, firstKey), decide(tokens.buyer, 1, firstKey)]);
    assert.deepEqual(results.map(result => result.status), [201, 201]);
    const responses = await Promise.all(results.map(result => result.json())) as any[];
    assert.deepEqual(responses[0].data, responses[1].data);
    assert.equal(await db.statementConfirmation.count({ where: { statementId } }), 1);
    const upload = await call(tokens.chef, '/files/upload-sessions', 'POST', { purpose: 'STATEMENT_CONFIRMATION', filename: 'proof.png', mimeType: 'image/png', sizeBytes: 8 }); assert.equal(upload.status, 201);
    const file = ((await upload.json()) as any).data;
    const bytes = Buffer.from([137,80,78,71,13,10,26,10]); const sent = await fetch(base + `/files/${file.id}/content`, { method: 'POST', headers: { authorization: 'Bearer ' + tokens.chef, 'x-upload-token': file.uploadToken, 'content-type': 'application/octet-stream' }, body: bytes }); assert.equal(sent.status, 201);
    assert.equal((await call(tokens.chef, `/files/${file.id}/complete`, 'POST', {})).status, 201);
    objectKeys.push((await db.fileObject.findUniqueOrThrow({ where: { id: file.id } })).objectKey);
    const approveChef = await decide(tokens.chef, 2, randomUUID(), [file.id]); assert.equal(approveChef.status, 201, await approveChef.clone().text());
    assert.equal((await call(tokens.director, `/files/${file.id}/download`)).status, 200);
    assert.equal((await call(tokens.vendor, `/files/${file.id}/download`)).status, 404);
    await db.userScope.update({ where: { userId: chef.id }, data: { storeId: other.id } });
    assert.equal((await call(tokens.chef, `/files/${file.id}/download`)).status, 404);
    await db.userScope.update({ where: { userId: chef.id }, data: { storeId: store.id } });
    assert.equal((await decide(tokens.regional, 3)).status, 201);
    assert.equal((await decide(financeToken, 4)).status, 201);
    assert.equal((await decide(tokens.director, 5)).status, 201);
    assert.equal((await db.periodicStatement.findUniqueOrThrow({ where: { id: statementId } })).stage, 'APPROVED');
    assert.equal((await decide(tokens.director, 6)).status, 409);
    assert.equal(await db.statementConfirmation.count({ where: { statementId } }), 5);
  } finally {
    await app.close();
    const confirmations = statementId ? await db.statementConfirmation.findMany({ where: { statementId }, select: { id: true } }) : [];
    objectKeys.push(...(await db.fileObject.findMany({ where: { ownerId: { in: userIds } }, select: { objectKey: true } })).map(row => row.objectKey));
    await db.fileObject.deleteMany({ where: { OR: [{ ownerId: { in: userIds } }, { statementConfirmationId: { in: confirmations.map(row => row.id) } }] } });
    if (statementId) { await db.statementConfirmation.deleteMany({ where: { statementId } }); await db.periodicStatementLine.deleteMany({ where: { statementId } }); await db.periodicStatement.deleteMany({ where: { statementNo: code } }); }
    await db.auditLog.deleteMany({ where: { actorUserId: { in: userIds } } }); await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.supplier.deleteMany({ where: { code } }); await db.store.deleteMany({ where: { code: { in: [code, code + 'B'] } } });
    for (const key of new Set(objectKeys)) await new PrivateStorage().remove(key);
    await db.$disconnect();
  }
});
