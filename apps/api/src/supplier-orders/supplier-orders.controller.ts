import { mergeOrders } from './merge-orders.js';
import { reviewDelivery } from './delivery-workflow.js';
import { changeCompletedOrderPrices, type ManualOrderPriceInput } from './manual-order-prices.js';
import { Body, Controller, ForbiddenException, Get, Param, Post, Query, Req, UseGuards, UseInterceptors } from '@nestjs/common';
import { BusinessScopeGuard } from '../auth/business-scope.guard.js';
import { AllowAssignedStores, assignedStoreIds, ASSIGNED_STORE_ROLES, isCompanyUser } from '../auth/store-scope.js';
import { SupplierPricePrivacyInterceptor } from './supplier-price-privacy.interceptor.js';
import { StorePricePrivacyInterceptor } from '../common/store-price-privacy.interceptor.js';
import { supplierOrderPrint } from './supplier-order-print.js';
import { AuditService } from '../audit/audit.service.js';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { type AuthenticatedSession } from '../auth/auth.service.js';
import { CurrentAuth } from '../auth/current-auth.decorator.js';
import { RequireRoles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { CommandsService } from '../commands/commands.service.js';
import { getOrCreateTraceId } from '../common/request-context.js';
import { type PaginatedList, parsePaginationQuery, type PaginationQuery } from '../common/pagination.js';
import { requireIdempotencyKey, throwIfInvalid } from '../common/request-contract.js';
import {
  FreightConfirmationsService,
  type FreightConfirmationView,
} from '../freight-confirmations/freight-confirmations.service.js';
import {
  type ReconcileSupplierOrderFundingResult,
  type RejectSupplierOrderResult,
  type ShipmentPreviewInput,
  type ShipmentPreviewView,
  type ShipmentRevisionInput,
  type ShipmentView,
  SupplierOrdersService,
  type ListSupplierOrdersInput,
  type SupplierOrderDetailView,
  type SupplierOrderSummaryView,
} from './supplier-orders.service.js';
import { DeliveryMode, SupplierOrderStatus } from '../../../../packages/backend/generated/prisma/enums.js';
import type { DeliveryAction, DeliveryInput } from './delivery-workflow.js';
import {
  validateDecimalString,
  validateExpectedVersion,
  validateUuid,
  type ValidationIssue,
} from '../../../../packages/domain/src/validation.js';

type ListQuery = PaginationQuery & {
  storeId?: unknown;
  supplierId?: unknown;
  status?: unknown;
  receiptReviewState?: unknown;
};

type RejectBody = {
  expectedVersion?: unknown;
  reason?: unknown;
};

type ReconcileFundingBody = {
  expectedVersion?: unknown;
};

type ShipmentPreviewBody = {
  completeDelivery?: unknown;
  note?: unknown;
  evidenceFileIds?: unknown;
  deliveryMode?: unknown;
  expectedVersion?: unknown;
  items?: unknown;
  freight?: unknown;
  freightConfirmationId?: unknown;
  trackingNo?: unknown;
  carrierId?: unknown;
};

type ShipmentRevisionBody = {
  expectedOrderVersion?: unknown;
  expectedRevision?: unknown;
  note?: unknown;
  evidenceFileIds?: unknown;
  items?: unknown;
};

type CreateFreightConfirmationBody = {
  expectedVersion?: unknown;
  amount?: unknown;
  reason?: unknown;
};

@Controller('supplier-orders')
@UseGuards(AuthGuard, RolesGuard, BusinessScopeGuard)
@UseInterceptors(SupplierPricePrivacyInterceptor, StorePricePrivacyInterceptor)
export class SupplierOrdersController {
  constructor(
    private readonly supplierOrdersService: SupplierOrdersService,
    private readonly commandsService: CommandsService,
    private readonly freightConfirmationsService: FreightConfirmationsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @AllowAssignedStores()
  @RequireRoles('GENERAL_MANAGER', 'REGION_CHEF', 'ADMIN', 'PURCHASER', 'HQ_FINANCE', 'SUPPLIER', 'STORE', 'STORE_FINANCE', ...ASSIGNED_STORE_ROLES)
  list(@Req() request: AuthenticatedRequest, @Query() query: ListQuery): Promise<SupplierOrderSummaryView[] | PaginatedList<SupplierOrderSummaryView>> {
    const scope = supplierScope(request);
    const input = parseListQuery(query);
    const storeScope = request.auth!.user.scope;
    if (!isCompanyUser(request.auth!.user) && ['STORE', 'STORE_FINANCE'].includes(storeScope?.type ?? '')) {
      if (!storeScope?.storeId) throw new ForbiddenException({ code: 'SCOPE_REQUIRED', message: 'Store scope is not configured' });
      if (input.storeId && input.storeId !== storeScope.storeId) throw new ForbiddenException({ code: 'SCOPE_MISMATCH', message: 'Orders are outside the current store scope' });
      input.storeId = storeScope.storeId;
    }
    if (!isCompanyUser(request.auth!.user)) input.storeIds = assignedStoreIds(request.auth!.user.scope);
    if (scope) {
      if (!scope.supplierId) throw new ForbiddenException({ code: 'SCOPE_REQUIRED', message: 'Supplier scope is not configured' });
      if (input.supplierId && input.supplierId !== scope.supplierId) throw new ForbiddenException({ code: 'SCOPE_MISMATCH', message: 'Supplier orders are outside the current supplier scope' });
      input.supplierId = scope.supplierId;
    }
    if (input.page !== undefined || input.pageSize !== undefined) {
      return this.supplierOrdersService.listPage(input);
    }
    return this.supplierOrdersService.list(input);
  }

  @Get(':id/print')
  @RequireRoles('ADMIN', 'SUPPLIER')
  async print(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    throwIfInvalid(validateUuid('id', id));
    const scope = supplierScope(request);
    if (request.auth!.user.roles.includes('SUPPLIER') && !request.auth!.user.roles.includes('ADMIN') && !scope?.supplierId) {
      throw new ForbiddenException({ code: 'SCOPE_REQUIRED', message: 'Supplier scope is not configured' });
    }
    return supplierOrderPrint(await this.supplierOrdersService.get(id, scope));
  }

  @Get(':id')
  @AllowAssignedStores()
  @RequireRoles('GENERAL_MANAGER', 'REGION_CHEF', 'ADMIN', 'PURCHASER', 'HQ_FINANCE', 'SUPPLIER', 'STORE', 'STORE_FINANCE', ...ASSIGNED_STORE_ROLES)
  get(@Req() request: AuthenticatedRequest, @Param('id') id: string): Promise<SupplierOrderDetailView> {
    throwIfInvalid(validateUuid('id', id));
    const scope = !isCompanyUser(request.auth!.user) ? request.auth!.user.scope : undefined;
    if (scope?.type === 'SUPPLIER' && !scope.supplierId) throw new ForbiddenException({ code: 'SCOPE_REQUIRED', message: 'Supplier scope is not configured' });
    return this.supplierOrdersService.get(id, scope);
  }

  @Get(':id/price-adjustments')
  @AllowAssignedStores()
  @RequireRoles('GENERAL_MANAGER', 'REGION_CHEF', 'ADMIN', 'PURCHASER', 'HQ_FINANCE', 'SUPPLIER', 'STORE', 'STORE_FINANCE', ...ASSIGNED_STORE_ROLES)
  async priceHistory(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    await this.get(request, id);
    return this.supplierOrdersService.manualPriceHistory(id);
  }

  @Post(':id/settlement-prices')
  @RequireRoles('PURCHASER')
  async changeSettlementPrices(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: ManualOrderPriceInput) {
    const issues = [...validateUuid('id', id), ...validateExpectedVersion('expectedVersion', body?.expectedVersion)];
    if (!body || !Array.isArray(body.items) || !body.items.length || body.items.length > 100) issues.push({ field: 'items', code: 'INVALID_ITEMS', message: '请选择改价商品' });
    else body.items.forEach((item, index) => {
      issues.push(...validateUuid(`items.${index}.orderItemId`, item?.orderItemId));
      if (item?.salesPrice !== undefined) issues.push(...validateDecimalString(`items.${index}.salesPrice`, item.salesPrice, 2));
      if (item?.supplyPrice !== undefined) issues.push(...validateDecimalString(`items.${index}.supplyPrice`, item.supplyPrice, 2));
    });
    if (typeof body?.reason !== 'string' || !body.reason.trim() || body.reason.length > 500) issues.push({ field: 'reason', code: 'INVALID_REASON', message: '请填写改价原因（最多500字）' });
    throwIfInvalid(issues);
    await this.get(request, id);
    const auth = request.auth!, traceId = getOrCreateTraceId(request);
    const command = await this.commandsService.begin({ actorUserId: auth.user.actorUserId ?? auth.user.id, action: 'supplier-order.manual-price', idempotencyKey: requireIdempotencyKey(request.headers), requestBody: { id, ...body } as never, traceId });
    if (command.state === 'replay') return command.command.responseBody;
    return this.commandsService.performAtomic(command, async tx => {
      const result = await changeCompletedOrderPrices(tx, id, body);
      await this.commandsService.succeed({ commandId: command.command.id, resourceType: 'SupplierOrder', resourceId: id, responseBody: result }, tx);
      await this.audit.record({ actorUserId: auth.user.actorUserId ?? auth.user.id, activeScope: auditScope(auth), action: 'supplier-order.manual-price', entityType: 'SupplierOrder', entityId: id, traceId, reason: body.reason.trim(), after: result }, tx);
      return result;
    }, { timeout: 60000, maxWait: 10000 });
  }

  @Post(':id/shipment-preview')
  @RequireRoles('ADMIN', 'SUPPLIER')
  shipmentPreview(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: ShipmentPreviewBody): Promise<ShipmentPreviewView> {
    const input = parseShipmentPreviewBody(id, body);
    return this.supplierOrdersService.shipmentPreview(input.id, input.expectedVersion, input.preview, supplierScope(request));
  }

  @Post(':id/withdraw-shipment')
  @RequireRoles('ADMIN', 'SUPPLIER')
  withdrawShipment(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: DeliveryInput) {
    return this.runDeliveryAction(request, id, 'withdraw-shipment', body);
  }

  @Post(':id/close-no-supply')
  @RequireRoles('ADMIN','SUPPLIER')
  closeNoSupply(@Req() request:AuthenticatedRequest,@Param('id') id:string,@Body() body:DeliveryInput){return this.runDeliveryAction(request,id,'close-no-supply',body);}

  @Post(':id/finish-delivery')
  @RequireRoles('ADMIN', 'SUPPLIER')
  finishDelivery(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: DeliveryInput) {
    return this.runDeliveryAction(request, id, 'finish-delivery', body);
  }

  @Post(':id/confirm-receipt')
  @RequireRoles('ADMIN', 'STORE')
  confirmOrderReceipt(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: DeliveryInput) {
    return this.runDeliveryAction(request, id, 'confirm-receipt', body);
  }

  @Post(':id/raise-objection')
  @RequireRoles('ADMIN', 'STORE')
  raiseObjection(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: DeliveryInput) {
    return this.runDeliveryAction(request, id, 'raise-objection', body);
  }

  @Post(':id/respond-objection')
  @RequireRoles('ADMIN', 'SUPPLIER')
  respondObjection(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: DeliveryInput) {
    return this.runDeliveryAction(request, id, 'respond-objection', body);
  }

  @Post(':id/submit-receipt-exception')
  @RequireRoles('ADMIN', 'STORE')
  submitReceiptException(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: DeliveryInput) {
    return this.runDeliveryAction(request, id, 'submit-receipt-exception', body);
  }

  @Post(':id/respond-receipt-exception')
  @RequireRoles('ADMIN', 'SUPPLIER')
  respondReceiptException(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: DeliveryInput) {
    return this.runDeliveryAction(request, id, 'respond-receipt-exception', body);
  }

  @Post(':id/confirm-receipt-exception')
  @RequireRoles('ADMIN', 'STORE')
  confirmReceiptException(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: DeliveryInput) {
    return this.runDeliveryAction(request, id, 'confirm-receipt-exception', body);
  }

  private async runDeliveryAction(request: AuthenticatedRequest, id: string, action: DeliveryAction, body: DeliveryInput) {
    const issues = [...validateUuid('id', id), ...validateExpectedVersion('expectedVersion', body.expectedVersion)];
    if (body.paidOverdeliveryItemIds !== undefined) {
      if (action !== 'confirm-receipt' || !Array.isArray(body.paidOverdeliveryItemIds) || body.paidOverdeliveryItemIds.length > 1000) issues.push({ field: 'paidOverdeliveryItemIds', code: 'INVALID_PAID_OVERDELIVERY_ITEMS', message: '付费超发商品仅允许在整单收货确认时选择' });
      else body.paidOverdeliveryItemIds.forEach((itemId, index) => issues.push(...validateUuid(`paidOverdeliveryItemIds.${index}`, itemId)));
    }
    if (action === 'withdraw-shipment') issues.push(...validateUuid('shipmentId', body.shipmentId));
    if (action.endsWith('receipt-exception')) issues.push(...validateUuid('receiptId', body.receiptId));
    if (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 500)) issues.push({ field: 'reason', code: 'INVALID_REASON', message: '说明最多500字' });
    if (body.evidenceFileIds !== undefined) {
      if (!Array.isArray(body.evidenceFileIds) || body.evidenceFileIds.length > 6) issues.push({ field: 'evidenceFileIds', code: 'INVALID_EVIDENCE', message: '最多上传6张发货凭证' });
      else body.evidenceFileIds.forEach((fileId, index) => issues.push(...validateUuid(`evidenceFileIds.${index}`, fileId)));
    }
    if (body.items !== undefined) {
      if (!Array.isArray(body.items)) issues.push({ field: 'items', code: 'INVALID_ITEMS', message: '商品必须为数组' });
      else for (const [index, item] of body.items.entries()) {
        issues.push(...validateUuid(`items.${index}.orderItemId`, item?.orderItemId), ...validateDecimalString(`items.${index}.quantity`, item?.quantity, 6));
      }
    }
    throwIfInvalid(issues);
    const auth = request.auth!;
    const scope = auth.user.scope;
    const traceId = getOrCreateTraceId(request);
    const command = await this.commandsService.begin({ actorUserId: auth.user.actorUserId ?? auth.user.id, action: `supplier-order.${action}`, idempotencyKey: requireIdempotencyKey(request.headers), requestBody: { id, ...body } as never, traceId });
    if (command.state === 'replay') { await this.supplierOrdersService.get(id, scope); return command.command.responseBody; }
    return this.commandsService.performAtomic(command, async tx => {
      const result = await this.supplierOrdersService.deliveryAction(id, action, body, tx, scope, auth.user.id);
      await this.commandsService.succeed({ commandId: command.command.id, resourceType: 'SupplierOrder', resourceId: id, responseBody: result }, tx);
      await this.audit.record({ actorUserId: auth.user.actorUserId ?? auth.user.id, activeScope: auditScope(auth), action: `supplier-order.${action}`, entityType: 'SupplierOrder', entityId: id, traceId, reason: body.reason, after: { ...result, ...body } as never }, tx);
      return result;
    });
  }

  @Post(':id/combine')
  @RequireRoles('SUPPLIER')
  async combine(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: { orders: Parameters<typeof mergeOrders>[2] }) {
    const auth = request.auth!;
    const supplierId = auth.user.scope?.type === 'SUPPLIER' && auth.user.scope.supplierId;
    if (!supplierId) throw new ForbiddenException('请切换至供应商身份');
    const orders = body?.orders;
    if (!Array.isArray(orders) || orders.length < 2 || !orders.some(row => row?.id === id)) {
      throwIfInvalid([{ field: 'orders', code: 'INVALID_ORDERS', message: '请选择需要合并的订单' }]);
    }
    throwIfInvalid(orders.flatMap(row => [...validateUuid('id', row?.id), ...validateExpectedVersion('version', row?.version)]));
    const actorUserId = auth.user.actorUserId ?? auth.user.id;
    const traceId = getOrCreateTraceId(request);
    const action = 'supplier-order.combine';
    const command = await this.commandsService.begin({ actorUserId, action, idempotencyKey: requireIdempotencyKey(request.headers),
      requestBody: { id, supplierId, orders }, traceId });
    if (command.state === 'replay') { await this.get(request, id); return command.command.responseBody; }
    return this.commandsService.performAtomic(command, async tx => {
      const result = await mergeOrders(tx, supplierId, orders);
      await this.commandsService.succeed({ commandId: command.command.id, resourceType: 'SupplierOrder', resourceId: result.id, responseBody: result }, tx);
      await this.audit.record({ actorUserId, activeScope: auditScope(auth), action, entityType: 'SupplierOrder', entityId: result.id,
        traceId, after: { ...result, sourceIds: orders.map(o => o.id) } }, tx);
      return result;
    });
  }

  @Post(':id/receipt-review')
  @AllowAssignedStores()
  @RequireRoles('PURCHASER', 'PURCHASE_FOLLOWER')
  async receiptReview(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: Parameters<typeof reviewDelivery>[3]) {
    const issues = [...validateUuid('id', id), ...validateExpectedVersion('expectedVersion', body?.expectedVersion)];
    if (body?.decision === 'RETURNED') issues.push(...validateUuid('receiptId', body.receiptId));
    if (!['RETURNED', 'APPROVED'].includes(body?.decision) || (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 500)))
      issues.push({ field: 'decision', code: 'INVALID_DECISION', message: '审核结果或说明不合法' });
    throwIfInvalid(issues);
    const auth = request.auth!;
    const traceId = getOrCreateTraceId(request);
    const actorUserId = auth.user.actorUserId ?? auth.user.id;
    const command = await this.commandsService.begin({ actorUserId, action: 'supplier-order.receipt-review', idempotencyKey: requireIdempotencyKey(request.headers), requestBody: { id, ...body }, traceId });
    if (command.state === 'replay') { await this.supplierOrdersService.get(id, auth.user.scope); return command.command.responseBody; }
    return this.commandsService.performAtomic(command, async tx => {
      const result = await reviewDelivery(tx, id, auth.user, body);
      await this.commandsService.succeed({ commandId: command.command.id, resourceType: 'SupplierOrder', resourceId: id, responseBody: result }, tx);
      await this.audit.record({ actorUserId, activeScope: auditScope(auth), action: 'supplier-order.receipt-review', entityType: 'SupplierOrder', entityId: id, traceId, reason: body.reason, after: { ...result, receiptId: body.receiptId ?? null } }, tx);
      return result;
    });
  }

  @Post(':id/shipments')
  @RequireRoles('ADMIN', 'SUPPLIER')
  async createShipment(
    @Req() request: AuthenticatedRequest,
    @CurrentAuth() auth: AuthenticatedSession,
    @Param('id') id: string,
    @Body() body: ShipmentPreviewBody,
  ): Promise<ShipmentView> {
    const input = parseShipmentPreviewBody(id, body);
    const traceId = getOrCreateTraceId(request);
    const command = await this.commandsService.begin({
      actorUserId: auth.user.actorUserId ?? auth.user.id,
      action: 'supplier-order.shipment.create',
      idempotencyKey: requireIdempotencyKey(request.headers),
      requestBody: { id, ...body } as never,
      traceId,
    });

    if (command.state === 'replay') {
      if (supplierScope(request)) await this.supplierOrdersService.get(input.id, supplierScope(request));
      return command.command.responseBody as ShipmentView;
    }

    return this.commandsService.performAtomic(command, async tx => {
      const result = await this.supplierOrdersService.createShipment(input.id, input.expectedVersion, input.preview, supplierScope(request), tx, auth.user.id);
      await this.commandsService.succeed({
        commandId: command.command.id,
        resourceType: 'Shipment',
        resourceId: result.id,
        responseBody: result as never,
      }, tx);
      await this.audit.record({
        actorUserId: auth.user.actorUserId ?? auth.user.id,
        activeScope: auditScope(auth),
        action: 'supplier-order.shipment.create',
        entityType: 'Shipment',
        entityId: result.id,
        traceId,
        after: {
          supplierOrderId: result.supplierOrderId,
          shipmentNo: result.shipmentNo,
          deliveryMode: result.deliveryModeSnapshot,
          trackingNo: result.trackingNo,
          carrierName: result.carrierName,
          kind: result.kind,
          itemCount: result.items.length,
          freight: result.freight,
        },
      }, tx);
      return result;
    });
  }

  @Post(':id/shipments/:shipmentId/revisions')
  @RequireRoles('ADMIN', 'SUPPLIER')
  async reviseShipment(
    @Req() request: AuthenticatedRequest,
    @CurrentAuth() auth: AuthenticatedSession,
    @Param('id') id: string,
    @Param('shipmentId') shipmentId: string,
    @Body() body: ShipmentRevisionBody,
  ) {
    const input = parseShipmentRevisionBody(id, shipmentId, body);
    const traceId = getOrCreateTraceId(request);
    const command = await this.commandsService.begin({
      actorUserId: auth.user.actorUserId ?? auth.user.id,
      action: 'supplier-order.shipment.revise',
      idempotencyKey: requireIdempotencyKey(request.headers),
      requestBody: { id, shipmentId, ...body } as never,
      traceId,
    });
    if (command.state === 'replay') {
      if (supplierScope(request)) await this.supplierOrdersService.get(id, supplierScope(request));
      return command.command.responseBody;
    }
    return this.commandsService.performAtomic(command, async tx => {
      const result = await this.supplierOrdersService.reviseShipment(id, shipmentId, input, supplierScope(request), tx, auth.user.id);
      await this.commandsService.succeed({ commandId: command.command.id, resourceType: 'ShipmentRevision', resourceId: shipmentId, responseBody: result as never }, tx);
      await this.audit.record({ actorUserId: auth.user.actorUserId ?? auth.user.id, activeScope: auditScope(auth), action: 'supplier-order.shipment.revise', entityType: 'Shipment', entityId: shipmentId, traceId, reason: input.note, after: result as never }, tx);
      return result;
    });
  }

  @Post(':id/freight-confirmations')
  @RequireRoles('ADMIN', 'SUPPLIER')
  async createFreightConfirmation(
    @Req() request: AuthenticatedRequest,
    @CurrentAuth() auth: AuthenticatedSession,
    @Param('id') id: string,
    @Body() body: CreateFreightConfirmationBody,
  ): Promise<FreightConfirmationView> {
    const input = parseCreateFreightConfirmationBody(id, body);
    const traceId = getOrCreateTraceId(request);
    const command = await this.commandsService.begin({
      actorUserId: auth.user.actorUserId ?? auth.user.id,
      action: 'supplier-order.freight-confirmation.create',
      idempotencyKey: requireIdempotencyKey(request.headers),
      requestBody: { id, ...body } as never,
      traceId,
    });

    if (command.state === 'replay') {
      if (supplierScope(request)) await this.supplierOrdersService.get(input.id, supplierScope(request));
      return command.command.responseBody as FreightConfirmationView;
    }

    return this.commandsService.performAtomic(command, async tx => {
      const result = await this.freightConfirmationsService.createForSupplierOrder(input.id, input.confirmation, supplierScope(request), tx);
      await this.commandsService.succeed({
        commandId: command.command.id,
        resourceType: 'FreightConfirmation',
        resourceId: result.id,
        responseBody: result as never,
      }, tx);
      await this.audit.record({
        actorUserId: auth.user.actorUserId ?? auth.user.id,
        activeScope: auditScope(auth),
        action: 'supplier-order.freight-confirmation.create',
        entityType: 'FreightConfirmation',
        entityId: result.id,
        traceId,
        reason: input.confirmation.reason,
        after: {
          supplierOrderId: result.supplierOrderId,
          amount: result.amount,
          status: result.status,
        },
      }, tx);

      return result;
    });
  }

  @Post(':id/reject')
  @RequireRoles('ADMIN', 'SUPPLIER')
  async reject(
    @Req() request: AuthenticatedRequest,
    @CurrentAuth() auth: AuthenticatedSession,
    @Param('id') id: string,
    @Body() body: RejectBody,
  ): Promise<RejectSupplierOrderResult> {
    const input = parseRejectBody(id, body);
    const traceId = getOrCreateTraceId(request);
    const command = await this.commandsService.begin({
      actorUserId: auth.user.actorUserId ?? auth.user.id,
      action: 'supplier-order.reject',
      idempotencyKey: requireIdempotencyKey(request.headers),
      requestBody: { id, ...body } as never,
      traceId,
    });

    if (command.state === 'replay') {
      if (supplierScope(request)) await this.supplierOrdersService.get(input.id, supplierScope(request));
      return command.command.responseBody as RejectSupplierOrderResult;
    }

    return this.commandsService.performAtomic(command, async tx => {
      const result = await this.supplierOrdersService.reject(input.id, input.expectedVersion, input.reason, supplierScope(request), tx);
      await this.commandsService.succeed({
        commandId: command.command.id,
        resourceType: 'SupplierOrder',
        resourceId: result.supplierOrderId,
        responseBody: result as never,
      }, tx);
      await this.audit.record({
        actorUserId: auth.user.actorUserId ?? auth.user.id,
        activeScope: auditScope(auth),
        action: 'supplier-order.reject',
        entityType: 'SupplierOrder',
        entityId: result.supplierOrderId,
        traceId,
        reason: input.reason,
        after: {
          requestId: result.requestId,
          status: result.status,
          fulfillmentStatus: result.fulfillmentStatus,
          rejectedAt: result.rejectedAt,
        },
      }, tx);

      return result;
    });
  }

  @Post(':id/reconcile-funding')
  @RequireRoles('ADMIN', 'PURCHASER')
  async reconcileFunding(
    @Req() request: AuthenticatedRequest,
    @CurrentAuth() auth: AuthenticatedSession,
    @Param('id') id: string,
    @Body() body: ReconcileFundingBody,
  ): Promise<ReconcileSupplierOrderFundingResult> {
    const input = parseReconcileFundingBody(id, body);
    const traceId = getOrCreateTraceId(request);
    const command = await this.commandsService.begin({
      actorUserId: auth.user.actorUserId ?? auth.user.id,
      action: 'supplier-order.funding.reconcile',
      idempotencyKey: requireIdempotencyKey(request.headers),
      requestBody: { id, ...body } as never,
      traceId,
    });

    if (command.state === 'replay') {
      return command.command.responseBody as ReconcileSupplierOrderFundingResult;
    }

    return this.commandsService.performAtomic(command, async tx => {
      const result = await this.supplierOrdersService.reconcileFunding(input.id, input.expectedVersion, tx);
      await this.commandsService.succeed({
        commandId: command.command.id,
        resourceType: 'SupplierOrder',
        resourceId: result.supplierOrderId,
        responseBody: result as never,
      }, tx);
      await this.audit.record({
        actorUserId: auth.user.actorUserId ?? auth.user.id,
        activeScope: auditScope(auth),
        action: 'supplier-order.funding.reconcile',
        entityType: 'SupplierOrder',
        entityId: result.supplierOrderId,
        traceId,
        after: {
          requestId: result.requestId,
          requestStatus: result.requestStatus,
          paymentStatus: result.paymentStatus,
          shortfallAmount: result.shortfallAmount,
          availableAmount: result.funding.stored.available,
        },
      }, tx);

      return result;
    });
  }
}

