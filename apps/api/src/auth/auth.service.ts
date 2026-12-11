import { randomBytes, createHash } from 'node:crypto';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Injectable } from '@nestjs/common';
import { UserStatus } from '../../../../packages/backend/generated/prisma/enums.js';
import type { UserSession } from '../../../../packages/backend/generated/prisma/client.js';
import { verifyPassword } from '../../../../packages/domain/src/password.js';
import { DatabaseService } from '../database/database.service.js';

export type LoginInput = {
  username: string;
  password: string;
  client: string;
  rememberAccount?: boolean;
  previousCredential?: string;
};

export type LoginResult = {
  accessToken: string;
  rememberedCredential?: { token: string; expiresAt: string };
  session: UserSession;
  user: {
    id: string;
    actorUserId?: string;
    username: string;
    displayName: string;
    roles: string[];
    testWorkbenchEnabled?: boolean;
    testIdentity?: { userId: string; username: string; displayName: string };
    scope?: { type: string; storeId?: string; supplierId?: string; storeIds?: string[]; directStoreIds?: string[]; storeGroupIds?: string[]; testUserId?: string; testUsername?: string };
  };
};

export type AuthenticatedSession = {
  session: UserSession;
  user: LoginResult['user'];
};

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const DEVICE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const MINI_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

@Injectable()
export class AuthService {
  constructor(private readonly database: DatabaseService) {}

