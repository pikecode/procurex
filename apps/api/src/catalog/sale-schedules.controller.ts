import { BadRequestException, Body, ConflictException, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { RequireRoles } from '../auth/roles.decorator.js';
import { DatabaseService } from '../database/database.service.js';
import { AuditService } from '../audit/audit.service.js';
import { getOrCreateTraceId } from '../common/request-context.js';
import { throwIfInvalid } from '../common/request-contract.js';
import { validateUuid, validateExpectedVersion } from '../../../../packages/domain/src/validation.js';
import { parseSaleSchedule } from '../../../../packages/domain/src/sale-schedule.js';
import { lockCatalog } from './catalog-registries.service.js';

@Controller('products')
@UseGuards(AuthGuard, RolesGuard)
@RequireRoles('ADMIN', 'PURCHASER')
export class SaleSchedulesController {
  constructor(private readonly database: DatabaseService, private readonly audit: AuditService) {}
  @Post('sale-schedules')
  async batch(@Req() request: AuthenticatedRequest, @Body() body: { items: Array<{ id: string; expectedVersion: number }>; schedule: unknown }) {
    if (!Array.isArray(body?.items) || !body.items.length || body.items.length > 100 || new Set(body.items.map(item => item?.id)).size !== body.items.length) throw new BadRequestException({ code: 'INVALID_PRODUCTS', message: '请选择1至100个不重复商品' });
    throwIfInvalid(body.items.flatMap((item, index) => [...validateUuid(`items.${index}.id`, item?.id), ...validateExpectedVersion(`items.${index}.expectedVersion`, item?.expectedVersion)]));
    let schedule; try { schedule = parseSaleSchedule(body.schedule); } catch (error) { throw new BadRequestException({ code: 'INVALID_SALE_SCHEDULE', message: (error as Error).message }); }
    return this.database.client.$transaction(async tx => {
      await lockCatalog(tx);
      for (const item of [...body.items].sort((a, b) => a.id.localeCompare(b.id))) {
        const result = await tx.product.updateMany({ where: { id: item.id, updatedAt: { gte: new Date(item.expectedVersion), lt: new Date(item.expectedVersion + 1) }, deletedAt: null }, data: { saleSchedule: schedule, updatedAt: new Date(Math.max(Date.now(), item.expectedVersion + 1)) } });
        if (result.count !== 1) throw new ConflictException({ code: 'VERSION_CONFLICT', message: '商品已变化，请刷新后重新设置售卖时间' });
        await this.audit.record({ actorUserId: request.auth!.user.id, activeScope: { roles: request.auth!.user.roles }, action: 'product.sale-schedule', entityType: 'Product', entityId: item.id, traceId: getOrCreateTraceId(request), after: schedule }, tx);
      }
      return { updated: body.items.length };
    });
  }
}
