import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, bearerToken, type AuthenticatedRequest } from './auth.guard.js';
import { AuthService, type AuthenticatedSession, type LoginResult } from './auth.service.js';
import { CurrentAuth } from './current-auth.decorator.js';
import { throwIfInvalid } from '../common/request-contract.js';
import { RolesGuard } from './roles.guard.js';
import { RequireRoles } from './roles.decorator.js';
import type { ValidationIssue } from '../../../../packages/domain/src/validation.js';

type LoginBody = {
  username?: unknown;
  password?: unknown;
  client?: unknown;
  rememberAccount?: unknown;
  previousCredential?: unknown;
};

type LoginResponse = {
  rememberedCredential?: { token: string; expiresAt: string };
  accessToken: string;
  expiresAt: string;
  user: LoginResult['user'];
};

@Controller()
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Get('auth/store-options')
  @UseGuards(AuthGuard)
  storeOptions(@CurrentAuth() auth: AuthenticatedSession) { return this.authService.storeOptions(auth); }

  @Post('auth/login')
  async login(@Body() body: LoginBody): Promise<LoginResponse> {
    const input = parseLoginBody(body);
    const result = await this.authService.login(input);

    return {
      ...(result.rememberedCredential ? { rememberedCredential: result.rememberedCredential } : {}),
      accessToken: result.accessToken,
      expiresAt: result.session.expiresAt.toISOString(),
      user: result.user,
    };
  }

  @Post('auth/remembered-login')
  async rememberedLogin(@Body() body: { credential?: unknown }): Promise<LoginResponse> {
    const result = await this.authService.loginRemembered(parseDeviceCredential(body));
    return { accessToken: result.accessToken, expiresAt: result.session.expiresAt.toISOString(), user: result.user };
  }

  @Post('auth/remembered-forget')
  forgetRemembered(@Body() body: { credential?: unknown }) {
    return this.authService.forgetRemembered(parseDeviceCredential(body));
  }

  @Post('auth/logout')
  @UseGuards(AuthGuard)
  async logout(@Req() request: AuthenticatedRequest): Promise<{ revoked: true }> {
    const token = bearerToken(request);
    if (token) {
      await this.authService.logout(token);
    }

    return { revoked: true };
  }

  @Get('me')
  @UseGuards(AuthGuard)
  readMe(@CurrentAuth() auth: AuthenticatedSession): {
    user: LoginResult['user'];
    session: { id: string; client: string; expiresAt: string };
  } {
    return {
      user: auth.user,
      session: {
        id: auth.session.id,
        client: auth.session.client,
        expiresAt: auth.session.expiresAt.toISOString(),
      },
    };
  }

  @Get('auth/test-identities')
  @UseGuards(AuthGuard, RolesGuard)
  @RequireRoles('ADMIN')
  testIdentities(@CurrentAuth() auth: AuthenticatedSession) {
    return this.authService.testIdentities(auth);
  }

  @Post('auth/test-identity')
  @UseGuards(AuthGuard, RolesGuard)
  @RequireRoles('ADMIN')
  async testIdentity(@CurrentAuth() auth: AuthenticatedSession, @Body() body: { userId?: unknown }) {
    throwIfInvalid(typeof body.userId === 'string' ? [] : [{ field: 'userId', code: 'INVALID_USER_ID', message: '请选择测试账号' }]);
    return { user: await this.authService.testIdentity(auth, body.userId as string) };
  }
}

function parseLoginBody(body: LoginBody): { username: string; password: string; client: string; rememberAccount?: boolean; previousCredential?: string } {
  const issues: ValidationIssue[] = [];

  if (typeof body.username !== 'string' || body.username.trim().length === 0) {
    issues.push({ field: 'username', code: 'INVALID_USERNAME', message: 'username is required' });
  }

  if (typeof body.password !== 'string' || body.password.length === 0) {
    issues.push({ field: 'password', code: 'INVALID_PASSWORD', message: 'password is required' });
  }

  if (typeof body.client !== 'string' || body.client.trim().length === 0) {
    issues.push({ field: 'client', code: 'INVALID_CLIENT', message: 'client is required' });
  }

  if (body.rememberAccount !== undefined && (typeof body.rememberAccount !== 'boolean' || body.client !== 'MINIPROGRAM')) issues.push({ field: 'rememberAccount', code: 'INVALID_REMEMBER_ACCOUNT', message: '记住账号仅支持小程序布尔选项' });
  if (body.previousCredential !== undefined && (body.client !== 'MINIPROGRAM' || typeof body.previousCredential !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(body.previousCredential))) issues.push({ field: 'previousCredential', code: 'INVALID_DEVICE_CREDENTIAL', message: '设备授权格式无效' });
  throwIfInvalid(issues);

  return {
    previousCredential: body.previousCredential as string | undefined,
    rememberAccount: body.rememberAccount as boolean | undefined,
    username: (body.username as string).trim(),
    password: body.password as string,
    client: (body.client as string).trim(),
  };
}

function parseDeviceCredential(body: { credential?: unknown }): string {
  throwIfInvalid(typeof body?.credential === 'string' && /^[A-Za-z0-9_-]{43}$/.test(body.credential) ? [] : [{ field: 'credential', code: 'INVALID_DEVICE_CREDENTIAL', message: '免密授权无效，请重新输入密码登录' }]);
  return body.credential as string;
}
