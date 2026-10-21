import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { stat, writeFile } from 'node:fs/promises';
import pg from 'pg';
import { hashPassword } from '../dist/packages/domain/src/password.js';

assert.equal(process.env.CONFIRM_SERVER_RESET, 'replace-all-business-with-numbered-fixtures');
assert.equal(process.env.NODE_ENV, 'production');
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname, 'postgres');
assert.equal(url.pathname, '/procurex');
const backup = process.env.RESET_BACKUP;
assert.match(backup || '', /^\/opt\/procurex\/backups\/database-[0-9TZ]+\.dump$/);
assert.ok((await stat(backup)).size > 0, 'A verified backup must exist');
const stamp = Date.now();
const manifest = `/app/data/files/numbered-reset-${stamp}.json`;
const access = `/app/data/files/numbered-access-${stamp}.json`;
const pool = new pg.Pool({ connectionString: url.toString() });
const db = await pool.connect();
const quote = value => `"${value.replaceAll('"', '""')}"`;
try {
  await db.query('BEGIN');
  await db.query("SET LOCAL lock_timeout = '10s'");
  await db.query("SELECT pg_advisory_xact_lock(hashtext('procurex.catalog-registry'))");
  const admin = (await db.query(`SELECT u.id FROM "User" u JOIN "UserRole" ur ON ur."userId"=u.id
    JOIN "Role" r ON r.id=ur."roleId" WHERE u.username='admin' AND u.status='ACTIVE' AND r.code='ADMIN'`)).rows[0];
  assert.ok(admin, 'Existing active administrator is required');
  const preserved = ['_prisma_migrations', 'User', 'UserRole', 'Role', 'Permission', 'RolePermission'];
  const tables = (await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rows
    .map(row => row.tablename).filter(name => !preserved.includes(name));
  await db.query(`TRUNCATE TABLE ${tables.map(quote).join(', ')} RESTART IDENTITY`);
  await db.query('DELETE FROM "UserRole" WHERE "userId" <> $1::uuid', [admin.id]);
  await db.query('DELETE FROM "User" WHERE id <> $1::uuid', [admin.id]);
  await db.query(`INSERT INTO "UserScope" (id,"userId","scopeType") VALUES (gen_random_uuid(),$1::uuid,'COMPANY')`, [admin.id]);
  await db.query('COMMIT');
  console.log(`Cleared ${tables.length} business tables; administrator and permission definitions preserved.`);

  const seed = spawnSync(process.execPath, ['scripts/seed-numbered-test-data.mjs', '--apply'], {
    env: { ...process.env, CONFIRM_SERVER_NUMBERED_SEED: 'replace-with-numbered-test-baseline',
      NUMBERED_TEST_PASSWORD: randomBytes(24).toString('hex'), NUMBERED_TEST_MANIFEST: manifest, NUMBERED_TEST_ACCESS: access },
    stdio: 'inherit', timeout: 300000, uid: 1000, gid: 1000
  });
  assert.equal(seed.status, 0, 'Seed failed; keep the API stopped and inspect before recovery');
  const passwordHash = await hashPassword('12345678');
  await db.query('BEGIN');
  const result = await db.query('UPDATE "User" SET "passwordHash"=$1,"updatedAt"=NOW()', [passwordHash]);
  assert.equal(result.rowCount, 31);
  await db.query('UPDATE "UserSession" SET "revokedAt"=NOW() WHERE "revokedAt" IS NULL');
  await db.query('COMMIT');
  await writeFile(access, JSON.stringify({ password: '12345678', manifest, backup, updatedAt: new Date().toISOString() }), { mode: 0o600 });
  await writeFile('/app/data/files/latest-numbered-reset.json', JSON.stringify({ manifest, access, backup, resetAt: new Date().toISOString() }), { mode: 0o600 });
  console.log(JSON.stringify({ status: 'PASS', users: 31, manifest, backup, passwordReset: true }));
} catch (error) {
  await db.query('ROLLBACK');
  throw error;
} finally { db.release(); await pool.end(); }