  async login(input: LoginInput): Promise<LoginResult> {
    const user = await this.database.client.user.findUnique({
      where: { username: input.username },
      include: { roles: { include: { role: true } }, scopes: { include: { stores: true, storeGroups: true } } },
    });

    if (!user || user.status !== UserStatus.ACTIVE || !(await verifyPassword(input.password, user.passwordHash))) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid username or password',
      });
    }

    const accessToken = randomBytes(32).toString('base64url');
    const deviceToken = input.rememberAccount && input.client === 'MINIPROGRAM' ? randomBytes(32).toString('base64url') : undefined;
    const deviceExpiry = new Date(Date.now() + DEVICE_TTL_MS);
    const session = await this.database.client.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(810081)`;
      const current = await tx.user.findUnique({ where: { id: user.id } });
      if (!current || current.status !== UserStatus.ACTIVE || current.passwordHash !== user.passwordHash || current.updatedAt.getTime() !== user.updatedAt.getTime()) {
        throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: '账号已变更，请重新登录' });
      }
      if (input.previousCredential && input.client === 'MINIPROGRAM') {
        const previous = await tx.rememberedDevice.findUnique({ where: { tokenHash: tokenHash(input.previousCredential) } });
        if (previous?.userId === user.id) {
          await tx.rememberedDevice.update({ where: { id: previous.id }, data: { revokedAt: new Date() } });
          await tx.userSession.updateMany({ where: { rememberedDeviceId: previous.id, revokedAt: null }, data: { revokedAt: new Date() } });
        }
      }
      const device = deviceToken ? await tx.rememberedDevice.create({ data: { userId: user.id, tokenHash: tokenHash(deviceToken), passwordFingerprint: tokenHash(user.passwordHash ?? ''), expiresAt: deviceExpiry } }) : undefined;
      return tx.userSession.create({
      data: {
        rememberedDeviceId: device?.id,
        userId: user.id,
        tokenHash: tokenHash(accessToken),
        client: input.client,
        expiresAt: new Date(Date.now() + (input.client === 'MINIPROGRAM' ? MINI_SESSION_TTL_MS : SESSION_TTL_MS)),
      },
      });
    });

    return {
      accessToken,
      ...(deviceToken ? { rememberedCredential: { token: deviceToken, expiresAt: deviceExpiry.toISOString() } } : {}),
      session,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        roles: user.roles.map((entry) => entry.role.code).sort(),
        scope: await this.resolveScope(user.scopes[0]),
        ...(this.workbenchEnabled(user.username) && user.roles.some(entry => entry.role.code === 'ADMIN') ? { testWorkbenchEnabled: true } : {}),
      },
    };
  }

  async loginRemembered(credential: string): Promise<LoginResult> {
    const accessToken = randomBytes(32).toString('base64url');
    const { session, user } = await this.database.client.$transaction(async tx => {
      // Same lock as password changes, account disabling and administrator revocation.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(810081)`;
      const device = await tx.rememberedDevice.findUnique({ where: { tokenHash: tokenHash(credential) }, include: { user: { include: { roles: { include: { role: true } }, scopes: { include: { stores: true, storeGroups: true } } } } } });
      if (!device || device.revokedAt || device.expiresAt <= new Date() || device.user.status !== UserStatus.ACTIVE || !device.user.passwordHash || device.passwordFingerprint !== tokenHash(device.user.passwordHash)) {
        throw new UnauthorizedException({ code: 'REMEMBERED_LOGIN_EXPIRED', message: '此账号免密授权已失效，请输入密码重新登录' });
      }
      await tx.rememberedDevice.update({ where: { id: device.id }, data: { lastUsedAt: new Date() } });
      const session = await tx.userSession.create({ data: { userId: device.userId, rememberedDeviceId: device.id, tokenHash: tokenHash(accessToken), client: 'MINIPROGRAM', expiresAt: new Date(Math.min(device.expiresAt.getTime(), Date.now() + MINI_SESSION_TTL_MS)) } });
      return { session, user: device.user };
    });
    return { accessToken, session, user: { id: user.id, username: user.username, displayName: user.displayName,
      roles: user.roles.map(entry => entry.role.code).sort(), scope: await this.resolveScope(user.scopes[0]),
      ...(this.workbenchEnabled(user.username) && user.roles.some(entry => entry.role.code === 'ADMIN') ? { testWorkbenchEnabled: true } : {}) } };
  }

  async forgetRemembered(credential: string): Promise<{ revoked: true }> {
    await this.database.client.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(810081)`;
      const device = await tx.rememberedDevice.findUnique({ where: { tokenHash: tokenHash(credential) } });
      if (!device) return;
      await tx.rememberedDevice.update({ where: { id: device.id }, data: { revokedAt: new Date() } });
      await tx.userSession.updateMany({ where: { rememberedDeviceId: device.id, revokedAt: null }, data: { revokedAt: new Date() } });
    });
    return { revoked: true };
  }

  async authenticate(accessToken: string): Promise<AuthenticatedSession | null> {
    const session = await this.database.client.userSession.findUnique({
      where: { tokenHash: tokenHash(accessToken) },
      include: { user: { include: { roles: { include: { role: true } }, scopes: { include: { stores: true, storeGroups: true } } } } },
    });

    if (!session || session.revokedAt || session.expiresAt <= new Date() || session.user.status !== UserStatus.ACTIVE) {
      return null;
    }

    await this.database.client.userSession.update({
      where: { id: session.id },
      data: { lastSeenAt: new Date() },
    });

    return {
      session,
      user: {
        id: session.user.id,
        username: session.user.username,
        displayName: session.user.displayName,
        roles: session.user.roles.map((entry) => entry.role.code).sort(),
        scope: await this.resolveScope(session.user.scopes[0]),
        ...(this.workbenchEnabled(session.user.username) && session.user.roles.some(entry => entry.role.code === 'ADMIN') ? { testWorkbenchEnabled: true } : {}),
      },
    };
  }

  async logout(accessToken: string): Promise<void> {
    await this.database.client.userSession.updateMany({
      where: {
        tokenHash: tokenHash(accessToken),
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }

  private async resolveScope(scope?: Parameters<typeof toScope>[0]) {
    const value = toScope(scope);
    if (!value || scope?.scopeType !== 'MULTI_STORE') return value;
    const storeGroupIds = scope.storeGroups?.map(entry => entry.groupId).sort() ?? [];
    if (!storeGroupIds.length) return value;
    const grouped = await this.database.client.store.findMany({ where: { group: { id: { in: storeGroupIds }, status: 'ACTIVE' } }, select: { id: true } });
    return { ...value, directStoreIds: value.storeIds ?? [], storeGroupIds,
      storeIds: [...new Set([...(value.storeIds ?? []), ...grouped.map(store => store.id)])].sort() };
  }

  async notificationIdentity(userId: string) {
    const user = await this.database.client.user.findUnique({
      where: { id: userId },
      include: {
        roles: { include: { role: true } },
        scopes: { include: { stores: true, storeGroups: true } },
      },
    });
    if (!user || user.status !== 'ACTIVE') return null;
    return { roles: user.roles.map(entry => entry.role.code), scope: await this.resolveScope(user.scopes[0]) };
  }

  async storeOptions(auth: AuthenticatedSession) {
    if (!auth.user.roles.some(role => ['REGION_CHEF', 'REGION_MANAGER'].includes(role))) throw new ForbiddenException({ code: 'FORBIDDEN', message: '仅授权区域角色可切换门店' });
    return this.database.client.store.findMany({ where: { id: { in: auth.user.scope?.storeIds ?? [] } }, select: { id: true, name: true, status: true }, orderBy: { name: 'asc' } });
  }

  private workbenchEnabled(username: string): boolean {
    if (process.env.NODE_ENV !== 'production') return process.env.TEST_WORKBENCH_ENABLED === 'true';
    return process.env.ACCEPTANCE_WORKBENCH_ENABLED === 'true' &&
      configuredNames('ACCEPTANCE_WORKBENCH_ADMIN_USERNAMES').includes(username) &&
      configuredNames('ACCEPTANCE_WORKBENCH_USERNAMES').length > 0;
  }

  private assertWorkbench(auth: AuthenticatedSession): void {
    if (!this.workbenchEnabled(auth.user.username) || !auth.user.roles.includes('ADMIN') || auth.user.testIdentity) {
      throw new ForbiddenException({ code: 'TEST_WORKBENCH_FORBIDDEN', message: '当前环境或账号不允许使用测试身份' });
    }
  }

  async testIdentities(auth: AuthenticatedSession) {
    this.assertWorkbench(auth);
    const usernames = configuredNames(process.env.NODE_ENV === 'production' ? 'ACCEPTANCE_WORKBENCH_USERNAMES' : 'TEST_WORKBENCH_USERNAMES');
    const users = await this.database.client.user.findMany({ where: { username: { in: usernames }, status: UserStatus.ACTIVE },
      include: { roles: { include: { role: true } }, scopes: { include: { stores: true, storeGroups: true, store: true, supplier: true } } }, orderBy: { username: 'asc' } });
    return (await Promise.all(users.map(async user => ({ id: user.id, username: user.username, displayName: user.displayName,
      roles: user.roles.map(entry => entry.role.code).sort(), scope: await this.resolveScope(user.scopes[0]),
      entityName: user.scopes[0]?.store?.name || user.scopes[0]?.supplier?.name || '' })))).filter(user => {
        if (user.roles.length !== 1) return false;
        const role = user.roles[0];
        return ['GENERAL_MANAGER', 'PURCHASER', 'HQ_FINANCE'].includes(role!) || (['REGION_CHEF', 'STORE_FINANCE'].includes(role!) && user.scope?.type === 'MULTI_STORE') ||
          (['STORE', 'STORE_FINANCE'].includes(role!) && Boolean(user.scope?.storeId) && ['STORE', 'STORE_FINANCE'].includes(user.scope!.type)) ||
          (role === 'SUPPLIER' && user.scope?.type === 'SUPPLIER' && Boolean(user.scope.supplierId));
      });
  }

  async testIdentity(auth: AuthenticatedSession, userId: string): Promise<LoginResult['user']> {
    const target = (await this.testIdentities(auth)).find(user => user.id === userId);
    if (!target) throw new ForbiddenException({ code: 'TEST_IDENTITY_FORBIDDEN', message: '该测试账号未授权、已停用或缺少业务范围' });
    return { ...auth.user, id: target.id, actorUserId: auth.user.id, username: target.username, roles: target.roles, displayName: target.displayName,
      testIdentity: { userId: target.id, username: target.username, displayName: target.displayName },
      scope: { ...(target.scope || { type: 'GLOBAL' }), testUserId: target.id, testUsername: target.username } };
  }
}

function configuredNames(key: string): string[] {
  return (process.env[key] || '').split(',').map(value => value.trim()).filter(Boolean);
}

function toScope(scope?: { scopeType: string; storeId: string | null; supplierId: string | null; stores?: Array<{ storeId: string }>; storeGroups?: Array<{ groupId: string }> }) {
  return scope ? { type: scope.scopeType, ...(scope.storeId ? { storeId: scope.storeId } : {}), ...(scope.supplierId ? { supplierId: scope.supplierId } : {}),
    ...(scope.scopeType === 'MULTI_STORE' ? { storeIds: (scope.stores ?? []).map(entry => entry.storeId).sort() } : {}) } : undefined;
}

export function tokenHash(accessToken: string): string {
  return createHash('sha256').update(accessToken).digest('hex');
}
