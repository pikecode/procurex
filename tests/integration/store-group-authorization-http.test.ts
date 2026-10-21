import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { NestFactory } from '@nestjs/core';
import { PrismaPg } from '@prisma/adapter-pg';
import { AppModule } from '../../apps/api/src/app.module.js';
import { ApiExceptionFilter } from '../../apps/api/src/common/api-exception.filter.js';
import { ResponseEnvelopeInterceptor } from '../../apps/api/src/common/response-envelope.interceptor.js';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { hashPassword } from '../../packages/domain/src/password.js';

test('group authorization expands and contracts in the same session; regional chef is restricted to the selected store workflow', async () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL ?? 'postgresql://procurex:procurex_local_only@127.0.0.1:55438/procurex?schema=public' }) });
  const code = `GA${randomUUID().replaceAll('-', '').slice(0, 15)}`;
  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1'); app.useGlobalFilters(new ApiExceptionFilter()); app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
  try {
    await app.listen(0, '127.0.0.1');
    const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1`;
    const group = await db.storeGroup.create({ data: { name: code } });
    const stores = await Promise.all(['A', 'B', 'C'].map(suffix => db.store.create({ data: { code: `${code}${suffix}`, name: `${code}${suffix}`, ...(suffix === 'A' ? { groupName: group.name } : {}) } })));
    const adminRole = await db.role.findUniqueOrThrow({ where: { code: 'ADMIN' } });
    const admin = await db.user.create({ data: { username: `${code}admin`, displayName: code, passwordHash: await hashPassword('12345678'), roles: { create: { roleId: adminRole.id } } } });
    async function login(username: string) {
      const response = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: '12345678', client: 'TEST' }) });
      assert.equal(response.status, 201); return (await response.json() as any).data.accessToken as string;
    }
    const adminToken = await login(admin.username);
    async function call(token: string, path: string, storeId?: string, body?: object, method = body ? 'POST' : 'GET') {
      const response = await fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': randomUUID(), ...(storeId ? { 'x-store-id': storeId } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, body: await response.json() as any };
    }
    for (const role of ['REGION_MANAGER', 'REGION_FINANCE', 'PURCHASE_FOLLOWER', 'REGION_CHEF']) {
      await db.store.update({ where: { id: stores[0]!.id }, data: { groupName: group.name } });
      await db.store.update({ where: { id: stores[2]!.id }, data: { groupName: null } });
      const created = await call(adminToken, '/users', undefined, { username: `${code}${role}`, password: '12345678', displayName: code, role, storeIds: [stores[1]!.id], storeGroupIds: [group.id] });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assert.deepEqual(created.body.data.scope.storeGroupIds, [group.id]);
      const token = await login(`${code}${role}`);
      const ids = async () => (await call(token, '/me')).body.data.user.scope.storeIds;
      assert.deepEqual(await ids(), [stores[0]!.id, stores[1]!.id].sort());
      if (role === 'REGION_CHEF') {
        assert.equal((await call(token, `/stores/${stores[0]!.id}/account`)).status, 403);
        assert.equal((await call(token, `/stores/${stores[0]!.id}/account`, stores[0]!.id)).status, 200);
        assert.equal((await call(token, `/stores/${stores[1]!.id}/account`, stores[0]!.id)).status, 403);
        assert.equal((await call(token, `/stores/${stores[2]!.id}/account`, stores[2]!.id)).status, 403);
        assert.equal((await call(token, '/auth/store-options')).body.data.length, 2);
        assert.equal((await call(token, '/purchase-requests/preview', stores[0]!.id, { storeId: stores[0]!.id, items: [] })).status, 400);
        for (const path of [`/purchase-requests/${randomUUID()}/confirm`, `/stores/${stores[0]!.id}/recharges`, '/products', '/users']) {
          assert.equal((await call(token, path, stores[0]!.id, {})).status, 403, path);
        }
      } else {
        const scoped = await call(token, '/stores'); assert.equal(scoped.status, 200);
        assert.deepEqual(scoped.body.data.map((store: any) => store.id).sort(), [stores[0]!.id, stores[1]!.id].sort());
      }
      await db.store.update({ where: { id: stores[2]!.id }, data: { groupName: group.name } });
      assert.deepEqual(await ids(), stores.map(store => store.id).sort());
      await db.store.update({ where: { id: stores[0]!.id }, data: { groupName: null } });
      assert.deepEqual(await ids(), [stores[1]!.id, stores[2]!.id].sort());
      if (role === 'REGION_CHEF') assert.equal((await call(token, `/stores/${stores[0]!.id}/account`, stores[0]!.id)).status, 403);
      await db.storeGroup.update({ where: { id: group.id }, data: { status: 'DISABLED' } });
      assert.deepEqual(await ids(), [stores[1]!.id]);
      await db.storeGroup.update({ where: { id: group.id }, data: { status: 'ACTIVE' } });
      const user = (await call(adminToken, '/users')).body.data.find((user: any) => user.id === created.body.data.id);
      const updated = await call(adminToken, `/users/${user.id}`, undefined, { expectedVersion: user.version, scope: { type: 'MULTI_STORE', storeIds: [], storeGroupIds: [group.id] } }, 'PATCH');
      assert.equal(updated.status, 200, JSON.stringify(updated.body));
      assert.equal((await call(token, '/me')).status, 401);
      const refreshed = await login(`${code}${role}`);
      assert.deepEqual((await call(refreshed, '/me')).body.data.user.scope.storeIds, [stores[2]!.id]);
      await db.store.update({ where: { id: stores[2]!.id }, data: { groupName: null } });
      assert.deepEqual((await call(refreshed, '/me')).body.data.user.scope.storeIds, []);
      if (role === 'REGION_CHEF') {
        assert.deepEqual((await call(refreshed, '/auth/store-options')).body.data, []);
        assert.equal((await call(refreshed, `/stores/${stores[2]!.id}/account`, stores[2]!.id)).status, 403);
      } else assert.deepEqual((await call(refreshed, '/stores')).body.data, []);
      const joined = await db.store.create({ data: { code: `${code}${role}new`, name: '分组新增门店', groupName: group.name } });
      assert.deepEqual((await call(refreshed, '/me')).body.data.user.scope.storeIds, [joined.id]);
      await db.store.delete({ where: { id: joined.id } });
    }
  } finally {
    await app.close();
    const users = await db.user.findMany({ where: { username: { startsWith: code } }, select: { id: true } });
    await db.auditLog.deleteMany({ where: { actorUserId: { in: users.map(user => user.id) } } });
    await db.user.deleteMany({ where: { username: { startsWith: code } } });
    await db.storeAccount.deleteMany({ where: { store: { code: { startsWith: code } } } });
    await db.store.deleteMany({ where: { code: { startsWith: code } } });
    await db.storeGroup.deleteMany({ where: { name: code } });
    await db.$disconnect();
  }
});
