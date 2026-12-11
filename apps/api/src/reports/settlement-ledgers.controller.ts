import { BadRequestException, Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { BusinessScopeGuard } from '../auth/business-scope.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { RequireRoles } from '../auth/roles.decorator.js';
import { AllowAssignedStores, ASSIGNED_STORE_ROLES } from '../auth/store-scope.js';
import { parseFilters, scopedFilters } from './reports.controller.js';
import { SettlementLedgersService } from './settlement-ledgers.service.js';
@Controller('reports/settlement-ledgers')
@UseGuards(AuthGuard, RolesGuard, BusinessScopeGuard)
@AllowAssignedStores()
@RequireRoles('GENERAL_MANAGER', 'REGION_CHEF', 'ADMIN', 'HQ_FINANCE', 'PURCHASER', 'STORE', 'STORE_FINANCE', 'SUPPLIER', ...ASSIGNED_STORE_ROLES)
export class SettlementLedgersController {
  constructor(private readonly ledgers: SettlementLedgersService) {}
  @Get()
  list(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    const category = query.category ?? 'TERM';
    if (!['TERM', 'OTHER'].includes(String(category))) throw new BadRequestException({ code: 'INVALID_BILLING_CATEGORY', message: '请选择账期账单或其他结算记录' });
    const filters = scopedFilters(parseFilters(query, true), request);
    if (Date.parse(filters.to!) - Date.parse(filters.from!) > 92 * 86400000) throw new BadRequestException({ code: 'REPORT_RANGE_TOO_LARGE', message: '一次最多查看三个月，请缩短日期范围' });
    const costs = request.auth!.user.roles.some(role => ['ADMIN', 'PURCHASER', 'HQ_FINANCE', 'GENERAL_MANAGER'].includes(role));
    return this.ledgers.list(filters, costs, category as 'TERM' | 'OTHER');
  }
}
