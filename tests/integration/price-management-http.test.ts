import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../apps/api/src/app.module.js';
import { DatabaseService } from '../../apps/api/src/database/database.service.js';
import { ApiExceptionFilter } from '../../apps/api/src/common/api-exception.filter.js';
import { ResponseEnvelopeInterceptor } from '../../apps/api/src/common/response-envelope.interceptor.js';
import { hashPassword } from '../../packages/domain/src/password.js';

test('price management HTTP enforces role and active business scope on read, preview, publication and history', async () => {
  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1'); app.useGlobalFilters(new ApiExceptionFilter()); app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
  const db = app.get(DatabaseService).client;
  try {
    await app.listen(0, '127.0.0.1');
    const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1/`;
    assert.equal((await fetch(`${base}price-management`)).status, 401);
    const passwordHash = await hashPassword('test-price-password');
    for (const code of ['ADMIN', 'PURCHASER', 'HQ_FINANCE', 'PURCHASE_FOLLOWER', 'SUPPLIER', 'STORE']) {
      const role = await db.role.upsert({ where: { code }, update: {}, create: { code, name: code } });
      const user = await db.user.create({ data: { username: `PMH-${randomUUID()}`, displayName: code, passwordHash, roles: { create: { roleId: role.id } } } });
      const login = await fetch(`${base}auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: user.username, password: 'test-price-password', client: 'WEB' }) });
      assert.equal(login.status, 201);
      const token = (await login.json() as any).data.accessToken;
      const call = (path: string, method = 'GET', body?: unknown) => fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const allowed = ['ADMIN', 'PURCHASER'].includes(code);
      assert.equal((await call('price-management?search=nonexistent')).status, allowed ? 200 : 403, code);
      assert.equal((await call('price-management/history')).status, allowed ? 200 : 403, code);
      assert.equal((await call('price-management/preview', 'POST', {})).status, allowed ? 400 : 403, code);
      assert.equal((await call(`price-management/${randomUUID()}/publish`, 'POST', {})).status, allowed ? 404 : 403, code);
      if (allowed) {
        await db.userScope.create({ data: { userId: user.id, scopeType: 'STORE' } });
        assert.equal((await call('price-management')).status, 403, 'company role cannot expose pricing in store scope');
        assert.equal((await call('price-management/preview', 'POST', {})).status, 403);
      }
    }
  } finally { await app.close(); }
});
