import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { AuthService, tokenHash, type AuthenticatedSession } from './auth.service.js';
import { headerValue, type TraceableRequest } from '../common/request-context.js';

export type AuthenticatedRequest = TraceableRequest & {
  auth?: AuthenticatedSession;
};

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const accessToken = bearerToken(request);

    if (!accessToken) {
      throw new UnauthorizedException({
        code: 'MISSING_AUTH_TOKEN',
        message: 'Bearer token is required',
      });
    }

    const authenticated = await this.authService.authenticate(accessToken);
    if (!authenticated) {
      throw new UnauthorizedException({
        code: 'INVALID_AUTH_TOKEN',
        message: 'Bearer token is invalid or expired',
      });
    }

    const testUserId = headerValue(request.headers, 'x-test-user-id');
    request.auth = testUserId ? { ...authenticated, user: await this.authService.testIdentity(authenticated, testUserId) } : authenticated;
    const storeId = headerValue(request.headers, 'x-store-id');
    if (storeId && request.auth.user.roles.some(role => ['REGION_CHEF', 'REGION_MANAGER'].includes(role))) {
      const scope = request.auth.user.scope;
      if (scope?.type !== 'MULTI_STORE' || !scope.storeIds?.includes(storeId.toLowerCase())) {
        throw new ForbiddenException({ code: 'SCOPE_MISMATCH', message: '该门店不在当前授权范围内，请重新选择门店' });
      }
      // Narrow the existing store workflow; never grant purchasing or finance capabilities.
      request.auth.user = { ...request.auth.user, roles: [...new Set([...request.auth.user.roles, 'STORE'])],
        scope: { ...scope, type: 'STORE', storeId: storeId.toLowerCase() } };
    }
    const key = headerValue(request.headers, 'idempotency-key');
    if (testUserId && key) request.headers['idempotency-key'] = `test-${tokenHash(`${testUserId}:${key}`)}`;
    return true;
  }
}

export function bearerToken(request: TraceableRequest): string | undefined {
  const authorization = headerValue(request.headers, 'authorization');
  if (!authorization) {
    return undefined;
  }

  const [scheme, token] = authorization.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token || token.trim().length === 0) {
    return undefined;
  }

  return token;
}
