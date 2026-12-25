import { combinedCandidates } from '../../../../packages/domain/src/combined-shipment.js';
import {orderEvidence,orderEvidenceInclude,type OrderEvidence} from '../common/order-evidence.js';
import { assertPrepaymentShipmentReleased, prepaymentShipmentFreight } from '../supplier-prepayments/payment-policy.js';
import { randomInt } from 'node:crypto';
import { orderChargeTotals, procurementChargeTotals } from '../common/order-charge-totals.js';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { readUnitDisplayNames, transactionUnitView } from '../catalog/transaction-units.js';
import { evaluateStoredValueFunding } from '../../../../packages/domain/src/funding.js';
import { lineAmount, toMoney } from '../../../../packages/domain/src/money.js';
import { effectiveOrderItemQuantity, remainingNormalShipmentQuantity, regularShipmentCapacity, settledReceiptQuantity, resolveSupplierOrderFulfillmentStatus } from './fulfillment-status.js';
import { applyEffectiveOrderPrices, lockPricePublication } from '../pricing/price-checkpoint.js';
import { createReductionDocuments, createFrozenFreightDocuments } from './reduction-adjustments.js';
import { readDeliveryReview, transitionDelivery, type DeliveryAction, type DeliveryInput } from './delivery-workflow.js';
import { unagreedShortages } from './receipt-agreement.js';
import {
  FreightConfirmationStatus,
  DiscrepancyStatus,
  DeliveryMode,
  FulfillmentStatus,
  PaymentStatus,
  PurchaseRequestStatus,
  ReplenishmentGapStatus,
  ShipmentKind,
  SupplierOrderStatus,
  UserScopeType,
  UserStatus,
} from '../../../../packages/backend/generated/prisma/enums.js';
import type {
  Prisma,
  OrderItem,
  ReplenishmentGap,
  Shipment,
  ShipmentGapAllocation,
  ShipmentItem,
  SupplierOrder,
} from '../../../../packages/backend/generated/prisma/client.js';
import { DatabaseService } from '../database/database.service.js';
import { storeDestination } from '../common/master-data-profile.js';
import { buildDateRangeFilter, toPaginatedList, type PaginatedList, type PaginationInput } from '../common/pagination.js';
import { assignedStoreIds, storeFilter, type BusinessScope } from '../auth/store-scope.js';
import { pendingReceiptKind } from '../shipments/receipt-progress.js';
import { lockFundingRequest, synchronizeRequestFunding } from '../purchase-requests/request-funding.js';
import { toFreightConfirmationView, type FreightConfirmationView } from '../freight-confirmations/freight-confirmations.service.js';

export type ListSupplierOrdersInput = PaginationInput & {
  cashOnly?: boolean;
  storeIds?: string[];
  storeId?: string;
  supplierId?: string;
  status?: SupplierOrderStatus;
  receiptReviewState?: 'PENDING' | 'RETURNED' | 'APPROVED' | 'ANY';
};