function supplierScope(request: AuthenticatedRequest): { type: string; supplierId?: string } | undefined {
  const scope = request.auth?.user.scope;
  return scope?.type === 'SUPPLIER' ? scope : undefined;
}

function auditScope(auth: AuthenticatedSession) {
  return { roles: auth.user.roles, ...(auth.user.scope ? { scope: auth.user.scope } : {}) };
}

function parseListQuery(query: ListQuery): ListSupplierOrdersInput {
  const issues: ValidationIssue[] = [];
  let storeId: string | undefined;
  let supplierId: string | undefined;
  let status: SupplierOrderStatus | undefined;
  let receiptReviewState: ListSupplierOrdersInput['receiptReviewState'];

  if (query.storeId !== undefined) {
    issues.push(...validateUuid('storeId', query.storeId));
    if (typeof query.storeId === 'string') {
      storeId = query.storeId;
    }
  }

  if (query.supplierId !== undefined) {
    issues.push(...validateUuid('supplierId', query.supplierId));
    if (typeof query.supplierId === 'string') {
      supplierId = query.supplierId;
    }
  }

  if (query.status !== undefined) {
    status = optionalSupplierOrderStatus(query.status, issues);
  }

  if (query.receiptReviewState !== undefined && query.receiptReviewState !== '') {
    if (typeof query.receiptReviewState === 'string' && ['PENDING', 'RETURNED', 'APPROVED', 'ANY'].includes(query.receiptReviewState)) {
      receiptReviewState = query.receiptReviewState as ListSupplierOrdersInput['receiptReviewState'];
    } else {
      issues.push({
        field: 'receiptReviewState',
        code: 'INVALID_RECEIPT_REVIEW_STATE',
        message: 'receiptReviewState must be one of PENDING, RETURNED, APPROVED, ANY',
      });
    }
  }

  const pagination = parsePaginationQuery(query, issues);
  throwIfInvalid(issues);
  return { storeId, supplierId, status, receiptReviewState, ...pagination };
}

