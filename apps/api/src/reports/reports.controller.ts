import { BusinessScopeGuard } from '../auth/business-scope.guard.js';
import { AllowAssignedStores, assignedStoreIds, ASSIGNED_STORE_ROLES, storeFilter } from '../auth/store-scope.js';
import { BadRequestException, Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RequireRoles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { ReportsService, type ReportFilters } from './reports.service.js';

@Controller('reports')
@UseGuards(AuthGuard, RolesGuard, BusinessScopeGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('options')
  @AllowAssignedStores()
  @RequireRoles('GENERAL_MANAGER', 'REGION_CHEF', 'ADMIN', 'HQ_FINANCE', 'PURCHASER', 'STORE', 'STORE_FINANCE', 'SUPPLIER', ...ASSIGNED_STORE_ROLES)
  options(@Req() request: AuthenticatedRequest) {
    return this.reports.options(scopedFilters({}, request));
  }

  @Get('activity')
  @AllowAssignedStores()
  @RequireRoles('GENERAL_MANAGER', 'REGION_CHEF', 'ADMIN', 'HQ_FINANCE', 'PURCHASER', 'STORE', 'STORE_FINANCE', 'SUPPLIER', ...ASSIGNED_STORE_ROLES)
  activity(@Query() query: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    const filters = parseFilters(query, true);
    if (filters.from && filters.to && addMonths(filters.from, 3) < filters.to) throw new BadRequestException({ code: 'REPORT_RANGE_TOO_LARGE', message: '统计区间不能超过三个月' });
    if (!['generated', 'completed', 'inProgress', 'termForecast'].includes(String(query.metric))) throw new BadRequestException({ code: 'INVALID_REPORT_METRIC', message: '请选择有效的统计指标' });
    if (query.productState !== undefined && !['all', 'completed', 'inProgress'].includes(String(query.productState))) throw new BadRequestException({ code: 'INVALID_REPORT_STATE', message: '商品订单状态无效' });
    if (query.productState === 'completed' || query.productState === 'inProgress') filters.activityState = query.productState;
    filters.productUnitId = optionalId('productUnitId', query.productUnitId);
    const cursorDate = query.cursorDate;
    const cursorId = optionalId('cursorId', query.cursorId);
    if ((cursorDate === undefined) !== (cursorId === undefined) || (cursorDate !== undefined &&
      (typeof cursorDate !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(cursorDate) || !Number.isFinite(Date.parse(cursorDate))))) {
      throw new BadRequestException({ code: 'INVALID_REPORT_CURSOR', message: '分页位置无效，请重新查询' });
    }
    return this.reports.activity(scopedFilters(filters, request), query.metric as 'generated' | 'completed' | 'inProgress' | 'termForecast',
      cursorDate && cursorId ? { date: cursorDate as string, id: cursorId } : undefined);
  }

  @Get('overview')
  @AllowAssignedStores()
  @RequireRoles('GENERAL_MANAGER', 'REGION_CHEF', 'ADMIN', 'HQ_FINANCE', 'PURCHASER', 'STORE', 'STORE_FINANCE', 'SUPPLIER', ...ASSIGNED_STORE_ROLES)
  overview(@Query() query: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    const filters = parseFilters(query, true);
    if (filters.from && filters.to && addMonths(filters.from, 3) < filters.to) {
      throw new BadRequestException({ code: 'REPORT_RANGE_TOO_LARGE', message: '统计区间不能超过三个月' });
    }
    return this.reports.overview(scopedFilters(filters, request));
  }

  @Get('order-amounts')
  @AllowAssignedStores()
  @RequireRoles('GENERAL_MANAGER', 'REGION_CHEF', 'ADMIN', 'HQ_FINANCE', 'PURCHASER', 'STORE', 'STORE_FINANCE', 'SUPPLIER', ...ASSIGNED_STORE_ROLES)
  orderAmounts(@Query() query: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    if (query.includeItems !== undefined && !['true', 'false'].includes(query.includeItems as string)) throw new BadRequestException({ code: 'INVALID_REPORT_DETAIL', message: 'includeItems must be true or false' });
    return this.reports.orderAmounts({ ...scopedFilters(parseFilters(query), request), includeItems: query.includeItems === 'true' });
  }

  @Get('product-activity')
  @AllowAssignedStores()
  @RequireRoles('GENERAL_MANAGER', 'REGION_CHEF', 'ADMIN', 'HQ_FINANCE', 'PURCHASER', 'STORE', 'STORE_FINANCE', 'SUPPLIER', ...ASSIGNED_STORE_ROLES)
  productActivity(@Query() query: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    const filters = parseFilters(query, true);
    if (filters.from && filters.to && addMonths(filters.from, 3) < filters.to) throw new BadRequestException({ code: 'REPORT_RANGE_TOO_LARGE', message: '统计区间不能超过三个月' });
    return this.reports.productActivity(scopedFilters(filters, request));
  }

  @Get('product-quantities')
  @AllowAssignedStores()
  @RequireRoles('GENERAL_MANAGER', 'REGION_CHEF', 'ADMIN', 'HQ_FINANCE', 'PURCHASER', 'STORE', 'STORE_FINANCE', 'SUPPLIER', ...ASSIGNED_STORE_ROLES)
  productQuantities(@Query() query: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    const filters = parseFilters(query, true);
    if (filters.from && filters.to && addMonths(filters.from, 3) < filters.to) {
      throw new BadRequestException({ code: 'REPORT_RANGE_TOO_LARGE', message: 'Date range cannot exceed three months' });
    }
    return this.reports.productQuantities(scopedFilters(filters, request));
  }

  @Get('normal-losses')
  @AllowAssignedStores()
  @RequireRoles('GENERAL_MANAGER', 'REGION_CHEF', 'ADMIN', 'HQ_FINANCE', 'PURCHASER', 'STORE', 'STORE_FINANCE', 'SUPPLIER', ...ASSIGNED_STORE_ROLES)
  normalLosses(@Query() query: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    const filters = parseFilters(query, true);
    if (filters.from && filters.to && addMonths(filters.from, 3) < filters.to) throw new BadRequestException({ code: 'REPORT_RANGE_TOO_LARGE', message: '统计区间不能超过三个月' });
    return this.reports.normalLosses(scopedFilters(filters, request));
  }

  @Get('profit')
  @AllowAssignedStores()
  @RequireRoles('ADMIN', 'HQ_FINANCE', 'PURCHASER', 'GENERAL_MANAGER', 'REGION_FINANCE')
  profit(@Query() query: Record<string, unknown>, @Req() request?: AuthenticatedRequest) {
    if (query.dateBasis !== undefined && !['completedAt', 'firstShippedAt'].includes(query.dateBasis as string)) {
      throw new BadRequestException({ code: 'INVALID_REPORT_DATE_BASIS', message: 'dateBasis must be completedAt or firstShippedAt' });
    }
    return this.reports.profit({ ...(request ? scopedFilters(parseFilters(query), request) : parseFilters(query)), ...(query.dateBasis ? { profitDateBasis: query.dateBasis as 'completedAt' | 'firstShippedAt' } : {}) });
  }

}

export function parseFilters(query: Record<string, unknown>, requiredRange = false): ReportFilters {
  const from = parseDate('from', query.from);
  const to = parseDate('to', query.to);
  if ((requiredRange && (!from || !to)) || (!!from !== !!to) || (from && to && from > to)) {
    throw new BadRequestException({ code: 'INVALID_REPORT_RANGE', message: 'from and to must be valid dates with from not after to' });
  }
  return { from, to, storeId: optionalId('storeId', query.storeId), supplierId: optionalId('supplierId', query.supplierId), productId: optionalId('productId', query.productId) };
}

export function scopedFilters(filters: ReportFilters, request: AuthenticatedRequest): ReportFilters {
  const roles = request.auth?.user.roles ?? [];
  if (roles.some((role) => ['ADMIN', 'HQ_FINANCE', 'PURCHASER', 'GENERAL_MANAGER'].includes(role))) return filters;
  if (request.auth?.user.scope?.type === 'MULTI_STORE') {
    const storeIds = assignedStoreIds(request.auth.user.scope)!;
    storeFilter(filters.storeId, storeIds);
    return { ...filters, storeIds };
  }
  if (roles.includes('STORE') || roles.includes('STORE_FINANCE')) {
    const storeId = request.auth?.user.scope?.storeId;
    if (!storeId || (filters.storeId && filters.storeId !== storeId)) throw new BadRequestException({ code: 'SCOPE_MISMATCH', message: 'Report is outside the current store scope' });
    return { ...filters, storeId };
  }
  if (roles.includes('SUPPLIER')) {
    const supplierId = request.auth?.user.scope?.supplierId;
    if (!supplierId || (filters.supplierId && filters.supplierId !== supplierId)) throw new BadRequestException({ code: 'SCOPE_MISMATCH', message: 'Report is outside the current supplier scope' });
    return { ...filters, supplierId, amountBasis: 'SUPPLIER_RECEIVABLE' };
  }
  return filters;
}

function parseDate(name: string, value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00Z`);
    if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value) return value;
  }
  throw new BadRequestException({ code: 'INVALID_REPORT_DATE', message: `${name} must be YYYY-MM-DD` });
}

function optionalId(name: string, value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) return value;
  throw new BadRequestException({ code: 'INVALID_REPORT_FILTER', message: `${name} must be a UUID` });
}

function addMonths(date: string, months: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCMonth(value.getUTCMonth() + months);
  return value.toISOString().slice(0, 10);
}