export type SupplierOrderSummaryView = {
  combinedOrderIds?: string[];
  sourceOrderNumbers?: string;
  receiptReviewState?: string | null;
  receiptReviewNote?: string | null;
  completedAt?: string | null;
  orderEvidence?: OrderEvidence;
  prepaymentStage?: string | null;
  requiresPrepayment?: boolean;
  confirmedFreight?: string | null;
  settlementMode?: string;
  settlementCycleSnapshot?: string;
  nonDefaultSupplier?: boolean;
  withdrawnAt?: string | null;
  withdrawnReason?: string | null;
  openReceiptExceptionCount?: number;
  pendingSupplierReceiptExceptionCount?: number;
  pendingReplenishmentCount?: number;
  pendingReceiptCount?: number;
  returnedReceiptCount?: number;
  procurementFreightAmount?: string|null;
  procurementPayableAmount?: string|null;
  shipmentCount?: number;
  receiptExceptionCount?: number;
  deliveryState?: string | null;
  deliveryCompletedAt?: string | null;
  supplierName?: string;
  storeName?: string;
  productSummary?: string;
  id: string;
  supplierOrderNo: string;
  requestId: string;
  requestNo?: string;
  storeId: string;
  supplierId: string;
  status: SupplierOrderStatus;
  fulfillmentStatus: FulfillmentStatus;
  salesGoodsAmount: string;
  supplyGoodsAmount: string;
  freightAmount?: string;
  salesTotalAmount?: string;
  supplyTotalAmount?: string;
  pushedAt: string | null;
  firstShippedAt: string | null;
  rejectedAt: string | null;
  rejectedReason?: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type SupplierOrderDetailView = SupplierOrderSummaryView & {
  redirectedFromId?: string;
  shortageAgreementRequired?: boolean;
  unagreedShortageItems?: Array<{ orderItemId: string; quantity: string }>;
  deliveryNote?: string | null;
  deliveryReview?: ReturnType<typeof readDeliveryReview>;
  supplierContact?: { contactName: string | null; contactPhone: string | null; deliveryContactPhone: string | null; address: string | null };
  defaultDeliveryMode: DeliveryMode;
  requiresFreightSnapshot?: boolean | null;
  destination?: { name: string; address: string | null; contactName: string | null; contactPhone: string | null };
  items: SupplierOrderItemView[];
  freightConfirmations?: FreightConfirmationView[];
  withdrawnShipments?: Array<{id:string;shipmentNo:string;withdrawnAt:string;withdrawalNote:string|null}>;
  shipments: Array<ShipmentView & { revision: number; currentReceiptRevision: number }>;
};

export type SupplierOrderItemView = ReturnType<typeof transactionUnitView> & {
  confirmedQuantity?: string | null;
  effectiveQuantity?: string;
  remainingToShipQuantity?: string;
  regularShipmentCapacity?: string;
  paidOverdelivery?: boolean;
  paidOverdeliveryQuantity?: string;
  freeOverdeliveryQuantity?: string;
  salesPriceVersionId: string | null;
  supplyPriceVersionId: string | null;
  id: string;
  productId: string;
  productName?: string;
  imageFile?: { id: string } | null;
  replenishmentGaps?: Array<{ id: string; quantity: string; remainingQuantity: string; status: ReplenishmentGapStatus; reason?: string | null; shipmentNo?: string | null }>;
  quantity: string;
  shippedQuantity: string;
  normalLossQuantity?: string;
  settlementQuantity?: string;
  receivedQuantity: string;
  salesUnitPrice: string;
  supplyUnitPrice: string;
  salesLineAmount: string;
  supplyLineAmount: string;
};

export type RejectSupplierOrderResult = {
  supplierOrderId: string;
  requestId: string;
  status: SupplierOrderStatus;
  fulfillmentStatus: FulfillmentStatus;
  version: number;
  rejectedAt: string | null;
};

export type ReconcileSupplierOrderFundingResult = {
  supplierOrderId: string;
  supplierOrderVersion: number;
  requestId: string;
  requestStatus: PurchaseRequestStatus;
  requestVersion: number;
  paymentStatus: PaymentStatus;
  paidAmount: string;
  shortfallAmount: string;
  funding: {
    stored: {
      required: string;
      paid: string;
      available: string;
      shortfall: string;
    };
    canConfirm: boolean;
  };
};

export type ShipmentPreviewInput = {
  completeDelivery?: boolean;
  note?: string;
  evidenceFileIds?: string[];
  deliveryMode?: DeliveryMode;
  items: ShipmentPreviewItemInput[];
  freight: string;
  freightConfirmationId?: string;
  trackingNo?: string;
  carrierId?: string;
};

export type ShipmentPreviewItemInput = {
  orderItemId: string;
  shipQuantity: string;
  permanentlyReduceQuantity: string;
  gapAllocations?: ShipmentGapAllocationInput[];
};

export type ShipmentGapAllocationInput = {
  gapId: string;
  quantity: string;
};

export type ShipmentPreviewView = {
  deliveryMode: DeliveryMode;
  supplierOrderId: string;
  version: number;
  items: ShipmentPreviewItemView[];
  totals: {
    shipQuantity: string;
    permanentlyReduceQuantity: string;
    remainingQuantity: string;
    salesGoodsAmount: string;
    supplyGoodsAmount: string;
    freight: string;
  };
  freightConfirmationId: string | null;
};

export type ShipmentView = { canWithdraw?: boolean;
  deliveryModeSnapshot: DeliveryMode | null;
  id: string;
  shipmentNo: string;
  supplierOrderId: string;
  sequence: number;
  kind: ShipmentKind;
  shippedAt: string;
  trackingNo: string | null;
  carrierName: string | null;
  freight: string;
  freightConfirmationId: string | null;
  revision?: number;
  currentReceiptRevision?: number;
  receiptNote?: string | null;
  receiptId?: string;
  receiptExceptionStatus?: string | null;
  canConfirmReceiptException?: boolean;
  receiptExceptionResponse?: string | null;
  receiptExceptionDecision?: string | null;
  receiptExceptionResolution?: string | null;
  receiptExceptionReplies?: Array<{ id: string; decision: string; note: string; createdAt: string; actorName: string; evidenceFiles: Array<{ id: string; filename: string; mimeType: string; sizeBytes: string }> }>;
  receiptHasException?: boolean;
  receiptDifferences?: Array<{ orderItemId?: string; productName: string; shippedQuantity: string; receivedQuantity: string; missingQuantity: string }>;
  receiptEvidenceFiles?: Array<{ id: string; filename: string; mimeType: string; sizeBytes: string }>;
  canRevise?: boolean;
  items: ShipmentItemView[];
};

export type ShipmentRevisionInput = {
  expectedOrderVersion: number;
  expectedRevision: number;
  note?: string;
  evidenceFileIds?: string[];
  items: Array<{ shipmentItemId: string; quantity: string }>;
};

export type ShipmentItemView = {
  id: string;
  orderItemId: string;
  productId: string;
  quantity: string;
  permanentlyReduced: string;
  salesLineAmount: string;
  supplyLineAmount: string;
  gapAllocations: ShipmentGapAllocationView[];
};

export type ShipmentGapAllocationView = {
  gapId: string;
  quantity: string;
};

export type ShipmentPreviewItemView = {
  orderItemId: string;
  productId: string;
  orderedQuantity: string;
  shippedQuantity: string;
  normalLossQuantity?: string;
  settlementQuantity?: string;
  receivedQuantity: string;
  remainingQuantityBefore: string;
  shipQuantity: string;
  permanentlyReduceQuantity: string;
  remainingQuantityAfter: string;
  paidOverdelivery?: boolean;
  freeOverdeliveryQuantity?: string;
  chargeableQuantity?: string;
  salesLineAmount: string;
  supplyLineAmount: string;
  gapAllocations: ShipmentPreviewGapAllocationView[];
};

export type ShipmentPreviewGapAllocationView = {
  gapId: string;
  quantity: string;
  remainingQuantityBefore: string;
  remainingQuantityAfter: string;
};

@Injectable()
export class SupplierOrdersService {
  constructor(private readonly database: DatabaseService) {}

  async list(input: ListSupplierOrdersInput): Promise<SupplierOrderSummaryView[]> {
    const result = await this.queryOrders(input, false);
    return result.items;
  }

  async listPage(input: ListSupplierOrdersInput): Promise<PaginatedList<SupplierOrderSummaryView>> {
    return this.queryOrders(input, true);
  }

  private async queryOrders(input: ListSupplierOrdersInput, paginated: false): Promise<{ items: SupplierOrderSummaryView[] }>;
  private async queryOrders(input: ListSupplierOrdersInput, paginated: true): Promise<PaginatedList<SupplierOrderSummaryView>>;
  private async queryOrders(input: ListSupplierOrdersInput, paginated: boolean): Promise<{ items: SupplierOrderSummaryView[] } | PaginatedList<SupplierOrderSummaryView>> {
    const andFilters: Prisma.SupplierOrderWhereInput[] = [];
    if (input.cashOnly) {
      andFilters.push({
        OR: [
          { prepaymentRuleSnapshot: { not: null } },
          { settlementMode: { in: ['COMPANY_TERM', 'SUPPLIER_TERM'] as ('COMPANY_TERM' | 'SUPPLIER_TERM')[] }, settlementCycleSnapshot: 'IMMEDIATE' },
        ],
      });
    }
    if (input.todoOnly) {
      andFilters.push({
        OR: [
          { receiptReviewState: 'PENDING' },
          {
            status: { notIn: ['CANCELED', 'REJECTED', 'COMPLETED'] },
            prepaymentRuleSnapshot: { not: null },
            prepaymentRegisteredAt: null,
            supplierConfirmedAt: { not: null },
          },
        ],
      });
    }
    if (input.receiptReviewState === 'ANY') {
      andFilters.push({ receiptReviewState: { in: ['PENDING', 'RETURNED', 'APPROVED'] } });
    } else if (input.receiptReviewState) {
      andFilters.push({ receiptReviewState: input.receiptReviewState });
    }
    const createdAt = buildDateRangeFilter(input.from, input.to);
    if (createdAt) {
      andFilters.push({ createdAt });
    }
    if (input.search) {
      const search = input.search;
      andFilters.push({
        OR: [
          { supplierOrderNo: { contains: search, mode: 'insensitive' } },
          { request: { requestNo: { contains: search, mode: 'insensitive' } } },
          { store: { name: { contains: search, mode: 'insensitive' } } },
          { supplier: { name: { contains: search, mode: 'insensitive' } } },
          { items: { some: { product: { name: { contains: search, mode: 'insensitive' } } } } },
        ],
      });
    }

    const where: Prisma.SupplierOrderWhereInput = {
      mergedIntoId: null,
      storeId: storeFilter(input.storeId, input.storeIds),
      supplierId: input.supplierId,
      status: input.status,
      ...(andFilters.length ? { AND: andFilters } : {}),
    };

    const page = input.page ?? 1;
    const pageSize = input.pageSize ?? 20;

    const include = {
      mergedSources: { select: { supplierOrderNo: true } },
      _count: { select: { priceChangeRuns: { where: { skipReason: 'MANUAL_SETTLEMENT' } } } },
      request: { select: { requestNo: true, submittedAt: true, status: true, templateId: true, storedValueOnReceipt: true, reviewRequired: true } },
      supplier: { select: { name: true } },
      store: { select: { name: true } },
      shipments: { where: { withdrawnAt: null }, select: { freight: true, shippedAt: true, receipts: { where: { isCurrent: true }, select: { exceptionStatus: true, items: { select: { discrepancy: { select: { status: true, returnRecord: { select: { id: true } } } } } } } } } },
      items: {
        orderBy: { createdAt: 'asc' as const },
        select: { product: { select: { name: true } }, replenishmentGaps: { where: { status: { in: ['PENDING', 'PARTIAL_FILLED'] as ('PENDING' | 'PARTIAL_FILLED')[] }, remainingQuantity: { gt: 0 } }, select: { id: true } } },
      },
    };

    const [total, orders] = paginated
      ? await Promise.all([
        this.database.client.supplierOrder.count({ where }),
        this.database.client.supplierOrder.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          include,
        }),
      ])
      : [
        0,
        await this.database.client.supplierOrder.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          include,
        }),
      ];

    const shouldLoadEvidence = input.includeEvidence !== false;
    const evidenceRows = shouldLoadEvidence && orders.length
      ? await this.database.client.shipment.findMany({ ...orderEvidenceInclude, where: { withdrawnAt: null, supplierOrderId: { in: orders.map(order => order.id) } } })
      : [];
    const candidates = input.supplierId ? combinedCandidates(orders
      .filter(order => !order.shipments.length && !order.paymentClaimedAt && !order.deliveryState &&
        order.request.status === 'CONFIRMED' && order.request.submittedAt)
      .map(order => ({ ...order, templateId: order.request.templateId, storedValueOnReceipt: order.request.storedValueOnReceipt, submittedAt: order.request.submittedAt }))) : [];
    const groups = new Map(candidates.map(ids => [ids[0], ids]));
    const items = orders.map(order => ({ ...toSupplierOrderSummaryView(order), sourceOrderNumbers: order.mergedSources?.map(s => s.supplierOrderNo).join("、"), combinedOrderIds: groups.get(order.id), manualPriceChangeCount: order._count.priceChangeRuns, orderEvidence: shouldLoadEvidence ? orderEvidence(evidenceRows.filter(batch => batch.supplierOrderId === order.id)) : [], ...orderChargeTotals(order), ...procurementChargeTotals(order), shipmentCount: order.shipments.length,
      pendingReplenishmentCount: order.items.reduce((sum, item) => sum + item.replenishmentGaps.length, 0),
      pendingReceiptCount: order.shipments.filter(shipment => pendingReceiptKind(order, shipment)).length,
      returnedReceiptCount: order.shipments.filter(shipment => pendingReceiptKind(order, shipment) === 'RETURNED').length,
      openReceiptExceptionCount: order.shipments.flatMap(shipment => shipment.receipts).filter(receipt => receipt.exceptionStatus && receipt.exceptionStatus !== 'RESOLVED').length,
      pendingSupplierReceiptExceptionCount: order.shipments.flatMap(shipment => shipment.receipts).filter(receipt => receipt.exceptionStatus === 'SUBMITTED').length,
      receiptExceptionCount: order.shipments.reduce((total, shipment) => total + shipment.receipts.reduce((count, receipt) => count + receipt.items.filter(item => item.discrepancy && ['OPEN', 'REPLENISH_PENDING'].includes(item.discrepancy.status)).length, 0), 0),
      requestNo: order.request.requestNo, supplierName: order.supplier.name, storeName: order.store.name,
      productSummary: order.items.map(item => item.product.name).join('、') }));
    return paginated ? toPaginatedList(items, total, page, pageSize) : { items };
  }

  async get(id: string, scope?: BusinessScope): Promise<SupplierOrderDetailView> {
    const order = await this.database.client.supplierOrder.findUnique({
      where: { id, supplierId: scope?.type === 'SUPPLIER' ? scope?.supplierId : undefined,
        ...(['STORE', 'STORE_FINANCE'].includes(scope?.type ?? '') ? { storeId: scope?.storeId ?? '' } : {}),
        ...(scope?.type === 'MULTI_STORE' ? { storeId: storeFilter(undefined, assignedStoreIds(scope)) } : {}) },
      include: { mergedSources: { select: { supplierOrderNo: true } },
        request: { select: { requestNo: true } },
        supplier: { select: { deliveryMode: true, name: true, contactName: true, contactPhone: true, deliveryContactPhone: true, address: true } },
        store: { select: { name: true, address: true, contactName: true, contactPhone: true, receiptAddress: true, receiptContactName: true, receiptContactPhone: true } },
        items: { orderBy: { createdAt: 'asc' }, include: { product: { select: { name: true, imageFile: { select: { id: true } } } }, shipmentItems: { select: { permanentlyReduced: true, gapAllocations: { select: { quantity: true } } } }, discrepancies: { include: { returnRecord: true } }, replenishmentGaps: { orderBy: { createdAt: 'asc' }, include: { discrepancy: { include: { receiptItem: { include: { receipt: true, shipmentItem: { include: { shipment: true } } } } } } } } } },
        freightConfirmations: { orderBy: { createdAt: 'desc' } },
        shipments: { where: { withdrawnAt: null }, orderBy: { sequence: 'asc' }, include: {
          items: { include: { orderItem: true, gapAllocations: true } },
          receipts: { where: { isCurrent: true }, include: { exceptionReplies: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], include: { actor: { select: { displayName: true } }, evidenceFiles: true } }, evidenceFiles: true, items: { include: { discrepancy: { include: { returnRecord: { select: { id: true } } } } } } } },
          revisions: { orderBy: { revision: 'desc' }, take: 1, include: { evidenceFiles: { select: { id: true, filename: true, mimeType: true, sizeBytes: true } } } },
        } },
      },
    });
    if (!order) {
      throw new NotFoundException({
        code: 'SUPPLIER_ORDER_NOT_FOUND',
        message: 'Supplier order was not found',
      });
    }

    if (order.mergedIntoId) return { ...await this.get(order.mergedIntoId, scope), redirectedFromId: id };
    const proofGroups=orderEvidence(await this.database.client.shipment.findMany({...orderEvidenceInclude,where:{withdrawnAt:null,supplierOrderId:id}}));
    const names = await readUnitDisplayNames(this.database.client as Prisma.TransactionClient, order.items.map(item => item.unitSnapshot));
    const withdrawalFinancialLock = await this.database.client.adjustmentDocument.count({where:{supplierOrderId:id}});
    const unagreed = unagreedShortages(order.items, order.shipments, order.deliveryState, readDeliveryReview(order.deliveryReview));
    return {
      ...toSupplierOrderDetailView(order), sourceOrderNumbers: order.mergedSources?.map(s => s.supplierOrderNo).join("、"),
      withdrawnShipments: await this.database.client.shipment.findMany({where:{supplierOrderId:id,withdrawnAt:{not:null}},orderBy:{sequence:'asc'},select:{id:true,shipmentNo:true,withdrawnAt:true,withdrawalNote:true}}).then(rows=>rows.map(row=>({...row,withdrawnAt:row.withdrawnAt!.toISOString()}))),
      orderEvidence:proofGroups,
      ...orderChargeTotals(order), ...procurementChargeTotals(order),
      shortageAgreementRequired: unagreed.length > 0,
      unagreedShortageItems: unagreed,
      pendingReplenishmentCount: order.items.reduce((sum, item) => sum + item.replenishmentGaps.filter(gap => ['PENDING', 'PARTIAL_FILLED'].includes(gap.status) && gap.remainingQuantity.gt(0)).length, 0),
      shipmentCount: order.shipments.length,
      pendingReceiptCount: order.shipments.filter(shipment => pendingReceiptKind(order, shipment)).length,
      returnedReceiptCount: order.shipments.filter(shipment => pendingReceiptKind(order, shipment) === 'RETURNED').length,
      openReceiptExceptionCount: order.shipments.flatMap(shipment => shipment.receipts).filter(receipt => receipt.exceptionStatus && receipt.exceptionStatus !== 'RESOLVED').length,
      pendingSupplierReceiptExceptionCount: order.shipments.flatMap(shipment => shipment.receipts).filter(receipt => receipt.exceptionStatus === 'SUBMITTED').length,
      receiptExceptionCount: order.shipments.reduce((total, shipment) => total + shipment.receipts.reduce((count, receipt) => count + receipt.items.filter(item => item.discrepancy && ['OPEN', 'REPLENISH_PENDING'].includes(item.discrepancy.status)).length, 0), 0),
      deliveryNote: order.deliveryNote,
      deliveryReview: readDeliveryReview(order.deliveryReview),
      requestNo: order.request.requestNo,
      defaultDeliveryMode: order.supplier.deliveryMode,
      supplierName: order.supplier.name,
      supplierContact: { contactName: order.supplier.contactName, contactPhone: order.supplier.contactPhone, deliveryContactPhone: order.supplier.deliveryContactPhone, address: order.supplier.address },
      storeName: order.store.name,
      destination: (order.destinationSnapshot as ReturnType<typeof storeDestination> | null) ?? storeDestination(order.store),
      requiresFreightSnapshot: order.requiresFreightSnapshot,
      items: order.items.map(item => ({ ...toSupplierOrderItemView(item), ...transactionUnitView(item.unitSnapshot, item.salesUnitPrice.toString(), item.supplyUnitPrice.toString(), names), productName: item.product.name, imageFile: item.product.imageFile,
        effectiveQuantity: effectiveOrderItemQuantity(item).toString(),
        remainingToShipQuantity: remainingNormalShipmentQuantity(item).toString(),
        regularShipmentCapacity: regularShipmentCapacity(item).toString(),
        replenishmentGaps: item.replenishmentGaps.map(gap => ({ id: gap.id, quantity: gap.quantity.toString(), remainingQuantity: gap.remainingQuantity.toString(), status: gap.status, reason: gap.discrepancy?.receiptItem.receipt.note ?? null, shipmentNo: gap.discrepancy?.receiptItem.shipmentItem.shipment.shipmentNo ?? null })) })),
      freightConfirmations: order.freightConfirmations.map(toFreightConfirmationView),
      shipments: order.shipments.map(shipment => {
        const currentReceipt = shipment.receipts[0];
        const receiptDifferences = (currentReceipt?.items ?? []).flatMap(line => {
          const item = shipment.items.find(item => item.id === line.shipmentItemId);
          if (!item || (!line.hasException && !line.receivedQuantity.plus(line.normalLossQuantity ?? 0).lt(item.quantity))) return [];
          return [{ orderItemId:item.orderItemId, productName: order.items.find(product => product.id === item.orderItemId)?.product.name ?? '商品', shippedQuantity: item.quantity.toString(), receivedQuantity: line.receivedQuantity.toString(), missingQuantity: item.quantity.minus(line.receivedQuantity).toString() }];
        });
        const review = readDeliveryReview(order.deliveryReview);
        const canRevise = false;
        return { ...toShipmentView(shipment), canWithdraw: !currentReceipt && !order.deliveryReview && !withdrawalFinancialLock && !['COMPLETED','CANCELED','REJECTED'].includes(order.status) && shipment.id === order.shipments[order.shipments.length-1]?.id && !shipment.items.some(item=>item.gapAllocations.length), revision: shipment.revisions[0]?.revision ?? 0,
          note: shipment.revisions[0]?.note ?? null,
          receiptNote: currentReceipt?.note ?? null,
          receiptId: currentReceipt?.id,
          receiptExceptionStatus: currentReceipt?.exceptionStatus ?? null,
          canConfirmReceiptException: currentReceipt?.exceptionStatus === 'RESPONDED' && (currentReceipt.exceptionDecision !== 'REPLENISH' || !unagreed.some(line => shipment.items.some(item => item.orderItemId === line.orderItemId))),
          receiptExceptionResponse: currentReceipt?.exceptionResponse ?? null,
          receiptExceptionDecision: currentReceipt?.exceptionDecision ?? null,
          receiptExceptionResolution: currentReceipt?.exceptionResolution ?? null,
          receiptExceptionReplies: (currentReceipt?.exceptionReplies ?? []).map(reply => ({ id: reply.id, decision: reply.decision, note: reply.note, createdAt: reply.createdAt.toISOString(), actorName: reply.actor.displayName,
            evidenceFiles: reply.evidenceFiles.map(file => ({ id: file.id, filename: file.filename, mimeType: file.mimeType, sizeBytes: file.sizeBytes.toString() })) })),
          receiptHasException: Boolean(currentReceipt?.hasException || currentReceipt?.exceptionStatus || receiptDifferences.length),
          receiptDifferences,
          receiptEvidenceFiles: (currentReceipt?.evidenceFiles ?? []).map(file => ({ id: file.id, filename: file.filename, mimeType: file.mimeType, sizeBytes: file.sizeBytes.toString() })),
          evidenceFiles: (shipment.revisions[0]?.evidenceFiles || []).map(file => ({ ...file, sizeBytes: file.sizeBytes.toString() })),
          currentReceiptRevision: currentReceipt?.revision ?? 0, canRevise };
      }),
    };
  }

  async shipmentPreview(id: string, expectedVersion: number, input: ShipmentPreviewInput, scope?: { type: string; supplierId?: string }): Promise<ShipmentPreviewView> {
    const order = await this.database.client.supplierOrder.findUnique({
      where: { id, supplierId: scope?.type === 'SUPPLIER' ? scope?.supplierId : undefined },
      include: {
        supplier: { select: { deliveryMode: true } },
        shipments: { where: { withdrawnAt: null }, select: { id: true } },
        items: {
          orderBy: { createdAt: 'asc' },
          include: { shipmentItems: { include: { gapAllocations: { select: { quantity: true } } } } },
        },
      },
    });
    if (!order) {
      throw new NotFoundException({
        code: 'SUPPLIER_ORDER_NOT_FOUND',
        message: 'Supplier order was not found',
      });
    }

    if (order.version !== expectedVersion) {
      throw new ConflictException({
        code: 'VERSION_CONFLICT',
        message: 'Supplier order version has changed',
        details: { expectedVersion, currentVersion: order.version },
      });
    }

    if (order.deliveryState && !['IN_PROGRESS', 'REPLENISHING'].includes(order.deliveryState)) throw new ConflictException({ code: 'DELIVERY_ALREADY_FINISHED', message: '发货已结束，请等待门店确认或处理门店异议后补发' });
    if (input.items.some(item => new Decimal(item.permanentlyReduceQuantity).gt(0))) throw new ConflictException({ code: 'ORDER_QUANTITY_IMMUTABLE', message: '发货不能直接核减订单数量，请申报实际发货并通过异常协商处理' });

    if (
      order.status !== SupplierOrderStatus.PUSHED &&
      order.status !== SupplierOrderStatus.ACCEPTED &&
      order.status !== SupplierOrderStatus.PARTIAL_SHIPPED &&
      order.status !== SupplierOrderStatus.SHIPPED
    ) {
      throw new ConflictException({
        code: 'SUPPLIER_ORDER_NOT_SHIPPABLE',
        message: 'Supplier order cannot be shipped in its current status',
        details: { status: order.status },
      });
    }

    assertPrepaymentShipmentReleased(order.prepaymentRuleSnapshot, order.prepaymentRegisteredAt);
    if (order.prepaymentRuleSnapshot && !new Decimal(input.freight).eq(prepaymentShipmentFreight(order.confirmedFreight!.toString(), order.shipments.length > 0))) throw new ConflictException({ code: 'CONFIRMED_FREIGHT_IMMUTABLE', message: '首次发货须使用已确认运费，后续发货运费为零' });
    // New shipments declare freight directly; explicit legacy approvals remain validated.
    const freightConfirmationId = input.freightConfirmationId
      ? await this.validateFreightConfirmation(order.id, input.freight, input.freightConfirmationId)
      : null;
    const orderItemsById = new Map(order.items.map((item) => [item.id, item]));
    const requestedGapIds = input.items.flatMap((item) => item.gapAllocations?.map((allocation) => allocation.gapId) ?? []);
    if (new Set(requestedGapIds).size !== requestedGapIds.length) {
      throw new ConflictException({ code: 'INVALID_REPLENISHMENT_GAP_QUANTITY', message: 'Each replenishment gap may be allocated only once per shipment' });
    }
    const gaps = requestedGapIds.length
      ? await this.database.client.replenishmentGap.findMany({ where: { id: { in: requestedGapIds } } })
      : [];
    const gapsById = new Map(gaps.map((gap) => [gap.id, gap]));
    const previewItems = input.items.map((inputItem) => {
      const item = orderItemsById.get(inputItem.orderItemId);
      if (!item) {
        throw new ConflictException({
          code: 'ORDER_ITEM_NOT_FOUND',
          message: 'Shipment item does not belong to the supplier order',
          details: { orderItemId: inputItem.orderItemId },
        });
      }

      const shipQuantity = new Decimal(inputItem.shipQuantity);
      if (order.deliveryState === 'REPLENISHING') {
        const line = readDeliveryReview(order.deliveryReview)?.items.find(line => line.orderItemId === item.id);
        if (!line || shipQuantity.gt(Decimal.max(0, new Decimal(line.quantity).minus(new Decimal(item.shippedQuantity).minus(line.shippedBefore))))) throw new ConflictException({ code: 'REPLENISHMENT_EXCEEDED', message: '补发商品和数量不能超过门店异议中的待补数量' });
      }
      const permanentlyReduceQuantity = new Decimal(inputItem.permanentlyReduceQuantity);
      const remainingBefore = remainingNormalShipmentQuantity(item);
      const handledQuantity = shipQuantity.plus(permanentlyReduceQuantity);
      if (shipQuantity.lt(0) || permanentlyReduceQuantity.lt(0) || handledQuantity.lte(0)) {
        throw new ConflictException({
          code: 'INVALID_SHIPMENT_QUANTITY',
          message: 'Shipment quantities must be positive and cannot exceed remaining quantity',
          details: {
            orderItemId: item.id,
            remainingQuantity: remainingBefore.toDecimalPlaces(6).toString(),
          },
        });
      }

      const gapAllocations = (inputItem.gapAllocations ?? []).map((allocation) => {
        const gap = gapsById.get(allocation.gapId);
        if (!gap) {
          throw new ConflictException({
            code: 'REPLENISHMENT_GAP_NOT_FOUND',
            message: 'Replenishment gap was not found',
            details: { gapId: allocation.gapId },
          });
        }
        if (gap.orderItemId !== item.id) {
          throw new ConflictException({
            code: 'REPLENISHMENT_GAP_ITEM_MISMATCH',
            message: 'Replenishment gap does not belong to the shipment order item',
            details: { gapId: gap.id, orderItemId: item.id },
          });
        }
        if (gap.status !== ReplenishmentGapStatus.PENDING && gap.status !== ReplenishmentGapStatus.PARTIAL_FILLED) {
          throw new ConflictException({
            code: 'REPLENISHMENT_GAP_NOT_ALLOCATABLE',
            message: 'Replenishment gap cannot be allocated in its current status',
            details: { gapId: gap.id, status: gap.status },
          });
        }
        const quantity = new Decimal(allocation.quantity);
        if (quantity.lte(0) || quantity.gt(gap.remainingQuantity)) {
          throw new ConflictException({
            code: 'INVALID_REPLENISHMENT_GAP_QUANTITY',
            message: 'Replenishment gap allocation must be positive and cannot exceed remaining gap quantity',
            details: { gapId: gap.id, remainingQuantity: gap.remainingQuantity.toString() },
          });
        }
        const remainingQuantityAfter = new Decimal(gap.remainingQuantity).minus(quantity);
        return {
          gapId: gap.id,
          quantity: quantity.toDecimalPlaces(6).toString(),
          remainingQuantityBefore: gap.remainingQuantity.toString(),
          remainingQuantityAfter: remainingQuantityAfter.toDecimalPlaces(6).toString(),
        };
      });
      const allocatedGapQuantity = gapAllocations.reduce((sum, allocation) => sum.plus(allocation.quantity), new Decimal(0));
      if (allocatedGapQuantity.gt(shipQuantity)) {
        throw new ConflictException({
          code: 'INVALID_REPLENISHMENT_GAP_QUANTITY',
          message: 'Replenishment gap allocations cannot exceed shipped quantity',
          details: { orderItemId: item.id, shipQuantity: shipQuantity.toDecimalPlaces(6).toString() },
        });
      }

      const regular=handledQuantity.minus(allocatedGapQuantity);
      const capacity=regularShipmentCapacity(item);
      const isReplenishment=allocatedGapQuantity.gt(0)||order.deliveryState==='REPLENISHING';
      if (isReplenishment ? regular.gt(remainingBefore) : item.confirmedQuantity != null ? regular.gt(capacity) : regular.gte(capacity.plus(1))) {
        throw new ConflictException({ code: 'INVALID_SHIPMENT_QUANTITY', message: isReplenishment ? '补发数量不能超过授权待补数量' : item.confirmedQuantity != null ? '现结发货不能超过付款前确认数量' : '累计普通发货数量必须小于订购数量加1，超出订购量的部分免费' });
      }
      const freeOverdeliveryAfter=isReplenishment?new Decimal(item.freeOverdeliveryQuantity ?? 0):Decimal.max(0,regular.minus(capacity));
      const chargedQuantity=shipQuantity.minus(Decimal.max(0,freeOverdeliveryAfter.minus(item.freeOverdeliveryQuantity ?? 0)));
      const remainingAfter = Decimal.max(0, remainingBefore.minus(handledQuantity).plus(allocatedGapQuantity));
      return {
        orderItemId: item.id,
        productId: item.productId,
        orderedQuantity: item.quantity.toString(),
        shippedQuantity: item.shippedQuantity.toString(),
        receivedQuantity: item.receivedQuantity.toString(),
        normalLossQuantity: (item.normalLossQuantity ?? 0).toString(),
        settlementQuantity: settledReceiptQuantity(item).toString(),
        remainingQuantityBefore: remainingBefore.toDecimalPlaces(6).toString(),
        freeOverdeliveryQuantity:freeOverdeliveryAfter.toString(),
        chargeableQuantity:chargedQuantity.toString(),
        shipQuantity: shipQuantity.toDecimalPlaces(6).toString(),
        permanentlyReduceQuantity: permanentlyReduceQuantity.toDecimalPlaces(6).toString(),
        remainingQuantityAfter: remainingAfter.toDecimalPlaces(6).toString(),
        salesLineAmount: chargedQuantity.mul(item.salesUnitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
        supplyLineAmount: chargedQuantity.mul(item.supplyUnitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
        gapAllocations,
      };
    });

    const shipQuantity = previewItems.reduce((sum, item) => sum.plus(item.shipQuantity), new Decimal(0));
    const permanentlyReduceQuantity = previewItems.reduce((sum, item) => sum.plus(item.permanentlyReduceQuantity), new Decimal(0));
    const remainingQuantity = previewItems.reduce((sum, item) => sum.plus(item.remainingQuantityAfter), new Decimal(0));
    const salesGoodsAmount = previewItems.reduce((sum, item) => sum.plus(item.salesLineAmount), new Decimal(0));
    const supplyGoodsAmount = previewItems.reduce((sum, item) => sum.plus(item.supplyLineAmount), new Decimal(0));

    const deliveryMode = input.deliveryMode ?? order.supplier.deliveryMode;
    if (![DeliveryMode.SELF, DeliveryMode.LOGISTICS].includes(deliveryMode)) throw new ConflictException({ code: 'INVALID_DELIVERY_MODE', message: '请选择自配送或物流' });
    if (deliveryMode === DeliveryMode.LOGISTICS && !input.carrierId) throw new ConflictException({ code: 'CARRIER_REQUIRED', message: '物流配送请选择物流公司' });
    if (input.carrierId && deliveryMode !== DeliveryMode.LOGISTICS) throw new ConflictException({ code: 'INVALID_CARRIER', message: '自配送不能选择物流公司' });
    if (input.trackingNo && (deliveryMode !== DeliveryMode.LOGISTICS || input.trackingNo.length > 100)) throw new ConflictException({ code: 'INVALID_TRACKING_NO', message: '物流单号仅适用于物流配送，最多100字' });
    if (input.carrierId) {
      const carrier = await this.database.client.logisticsCompany.findFirst({ where: { id: input.carrierId, isActive: true }, select: { id: true } });
      if (!carrier) throw new ConflictException({ code: 'CARRIER_UNAVAILABLE', message: '所选物流公司已停用或不存在，请刷新后重选' });
    }
    return {
      deliveryMode,
      supplierOrderId: order.id,
      version: order.version,
      items: previewItems,
      totals: {
        shipQuantity: shipQuantity.toDecimalPlaces(6).toString(),
        permanentlyReduceQuantity: permanentlyReduceQuantity.toDecimalPlaces(6).toString(),
        remainingQuantity: remainingQuantity.toDecimalPlaces(6).toString(),
        salesGoodsAmount: salesGoodsAmount.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
        supplyGoodsAmount: supplyGoodsAmount.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
        freight: new Decimal(input.freight).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
      },
      freightConfirmationId,
    };
  }

  async createShipment(id: string, expectedVersion: number, input: ShipmentPreviewInput, scope?: { type: string; supplierId?: string }, transaction?: Prisma.TransactionClient, actorUserId?: string): Promise<ShipmentView> {
    if (input.items.some(item => new Decimal(item.permanentlyReduceQuantity).gt(0))) throw new ConflictException({ code: 'ORDER_QUANTITY_IMMUTABLE', message: '发货不能直接核减订单数量，请申报实际发货并通过异常协商处理' });
    const preview = await this.shipmentPreview(id, expectedVersion, input, scope);
    const order = await this.database.client.supplierOrder.findUniqueOrThrow({
      where: { id, supplierId: scope?.type === 'SUPPLIER' ? scope?.supplierId : undefined },
      include: { items: { include: { shipmentItems: { include: { gapAllocations: true } }, replenishmentGaps: true } }, shipments: { where: { withdrawnAt: null } } },
    });
    const orderItemsById = new Map<string, OrderItem>(order.items.map((item) => [item.id, item]));
    const kind = order.deliveryState === 'REPLENISHING' || input.items.some(item => item.gapAllocations?.length) ? ShipmentKind.REPLENISHMENT : ShipmentKind.INITIAL;
    const refreshedRemaining = new Map(preview.items.map(item => [item.orderItemId, item.remainingQuantityAfter]));
    const allocated = new Map(preview.items.flatMap(item => item.gapAllocations.map(gap => [gap.gapId, new Decimal(gap.quantity)] as const)));
    const hasRemainingAfter = order.items.some(item => new Decimal(refreshedRemaining.get(item.id) ?? remainingNormalShipmentQuantity(item)).gt(0)
      || item.replenishmentGaps.some(gap => ['PENDING', 'PARTIAL_FILLED'].includes(gap.status) && gap.remainingQuantity.minus(allocated.get(gap.id) ?? 0).gt(0)));
    if (order.receiptReviewState && input.completeDelivery === undefined) input = { ...input, completeDelivery: !hasRemainingAfter };
    const batchWorkflow = Boolean(order.deliveryState) || input.completeDelivery !== undefined;
    const quantities = new Map(input.items.map(item => [item.orderItemId, new Decimal(item.shipQuantity)]));
    const review = readDeliveryReview(order.deliveryReview);
    const shortShipment = order.deliveryState === 'REPLENISHING' && review
      ? review.items.some(line => new Decimal(line.quantity).gt(new Decimal(orderItemsById.get(line.orderItemId)!.shippedQuantity).minus(line.shippedBefore).plus(quantities.get(line.orderItemId) ?? 0)))
      : hasRemainingAfter;
    if (shortShipment && (!batchWorkflow || input.completeDelivery) && !input.note?.trim()) {
      throw new ConflictException({ code: 'SHIPMENT_SHORTAGE_NOTE_REQUIRED', message: '异常发货必须填写备注，图片凭证选填' });
    }
    if (input.note && input.note.trim().length > 500) throw new ConflictException({ code: 'INVALID_SHIPMENT_NOTE', message: '说明最多500字' });

    const execute = async (tx: Prisma.TransactionClient) => {
      await lockPricePublication(tx);
      await lockFundingRequest(tx, order.storeId, order.requestId);
      const current = await tx.supplierOrder.findUniqueOrThrow({ where: { id: order.id } });
      if (current.version !== expectedVersion) throw new ConflictException({ code: 'VERSION_CONFLICT', message: 'Supplier order changed during shipment submission' });
      assertPrepaymentShipmentReleased(current.prepaymentRuleSnapshot, current.prepaymentRegisteredAt);
      if (preview.freightConfirmationId) {
        const confirmation = await tx.freightConfirmation.findUniqueOrThrow({ where: { id: preview.freightConfirmationId } });
        if (confirmation.status !== FreightConfirmationStatus.CONFIRMED || !new Decimal(confirmation.amount).eq(preview.totals.freight)) {
          throw new ConflictException({ code: 'FREIGHT_CONFIRMATION_NOT_AVAILABLE', message: 'Freight confirmation changed before shipment submission' });
        }
      }
      const carrier = input.carrierId ? await tx.logisticsCompany.findFirst({ where: { id: input.carrierId, isActive: true } }) : null;
      if (input.carrierId && !carrier) throw new ConflictException({ code: 'CARRIER_UNAVAILABLE', message: '所选物流公司已停用或不存在，请刷新后重选' });
      const hasReduction = preview.items.some(item => new Decimal(item.permanentlyReduceQuantity).gt(0));
      const firstShippedAt = current.firstShippedAt ?? new Date();
      if (!current.firstShippedAt) {
        await applyEffectiveOrderPrices(tx, order.id, firstShippedAt);
        const pricedItems = await tx.orderItem.findMany({ where: { supplierOrderId: order.id } });
        for (const item of pricedItems) orderItemsById.set(item.id, item);
      }
      const sequence = ((await tx.shipment.aggregate({where:{supplierOrderId:id},_max:{sequence:true}}))._max.sequence ?? 0) + 1;
      const created = await tx.shipment.create({
        data: {
          shipmentNo: makeShipmentNo(),
          supplierOrderId: order.id,
          sequence,
          kind,
          trackingNo: input.trackingNo,
          carrierId: carrier?.id,
          carrierName: carrier?.name,
          deliveryModeSnapshot: preview.deliveryMode,
          freight: preview.totals.freight,
          freightConfirmationId: preview.freightConfirmationId,
        },
      });

      if (preview.freightConfirmationId) {
        await tx.freightConfirmation.update({
          where: { id: preview.freightConfirmationId },
          data: {
            status: FreightConfirmationStatus.USED,
            usedAt: new Date(),
            version: { increment: 1 },
          },
        });
      }

      for (const previewItem of preview.items) {
        const orderItem = orderItemsById.get(previewItem.orderItemId)!;
        const shipmentItem = await tx.shipmentItem.create({
          data: {
            shipmentId: created.id,
            orderItemId: orderItem.id,
            quantity: previewItem.shipQuantity,
            permanentlyReduced: previewItem.permanentlyReduceQuantity,
            salesPriceSnapshot: orderItem.salesUnitPrice,
            supplyPriceSnapshot: orderItem.supplyUnitPrice,
            salesLineAmount: lineAmount(previewItem.chargeableQuantity ?? previewItem.shipQuantity, orderItem.salesUnitPrice),
            supplyLineAmount: lineAmount(previewItem.chargeableQuantity ?? previewItem.shipQuantity, orderItem.supplyUnitPrice),
          },
        });
        for (const allocation of previewItem.gapAllocations) {
          await tx.shipmentGapAllocation.create({
            data: {
              shipmentItemId: shipmentItem.id,
              gapId: allocation.gapId,
              quantity: allocation.quantity,
            },
          });
          await tx.replenishmentGap.update({
            where: { id: allocation.gapId },
            data: {
              remainingQuantity: allocation.remainingQuantityAfter,
              status: new Decimal(allocation.remainingQuantityAfter).eq(0)
                ? ReplenishmentGapStatus.FILLED
                : ReplenishmentGapStatus.PARTIAL_FILLED,
              version: { increment: 1 },
            },
          });
        }
        await tx.orderItem.update({
          where: { id: orderItem.id },
          data: {
            shippedQuantity: { increment: previewItem.shipQuantity },
            freeOverdeliveryQuantity:previewItem.freeOverdeliveryQuantity ?? orderItem.freeOverdeliveryQuantity,
          },
        });
      }

      const initialRevision = await tx.shipmentRevision.create({ data: {
        shipmentId: created.id, revision: 1, expectedOrderVersion: expectedVersion, actorUserId: actorUserId ?? null, note: input.note?.trim() || null,
      } });
      if (input.evidenceFileIds?.length) {
        if (!actorUserId || input.evidenceFileIds.length > 6 || new Set(input.evidenceFileIds).size !== input.evidenceFileIds.length) throw new ConflictException({ code: 'SHIPMENT_EVIDENCE_INVALID', message: '最多上传6张不同凭证' });
        const attached = await tx.fileObject.updateMany({ where: { id: { in: input.evidenceFileIds }, ownerId: actorUserId, purpose: 'SHIPMENT_ADJUSTMENT', status: 'READY', shipmentRevisionId: null, receiptId: null, paymentId: null }, data: { shipmentRevisionId: initialRevision.id } });
        if (attached.count !== input.evidenceFileIds.length) throw new ConflictException({ code: 'SHIPMENT_EVIDENCE_INVALID', message: '发货凭证无效、已使用或不属于当前账号' });
      }
      const createdShipmentItems = await tx.shipmentItem.findMany({ where: { shipmentId: created.id } });
      if (createdShipmentItems.length) await tx.shipmentRevisionItem.createMany({ data: createdShipmentItems.map(item => ({
        shipmentRevisionId: initialRevision.id, shipmentItemId: item.id, quantity: item.quantity,
      })) });

      if (hasReduction) {
        const reducedItems = await tx.orderItem.findMany({ where: { supplierOrderId: order.id }, include: {
          shipmentItems: true, discrepancies: { include: { returnRecord: true } },
        } });
        let salesDelta = new Decimal(0);
        let supplyDelta = new Decimal(0);
        const reductionLines: Parameters<typeof createReductionDocuments>[1]['lines'] = [];
        for (const item of reducedItems) {
          const quantity = effectiveOrderItemQuantity(item);
          const sales = lineAmount(quantity, item.salesUnitPrice);
          const supply = lineAmount(quantity, item.supplyUnitPrice);
          const salesChange = sales.minus(item.salesLineAmount);
          const supplyChange = supply.minus(item.supplyLineAmount);
          salesDelta = salesDelta.plus(salesChange);
          supplyDelta = supplyDelta.plus(supplyChange);
          const reductionQuantity = new Decimal(preview.items.find(line => line.orderItemId === item.id)?.permanentlyReduceQuantity ?? 0);
          if (reductionQuantity.gt(0)) reductionLines.push({ itemId: item.id, quantity: reductionQuantity, salesChange, supplyChange,
            salesPrice: new Decimal(item.salesUnitPrice), supplyPrice: new Decimal(item.supplyUnitPrice) });
          await tx.orderItem.update({ where: { id: item.id }, data: { salesLineAmount: sales, supplyLineAmount: supply } });
          await tx.requestItem.updateMany({ where: { requestId: order.requestId, supplierId: order.supplierId, productId: item.productId }, data: {
            salesLineAmount: { increment: salesChange }, supplyLineAmount: { increment: supplyChange },
          } });
        }
        await tx.supplierOrder.update({ where: { id: order.id }, data: {
          salesGoodsAmount: { increment: salesDelta }, supplyGoodsAmount: { increment: supplyDelta },
        } });
        await tx.purchaseRequest.update({ where: { id: order.requestId }, data: {
          salesGoodsAmount: { increment: salesDelta }, supplyGoodsAmount: { increment: supplyDelta }, version: { increment: 1 },
        } });
        await createReductionDocuments(tx, { order: current, shipmentId: created.id, baseline: firstShippedAt, lines: reductionLines });
        // Release the goods reduction before booking this shipment's freight, preserving refund provenance.
        await synchronizeRequestFunding(tx, order.requestId, { sourceId: created.id, excludeShipmentFreightId: created.id });
      }
      await createFrozenFreightDocuments(tx, { order: current, shipmentId: created.id, baseline: firstShippedAt, freight: new Decimal(preview.totals.freight) });
      await synchronizeRequestFunding(tx, order.requestId, { requireFull: true, sourceId: created.id });

      await tx.supplierOrder.update({
        where: { id: order.id },
        data: {
          status: hasRemainingAfter ? SupplierOrderStatus.PARTIAL_SHIPPED : SupplierOrderStatus.SHIPPED,
          fulfillmentStatus: hasRemainingAfter ? FulfillmentStatus.PARTIAL_SHIPPED : FulfillmentStatus.SHIPPED,
          ...(batchWorkflow ? { deliveryState: input.completeDelivery ? 'FINISHED' : order.deliveryState === 'REPLENISHING' ? 'REPLENISHING' : 'IN_PROGRESS',
            deliveryCompletedAt: input.completeDelivery ? new Date() : null, deliveryNote: input.completeDelivery ? input.note?.trim() || null : order.deliveryNote,
            status: input.completeDelivery ? SupplierOrderStatus.SHIPPED : SupplierOrderStatus.PARTIAL_SHIPPED,
            fulfillmentStatus: input.completeDelivery ? FulfillmentStatus.SHIPPED : FulfillmentStatus.PARTIAL_SHIPPED } : {}),
          firstShippedAt,
          version: { increment: 1 },
        },
      });

      const recipients = await tx.user.findMany({
        where: {
          status: UserStatus.ACTIVE,
          scopes: { some: { scopeType: UserScopeType.STORE, storeId: order.storeId } },
          roles: { some: { role: { code: { in: ['STORE', 'STORE_FINANCE'] } } } },
        },
        select: { id: true },
      });
      if (recipients.length) {
        await tx.notification.createMany({
          data: recipients.map((recipient) => ({
            recipientId: recipient.id,
            eventKey: `SHIPMENT_CREATED:${created.id}`,
            channel: 'IN_APP',
            title: '待收货提醒',
            body: `供应商订单 ${order.supplierOrderNo} 已发货，请复核收货。`,
            payload: {
              type: 'SHIPMENT_CREATED',
              route: '/main-flow-demo.html',
              supplierOrderId: order.id,
              shipmentId: created.id,
              shipmentNo: created.shipmentNo,
            },
          })),
          skipDuplicates: true,
        });
      }

      return tx.shipment.findUniqueOrThrow({
        where: { id: created.id },
        include: { items: { include: { orderItem: true, gapAllocations: true }, orderBy: { createdAt: 'asc' } } },
      });
    };
    const shipment = transaction ? await execute(transaction) : await this.database.client.$transaction(execute);
    return toShipmentView(shipment);
  }

  async reviseShipment(id: string, shipmentId: string, input: ShipmentRevisionInput, scope?: { type: string; supplierId?: string }, transaction?: Prisma.TransactionClient, actorUserId?: string): Promise<never> {
    const client = transaction ?? (this.database.client as Prisma.TransactionClient);
    const shipment = await client.shipment.findFirst({
      where: { id: shipmentId, supplierOrderId: id, supplierOrder: { supplierId: scope?.type === 'SUPPLIER' ? scope.supplierId : undefined } },
      select: { id: true },
    });
    if (!shipment) throw new NotFoundException({ code: 'SHIPMENT_NOT_FOUND', message: '发货记录不存在' });
    throw new ConflictException({ code: 'SHIPMENT_QUANTITY_LOCKED', message: '发货已提交，数量不能修改；请通过收货异常协商处理或补发' });
  }

  async manualPriceHistory(id: string) {
    return this.database.client.auditLog.findMany({ where: { entityType: 'SupplierOrder', entityId: id, action: 'supplier-order.manual-price' }, orderBy: { createdAt: 'desc' },
      select: { id: true, reason: true, createdAt: true, after: true, actor: { select: { displayName: true } } } });
  }

  async deliveryAction(id: string, action: DeliveryAction, input: DeliveryInput, tx: Prisma.TransactionClient, scope?: { type: string; storeId?: string; supplierId?: string }, actorUserId?: string) {
    return transitionDelivery(tx, id, action, input, scope, actorUserId);
  }

  async reject(id: string, expectedVersion: number, reason: string, scope?: { type: string; supplierId?: string }, transaction?: Prisma.TransactionClient): Promise<RejectSupplierOrderResult> {
    const order = await this.database.client.supplierOrder.findUnique({ where: { id, supplierId: scope?.type === 'SUPPLIER' ? scope?.supplierId : undefined } });
    if (!order) {
      throw new NotFoundException({
        code: 'SUPPLIER_ORDER_NOT_FOUND',
        message: 'Supplier order was not found',
      });
    }

    if (order.version !== expectedVersion) {
      throw new ConflictException({
        code: 'VERSION_CONFLICT',
        message: 'Supplier order version has changed',
        details: { expectedVersion, currentVersion: order.version },
      });
    }

    if (order.prepaymentRuleSnapshot && order.supplierConfirmedAt) throw new ConflictException('供应商确认后的现结订单不能拒单');
    if (order.status === SupplierOrderStatus.REJECTED) {
      return toRejectSupplierOrderResult(order);
    }

    if (
      order.firstShippedAt ||
      order.fulfillmentStatus !== FulfillmentStatus.PENDING ||
      (order.status !== SupplierOrderStatus.PUSHED && order.status !== SupplierOrderStatus.ACCEPTED)
    ) {
      throw new ConflictException({
        code: 'SUPPLIER_ORDER_NOT_REJECTABLE',
        message: 'Supplier order cannot be rejected in its current status',
        details: { status: order.status, fulfillmentStatus: order.fulfillmentStatus },
      });
    }

    const execute = async (tx: Prisma.TransactionClient) => {
      await lockFundingRequest(tx, order.storeId, order.requestId);
      const current = await tx.supplierOrder.findUniqueOrThrow({ where: { id: order.id } });
      if (current.version !== expectedVersion || current.firstShippedAt || current.status !== order.status) {
        throw new ConflictException({ code: 'VERSION_CONFLICT', message: 'Supplier order changed during rejection' });
      }
      const updated = await tx.supplierOrder.update({
        where: { id: order.id },
        data: {
          status: SupplierOrderStatus.REJECTED,
          fulfillmentStatus: FulfillmentStatus.CANCELED,
          rejectedAt: new Date(),
          rejectedReason: reason,
          version: { increment: 1 },
        },
      });

      await tx.purchaseRequest.update({
        where: { id: order.requestId },
        data: {
          status: PurchaseRequestStatus.PARTIAL_PUSHED,
          version: { increment: 1 },
        },
      });
      await synchronizeRequestFunding(tx, order.requestId);

      const recipients = await tx.user.findMany({
        where: {
          status: UserStatus.ACTIVE,
          roles: { some: { role: { code: { in: ['ADMIN', 'PURCHASER'] } } } },
        },
        select: { id: true },
      });
      if (recipients.length) {
        await tx.notification.createMany({
          data: recipients.map((recipient) => ({
            recipientId: recipient.id,
            eventKey: `SUPPLIER_ORDER_REJECTED:${updated.id}`,
            channel: 'IN_APP',
            title: '供应商拒单待处理',
            body: `供应商订单 ${updated.supplierOrderNo} 已拒单，请采购跟进重分配。`,
            payload: {
              type: 'SUPPLIER_ORDER_REJECTED',
              route: '/main-flow-demo.html',
              supplierOrderId: updated.id,
              supplierOrderNo: updated.supplierOrderNo,
              purchaseRequestId: updated.requestId,
              reason,
            },
          })),
          skipDuplicates: true,
        });
      }

      return updated;
    };
    const rejected = transaction ? await execute(transaction) : await this.database.client.$transaction(execute);
    return toRejectSupplierOrderResult(rejected);
  }

  async reconcileFunding(id: string, expectedVersion: number, transaction?: Prisma.TransactionClient): Promise<ReconcileSupplierOrderFundingResult> {
    const order = await this.database.client.supplierOrder.findUnique({
      where: { id },
      include: { request: true },
    });
    if (!order) {
      throw new NotFoundException({
        code: 'SUPPLIER_ORDER_NOT_FOUND',
        message: 'Supplier order was not found',
      });
    }

    if (order.version !== expectedVersion) {
      throw new ConflictException({
        code: 'VERSION_CONFLICT',
        message: 'Supplier order version has changed',
        details: { expectedVersion, currentVersion: order.version },
      });
    }

    if (order.request.status === PurchaseRequestStatus.CANCELED) {
      throw new ConflictException({
        code: 'PURCHASE_REQUEST_NOT_RECONCILABLE',
        message: 'Purchase request cannot reconcile funding in its current status',
        details: { status: order.request.status },
      });
    }

    const execute = async (tx: Prisma.TransactionClient) => {
      await lockFundingRequest(tx, order.storeId, order.requestId);
      const current = await tx.supplierOrder.findUniqueOrThrow({ where: { id: order.id } });
      if (current.version !== expectedVersion) throw new ConflictException({ code: 'VERSION_CONFLICT', message: 'Supplier order changed during funding reconciliation' });
      const funding = await synchronizeRequestFunding(tx, order.requestId);
      const request = await tx.purchaseRequest.update({
        where: { id: order.requestId },
        data: {
          status: funding.canConfirm && order.request.status === PurchaseRequestStatus.PENDING_FUNDS ? PurchaseRequestStatus.CONFIRMED : order.request.status,
          version: { increment: 1 },
        },
      });

      const supplierOrder = await tx.supplierOrder.update({
        where: { id: order.id },
        data: { version: { increment: 1 } },
      });

      return { request, supplierOrder, funding };
    };
    const updated = transaction ? await execute(transaction) : await this.database.client.$transaction(execute);
    return { ...toReconcileSupplierOrderFundingResult(updated.supplierOrder, updated.request, updated.funding.available), funding: {
      stored: { required: updated.funding.storedRequired.toFixed(2), paid: updated.funding.storedPaid.toFixed(2), available: updated.funding.available.toFixed(2), shortfall: updated.funding.shortfallAmount.toFixed(2) },
      canConfirm: updated.funding.canConfirm,
    } };
  }

  private async validateFreightConfirmation(
    supplierOrderId: string,
    freight: string,
    freightConfirmationId: string | undefined,
  ): Promise<string | null> {
    const freightAmount = new Decimal(freight).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    if (freightAmount.eq(0)) {
      if (freightConfirmationId) {
        throw new ConflictException({
          code: 'FREIGHT_CONFIRMATION_NOT_REQUIRED',
          message: 'Freight confirmation cannot be used for zero freight',
        });
      }
      return null;
    }

    if (!freightConfirmationId) {
      throw new ConflictException({
        code: 'FREIGHT_CONFIRMATION_REQUIRED',
        message: 'Non-zero shipment freight requires a confirmed freight confirmation',
      });
    }

    const confirmation = await this.database.client.freightConfirmation.findUnique({ where: { id: freightConfirmationId } });
    if (!confirmation) {
      throw new ConflictException({
        code: 'FREIGHT_CONFIRMATION_NOT_FOUND',
        message: 'Freight confirmation was not found',
        details: { freightConfirmationId },
      });
    }
    if (confirmation.supplierOrderId !== supplierOrderId) {
      throw new ConflictException({
        code: 'FREIGHT_CONFIRMATION_ORDER_MISMATCH',
        message: 'Freight confirmation does not belong to this supplier order',
        details: { freightConfirmationId },
      });
    }
    if (confirmation.status !== FreightConfirmationStatus.CONFIRMED) {
      throw new ConflictException({
        code: 'FREIGHT_CONFIRMATION_NOT_USABLE',
        message: 'Freight confirmation must be confirmed before it can be used',
        details: { freightConfirmationId, status: confirmation.status },
      });
    }
    if (!new Decimal(confirmation.amount).eq(freightAmount)) {
      throw new ConflictException({
        code: 'FREIGHT_CONFIRMATION_AMOUNT_MISMATCH',
        message: 'Freight confirmation amount must match shipment freight',
        details: { freightConfirmationId, freight: freightAmount.toFixed(2), amount: confirmation.amount.toFixed(2) },
      });
    }

    return confirmation.id;
  }
}

export function assertShipmentRevisionCapacity(
  orderItem: { id: string; quantity: Decimal.Value; shipmentItems: Array<{ id: string; quantity: Decimal.Value; permanentlyReduced: Decimal.Value; gapAllocations: Array<{ quantity: Decimal.Value }> }> },
  shipmentItemId: string,
  revisedQuantity: Decimal,
) {
  const current = orderItem.shipmentItems.find(item => item.id === shipmentItemId);
  if (!current) throw new ConflictException({ code: 'SHIPMENT_ITEM_NOT_FOUND', message: 'Shipment item does not belong to this order item' });
  const currentGapQuantity = current.gapAllocations.reduce((sum, allocation) => sum.plus(allocation.quantity), new Decimal(0));
  if (revisedQuantity.lt(currentGapQuantity)) throw new ConflictException({ code: 'INVALID_SHIPMENT_QUANTITY', message: 'Shipment quantity cannot be less than its authorized replenishment allocation' });
  const otherCommittedQuantity = orderItem.shipmentItems.filter(item => item.id !== shipmentItemId).reduce((sum, item) => {
    const gapQuantity = item.gapAllocations.reduce((allocated, gap) => allocated.plus(gap.quantity), new Decimal(0));
    return sum.plus(new Decimal(item.quantity).minus(gapQuantity)).plus(item.permanentlyReduced);
  }, new Decimal(0));
  if (otherCommittedQuantity.plus(revisedQuantity.minus(currentGapQuantity)).gt(orderItem.quantity)) {
    throw new ConflictException({ code: 'INVALID_SHIPMENT_QUANTITY', message: 'All regular shipment batches together cannot exceed the original ordered quantity', details: { orderItemId: orderItem.id, orderedQuantity: String(orderItem.quantity) } });
  }
}

function toReconcileSupplierOrderFundingResult(
  order: SupplierOrder,
  request: { id: string; status: PurchaseRequestStatus; paymentStatus: PaymentStatus; salesGoodsAmount: Decimal; paidAmount: Decimal; shortfallAmount: Decimal; version: number },
  available: Decimal,
): ReconcileSupplierOrderFundingResult {
  const canConfirm = request.paymentStatus === PaymentStatus.PAID;
  return {
    supplierOrderId: order.id,
    supplierOrderVersion: order.version,
    requestId: request.id,
    requestStatus: request.status,
    requestVersion: request.version,
    paymentStatus: request.paymentStatus,
    paidAmount: request.paidAmount.toFixed(2),
    shortfallAmount: request.shortfallAmount.toFixed(2),
    funding: {
      stored: {
        required: request.salesGoodsAmount.toFixed(2),
        paid: request.paidAmount.toFixed(2),
        available: available.toFixed(2),
        shortfall: request.shortfallAmount.toFixed(2),
      },
      canConfirm,
    },
  };
}

function toSupplierOrderSummaryView(order: SupplierOrder): SupplierOrderSummaryView {
  return {
    receiptReviewState: order.receiptReviewState, receiptReviewNote: order.receiptReviewNote,
    requiresPrepayment: !!order.prepaymentRuleSnapshot,
    confirmedFreight: order.confirmedFreight?.toFixed(2) ?? null,
    prepaymentStage: !['CANCELED','REJECTED','COMPLETED'].includes(order.status) && order.prepaymentRuleSnapshot && !order.prepaymentRegisteredAt ? order.supplierConfirmedAt ? 'PENDING_PURCHASE_PAYMENT' : 'PENDING_SUPPLIER_CONFIRMATION' : null,
    completedAt: order.completedAt?.toISOString() ?? null,
    settlementMode: order.settlementMode,
    settlementCycleSnapshot: order.settlementCycleSnapshot,
    nonDefaultSupplier: order.nonDefaultSupplier,
    withdrawnAt: order.withdrawnAt?.toISOString() ?? null,
    withdrawnReason: order.withdrawnReason,
    deliveryState: order.deliveryState,
    deliveryCompletedAt: order.deliveryCompletedAt?.toISOString() ?? null,
    id: order.id,
    supplierOrderNo: order.supplierOrderNo,
    requestId: order.requestId,
    storeId: order.storeId,
    supplierId: order.supplierId,
    status: order.status,
    fulfillmentStatus: order.fulfillmentStatus,
    salesGoodsAmount: order.salesGoodsAmount.toFixed(2),
    supplyGoodsAmount: order.supplyGoodsAmount.toFixed(2),
    pushedAt: order.pushedAt?.toISOString() ?? null,
    firstShippedAt: order.firstShippedAt?.toISOString() ?? null,
    rejectedAt: order.rejectedAt?.toISOString() ?? null,
    rejectedReason: order.rejectedReason,
    version: order.version,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
  };
}

function toRejectSupplierOrderResult(order: SupplierOrder): RejectSupplierOrderResult {
  return {
    supplierOrderId: order.id,
    requestId: order.requestId,
    status: order.status,
    fulfillmentStatus: order.fulfillmentStatus,
    version: order.version,
    rejectedAt: order.rejectedAt?.toISOString() ?? null,
  };
}

function toSupplierOrderDetailView(order: SupplierOrder & { items: OrderItem[] }): Omit<SupplierOrderDetailView, 'defaultDeliveryMode' | 'shipments'> {
  return {
    ...toSupplierOrderSummaryView(order),
    items: order.items.map(toSupplierOrderItemView),
  };
}

function toSupplierOrderItemView(item: OrderItem): SupplierOrderItemView {
  return {
    salesPriceVersionId: item.salesPriceVersionId, supplyPriceVersionId: item.supplyPriceVersionId,
    ...transactionUnitView(item.unitSnapshot, item.salesUnitPrice.toString(), item.supplyUnitPrice.toString()),
    id: item.id,
    productId: item.productId,
    quantity: item.quantity.toString(),
    confirmedQuantity: item.confirmedQuantity?.toString() ?? null,
    shippedQuantity: item.shippedQuantity.toString(),
    paidOverdelivery: item.paidOverdelivery,
    paidOverdeliveryQuantity: item.paidOverdelivery ? Decimal.max(0, settledReceiptQuantity(item).minus(item.quantity)).toString() : '0',
    freeOverdeliveryQuantity:(item.freeOverdeliveryQuantity ?? new Decimal(0)).toString(),
    receivedQuantity: item.receivedQuantity.toString(),
        normalLossQuantity: (item.normalLossQuantity ?? 0).toString(),
        settlementQuantity: settledReceiptQuantity(item).toString(),
    salesUnitPrice: item.salesUnitPrice.toString(),
    supplyUnitPrice: item.supplyUnitPrice.toString(),
    salesLineAmount: item.salesLineAmount.toFixed(2),
    supplyLineAmount: item.supplyLineAmount.toFixed(2),
  };
}

function toShipmentView(
  shipment: Shipment & { items: Array<ShipmentItem & { orderItem: OrderItem; gapAllocations: ShipmentGapAllocation[] }> },
): ShipmentView {
  return {
    id: shipment.id,
    shipmentNo: shipment.shipmentNo,
    supplierOrderId: shipment.supplierOrderId,
    sequence: shipment.sequence,
    kind: shipment.kind,
    shippedAt: shipment.shippedAt.toISOString(),
    deliveryModeSnapshot: shipment.deliveryModeSnapshot,
    trackingNo: shipment.trackingNo,
    carrierName: shipment.carrierName,
    freight: shipment.freight.toFixed(2),
    freightConfirmationId: shipment.freightConfirmationId,
    items: shipment.items.map((item) => ({
      id: item.id,
      orderItemId: item.orderItemId,
      productId: item.orderItem.productId,
      quantity: item.quantity.toString(),
      permanentlyReduced: item.permanentlyReduced.toString(),
      salesLineAmount: item.salesLineAmount.toFixed(2),
      supplyLineAmount: item.supplyLineAmount.toFixed(2),
      gapAllocations: item.gapAllocations.map((allocation) => ({
        gapId: allocation.gapId,
        quantity: allocation.quantity.toString(),
      })),
    })),
  };
}

function makeShipmentNo(): string {
  const now = new Date();
  const stamp = [
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    String(now.getUTCDate()).padStart(2, '0'),
    String(now.getUTCHours()).padStart(2, '0'),
    String(now.getUTCMinutes()).padStart(2, '0'),
    String(now.getUTCSeconds()).padStart(2, '0'),
  ].join('');
  return `SH${stamp}${String(randomInt(0, 1_000_000)).padStart(6, '0')}`;
}