function parseRejectBody(id: string, body: RejectBody): { id: string; expectedVersion: number; reason: string } {
  const issues: ValidationIssue[] = [
    ...validateUuid('id', id),
    ...validateExpectedVersion('expectedVersion', body.expectedVersion),
  ];
  const reason = requiredReason(body.reason, issues);

  throwIfInvalid(issues);
  return { id, expectedVersion: body.expectedVersion as number, reason: reason! };
}

function parseReconcileFundingBody(id: string, body: ReconcileFundingBody): { id: string; expectedVersion: number } {
  const issues: ValidationIssue[] = [
    ...validateUuid('id', id),
    ...validateExpectedVersion('expectedVersion', body.expectedVersion),
  ];

  throwIfInvalid(issues);
  return { id, expectedVersion: body.expectedVersion as number };
}

function parseCreateFreightConfirmationBody(
  id: string,
  body: CreateFreightConfirmationBody,
): { id: string; confirmation: { expectedVersion: number; amount: string; reason: string } } {
  const issues: ValidationIssue[] = [
    ...validateUuid('id', id),
    ...validateExpectedVersion('expectedVersion', body.expectedVersion),
    ...validateDecimalString('amount', body.amount, 2),
  ];
  const reason = requiredReason(body.reason, issues);

  throwIfInvalid(issues);
  return {
    id,
    confirmation: {
      expectedVersion: body.expectedVersion as number,
      amount: body.amount as string,
      reason: reason!,
    },
  };
}

