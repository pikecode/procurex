import { BadRequestException, Body, Controller, Get, Headers, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { BusinessScopeGuard } from '../auth/business-scope.guard.js';
import { RequireRoles } from '../auth/roles.decorator.js';
import { AllowAssignedStores, MULTI_STORE_ROLES } from '../auth/store-scope.js';
import { parseFilters } from '../reports/reports.controller.js';
import { getOrCreateTraceId } from '../common/request-context.js';
import { PeriodicStatementsService } from './periodic-statements.service.js';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const invalid = (message: string): never => { throw new BadRequestException({ code: 'INVALID_STATEMENT_INPUT', message }); };
@Controller('periodic-statements')
@UseGuards(AuthGuard, RolesGuard, BusinessScopeGuard)
@AllowAssignedStores()
@RequireRoles('ADMIN', 'PURCHASER', 'HQ_FINANCE', 'GENERAL_MANAGER', 'STORE', 'STORE_FINANCE', 'SUPPLIER', ...MULTI_STORE_ROLES)
export class PeriodicStatementsController {
  constructor(private readonly service: PeriodicStatementsService) {}
  @Get()
  list(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    const filters = parseFilters(query);
    if (query.todo !== undefined && !['true', 'false'].includes(String(query.todo))) invalid('待办筛选无效');
    return this.service.list({ ...request.auth!.user, traceId: getOrCreateTraceId(request) }, { ...filters, todo: query.todo === 'true' });
  }
  @Post('generate')
  @RequireRoles('ADMIN', 'PURCHASER', 'PURCHASE_FOLLOWER')
  generate(@Req() request: AuthenticatedRequest) { return this.service.generate({ ...request.auth!.user, traceId: getOrCreateTraceId(request) }); }
  @Get('inbox')
  inbox(@Req() request: AuthenticatedRequest) {
    return this.service.inbox(request.auth!.user);
  }
  @Get(':id')
  get(@Param('id') id: string, @Req() request: AuthenticatedRequest) { if (!uuid.test(id)) invalid('单据编号无效'); return this.service.get({ ...request.auth!.user, traceId: getOrCreateTraceId(request) }, id, request.auth!.session.client); }
  @Post(':id/decide')
  @RequireRoles('ADMIN', 'PURCHASER', 'PURCHASE_FOLLOWER', 'HQ_FINANCE', 'REGION_FINANCE', 'STORE', 'REGION_CHEF', 'STORE_FINANCE', 'GENERAL_MANAGER', 'SUPPLIER')
  decide(@Param('id') id: string, @Body() body: Record<string, unknown>, @Headers('idempotency-key') key: string, @Req() request: AuthenticatedRequest) {
    if (!uuid.test(id) || !key || key.length > 128 || !/^[a-zA-Z0-9._:-]+$/.test(key)) invalid('单据编号或提交标识无效');
    if (!body || typeof body !== 'object' || Array.isArray(body)) invalid('请提交有效的确认内容');
    if (!Number.isSafeInteger(body.expectedVersion) || Number(body.expectedVersion) < 1) invalid('请刷新结算单后提交');
    if (!['CONFIRM', 'RETURN', 'WITHDRAW'].includes(String(body.action))) invalid('请选择有效的操作');
    if (typeof body.note !== 'string' || !body.note.trim() || body.note.trim().length > 500) invalid('请填写500字以内的确认意见');
    const ids = body.evidenceFileIds ?? [];
    if (!Array.isArray(ids) || ids.length > 6 || ids.some(id => typeof id !== 'string' || !uuid.test(id)) || new Set(ids).size !== ids.length) invalid('最多上传6张图片，不能重复');
    return this.service.decide({ ...request.auth!.user, traceId: getOrCreateTraceId(request) }, id, { expectedVersion: body.expectedVersion as number, action: body.action as string, note: (body.note as string).trim(), evidenceFileIds: ids as string[], ...(body.businessDate!==undefined?{businessDate:String(body.businessDate)}:{}) }, key);
  }
}
