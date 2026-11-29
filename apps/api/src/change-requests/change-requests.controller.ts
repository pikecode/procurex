import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { RequireRoles } from '../auth/roles.decorator.js';
import { BusinessScopeGuard } from '../auth/business-scope.guard.js';
import { masterDataAuditContext } from '../audit/master-data-audit.js';
import { throwIfInvalid } from '../common/request-contract.js';
import { validateUuid } from '../../../../packages/domain/src/validation.js';
import { ChangeRequestsService } from './change-requests.service.js';

@Controller('change-requests')
@UseGuards(AuthGuard, RolesGuard, BusinessScopeGuard)
export class ChangeRequestsController {
  constructor(private readonly service: ChangeRequestsService) {}
  @Get()
  @RequireRoles('ADMIN', 'PURCHASER', 'STORE', 'SUPPLIER')
  list(@Req() request: AuthenticatedRequest) { return this.service.list(request.auth!.user); }
  @Post()
  @RequireRoles('STORE', 'SUPPLIER')
  submit(@Body() body: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    throwIfInvalid([...validateUuid('targetId', body.targetId),
      ...(!['STORE_PROFILE', 'SUPPLIER_PROFILE', 'SUPPLY_PRICE'].includes(String(body.kind)) ? [{ field: 'kind', code: 'INVALID_KIND', message: '申请类型无效' }] : []),
      ...(!body.changes || typeof body.changes !== 'object' || Array.isArray(body.changes) ? [{ field: 'changes', code: 'INVALID_CHANGES', message: '修改内容无效' }] : [])]);
    return this.service.submit(request.auth!.user, body.kind as 'STORE_PROFILE' | 'SUPPLIER_PROFILE' | 'SUPPLY_PRICE', body.targetId as string, body.changes as Record<string, unknown>, masterDataAuditContext(request));
  }
  @Post(':id/decision')
  @RequireRoles('ADMIN', 'PURCHASER')
  decide(@Param('id') id: string, @Body() body: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    throwIfInvalid([...validateUuid('id', id), ...(typeof body.approve !== 'boolean' ? [{ field: 'approve', code: 'INVALID_BOOLEAN', message: '请选择通过或驳回' }] : []), ...(body.reason !== undefined && typeof body.reason !== 'string' ? [{ field: 'reason', code: 'INVALID_REASON', message: '原因格式无效' }] : [])]);
    return this.service.decide(request.auth!.user, id, body.approve as boolean, typeof body.reason === 'string' ? body.reason : '', masterDataAuditContext(request));
  }
}