function parseShipmentPreviewBody(
  id: string,
  body: ShipmentPreviewBody,
): { id: string; expectedVersion: number; preview: ShipmentPreviewInput } {
  const issues: ValidationIssue[] = [
    ...validateUuid('id', id),
    ...validateExpectedVersion('expectedVersion', body.expectedVersion),
  ];
  const items: ShipmentPreviewInput['items'] = [];
  if (body.completeDelivery !== undefined && typeof body.completeDelivery !== 'boolean') issues.push({ field: 'completeDelivery', code: 'INVALID_BOOLEAN', message: '请选择是否结束发货' });

  if (!Array.isArray(body.items) || body.items.length === 0) {
    issues.push({ field: 'items', code: 'INVALID_ITEMS', message: 'items must be a non-empty array' });
  } else {
    const seen = new Set<string>();
    const seenGapIds = new Set<string>();
    for (const [index, item] of body.items.entries()) {
      if (!isRecord(item)) {
        issues.push({ field: `items.${index}`, code: 'INVALID_ITEM', message: 'item must be an object' });
        continue;
      }
      issues.push(...validateUuid(`items.${index}.orderItemId`, item.orderItemId));
      issues.push(...validateDecimalString(`items.${index}.shipQuantity`, item.shipQuantity, 6));
      issues.push(...validateDecimalString(`items.${index}.permanentlyReduceQuantity`, item.permanentlyReduceQuantity, 6));
      const gapAllocations = parseGapAllocations(`items.${index}.gapAllocations`, item.gapAllocations, seenGapIds, issues);
      if (typeof item.orderItemId === 'string') {
        if (seen.has(item.orderItemId)) {
          issues.push({ field: `items.${index}.orderItemId`, code: 'DUPLICATE_ITEM_ID', message: 'order item ids must not repeat' });
        }
        seen.add(item.orderItemId);
      }
      if (
        typeof item.orderItemId === 'string' &&
        typeof item.shipQuantity === 'string' &&
        typeof item.permanentlyReduceQuantity === 'string'
      ) {
        items.push({
          orderItemId: item.orderItemId,
          shipQuantity: item.shipQuantity,
          permanentlyReduceQuantity: item.permanentlyReduceQuantity,
          gapAllocations,
        });
      }
    }
  }

  const freight = body.freight === undefined ? '0.00' : body.freight;
  issues.push(...validateDecimalString('freight', freight, 2));
  if (body.freightConfirmationId !== undefined) {
    issues.push(...validateUuid('freightConfirmationId', body.freightConfirmationId));
  }
  const trackingNo = optionalTrimmedString('trackingNo', body.trackingNo, issues);
  const carrierId = body.carrierId === undefined ? undefined : (issues.push(...validateUuid('carrierId', body.carrierId)), typeof body.carrierId === 'string' ? body.carrierId : undefined);
  let note: string | undefined;
  if (body.note !== undefined) {
    if (typeof body.note !== 'string' || body.note.trim().length > 500) issues.push({ field: 'note', code: 'INVALID_SHIPMENT_NOTE', message: '说明最多500字' });
    else note = body.note.trim() || undefined;
  }
  let evidenceFileIds: string[] | undefined;
  if (body.evidenceFileIds !== undefined) {
    if (!Array.isArray(body.evidenceFileIds) || !body.evidenceFileIds.length || body.evidenceFileIds.length > 6) issues.push({ field: 'evidenceFileIds', code: 'INVALID_EVIDENCE', message: '最多上传6张凭证' });
    else {
      evidenceFileIds = body.evidenceFileIds.filter((id): id is string => typeof id === 'string');
      body.evidenceFileIds.forEach((id, index) => issues.push(...validateUuid(`evidenceFileIds.${index}`, id)));
      if (new Set(evidenceFileIds).size !== evidenceFileIds.length) issues.push({ field: 'evidenceFileIds', code: 'INVALID_EVIDENCE', message: '凭证不能重复' });
    }
  }
  if (body.deliveryMode !== undefined && body.deliveryMode !== DeliveryMode.SELF && body.deliveryMode !== DeliveryMode.LOGISTICS) {
    issues.push({ field: 'deliveryMode', code: 'INVALID_DELIVERY_MODE', message: '请选择自配送或物流' });
  }

  throwIfInvalid(issues);
  return {
    id,
    expectedVersion: body.expectedVersion as number,
    preview: {
      completeDelivery: body.completeDelivery as boolean | undefined,
      deliveryMode: body.deliveryMode as DeliveryMode | undefined,
      items,
      freight: freight as string,
      freightConfirmationId: typeof body.freightConfirmationId === 'string' ? body.freightConfirmationId : undefined,
      trackingNo,
      carrierId,
      note,
      evidenceFileIds,
    },
  };
}

