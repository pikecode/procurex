import { Body, Controller, ForbiddenException, Injectable, type CanActivate, type ExecutionContext, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { RequireRoles } from '../auth/roles.decorator.js';
import { masterDataAuditContext } from '../audit/master-data-audit.js';
import { throwIfInvalid } from '../common/request-contract.js';
import { validateUuid, validateDecimalString, type ValidationIssue } from '../../../../packages/domain/src/validation.js';
import { PriceManagementService, type BatchInput } from './price-management.service.js';

export function parseBatchInput(value: unknown): BatchInput {
  throwIfInvalid(!value || typeof value !== 'object' || Array.isArray(value) ? [{ field: 'body', code: 'INVALID_BODY', message: '请提交有效的调价参数' }] : []);
  const body = value as Record<string, unknown>;
  const issues: ValidationIssue[] = [...validateUuid('productId', body.productId)];
  for (const key of ['referencePrice', 'supplyPrice', 'salesPrice']) if (body[key] !== undefined) {
    issues.push(...validateDecimalString(key, body[key], 2));
    if (typeof body[key] === 'string' && !/^(0|[1-9]\d{0,13})(\.\d{1,2})?$/.test(body[key] as string)) issues.push({ field: key, code: 'INVALID_PRICE', message: '价格最多14位整数、2位小数且不能为负数' });
  }
  if (['referencePrice', 'supplyPrice', 'salesPrice'].every(k => body[k] === undefined)) issues.push({ field: 'price', code: 'REQUIRED', message: '至少选择一项价格修改' });
  if (body.supplyPrice !== undefined || body.salesPrice !== undefined || body.supplierId !== undefined) issues.push(...validateUuid('supplierId', body.supplierId));
  const ids = body.templateIds ?? [];
  if (!Array.isArray(ids) || ids.length > 1000) issues.push({ field: 'templateIds', code: 'INVALID_ARRAY', message: '模板数量不能超过1000' });
  else { ids.forEach((id, i) => issues.push(...validateUuid(`templateIds.${i}`, id))); if (new Set(ids.map(id => typeof id === 'string' ? id.toLowerCase() : id)).size !== ids.length) issues.push({ field: 'templateIds', code: 'DUPLICATE', message: '模板不可重复' }); }
  if (body.allTemplates !== undefined && typeof body.allTemplates !== 'boolean') issues.push({ field: 'allTemplates', code: 'INVALID_BOOLEAN', message: '全选参数无效' });
  if (body.templateSearch !== undefined && (typeof body.templateSearch !== 'string' || body.templateSearch.length > 200)) issues.push({ field: 'templateSearch', code: 'INVALID_STRING', message: '模板筛选参数无效' });
  if (body.effectiveAt !== undefined && (typeof body.effectiveAt !== 'string' || !/T.*(?:Z|[+-]\d\d:\d\d)$/.test(body.effectiveAt) || !Number.isFinite(Date.parse(body.effectiveAt)))) issues.push({ field: 'effectiveAt', code: 'INVALID_DATE', message: '生效时间须包含时区' });
  if (typeof body.reason !== 'string' || !body.reason.trim() || body.reason.trim().length > 500) issues.push({ field: 'reason', code: 'INVALID_REASON', message: '请填写500字以内调价原因' });
  throwIfInvalid(issues);
  return { productId: (body.productId as string).toLowerCase(), ...(body.supplierId ? { supplierId: (body.supplierId as string).toLowerCase() } : {}),
    ...Object.fromEntries(['referencePrice','supplyPrice','salesPrice','effectiveAt','allTemplates','templateSearch'].filter(k => body[k] !== undefined).map(k => [k, body[k]])),
    templateIds: (ids as string[]).map(id => id.toLowerCase()), reason: (body.reason as string).trim() } as BatchInput;
}

@Injectable()
export class PriceManagementScopeGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const scope = context.switchToHttp().getRequest<AuthenticatedRequest>().auth?.user.scope;
    if (scope && !['COMPANY', 'ADMIN'].includes(scope.type)) throw new ForbiddenException({ code: 'SCOPE_MISMATCH', message: '统一价格管理仅限公司采购管理身份' });
    return true;
  }
}

@Controller('price-management')
@UseGuards(AuthGuard, RolesGuard, PriceManagementScopeGuard)
@RequireRoles('ADMIN', 'PURCHASER')
export class PriceManagementController {
  constructor(private readonly service: PriceManagementService) {}
  @Get()
  matrix(@Query() query: Record<string, string>) {
    const issues: ValidationIssue[] = [];
    for (const key of ['supplierId', 'categoryId']) if (query[key]) issues.push(...validateUuid(key, query[key]));
    const page = Number(query.page ?? 1);
    if (!Number.isInteger(page) || page < 1 || page > 100000) issues.push({ field: 'page', code: 'INVALID_PAGE', message: '页码无效' });
    for (const key of ['search', 'templateSearch']) if (query[key] && (typeof query[key] !== 'string' || query[key]!.length > 200)) issues.push({ field: key, code: 'INVALID_QUERY', message: '查询条件无效' });
    throwIfInvalid(issues);
    return this.service.matrix(query.search, query.templateSearch, query.supplierId, query.categoryId, page);
  }
  @Post('preview')
  preview(@Body() body: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    return this.service.preview(parseBatchInput(body), masterDataAuditContext(request).actorUserId);
  }
  @Post(':id/publish')
  publish(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    throwIfInvalid(validateUuid('id', id));
    return this.service.publish(id, masterDataAuditContext(request));
  }
  @Get('history')
  history(@Req() request: AuthenticatedRequest) { return this.service.history(masterDataAuditContext(request).actorUserId); }
}