function parseShipmentRevisionBody(id: string, shipmentId: string, body: ShipmentRevisionBody): ShipmentRevisionInput {
  const issues: ValidationIssue[] = [
    ...validateUuid('id', id),
    ...validateUuid('shipmentId', shipmentId),
    ...validateExpectedVersion('expectedOrderVersion', body.expectedOrderVersion),
  ];
  if (!Number.isInteger(body.expectedRevision) || Number(body.expectedRevision) < 1) issues.push({ field: 'expectedRevision', code: 'INVALID_REVISION', message: 'expectedRevision must be a positive integer' });
  const note = body.note === undefined ? undefined : optionalTrimmedString('note', body.note, issues);
  if (note && note.length > 500) issues.push({ field: 'note', code: 'INVALID_NOTE', message: 'note must be 500 characters or fewer' });
  const items: ShipmentRevisionInput['items'] = [];
  if (!Array.isArray(body.items) || body.items.length === 0) issues.push({ field: 'items', code: 'INVALID_ITEMS', message: 'items must be a non-empty array' });
  else {
    const seen = new Set<string>();
    for (const [index, item] of body.items.entries()) {
      if (!isRecord(item)) { issues.push({ field: `items.${index}`, code: 'INVALID_ITEM', message: 'item must be an object' }); continue; }
      issues.push(...validateUuid(`items.${index}.shipmentItemId`, item.shipmentItemId), ...validateDecimalString(`items.${index}.quantity`, item.quantity, 6));
      if (typeof item.shipmentItemId === 'string' && seen.has(item.shipmentItemId)) issues.push({ field: `items.${index}.shipmentItemId`, code: 'DUPLICATE_ITEM_ID', message: 'shipment item ids must not repeat' });
      if (typeof item.shipmentItemId === 'string') seen.add(item.shipmentItemId);
      if (typeof item.shipmentItemId === 'string' && typeof item.quantity === 'string') items.push({ shipmentItemId: item.shipmentItemId, quantity: item.quantity });
    }
  }
  let evidenceFileIds: string[] | undefined;
  if (body.evidenceFileIds !== undefined) {
    if (!Array.isArray(body.evidenceFileIds) || body.evidenceFileIds.length < 1 || body.evidenceFileIds.length > 6) issues.push({ field: 'evidenceFileIds', code: 'INVALID_EVIDENCE', message: 'Provide one to six shipment evidence images' });
    else {
      evidenceFileIds = body.evidenceFileIds.filter((value): value is string => typeof value === 'string');
      if (evidenceFileIds.length !== body.evidenceFileIds.length || new Set(evidenceFileIds).size !== evidenceFileIds.length) issues.push({ field: 'evidenceFileIds', code: 'INVALID_EVIDENCE', message: 'Evidence ids must be unique UUIDs' });
      evidenceFileIds.forEach((value, index) => issues.push(...validateUuid(`evidenceFileIds.${index}`, value)));
    }
  }
  throwIfInvalid(issues);
  return { expectedOrderVersion: body.expectedOrderVersion as number, expectedRevision: body.expectedRevision as number, note, evidenceFileIds, items };
}

function parseGapAllocations(
  field: string,
  value: unknown,
  seenGapIds: Set<string>,
  issues: ValidationIssue[],
): ShipmentPreviewInput['items'][number]['gapAllocations'] {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    issues.push({ field, code: 'INVALID_GAP_ALLOCATIONS', message: 'gapAllocations must be an array' });
    return undefined;
  }

  const allocations: NonNullable<ShipmentPreviewInput['items'][number]['gapAllocations']> = [];
  for (const [index, allocation] of value.entries()) {
    if (!isRecord(allocation)) {
      issues.push({ field: `${field}.${index}`, code: 'INVALID_GAP_ALLOCATION', message: 'gap allocation must be an object' });
      continue;
    }
    issues.push(...validateUuid(`${field}.${index}.gapId`, allocation.gapId));
    issues.push(...validateDecimalString(`${field}.${index}.quantity`, allocation.quantity, 6));
    if (typeof allocation.gapId === 'string') {
      if (seenGapIds.has(allocation.gapId)) {
        issues.push({ field: `${field}.${index}.gapId`, code: 'DUPLICATE_GAP_ID', message: 'gap ids must not repeat' });
      }
      seenGapIds.add(allocation.gapId);
    }
    if (typeof allocation.gapId === 'string' && typeof allocation.quantity === 'string') {
      allocations.push({ gapId: allocation.gapId, quantity: allocation.quantity });
    }
  }

  return allocations;
}

function optionalTrimmedString(field: string, value: unknown, issues: ValidationIssue[]): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.trim().length === 0) {
    issues.push({ field, code: 'INVALID_STRING', message: `${field} must be a non-empty string` });
    return undefined;
  }
  return value.trim();
}

function requiredReason(value: unknown, issues: ValidationIssue[]): string | undefined {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > 300) {
    issues.push({
      field: 'reason',
      code: 'INVALID_REASON',
      message: 'reason must be a non-empty string with 300 characters or fewer',
    });
    return undefined;
  }

  return value.trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalSupplierOrderStatus(value: unknown, issues: ValidationIssue[]): SupplierOrderStatus | undefined {
  if (
    value === SupplierOrderStatus.DRAFT ||
    value === SupplierOrderStatus.PUSHED ||
    value === SupplierOrderStatus.ACCEPTED ||
    value === SupplierOrderStatus.REJECTED ||
    value === SupplierOrderStatus.PARTIAL_SHIPPED ||
    value === SupplierOrderStatus.SHIPPED ||
    value === SupplierOrderStatus.COMPLETED ||
    value === SupplierOrderStatus.CANCELED
  ) {
    return value;
  }

  issues.push({
    field: 'status',
    code: 'INVALID_SUPPLIER_ORDER_STATUS',
    message: 'status is invalid',
  });
  return undefined;
}
