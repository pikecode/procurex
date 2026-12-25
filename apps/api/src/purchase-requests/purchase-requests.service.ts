import { autoMergeConfirmedOrders } from '../supplier-orders/auto-merge-orders.js';
import { notifyProcurementRequest } from './request-todos.js';
import { assertProductsOnSale } from '../catalog/product-sale-schedule.js';
import {orderEvidence,orderEvidenceInclude,type OrderEvidence} from '../common/order-evidence.js';
import { prepaymentRuleSnapshot } from '../supplier-prepayments/payment-policy.js';
import { randomInt } from 'node:crypto';
import { orderChargeTotals } from '../common/order-charge-totals.js';
import { buildDateRangeFilter, toPaginatedList, type PaginatedList, type PaginationInput } from '../common/pagination.js';
import { assignedStoreIds, storeFilter, type BusinessScope } from '../auth/store-scope.js';
import { lockCatalog } from '../catalog/catalog-registries.service.js';
import { usesNonDefaultSupplier } from './supplier-price-notice.js';
import { planSupplierConfirmation } from './supplier-confirmation-plan.js';
import { readTransactionUnits, readUnitDisplayNames, readUnitSnapshot, requireTransactionUnitsUnchanged, transactionUnitView } from '../catalog/transaction-units.js';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { storeDestination } from '../common/master-data-profile.js';
import { evaluateStoredValueFunding } from '../../../../packages/domain/src/funding.js';
import { lineAmount, toMoney } from '../../../../packages/domain/src/money.js';
import {
  FulfillmentStatus,
  PaymentStatus,
  PurchaseRequestStatus,
  SupplierOrderStatus,
} from '../../../../packages/backend/generated/prisma/enums.js';
import type { Prisma, PurchaseRequest, RequestItem, SupplierOrder } from '../../../../packages/backend/generated/prisma/client.js';
import { DatabaseService } from '../database/database.service.js';
import { PricingService } from '../pricing/pricing.service.js';
import { effectivePriceVersion } from '../pricing/effective-price.js';
import { lockPricePublication } from '../pricing/price-checkpoint.js';
import { lockFundingRequest, requireRequestVersion, synchronizeRequestFunding, resolveSettlementTerms } from './request-funding.js';
import { isHistoricalRejection, requestProgress } from './request-progress.js';
import {
  PurchaseRequestPreviewService,
  type PurchaseRequestPreview,
  type PurchaseRequestPreviewInput,
} from './purchase-request-preview.service.js';

export type PurchaseRequestView = PurchaseRequestPreview & {
  id: string;
  requestNo: string;
  status: PurchaseRequestStatus;
  paymentStatus: PaymentStatus;
  version: number;
  submittedAt: string;
};

export type PurchaseRequestSummaryView = {
  sourceOrderNumbers?: string;
  redirectedFromId?: string;
  orderEvidence?: OrderEvidence;
  returnedToStore?: boolean;
  rejectedReason?: string | null;
  storeName?: string;
  receiptContactName?: string | null;
  receiptContactPhone?: string | null;
  procurementConfirmedAt: string | null;
  financeReviewedAt: string | null;
  financeReturnedReason: string | null;
  storedValueOnReceipt: boolean;
  storedReservedAmount?: string;
  id: string;
  requestNo: string;
  storeId: string;
  templateId: string;
  status: PurchaseRequestStatus;
  paymentStatus: PaymentStatus;
  salesGoodsAmount: string;
  supplyGoodsAmount: string;
  paidAmount: string;
  shortfallAmount: string;
  version: number;
  submittedAt: string;
  confirmedAt: string | null;
  rejectedAt: string | null;
  supplierCount?: number;
  pendingSupplierCount?: number;
  completedSupplierCount?: number;
  canceledSupplierCount?: number;
  rejectedSupplierCount?: number;
  fulfillmentStage?: string;
};

export type PurchaseRequestDetailView = PurchaseRequestSummaryView & {
  nonDefaultSupplier?: boolean;
  canWithdraw?: boolean;
  withdrawnOrders?: Array<{ id: string; supplierOrderNo: string; withdrawnAt: string; reason: string | null }>;
  rejectedReason: string | null;
  items: PurchaseRequestItemView[];
  supplierOrders: SupplierOrderSummaryView[];
};

export type PurchaseRequestItemView = ReturnType<typeof transactionUnitView> & {
  supplyPriceVersionId: string | null;
  id: string;
  productId: string;
  productName?: string;
  imageFile?: { id: string } | null;
  supplierId: string;
  priceVersionId: string | null;
  quantity: string;
  salesUnitPrice: string;
  supplyUnitPrice: string;
  salesLineAmount: string;
  supplyLineAmount: string;
};

export type SupplierOrderSummaryView = {
  nonDefaultSupplier?: boolean;
  id: string;
  supplierOrderNo: string;
  supplierId: string;
  status: SupplierOrderStatus;
  fulfillmentStatus: FulfillmentStatus;
  salesGoodsAmount: string;
  supplyGoodsAmount: string;
  freightAmount?: string;
  salesTotalAmount?: string;
  supplyTotalAmount?: string;
  pushedAt: string | null;
  version: number;
  supplierName?: string;
  rejectionHandled?: boolean;
  shipments?: Array<{ id: string; shipmentNo: string; kind: string; shippedAt: string; trackingNo: string | null; deliveryModeSnapshot: string | null; receivedAt: string | null; receiptRevision: number }>;
};

export type ListPurchaseRequestsInput = PaginationInput & {
  storeIds?: string[];
  storeId?: string;
  status?: PurchaseRequestStatus;
};

export type ReplacePurchaseRequestItemInput = {
  expectedPriceVersionId?: string;
  expectedSupplyPriceVersionId?: string;
  expectedProductVersion?: number;
  unitId?: string;
  productId: string;
  supplierId: string;
  quantity: string;
};

export type ReassignPurchaseRequestPreview = {
  requestId: string;
  supplierId: string;
  items: ReassignPurchaseRequestPreviewItem[];
};

export type ReassignPurchaseRequestPreviewItem = {
  supplyPriceVersionId: string | null;
  requestItemId: string;
  productId: string | null;
  currentSupplierId: string | null;
  targetSupplierId: string;
  eligible: boolean;
  reason: string | null;
  salesUnitPrice: string | null;
  supplyUnitPrice: string | null;
  salesLineAmount: string | null;
  supplyLineAmount: string | null;
  priceVersionId: string | null;
};

export type ReallocatePurchaseRequestAssignmentInput = {
  requestItemId: string;
  supplierId?: string;
  cancel?: boolean;
};

export type ConfirmPurchaseRequestResult = {
  requestId: string;
  status: PurchaseRequestStatus;
  supplierOrderIds: string[];
  pendingSupplierIds?: string[];
};

export type RejectPurchaseRequestResult = {
  requestId: string;
  status: PurchaseRequestStatus;
  version: number;
  rejectedAt: string | null;
};

@Injectable()
export class PurchaseRequestsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly previewService: PurchaseRequestPreviewService,
    private readonly pricingService: PricingService,
  ) {}

  async list(input: ListPurchaseRequestsInput): Promise<PurchaseRequestSummaryView[]> {
    const result = await this.queryRequests(input, false);
    return result.items;
  }

  async listPage(input: ListPurchaseRequestsInput): Promise<PaginatedList<PurchaseRequestSummaryView>> {
    return this.queryRequests(input, true);
  }

  private async queryRequests(input: ListPurchaseRequestsInput, paginated: false): Promise<{ items: PurchaseRequestSummaryView[] }>;
  private async queryRequests(input: ListPurchaseRequestsInput, paginated: true): Promise<PaginatedList<PurchaseRequestSummaryView>>;
  private async queryRequests(input: ListPurchaseRequestsInput, paginated: boolean): Promise<{ items: PurchaseRequestSummaryView[] } | PaginatedList<PurchaseRequestSummaryView>> {
    const andFilters: Prisma.PurchaseRequestWhereInput[] = [];
    if (input.todoOnly) {
      andFilters.push({
        status: {
          in: ['PENDING_PROCUREMENT', 'PENDING_FUNDS', 'PENDING_FINANCE', 'PARTIAL_PUSHED'],
        },
      });
    }
    const submittedAt = buildDateRangeFilter(input.from, input.to);
    if (submittedAt) {
      andFilters.push({ submittedAt });
    }
    if (input.search) {
      const search = input.search;
      andFilters.push({
        OR: [
          { requestNo: { contains: search, mode: 'insensitive' } },
          { store: { name: { contains: search, mode: 'insensitive' } } },
          { supplierOrders: { some: { withdrawnAt: null, supplierOrderNo: { contains: search, mode: 'insensitive' } } } },
        ],
      });
    }

    const where: Prisma.PurchaseRequestWhereInput = {
      mergedRequestId: null,
      storeId: storeFilter(input.storeId, input.storeIds),
      status: input.status,
      ...(andFilters.length ? { AND: andFilters } : {}),
    };

    const page = input.page ?? 1;
    const pageSize = input.pageSize ?? 20;

    const include = {
      store: true,
      items: { select: { productId: true, supplierId: true } },
      supplierOrders: {
        where: { withdrawnAt: null },
        select: {
          mergedSources: { select: { supplierOrderNo: true } },
          supplierOrderNo: true,
          id: true,
          createdAt: true,
          status: true,
          supplierId: true,
          items: { select: { productId: true } },
        },
      },
    };

    const [total, requests] = paginated
      ? await Promise.all([
        this.database.client.purchaseRequest.count({ where }),
        this.database.client.purchaseRequest.findMany({
          where,
          orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          include,
        }),
      ])
      : [
        0,
        await this.database.client.purchaseRequest.findMany({
          where,
          orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
          include,
        }),
      ];

    const shouldLoadEvidence = input.includeEvidence !== false;
    const evidenceRows = shouldLoadEvidence && requests.length
      ? await this.database.client.shipment.findMany({ ...orderEvidenceInclude, where: { withdrawnAt: null, supplierOrder: { requestId: { in: requests.map(request => request.id) } } }, include: { ...orderEvidenceInclude.include, supplierOrder: { select: { requestId: true } } } })
      : [];
    const items = requests.map(request => {
      const destination = storeDestination(request.store);
      return {
        ...toPurchaseRequestSummaryView(request),
        sourceOrderNumbers: request.supplierOrders.flatMap(order => [order.supplierOrderNo, ...(order.mergedSources ?? []).map(source => source.supplierOrderNo)]).join('、'),
        orderEvidence: shouldLoadEvidence ? orderEvidence(evidenceRows.filter(batch => batch.supplierOrder.requestId === request.id)) : [],
        ...requestProgress(request),
        storeName: request.store.name,
        receiptContactName: destination.contactName,
        receiptContactPhone: destination.contactPhone,
      };
    });
    return paginated ? toPaginatedList(items, total, page, pageSize) : { items };
  }

  async get(id: string, scope?: BusinessScope, transaction?: Prisma.TransactionClient): Promise<PurchaseRequestDetailView> {
    const request = await (transaction ?? (this.database.client as Prisma.TransactionClient)).purchaseRequest.findUnique({
      where: { id, storeId: scope?.type === 'MULTI_STORE' ? storeFilter(undefined, assignedStoreIds(scope)) : isStoreScope(scope?.type) ? scope?.storeId : undefined },
      include: {
        store: true,
        items: { orderBy: { createdAt: 'asc' }, include: { product: { select: { name: true, imageFile: { select: { id: true } } } }, supplier: { select: { name: true, deliveryContactPhone: true, contactName: true, contactPhone: true, address: true } } } },
        supplierOrders: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], include: { fundingAllocations: { select: { netPaid: true } }, _count: { select: { paymentAllocations: true, settlementItemSnapshots: true } }, items: { select: { productId: true } }, supplier: { select: { name: true, deliveryContactPhone: true } }, shipments: { where: { withdrawnAt: null }, orderBy: { sequence: 'asc' }, include: { revisions:{orderBy:{revision:'desc'},take:1,include:{evidenceFiles:true}}, receipts: { where: { isCurrent: true }, include: {evidenceFiles:true,exceptionReplies:{include:{evidenceFiles:true,actor:{select:{displayName:true}}}}} } } } } },
      },
    });
    if (!request) {
      throw new NotFoundException({
        code: 'PURCHASE_REQUEST_NOT_FOUND',
        message: 'Purchase request was not found',
      });
    }

    if (request.mergedRequestId) return { ...await this.get(request.mergedRequestId, scope, transaction), redirectedFromId: id };
    const proofGroups=orderEvidence(await (transaction??(this.database.client as Prisma.TransactionClient)).shipment.findMany({...orderEvidenceInclude,where:{withdrawnAt:null,supplierOrder:{requestId:id,withdrawnAt:null}}}));
    const names = await readUnitDisplayNames(transaction ?? (this.database.client as Prisma.TransactionClient), request.items.map(item => item.unitSnapshot));
    const reservations = await (transaction ?? (this.database.client as Prisma.TransactionClient)).fundingAllocation.aggregate({
      where: { requestId: request.id, active: true, method: 'STORED_VALUE' }, _sum: { reservedAmount: true },
    });
    const current = { ...request, supplierOrders: request.supplierOrders.filter(order => !order.withdrawnAt) };
    const destination = storeDestination(request.store);
    return { ...toPurchaseRequestDetailView(current), orderEvidence:proofGroups, nonDefaultSupplier: current.supplierOrders.some(order => order.nonDefaultSupplier), storeName: request.store.name, receiptContactName: destination.contactName, receiptContactPhone: destination.contactPhone,
      canWithdraw: request.status === 'CONFIRMED' && current.supplierOrders.length > 0 && current.supplierOrders.every(order => ['PUSHED', 'ACCEPTED', 'DRAFT'].includes(order.status) && !order.firstShippedAt && !order.shipments.length && !order._count.paymentAllocations && !order._count.settlementItemSnapshots && order.fundingAllocations.every(row => row.netPaid.isZero())),
      withdrawnOrders: request.supplierOrders.filter(order => order.withdrawnAt && !order.mergedIntoId).map(order => ({ id: order.id, supplierOrderNo: order.supplierOrderNo, withdrawnAt: order.withdrawnAt!.toISOString(), reason: order.withdrawnReason })),
      storedReservedAmount: reservations._sum.reservedAmount?.toFixed(2) ?? '0.00', ...requestProgress(current), items: request.items.map(item => ({ ...toPurchaseRequestItemView(item), ...transactionUnitView(item.unitSnapshot, item.salesUnitPrice.toString(), item.supplyUnitPrice.toString(), names), productName: item.product.name, imageFile: item.product.imageFile, supplierName: item.supplier.name, deliveryContactPhone: item.supplier.deliveryContactPhone, supplierContactName: item.supplier.contactName, supplierContactPhone: item.supplier.contactPhone, supplierAddress: item.supplier.address })),
      supplierOrders: current.supplierOrders.map(order => ({ ...toSupplierOrderSummaryView(order), ...orderChargeTotals(order), supplierName: order.supplier.name, deliveryContactPhone: order.supplier.deliveryContactPhone, rejectionHandled: isHistoricalRejection(current, order),
        shipments: order.shipments.map(shipment => ({ id: shipment.id, shipmentNo: shipment.shipmentNo, kind: shipment.kind, shippedAt: shipment.shippedAt.toISOString(), trackingNo: shipment.trackingNo, carrierName: shipment.carrierName, deliveryModeSnapshot: shipment.deliveryModeSnapshot,
          note:shipment.revisions[0]?.note??null,evidenceFiles:(shipment.revisions[0]?.evidenceFiles??[]).map(file=>({id:file.id,filename:file.filename,mimeType:file.mimeType,sizeBytes:file.sizeBytes.toString()})),
          receiptNote:shipment.receipts[0]?.note??null,receiptEvidenceFiles:(shipment.receipts[0]?.evidenceFiles??[]).map(file=>({id:file.id,filename:file.filename,mimeType:file.mimeType,sizeBytes:file.sizeBytes.toString()})),
          receiptExceptionReplies:(shipment.receipts[0]?.exceptionReplies??[]).map(reply=>({id:reply.id,note:reply.note,createdAt:reply.createdAt.toISOString(),actorName:reply.actor.displayName,evidenceFiles:reply.evidenceFiles.map(file=>({id:file.id,filename:file.filename,mimeType:file.mimeType,sizeBytes:file.sizeBytes.toString()}))})),
          receivedAt: shipment.receipts[0]?.submittedAt.toISOString() ?? null, receiptRevision: shipment.receipts[0]?.revision ?? 0 })) })) };
  }

  async rejectionTodos() {
    const orders = await this.database.client.supplierOrder.findMany({
      where: { status: 'REJECTED', request: { status: { not: 'CANCELED' } } },
      orderBy: [{ rejectedAt: 'desc' }, { id: 'desc' }],
      include: { items: { select: { productId: true } }, supplier: { select: { name: true } },
        request: { include: { store: { select: { name: true } }, items: { select: { productId: true, supplierId: true } },
          supplierOrders: { select: { id: true, createdAt: true, status: true, supplierId: true, items: { select: { productId: true } } } } } } },
    });
    return orders.filter(order => !isHistoricalRejection(order.request, order)).map(order => ({
      id: order.id, supplierOrderId: order.id, supplierOrderNo: order.supplierOrderNo,
      purchaseRequestId: order.requestId, requestNo: order.request.requestNo,
      storeName: order.request.store.name, supplierName: order.supplier.name,
      reason: order.rejectedReason || '', createdAt: order.rejectedAt?.toISOString() ?? order.createdAt.toISOString(),
    }));
  }

  async create(input: PurchaseRequestPreviewInput, transaction?: Prisma.TransactionClient): Promise<PurchaseRequestView> {
    const execute = async (tx: Prisma.TransactionClient) => {
      await lockPricePublication(tx);
      await lockCatalog(tx, true);
      // Reuse the command transaction; a second pooled connection can starve under load.
      const preview = await this.previewService.preview(input, tx);
      await assertProductsOnSale(tx, preview.items.map(item => item.productId));
      const status = preview.funding.canConfirm ? PurchaseRequestStatus.PENDING_PROCUREMENT : PurchaseRequestStatus.PENDING_FUNDS;
      for (const item of preview.items) await requireTransactionUnitsUnchanged(tx, item.productId, item.unitSnapshot);
      for (const item of preview.items) {
        const price = await effectivePriceVersion(tx, item.productId, item.supplierId, new Date(), preview.templateId);
        if (price?.id !== item.priceVersionId || price?.supplyVersionId !== item.supplyPriceVersionId) throw new ConflictException({ code: 'VERSION_CONFLICT', message: 'Effective price changed; preview again' });
      }
      await lockFundingRequest(tx, preview.storeId);
      const created = await tx.purchaseRequest.create({
        data: {
          requestNo: makeRequestNo(),
          reviewRequired: true,
          storedValueOnReceipt: true,
          storeId: preview.storeId,
          templateId: preview.templateId,
          status,
          paymentStatus: preview.funding.canConfirm ? PaymentStatus.PAID : PaymentStatus.UNPAID,
          salesGoodsAmount: preview.totals.salesGoodsAmount,
          supplyGoodsAmount: preview.totals.supplyGoodsAmount,
          paidAmount: preview.funding.stored.paid,
          shortfallAmount: preview.funding.stored.shortfall,
        },
      });

      await tx.requestItem.createMany({
        data: preview.items.map((item) => ({
          requestId: created.id,
          unitSnapshot: item.unitSnapshot,
          productId: item.productId,
          supplierId: item.supplierId,
          priceVersionId: item.priceVersionId,
          supplyPriceVersionId: item.supplyPriceVersionId,
          quantity: item.quantity,
          salesUnitPrice: item.salesUnitPrice,
          supplyUnitPrice: item.supplyUnitPrice,
          salesLineAmount: item.salesLineAmount,
          supplyLineAmount: item.supplyLineAmount,
        })),
      });

      const funding = await synchronizeRequestFunding(tx, created.id, { initial: true, sourceId: created.id, deferCreditShortfall: true });
      const request = await tx.purchaseRequest.update({ where: { id: created.id }, data: {
        status: funding.canConfirm ? PurchaseRequestStatus.PENDING_PROCUREMENT : PurchaseRequestStatus.PENDING_FUNDS,
      } });
      await notifyProcurementRequest(tx, request);
      return { request, funding, preview };
    };
    const { request, funding, preview } = transaction ? await execute(transaction) : await this.database.client.$transaction(execute);

    return {
      ...preview,
      funding: { ...preview.funding, canConfirm: funding.canConfirm, stored: {
        required: funding.storedRequired.toFixed(2), paid: funding.storedPaid.toFixed(2), reserved: funding.storedReserved.toFixed(2), available: funding.available.toFixed(2), shortfall: funding.storedShortfall.toFixed(2),
      }, ...(funding.creditRequired.isZero() ? {} : { credit: { required: funding.creditRequired.toFixed(2), available: funding.creditAvailable.toFixed(2), shortfall: funding.creditShortfall.toFixed(2) } }) },
      id: request.id,
      requestNo: request.requestNo,
      status: request.status,
      paymentStatus: request.paymentStatus,
      version: request.version,
      submittedAt: request.submittedAt.toISOString(),
    };
  }

  async replaceItems(
    id: string,
    expectedVersion: number,
    items: ReplacePurchaseRequestItemInput[],
    transaction?: Prisma.TransactionClient,
  ): Promise<PurchaseRequestDetailView> {
    const { request, pricedItems, salesGoodsAmount, supplyGoodsAmount, funding } = await this.prepareReplacement(id, expectedVersion, items);
    return this.saveReplacement(request, expectedVersion, pricedItems, salesGoodsAmount, supplyGoodsAmount, funding, transaction);
  }

  async previewReplacement(id: string, expectedVersion: number, items: ReplacePurchaseRequestItemInput[]) {
    const { request, pricedItems, salesGoodsAmount, supplyGoodsAmount, funding, fundingDetail, settlementGroups } = await this.prepareReplacement(id, expectedVersion, items);
    const supplierPlans = planSupplierConfirmation(settlementGroups, fundingDetail.stored.available, fundingDetail.credit.available);
    return { requestId: request.id, templateId: request.templateId, version: request.version, items: pricedItems,
      totals: { salesGoodsAmount: salesGoodsAmount.toFixed(2), supplyGoodsAmount: supplyGoodsAmount.toFixed(2) },
      funding: { canConfirm: funding.canConfirm, canGenerateSome: supplierPlans.some(plan => plan.canGenerate), ...fundingDetail }, settlementGroups, supplierPlans };
  }

  async replaceStoreItems(id: string, expectedVersion: number, input: PurchaseRequestPreviewInput, transaction: Prisma.TransactionClient) {
    await lockPricePublication(transaction);
    await lockCatalog(transaction, true);
    const request = await transaction.purchaseRequest.findUniqueOrThrow({ where: { id } });
    if (request.procurementConfirmedAt || (!request.returnedToStore && !['PENDING_PROCUREMENT', 'PENDING_FUNDS'].includes(request.status))) {
      throw new ConflictException({ code: 'PURCHASE_REQUEST_ITEMS_NOT_EDITABLE', message: '采购已确认，门店不能再修改该下货单' });
    }
    const preview = await this.previewService.preview(input, transaction);
    await assertProductsOnSale(transaction, preview.items.map(item => item.productId));
    if (preview.templateId !== request.templateId) throw new ConflictException({ code: 'STORE_TEMPLATE_CHANGED', message: '门店订货模板已变更，请联系采购处理原下货单' });
    const prepared = await this.prepareReplacement(id, expectedVersion, preview.items.map(item => ({
      productId: item.productId, supplierId: item.supplierId, quantity: item.quantity,
    })), true);
    return this.saveReplacement(prepared.request, expectedVersion, prepared.pricedItems, prepared.salesGoodsAmount, prepared.supplyGoodsAmount, prepared.funding, transaction);
  }

  private async prepareReplacement(id: string, expectedVersion: number, items: ReplacePurchaseRequestItemInput[], storeEdit = false) {
    const request = await this.database.client.purchaseRequest.findUnique({
      where: { id },
      include: { supplierOrders: { where: { withdrawnAt: null } }, items: { select: { productId: true, quantity: true, unitSnapshot: true } } },
    });
    if (!request) {
      throw new NotFoundException({
        code: 'PURCHASE_REQUEST_NOT_FOUND',
        message: 'Purchase request was not found',
      });
    }

    if (request.version !== expectedVersion) {
      throw new ConflictException({
        code: 'VERSION_CONFLICT',
        message: 'Purchase request version has changed',
        details: { expectedVersion, currentVersion: request.version },
      });
    }

    if ((!['PENDING_PROCUREMENT', 'PENDING_FUNDS', 'PENDING_FINANCE'].includes(request.status) && !(storeEdit && request.returnedToStore)) || request.supplierOrders.length > 0) {
      throw new ConflictException({
        code: 'PURCHASE_REQUEST_ITEMS_NOT_EDITABLE',
        message: 'Purchase request items cannot be edited in its current status',
        details: { status: request.status },
      });
    }

    const duplicateProductId = findDuplicate(items.map((item) => item.productId));
    if (duplicateProductId) {
      throw new ConflictException({
        code: 'DUPLICATE_PURCHASE_REQUEST_PRODUCT',
        message: 'Purchase request items cannot contain duplicate products',
        details: { productId: duplicateProductId },
      });
    }

    const templateItems = await this.database.client.templateItem.findMany({
      where: {
        templateId: request.templateId,
        isEnabled: true,
        product: { isActive: true },
      },
      include: { suppliers: { where: { supplier: { status: 'ACTIVE', isArchived: false } } } },
    });
    const enabledLinks = await this.database.client.supplierProduct.findMany({
      where: { supplyEnabled: true, productId: { in: templateItems.map(item => item.productId) }, supplierId: { in: templateItems.flatMap(item => item.suppliers.map(link => link.supplierId)) } },
      select: { productId: true, supplierId: true },
    });
    const enabledSupplierProducts = new Set(enabledLinks.map(link => `${link.productId}:${link.supplierId}`));
    const allowedSuppliersByProduct = new Map(
      templateItems.map((item) => [item.productId, new Set(item.suppliers.filter(supplier => enabledSupplierProducts.has(`${item.productId}:${supplier.supplierId}`)).map((supplier) => supplier.supplierId))]),
    );

    const pricedItems = await Promise.all(
      items.map(async (item) => {
        const allowedSuppliers = allowedSuppliersByProduct.get(item.productId);
        if (!allowedSuppliers) {
          throw new ConflictException({
            code: 'PRODUCT_NOT_IN_TEMPLATE',
            message: 'Product is not available in the purchase request template',
            details: { productId: item.productId },
          });
        }
        if (!allowedSuppliers.has(item.supplierId)) {
          throw new ConflictException({
            code: 'SUPPLIER_NOT_ALLOWED_FOR_PRODUCT',
            message: 'Supplier is not allowed for this template product',
            details: { productId: item.productId, supplierId: item.supplierId },
          });
        }

        const units = await this.database.client.$transaction(async tx => {
          await lockCatalog(tx, true);
          return readTransactionUnits(tx, item.productId, item.quantity, item.unitId, item.expectedProductVersion, request.templateId);
        });
        const quantity = new Decimal(units.quantity);
        if (quantity.lte(0)) {
          throw new ConflictException({
            code: 'INVALID_ITEM_QUANTITY',
            message: 'Purchase request item quantity must be greater than zero',
            details: { productId: item.productId },
          });
        }

        const originalItem = request.items.find(original => original.productId === item.productId);
        const originalSnapshot = readUnitSnapshot(originalItem?.unitSnapshot);
        const originalRequestedQuantity = new Decimal(originalSnapshot?.originalRequestedQuantity ?? originalItem?.quantity ?? quantity);

        const price = await this.pricingService.getEffectivePrice(item.productId, item.supplierId, new Date(), request.templateId);
        if ((item.expectedPriceVersionId !== undefined && item.expectedPriceVersionId !== price.versionId)
          || (item.expectedSupplyPriceVersionId !== undefined && item.expectedSupplyPriceVersionId !== price.supplyVersionId)) {
          throw new ConflictException({ code: 'VERSION_CONFLICT', message: 'Approved price changed; preview again' });
        }
        return {
          unitSnapshot: originalItem && !storeEdit ? {
            ...units.unitSnapshot,
            originalRequestedQuantity: originalRequestedQuantity.toString(),
            originalInputQuantity: originalSnapshot?.originalInputQuantity ?? originalSnapshot?.inputQuantity,
          } : units.unitSnapshot,
          productId: item.productId,
          supplierId: item.supplierId,
          priceVersionId: price.versionId,
          supplyPriceVersionId: price.supplyVersionId,
          quantity: quantity.toString(),
          salesUnitPrice: new Decimal(price.salesPrice).toString(),
          supplyUnitPrice: new Decimal(price.supplyPrice).toString(),
          salesLineAmount: lineAmount(quantity, price.salesPrice).toFixed(2),
          supplyLineAmount: lineAmount(quantity, price.supplyPrice).toFixed(2),
        };
      }),
    );

    const salesGoodsAmount = pricedItems.reduce((sum, item) => sum.plus(item.salesLineAmount), toMoney(0));
    const supplyGoodsAmount = pricedItems.reduce((sum, item) => sum.plus(item.supplyLineAmount), toMoney(0));
    const [account, allocations, terms] = await Promise.all([
      this.database.client.storeAccount.findUnique({ where: { storeId: request.storeId } }),
      this.database.client.fundingAllocation.findMany({ where: { requestId: request.id, active: true } }),
      resolveSettlementTerms(this.database.client, request.templateId, [...new Set(pricedItems.map(item => item.supplierId))], request.storeId),
    ]);
    const storedRequired = pricedItems.filter(item => terms.get(item.supplierId)?.mode === 'STORED_VALUE')
      .reduce((sum, item) => sum.plus(item.salesLineAmount), toMoney(0));
    const creditTargets = new Map<string, Decimal>();
    for (const item of pricedItems.filter(row => terms.get(row.supplierId)?.mode === 'CREDIT')) {
      creditTargets.set(item.supplierId, (creditTargets.get(item.supplierId) ?? toMoney(0)).plus(item.salesLineAmount));
    }
    const priorStored = allocations.filter(item => item.method === 'STORED_VALUE').reduce((sum, item) => sum.plus(item.netPaid), toMoney(0));
    const priorReserved = allocations.reduce((sum, item) => sum.plus(item.reservedAmount), toMoney(0));
    const priorCredit = allocations.reduce((sum, item) => sum.plus(item.creditOutstanding), toMoney(0));
    const storedAvailable = toMoney(account?.balance ?? 0).minus(account?.reservedBalance ?? 0).plus(priorStored).plus(priorReserved);
    const creditRequired = [...creditTargets].reduce((sum, [supplierId, target]) => {
      const paid = allocations.filter(item => item.method === 'CREDIT' && item.supplierId === supplierId).reduce((total, item) => total.plus(item.netPaid), toMoney(0));
      return sum.plus(Decimal.max(0, target.minus(paid)));
    }, toMoney(0));
    const creditAvailable = toMoney(account?.creditLimit ?? 0).minus(account?.creditUsed ?? 0).plus(priorCredit);
    const storedFunding = evaluateStoredValueFunding(storedAvailable, storedRequired);
    const creditShortfall = Decimal.max(0, creditRequired.minus(creditAvailable));
    const funding = { ...storedFunding, canConfirm: storedFunding.canConfirm && creditShortfall.isZero(),
      shortfallAmount: storedFunding.shortfallAmount.plus(creditShortfall) };
    const funds = (required: Decimal, available: Decimal) => ({ required: required.toFixed(2), available: available.toFixed(2), shortfall: Decimal.max(0, required.minus(available)).toFixed(2) });
    const settlementGroups = [...new Set(pricedItems.map(item => item.supplierId))].map(supplierId => ({
      supplierId, mode: terms.get(supplierId)!.mode,
      amount: pricedItems.filter(item => item.supplierId === supplierId).reduce((sum, item) => sum.plus(item.salesLineAmount), toMoney(0)).toFixed(2),
    }));
    return { request, pricedItems, salesGoodsAmount, supplyGoodsAmount, funding, settlementGroups,
      fundingDetail: { stored: funds(storedRequired, storedAvailable), credit: funds(creditRequired, creditAvailable) } };
  }

  private async saveReplacement(request: PurchaseRequest, expectedVersion: number,
    pricedItems: Awaited<ReturnType<PurchaseRequestsService['prepareReplacement']>>['pricedItems'],
    salesGoodsAmount: Decimal, supplyGoodsAmount: Decimal, funding: ReturnType<typeof evaluateStoredValueFunding>, transaction?: Prisma.TransactionClient) {
    const execute = async (tx: Prisma.TransactionClient) => {
      await lockPricePublication(tx);
      await lockCatalog(tx, true);
      for (const item of pricedItems) await requireTransactionUnitsUnchanged(tx, item.productId, item.unitSnapshot);
      for (const item of pricedItems) {
        const allowed = await tx.templateItem.findFirst({ where: { templateId: request.templateId, productId: item.productId, isEnabled: true,
          product: { isActive: true }, suppliers: { some: { supplierId: item.supplierId, supplier: { status: 'ACTIVE', isArchived: false } } } } });
        const enabled = await tx.supplierProduct.findUnique({ where: { supplierId_productId: { supplierId: item.supplierId, productId: item.productId } }, select: { supplyEnabled: true } });
        if (!allowed || !enabled?.supplyEnabled) throw new ConflictException({ code: 'SUPPLIER_NOT_ALLOWED_FOR_PRODUCT', message: 'Supplier eligibility changed; preview again' });
        const price = await effectivePriceVersion(tx, item.productId, item.supplierId, new Date(), request.templateId);
        if (price?.id !== item.priceVersionId || price?.supplyVersionId !== item.supplyPriceVersionId) throw new ConflictException({ code: 'VERSION_CONFLICT', message: 'Effective price changed; preview again' });
      }
      await lockFundingRequest(tx, request.storeId, request.id);
      await requireRequestVersion(tx, request.id, expectedVersion);
      await tx.requestItem.deleteMany({ where: { requestId: request.id } });
      await tx.requestItem.createMany({
        data: pricedItems.map((item) => ({
          requestId: request.id,
          unitSnapshot: item.unitSnapshot,
          productId: item.productId,
          supplierId: item.supplierId,
          priceVersionId: item.priceVersionId,
          supplyPriceVersionId: item.supplyPriceVersionId,
          quantity: item.quantity,
          salesUnitPrice: item.salesUnitPrice,
          supplyUnitPrice: item.supplyUnitPrice,
          salesLineAmount: item.salesLineAmount,
          supplyLineAmount: item.supplyLineAmount,
        })),
      });

      await tx.purchaseRequest.update({
        where: { id: request.id },
        data: {
          status: funding.canConfirm ? PurchaseRequestStatus.PENDING_PROCUREMENT : PurchaseRequestStatus.PENDING_FUNDS,
          returnedToStore: false,
          rejectedAt: null,
          rejectedReason: null,
          paymentStatus: funding.canConfirm ? PaymentStatus.PAID : PaymentStatus.UNPAID,
          salesGoodsAmount: salesGoodsAmount.toFixed(2),
          supplyGoodsAmount: supplyGoodsAmount.toFixed(2),
          paidAmount: funding.paidAmount.toFixed(2),
          shortfallAmount: funding.shortfallAmount.toFixed(2),
          version: { increment: 1 },
        },
      });
      const actualFunding = await synchronizeRequestFunding(tx, request.id, { deferCreditShortfall: true });
      await tx.purchaseRequest.update({ where: { id: request.id }, data: { status: actualFunding.canConfirm ? PurchaseRequestStatus.PENDING_PROCUREMENT : PurchaseRequestStatus.PENDING_FUNDS } });

      await notifyProcurementRequest(tx, await tx.purchaseRequest.findUniqueOrThrow({ where: { id: request.id } }));
      return this.get(request.id, undefined, tx);
    };
    const updated = transaction ? await execute(transaction) : await this.database.client.$transaction(execute);

    return updated;
  }

  async reassignPreview(id: string, expectedVersion: number, itemIds: string[], supplierId: string): Promise<ReassignPurchaseRequestPreview> {
    const request = await this.loadEditableRequest(id, expectedVersion);
    const previewItems = await this.previewReassignment(request, itemIds, supplierId);
    return { requestId: request.id, supplierId, items: previewItems };
  }

  async assign(id: string, expectedVersion: number, itemIds: string[], supplierId: string,
    expectedPrices?: Array<{ requestItemId: string; priceVersionId: string; supplyPriceVersionId: string }>, transaction?: Prisma.TransactionClient): Promise<PurchaseRequestDetailView> {
    const request = await this.loadEditableRequest(id, expectedVersion);
    const previewItems = await this.previewReassignment(request, itemIds, supplierId);
    for (const expected of expectedPrices ?? []) {
      const price = previewItems.find(item => item.requestItemId === expected.requestItemId);
      if (price?.priceVersionId !== expected.priceVersionId || price?.supplyPriceVersionId !== expected.supplyPriceVersionId) {
        throw new ConflictException({ code: 'VERSION_CONFLICT', message: 'Approved assignment price changed; preview again' });
      }
    }
    const ineligible = previewItems.filter((item) => !item.eligible);
    if (ineligible.length > 0) {
      throw new ConflictException({
        code: 'REASSIGNMENT_NOT_ELIGIBLE',
        message: 'All purchase request items must be eligible before assignment',
        details: { items: ineligible },
      });
    }

    const updatedItems = request.items.map((item) => {
      const preview = previewItems.find((candidate) => candidate.requestItemId === item.id);
      if (!preview) {
        return item;
      }
      return {
        ...item,
        supplierId,
        priceVersionId: preview.priceVersionId,
        supplyPriceVersionId: preview.supplyPriceVersionId,
        salesUnitPrice: new Decimal(preview.salesUnitPrice!),
        supplyUnitPrice: new Decimal(preview.supplyUnitPrice!),
        salesLineAmount: new Decimal(preview.salesLineAmount!),
        supplyLineAmount: new Decimal(preview.supplyLineAmount!),
      };
    });
    const salesGoodsAmount = updatedItems.reduce((sum, item) => sum.plus(item.salesLineAmount), toMoney(0));
    const supplyGoodsAmount = updatedItems.reduce((sum, item) => sum.plus(item.supplyLineAmount), toMoney(0));
    const account = await this.database.client.storeAccount.findUnique({ where: { storeId: request.storeId } });
    const funding = evaluateStoredValueFunding(toMoney(account?.balance ?? 0), salesGoodsAmount);

    const execute = async (tx: Prisma.TransactionClient) => {
      await lockPricePublication(tx);
      await lockCatalog(tx, true);
      for (const preview of previewItems) {
        const allowed = await tx.templateItem.findFirst({ where: { templateId: request.templateId, productId: preview.productId!, isEnabled: true,
          product: { isActive: true }, suppliers: { some: { supplierId, supplier: { status: 'ACTIVE', isArchived: false } } } } });
        const enabled = await tx.supplierProduct.findUnique({ where: { supplierId_productId: { supplierId, productId: preview.productId! } }, select: { supplyEnabled: true } });
        if (!allowed || !enabled?.supplyEnabled) throw new ConflictException({ code: 'REASSIGNMENT_NOT_ELIGIBLE', message: 'Supplier eligibility changed; preview again' });
        const price = await effectivePriceVersion(tx, preview.productId!, supplierId, new Date(), request.templateId);
        if (price?.id !== preview.priceVersionId || price?.supplyVersionId !== preview.supplyPriceVersionId) throw new ConflictException({ code: 'VERSION_CONFLICT', message: 'Effective price changed; preview again' });
      }
      await lockFundingRequest(tx, request.storeId, request.id);
      await requireRequestVersion(tx, request.id, expectedVersion);
      for (const preview of previewItems) {
        await tx.requestItem.update({
          where: { id: preview.requestItemId },
          data: {
            supplierId,
            settlementModeSnapshot: null,
            settlementCycleSnapshot: null,
            priceVersionId: preview.priceVersionId,
            supplyPriceVersionId: preview.supplyPriceVersionId,
            salesUnitPrice: preview.salesUnitPrice!,
            supplyUnitPrice: preview.supplyUnitPrice!,
            salesLineAmount: preview.salesLineAmount!,
            supplyLineAmount: preview.supplyLineAmount!,
          },
        });
      }

      await tx.purchaseRequest.update({
        where: { id: request.id },
        data: {
          status: funding.canConfirm ? PurchaseRequestStatus.PENDING_PROCUREMENT : PurchaseRequestStatus.PENDING_FUNDS,
          paymentStatus: funding.canConfirm ? PaymentStatus.PAID : PaymentStatus.UNPAID,
          salesGoodsAmount: salesGoodsAmount.toFixed(2),
          supplyGoodsAmount: supplyGoodsAmount.toFixed(2),
          paidAmount: funding.paidAmount.toFixed(2),
          shortfallAmount: funding.shortfallAmount.toFixed(2),
          version: { increment: 1 },
        },
      });

      const actualFunding = await synchronizeRequestFunding(tx, request.id, { deferCreditShortfall: true });
      await tx.purchaseRequest.update({ where: { id: request.id }, data: { status: actualFunding.canConfirm ? PurchaseRequestStatus.PENDING_PROCUREMENT : PurchaseRequestStatus.PENDING_FUNDS } });

      return this.get(request.id, undefined, tx);
    };
    const updated = transaction ? await execute(transaction) : await this.database.client.$transaction(execute);

    return updated;
  }

  async reallocate(
    id: string,
    expectedVersion: number,
    rejectedOrderId: string,
    assignments: ReallocatePurchaseRequestAssignmentInput[],
    transaction?: Prisma.TransactionClient,
  ): Promise<PurchaseRequestDetailView> {
    const request = await this.database.client.purchaseRequest.findUnique({
      where: { id },
      include: {
        items: { orderBy: { createdAt: 'asc' } },
        supplierOrders: { where: { withdrawnAt: null }, include: { items: true } },
      },
    });
    if (!request) {
      throw new NotFoundException({
        code: 'PURCHASE_REQUEST_NOT_FOUND',
        message: 'Purchase request was not found',
      });
    }

    if (request.version !== expectedVersion) {
      throw new ConflictException({
        code: 'VERSION_CONFLICT',
        message: 'Purchase request version has changed',
        details: { expectedVersion, currentVersion: request.version },
      });
    }

    if (request.status !== PurchaseRequestStatus.PARTIAL_PUSHED) {
      throw new ConflictException({
        code: 'PURCHASE_REQUEST_NOT_REALLOCATABLE',
        message: 'Purchase request cannot be reallocated in its current status',
        details: { status: request.status },
      });
    }

    const rejectedOrder = request.supplierOrders.find((order) => order.id === rejectedOrderId);
    if (!rejectedOrder || rejectedOrder.status !== SupplierOrderStatus.REJECTED) {
      throw new ConflictException({
        code: 'REJECTED_SUPPLIER_ORDER_NOT_FOUND',
        message: 'Rejected supplier order does not belong to this purchase request',
        details: { rejectedOrderId },
      });
    }

    const requestItemsById = new Map(request.items.map((item) => [item.id, item]));
    const rejectedProductIds = new Set(rejectedOrder.items.map((item) => item.productId));
    const rejectedRequestItemIds = new Set(request.items.filter((item) => rejectedProductIds.has(item.productId)).map((item) => item.id));
    const assignmentIds = new Set(assignments.map((assignment) => assignment.requestItemId));

    if (assignmentIds.size !== assignments.length || assignmentIds.size !== rejectedRequestItemIds.size) {
      throw new ConflictException({
        code: 'INVALID_REALLOCATION_ASSIGNMENTS',
        message: 'Assignments must cover each rejected request item exactly once',
      });
    }
    for (const requestItemId of rejectedRequestItemIds) {
      if (!assignmentIds.has(requestItemId)) {
        throw new ConflictException({
          code: 'INVALID_REALLOCATION_ASSIGNMENTS',
          message: 'Assignments must cover each rejected request item exactly once',
          details: { requestItemId },
        });
      }
    }

    const templateItems = await this.database.client.templateItem.findMany({
      where: {
        templateId: request.templateId,
        isEnabled: true,
        product: { isActive: true },
      },
      include: { suppliers: { where: { supplier: { status: 'ACTIVE', isArchived: false } } } },
    });
    const enabledLinks = await this.database.client.supplierProduct.findMany({
      where: { supplyEnabled: true, productId: { in: templateItems.map(item => item.productId) }, supplierId: { in: templateItems.flatMap(item => item.suppliers.map(link => link.supplierId)) } },
      select: { productId: true, supplierId: true },
    });
    const enabledSupplierProducts = new Set(enabledLinks.map(link => `${link.productId}:${link.supplierId}`));
    const allowedSuppliersByProduct = new Map(
      templateItems.map((item) => [item.productId, new Set(item.suppliers.filter(supplier => enabledSupplierProducts.has(`${item.productId}:${supplier.supplierId}`)).map((supplier) => supplier.supplierId))]),
    );

    const pricedAssignments = await Promise.all(
      assignments.map(async (assignment) => {
        const item = requestItemsById.get(assignment.requestItemId);
        if (!item || !rejectedRequestItemIds.has(item.id)) {
          throw new ConflictException({
            code: 'REALLOCATION_ITEM_NOT_REJECTED',
            message: 'Assignment item is not part of the rejected supplier order',
            details: { requestItemId: assignment.requestItemId },
          });
        }

        if (assignment.cancel) {
          return { assignment, item, price: null };
        }

        if (!assignment.supplierId) {
          throw new ConflictException({
            code: 'REALLOCATION_SUPPLIER_REQUIRED',
            message: 'supplierId is required unless cancel is true',
            details: { requestItemId: item.id },
          });
        }

        const allowedSuppliers = allowedSuppliersByProduct.get(item.productId);
        if (!allowedSuppliers?.has(assignment.supplierId)) {
          throw new ConflictException({
            code: 'SUPPLIER_NOT_ALLOWED_FOR_PRODUCT',
            message: 'Supplier is not allowed for this template product',
            details: { productId: item.productId, supplierId: assignment.supplierId },
          });
        }

        const targetOrder = request.supplierOrders.find((order) => order.supplierId === assignment.supplierId && order.status !== SupplierOrderStatus.REJECTED);
        if (targetOrder?.firstShippedAt) {
          throw new ConflictException({
            code: 'TARGET_SUPPLIER_ALREADY_SHIPPED',
            message: 'Target supplier order has already shipped',
            details: { supplierId: assignment.supplierId },
          });
        }

        const price = await this.pricingService.getEffectivePrice(item.productId, assignment.supplierId, new Date(), request.templateId);
        return { assignment, item, price };
      }),
    );

    const replacementItems = request.items
      .filter((item) => !pricedAssignments.some((priced) => priced.item.id === item.id && priced.assignment.cancel))
      .map((item) => {
        const priced = pricedAssignments.find((candidate) => candidate.item.id === item.id && !candidate.assignment.cancel);
        if (!priced?.price || !priced.assignment.supplierId) {
          return item;
        }
        return {
          ...item,
          supplierId: priced.assignment.supplierId,
          priceVersionId: priced.price.versionId,
          supplyPriceVersionId: priced.price.supplyVersionId,
          salesUnitPrice: new Decimal(priced.price.salesPrice),
          supplyUnitPrice: new Decimal(priced.price.supplyPrice),
          salesLineAmount: lineAmount(item.quantity, priced.price.salesPrice),
          supplyLineAmount: lineAmount(item.quantity, priced.price.supplyPrice),
        };
      });
    const salesGoodsAmount = replacementItems.reduce((sum, item) => sum.plus(item.salesLineAmount), toMoney(0));
    const supplyGoodsAmount = replacementItems.reduce((sum, item) => sum.plus(item.supplyLineAmount), toMoney(0));
    const account = await this.database.client.storeAccount.findUnique({ where: { storeId: request.storeId } });
    const funding = evaluateStoredValueFunding(toMoney(account?.balance ?? 0), salesGoodsAmount);
    const reassignmentSupplierIds = [...new Set(pricedAssignments.filter((item) => !item.assignment.cancel).map((item) => item.assignment.supplierId!))];
    const waitingSuppliers = new Set(request.items.filter(item => !request.supplierOrders.some(order => order.supplierId === item.supplierId)).map(item => item.supplierId));
    if (reassignmentSupplierIds.some(supplierId => waitingSuppliers.has(supplierId))) throw new ConflictException({ code: 'TARGET_SUPPLIER_PENDING_CONFIRMATION', message: '目标供应商还有待生成商品，请先补足资金并生成其订单后再改派' });
    const reassignmentSuppliers = await this.database.client.supplier.findMany({ where: { id: { in: reassignmentSupplierIds } } });
    const reassignmentSuppliersById = new Map(reassignmentSuppliers.map((supplier) => [supplier.id, supplier]));

    const execute = async (tx: Prisma.TransactionClient) => {
      await lockPricePublication(tx);
      await lockCatalog(tx, true);
      for (const priced of pricedAssignments) {
        if (!priced.price || !priced.assignment.supplierId) continue;
        const price = await effectivePriceVersion(tx, priced.item.productId, priced.assignment.supplierId, new Date(), request.templateId);
        if (price?.id !== priced.price.versionId || price?.supplyVersionId !== priced.price.supplyVersionId) throw new ConflictException({ code: 'VERSION_CONFLICT', message: 'Effective price changed; preview again' });
      }
      await lockFundingRequest(tx, request.storeId, request.id);
      await requireRequestVersion(tx, request.id, expectedVersion);
      for (const priced of pricedAssignments) {
        if (!priced.assignment.cancel && priced.assignment.supplierId) {
          await tx.$queryRaw`SELECT "id" FROM "Supplier" WHERE "id" = ${priced.assignment.supplierId}::uuid FOR SHARE`;
          const allowed = await tx.templateItem.findFirst({ where: { templateId: request.templateId, productId: priced.item.productId, isEnabled: true,
            product: { isActive: true }, suppliers: { some: { supplierId: priced.assignment.supplierId, supplier: { status: 'ACTIVE', isArchived: false } } } } });
          const enabled = await tx.supplierProduct.findUnique({ where: { supplierId_productId: { supplierId: priced.assignment.supplierId, productId: priced.item.productId } }, select: { supplyEnabled: true } });
          if (!allowed || !enabled?.supplyEnabled) throw new ConflictException({ code: 'SUPPLIER_NOT_ALLOWED_FOR_PRODUCT', message: 'Supplier eligibility changed; reload the rejected order' });
          const target = await tx.supplierOrder.findFirst({ where: { requestId: request.id, supplierId: priced.assignment.supplierId,
            status: { not: SupplierOrderStatus.REJECTED }, firstShippedAt: { not: null } } });
          if (target) throw new ConflictException({ code: 'TARGET_SUPPLIER_ALREADY_SHIPPED', message: 'Target supplier order has already shipped' });
        }
        if (priced.assignment.cancel) {
          await tx.requestItem.delete({ where: { id: priced.item.id } });
          continue;
        }

        await tx.requestItem.update({
          where: { id: priced.item.id },
          data: {
            supplierId: priced.assignment.supplierId!,
            settlementModeSnapshot: null,
            settlementCycleSnapshot: null,
            priceVersionId: priced.price!.versionId,
            supplyPriceVersionId: priced.price!.supplyVersionId,
            salesUnitPrice: priced.price!.salesPrice,
            supplyUnitPrice: priced.price!.supplyPrice,
            salesLineAmount: lineAmount(priced.item.quantity, priced.price!.salesPrice).toFixed(2),
            supplyLineAmount: lineAmount(priced.item.quantity, priced.price!.supplyPrice).toFixed(2),
          },
        });

        let targetOrder = request.supplierOrders.find(
          (order) => order.supplierId === priced.assignment.supplierId && order.status !== SupplierOrderStatus.REJECTED,
        );
        const lineSalesAmount = lineAmount(priced.item.quantity, priced.price!.salesPrice).toFixed(2);
        const lineSupplyAmount = lineAmount(priced.item.quantity, priced.price!.supplyPrice).toFixed(2);
        if (!targetOrder) {
          targetOrder = await tx.supplierOrder.create({
            data: {
              supplierOrderNo: makeSupplierOrderNo(),
              receiptReviewState: request.reviewRequired ? 'REQUIRED' : null,
              requestId: request.id,
              storeId: request.storeId,
              destinationSnapshot: storeDestination(await tx.store.findUniqueOrThrow({where:{id:request.storeId}})),
              supplierId: priced.assignment.supplierId!,
              nonDefaultSupplier: await usesNonDefaultSupplier(tx, request.templateId, priced.assignment.supplierId!, [priced.item.productId]),
              prepaymentRuleSnapshot: prepaymentRuleSnapshot(reassignmentSuppliersById.get(priced.assignment.supplierId!)!.defaultSettlementMode, (await resolveSettlementTerms(tx, request.templateId, [priced.assignment.supplierId!], request.storeId)).get(priced.assignment.supplierId!)!.cycle, process.env.PURCHASE_PREPAYMENT_ENABLED === 'true'),
              requiresFreightSnapshot: reassignmentSuppliersById.get(priced.assignment.supplierId!)!.requiresFreight,
              settlementMode: reassignmentSuppliersById.get(priced.assignment.supplierId!)!.defaultSettlementMode,
              settlementCycleSnapshot: (await resolveSettlementTerms(tx, request.templateId, [priced.assignment.supplierId!], request.storeId)).get(priced.assignment.supplierId!)!.cycle,
              status: SupplierOrderStatus.PUSHED,
              fulfillmentStatus: FulfillmentStatus.PENDING,
              pushedAt: new Date(),
              salesGoodsAmount: lineSalesAmount,
              supplyGoodsAmount: lineSupplyAmount,
            },
            include: { items: true },
          });
          request.supplierOrders.push(targetOrder);
        } else {
          if (targetOrder.prepaymentRuleSnapshot && targetOrder.supplierConfirmedAt) throw new ConflictException('现结订单已由供应商确认，不能追加改派商品');
          await tx.supplierOrder.update({
            where: { id: targetOrder.id },
            data: {
              salesGoodsAmount: { increment: lineSalesAmount },
              ...(await usesNonDefaultSupplier(tx, request.templateId, priced.assignment.supplierId!, [priced.item.productId]) ? { nonDefaultSupplier: true } : {}),
              supplyGoodsAmount: { increment: lineSupplyAmount },
              version: { increment: 1 },
            },
          });
        }

        await tx.orderItem.create({
          data: {
            supplierOrderId: targetOrder.id,
            ...(priced.item.unitSnapshot ? { unitSnapshot: priced.item.unitSnapshot as never } : {}),
            salesPriceVersionId: priced.price!.versionId, supplyPriceVersionId: priced.price!.supplyVersionId,
            productId: priced.item.productId,
            quantity: priced.item.quantity,
            salesUnitPrice: priced.price!.salesPrice,
            supplyUnitPrice: priced.price!.supplyPrice,
            salesLineAmount: lineSalesAmount,
            supplyLineAmount: lineSupplyAmount,
          },
        });
      }

      await tx.purchaseRequest.update({
        where: { id: request.id },
        data: {
          status: replacementItems.length === 0 ? PurchaseRequestStatus.CANCELED
            : funding.canConfirm ? PurchaseRequestStatus.CONFIRMED : PurchaseRequestStatus.PENDING_FUNDS,
          paymentStatus: funding.canConfirm ? PaymentStatus.PAID : PaymentStatus.UNPAID,
          salesGoodsAmount: salesGoodsAmount.toFixed(2),
          supplyGoodsAmount: supplyGoodsAmount.toFixed(2),
          paidAmount: funding.paidAmount.toFixed(2),
          shortfallAmount: funding.shortfallAmount.toFixed(2),
          version: { increment: 1 },
        },
      });

      const actualFunding = await synchronizeRequestFunding(tx, request.id);
      const generatedOrders = await tx.supplierOrder.findMany({ where: { requestId: request.id, withdrawnAt: null }, select: { supplierId: true } });
      const hasPendingSuppliers = replacementItems.some(item => !generatedOrders.some(order => order.supplierId === item.supplierId));
      await tx.purchaseRequest.update({ where: { id: request.id }, data: { status: replacementItems.length === 0 ? PurchaseRequestStatus.CANCELED
        : hasPendingSuppliers ? PurchaseRequestStatus.PARTIAL_PUSHED : actualFunding.canConfirm ? PurchaseRequestStatus.CONFIRMED : PurchaseRequestStatus.PENDING_FUNDS } });

      return this.get(request.id, undefined, tx);
    };
    const updated = transaction ? await execute(transaction) : await this.database.client.$transaction(execute);

    return updated;
  }

  private async loadEditableRequest(id: string, expectedVersion: number): Promise<PurchaseRequest & { items: RequestItem[]; supplierOrders: SupplierOrder[] }> {
    const request = await this.database.client.purchaseRequest.findUnique({
      where: { id },
      include: {
        items: { orderBy: { createdAt: 'asc' } },
        supplierOrders: { where: { withdrawnAt: null } },
      },
    });
    if (!request) {
      throw new NotFoundException({
        code: 'PURCHASE_REQUEST_NOT_FOUND',
        message: 'Purchase request was not found',
      });
    }

    if (request.version !== expectedVersion) {
      throw new ConflictException({
        code: 'VERSION_CONFLICT',
        message: 'Purchase request version has changed',
        details: { expectedVersion, currentVersion: request.version },
      });
    }

    if ((request.status !== PurchaseRequestStatus.PENDING_PROCUREMENT && request.status !== PurchaseRequestStatus.PENDING_FUNDS && request.status !== PurchaseRequestStatus.PENDING_FINANCE) || request.supplierOrders.length > 0) {
      throw new ConflictException({
        code: 'PURCHASE_REQUEST_ITEMS_NOT_EDITABLE',
        message: 'Purchase request items cannot be edited in its current status',
        details: { status: request.status },
      });
    }

    return request;
  }

  private async previewReassignment(
    request: PurchaseRequest & { items: RequestItem[] },
    itemIds: string[],
    supplierId: string,
  ): Promise<ReassignPurchaseRequestPreviewItem[]> {
    const itemsById = new Map(request.items.map((item) => [item.id, item]));
    const target = await this.database.client.supplier.findUnique({ where: { id: supplierId }, select: { status: true, isArchived: true } });
    if (!target || target.status !== 'ACTIVE' || target.isArchived) {
      return itemIds.map(itemId => { const item = itemsById.get(itemId); return toIneligibleReassignment(itemId, item?.productId ?? null, item?.supplierId ?? null, supplierId, 'SUPPLIER_NOT_ACTIVE'); });
    }
    const templateItems = await this.database.client.templateItem.findMany({
      where: {
        templateId: request.templateId,
        isEnabled: true,
        product: { isActive: true },
      },
      include: { suppliers: true },
    });
    const enabledLinks = await this.database.client.supplierProduct.findMany({
      where: { supplyEnabled: true, productId: { in: templateItems.map(item => item.productId) }, supplierId: { in: templateItems.flatMap(item => item.suppliers.map(link => link.supplierId)) } },
      select: { productId: true, supplierId: true },
    });
    const enabledSupplierProducts = new Set(enabledLinks.map(link => `${link.productId}:${link.supplierId}`));
    const allowedSuppliersByProduct = new Map(
      templateItems.map((item) => [item.productId, new Set(item.suppliers.filter(supplier => enabledSupplierProducts.has(`${item.productId}:${supplier.supplierId}`)).map((supplier) => supplier.supplierId))]),
    );

    return Promise.all(
      itemIds.map(async (itemId) => {
        const item = itemsById.get(itemId);
        if (!item) {
          return toIneligibleReassignment(itemId, null, null, supplierId, 'ITEM_NOT_FOUND');
        }

        const allowedSuppliers = allowedSuppliersByProduct.get(item.productId);
        if (!allowedSuppliers?.has(supplierId)) {
          return toIneligibleReassignment(item.id, item.productId, item.supplierId, supplierId, 'SUPPLIER_NOT_ALLOWED_FOR_PRODUCT');
        }

        try {
          const price = await this.pricingService.getEffectivePrice(item.productId, supplierId, new Date(), request.templateId);
          return {
            requestItemId: item.id,
            productId: item.productId,
            currentSupplierId: item.supplierId,
            targetSupplierId: supplierId,
            eligible: true,
            reason: null,
            salesUnitPrice: new Decimal(price.salesPrice).toString(),
            supplyUnitPrice: new Decimal(price.supplyPrice).toString(),
            salesLineAmount: lineAmount(item.quantity, price.salesPrice).toFixed(2),
            supplyLineAmount: lineAmount(item.quantity, price.supplyPrice).toFixed(2),
            priceVersionId: price.versionId,
            supplyPriceVersionId: price.supplyVersionId,
          };
        } catch (error) {
          if (error instanceof NotFoundException) {
            return toIneligibleReassignment(item.id, item.productId, item.supplierId, supplierId, 'PRICE_NOT_AVAILABLE');
          }
          throw error;
        }
      }),
    );
  }

  async confirmAdjusted(id: string, expectedVersion: number, items: ReplacePurchaseRequestItemInput[], transaction?: Prisma.TransactionClient): Promise<ConfirmPurchaseRequestResult> {
    const prepared = await this.prepareReplacement(id, expectedVersion, items);
    const execute = async (tx: Prisma.TransactionClient) => {
      const saved = await this.saveReplacement(prepared.request, expectedVersion, prepared.pricedItems,
        prepared.salesGoodsAmount, prepared.supplyGoodsAmount, prepared.funding, tx);
      return this.confirm(id, saved.version, tx);
    };
    return transaction ? execute(transaction) : this.database.client.$transaction(execute);
  }

  async confirm(id: string, expectedVersion: number, transaction?: Prisma.TransactionClient): Promise<ConfirmPurchaseRequestResult> {
    return this.generateOrders(id, expectedVersion, transaction);
  }
  async returnFinance(id: string, expectedVersion: number, reason: string, transaction: Prisma.TransactionClient): Promise<ConfirmPurchaseRequestResult> {
    throw new ConflictException({ code: 'PROCUREMENT_CONFIRMATION_REQUIRED', message: '独立财务审核已取消，请由采购处理下货单' });
  }

  async financeReview(id: string, scope?: BusinessScope) {
    const detail = await this.get(id, scope);
    const [account, allocations, items] = await Promise.all([
      this.database.client.storeAccount.findUnique({ where: { storeId: detail.storeId } }),
      this.database.client.fundingAllocation.findMany({ where: { requestId: id, active: true, supplierOrderId: null } }),
      this.database.client.requestItem.findMany({ where: { requestId: id }, include: { supplier: true } }),
    ]);
    const terms = await resolveSettlementTerms(this.database.client, detail.templateId, [...new Set(items.map(item => item.supplierId))], detail.storeId);
    const groups = new Map<string, { supplierId: string; supplierName: string; mode: string; cycle: string; amount: Decimal }>();
    const generatedSupplierIds = new Set(detail.supplierOrders.map(order => order.supplierId));
    for (const item of items.filter(item => !generatedSupplierIds.has(item.supplierId))) {
      const term = terms.get(item.supplierId)!;
      const group = groups.get(item.supplierId) ?? { supplierId: item.supplierId, supplierName: item.supplier.name,
        mode: item.settlementModeSnapshot ?? term.mode, cycle: item.settlementCycleSnapshot ?? term.cycle, amount: new Decimal(0) };
      group.amount = group.amount.plus(item.salesLineAmount);
      groups.set(item.supplierId, group);
    }
    const total = (mode: string) => [...groups.values()].filter(group => group.mode === mode).reduce((sum, group) => sum.plus(group.amount), new Decimal(0));
    const ownStored = allocations.filter(row => row.method === 'STORED_VALUE').reduce((sum, row) => sum.plus(row.netPaid).plus(row.reservedAmount), new Decimal(0));
    const ownCredit = allocations.filter(row => row.method === 'CREDIT').reduce((sum, row) => sum.plus(row.creditOutstanding).plus(row.netPaid), new Decimal(0));
    const amountView = (required: Decimal, available: Decimal) => ({ required: required.toFixed(2), available: available.toFixed(2), shortfall: Decimal.max(0, required.minus(available)).toFixed(2) });
    const stored = amountView(total('STORED_VALUE'), new Decimal(account?.balance ?? 0).minus(account?.reservedBalance ?? 0).plus(ownStored));
    const credit = amountView(total('CREDIT'), new Decimal(account?.creditLimit ?? 0).minus(account?.creditUsed ?? 0).plus(ownCredit));
    const supplierPlans = planSupplierConfirmation([...groups.values()].map(group => ({ ...group, amount: group.amount.toFixed(2) })), stored.available, credit.available);
    return { ...detail, supplierPlans, funding: { stored, credit, canConfirm: stored.shortfall === '0.00' && credit.shortfall === '0.00', canGenerateSome: supplierPlans.some(group => group.canGenerate) },
      settlementGroups: [...groups.values()].map(group => ({ ...group, amount: group.amount.toFixed(2) })) };
  }

  async approveFinance(id: string, expectedVersion: number, transaction?: Prisma.TransactionClient): Promise<ConfirmPurchaseRequestResult> {
    throw new ConflictException({ code: 'PROCUREMENT_CONFIRMATION_REQUIRED', message: '已改为采购确认生成订单，请由采购处理下货单' });
  }

  private async generateOrders(id: string, expectedVersion: number, transaction?: Prisma.TransactionClient): Promise<ConfirmPurchaseRequestResult> {
    const client = transaction ?? (this.database.client as Prisma.TransactionClient);
    const request = await client.purchaseRequest.findUnique({
      where: { id },
      include: { items: true, supplierOrders: { where: { withdrawnAt: null } } },
    });
    if (!request) {
      throw new NotFoundException({
        code: 'PURCHASE_REQUEST_NOT_FOUND',
        message: 'Purchase request was not found',
      });
    }

    if (request.version !== expectedVersion) {
      throw new ConflictException({
        code: 'VERSION_CONFLICT',
        message: 'Purchase request version has changed',
        details: { expectedVersion, currentVersion: request.version },
      });
    }

    if (!['PENDING_PROCUREMENT', 'PENDING_FUNDS', 'PENDING_FINANCE', 'PARTIAL_PUSHED'].includes(request.status)) {
      throw new ConflictException({
        code: 'PURCHASE_REQUEST_NOT_CONFIRMABLE',
        message: 'Purchase request cannot be confirmed in its current status',
        details: { status: request.status },
      });
    }

    const generatedSupplierIds = new Set(request.supplierOrders.map(order => order.supplierId));
    const effectiveItems = request.items.filter(item => !generatedSupplierIds.has(item.supplierId));
    if (!effectiveItems.length) throw new ConflictException({ code: 'PURCHASE_REQUEST_NOT_CONFIRMABLE', message: '本下货单没有待生成的供应商订单' });
    const supplierGroups = new Map<string, Array<(typeof effectiveItems)[number]>>();
    for (const item of effectiveItems) {
      const group = supplierGroups.get(item.supplierId) ?? [];
      group.push(item);
      supplierGroups.set(item.supplierId, group);
    }
    const suppliers = await client.supplier.findMany({ where: { id: { in: [...supplierGroups.keys()] } } });
    const suppliersById = new Map(suppliers.map((supplier) => [supplier.id, supplier]));

    const execute = async (tx: Prisma.TransactionClient) => {
      await lockPricePublication(tx);
      await lockCatalog(tx, true);
      for (const item of effectiveItems) {
        const available = await tx.supplierProduct.findFirst({ where: { supplierId: item.supplierId, productId: item.productId,
          supplyEnabled: true, product: { isActive: true }, supplier: { status: 'ACTIVE', isArchived: false } } });
        if (!available) throw new ConflictException({ code: 'SUPPLIER_NOT_ALLOWED_FOR_PRODUCT', message: '商品或供应商已停用，请退回采购调整' });
      }
      await lockFundingRequest(tx, request.storeId, request.id);
      await requireRequestVersion(tx, request.id, expectedVersion);
      const pricedAt = new Date();
      // Only pending suppliers are repriced; existing supplier orders remain immutable.
      for (const item of effectiveItems) {
        const price = await effectivePriceVersion(tx, item.productId, item.supplierId, pricedAt, request.templateId);
        if (!price) throw new ConflictException({ code: 'PRICE_NOT_FOUND', message: '商品缺少有效价格，请维护价格后再确认' });
        const data = { priceVersionId: price.id, supplyPriceVersionId: price.supplyVersionId,
          salesUnitPrice: new Decimal(price.salesPrice), supplyUnitPrice: new Decimal(price.supplyPrice),
          salesLineAmount: lineAmount(item.quantity, price.salesPrice), supplyLineAmount: lineAmount(item.quantity, price.supplyPrice) };
        await tx.requestItem.update({ where: { id: item.id }, data });
        Object.assign(item, data);
      }
      await tx.purchaseRequest.update({ where: { id }, data: {
        salesGoodsAmount: request.items.reduce((sum, item) => sum.plus(item.salesLineAmount), new Decimal(0)),
        supplyGoodsAmount: request.items.reduce((sum, item) => sum.plus(item.supplyLineAmount), new Decimal(0)),
      } });
      const account = await tx.storeAccount.findUniqueOrThrow({ where: { storeId: request.storeId } });
      const pendingAllocations = await tx.fundingAllocation.findMany({ where: { requestId: id, active: true, supplierOrderId: null } });
      const ownStored = pendingAllocations.filter(row => row.method === 'STORED_VALUE').reduce((sum, row) => sum.plus(row.netPaid).plus(row.reservedAmount), new Decimal(0));
      const ownCredit = pendingAllocations.filter(row => row.method === 'CREDIT').reduce((sum, row) => sum.plus(row.creditOutstanding), new Decimal(0));
      const terms = await resolveSettlementTerms(tx, request.templateId, [...supplierGroups.keys()], request.storeId);
      const plans = planSupplierConfirmation([...supplierGroups].map(([supplierId, items]) => ({ supplierId,
        mode: items[0]!.settlementModeSnapshot ?? terms.get(supplierId)!.mode,
        amount: items.reduce((sum, item) => sum.plus(item.salesLineAmount), new Decimal(0)).toFixed(2) })),
        new Decimal(account.balance).minus(account.reservedBalance).plus(ownStored), new Decimal(account.creditLimit).minus(account.creditUsed).plus(ownCredit));
      const readySupplierIds = new Set(plans.filter(plan => plan.canGenerate).map(plan => plan.supplierId));
      if (!readySupplierIds.size) throw new ConflictException({ code: 'PURCHASE_REQUEST_FUNDING_SHORTFALL', message: '剩余供应商资金不足，请充值或补充挂账额度后重试', details: { suppliers: plans } });
      const activeOrders = await tx.supplierOrder.findMany({ where: { requestId: id, withdrawnAt: null, status: { notIn: ['REJECTED', 'CANCELED'] } }, include: { items: true } });
      const fundingItems = [...activeOrders.flatMap(order => order.items.map(item => ({ supplierId: order.supplierId, salesLineAmount: item.salesLineAmount,
        settlementModeSnapshot: order.settlementMode, settlementCycleSnapshot: order.settlementCycleSnapshot }))),
        ...effectiveItems.filter(item => readySupplierIds.has(item.supplierId))];
      await synchronizeRequestFunding(tx, request.id, { requireFull: true, effectiveItems: fundingItems,
        effectiveSalesGoodsAmount: fundingItems.reduce((sum, item) => sum.plus(item.salesLineAmount), new Decimal(0)) });
      const snapshotItems = await tx.requestItem.findMany({ where: { requestId: request.id } });
      const createdOrderIds: string[] = [];

      for (const [supplierId, items] of supplierGroups.entries()) {
        if (!readySupplierIds.has(supplierId)) continue;
        const salesGoodsAmount = items.reduce((sum, item) => sum.plus(item.salesLineAmount), new Decimal(0));
        const supplyGoodsAmount = items.reduce((sum, item) => sum.plus(item.supplyLineAmount), new Decimal(0));
        const supplierOrder = await tx.supplierOrder.create({
          data: {
            supplierOrderNo: makeSupplierOrderNo(),
            receiptReviewState: request.reviewRequired ? 'REQUIRED' : null,
            requestId: request.id,
            storeId: request.storeId,
            destinationSnapshot: storeDestination(await tx.store.findUniqueOrThrow({where:{id:request.storeId}})),
            supplierId,
            nonDefaultSupplier: await usesNonDefaultSupplier(tx, request.templateId, supplierId, items.map(item => item.productId)),
            settlementMode: snapshotItems.find(item => item.supplierId === supplierId)?.settlementModeSnapshot ?? terms.get(supplierId)!.mode,
            prepaymentRuleSnapshot: prepaymentRuleSnapshot(snapshotItems.find(item => item.supplierId === supplierId)?.settlementModeSnapshot ?? terms.get(supplierId)!.mode, snapshotItems.find(item => item.supplierId === supplierId)?.settlementCycleSnapshot ?? terms.get(supplierId)!.cycle, process.env.PURCHASE_PREPAYMENT_ENABLED === 'true'),
            requiresFreightSnapshot: suppliersById.get(supplierId)!.requiresFreight,
            settlementCycleSnapshot: snapshotItems.find(item => item.supplierId === supplierId)?.settlementCycleSnapshot ?? (await resolveSettlementTerms(tx, request.templateId, [supplierId], request.storeId)).get(supplierId)!.cycle,
            status: SupplierOrderStatus.PUSHED,
            fulfillmentStatus: FulfillmentStatus.PENDING,
            pushedAt: new Date(),
            salesGoodsAmount: salesGoodsAmount.toFixed(2),
            supplyGoodsAmount: supplyGoodsAmount.toFixed(2),
          },
        });

        await tx.orderItem.createMany({
          data: items.map((item) => ({
            supplierOrderId: supplierOrder.id,
            ...(item.unitSnapshot ? { unitSnapshot: item.unitSnapshot as never } : {}),
            salesPriceVersionId: item.priceVersionId, supplyPriceVersionId: item.supplyPriceVersionId,
            productId: item.productId,
            quantity: item.quantity,
            salesUnitPrice: item.salesUnitPrice,
            supplyUnitPrice: item.supplyUnitPrice,
            salesLineAmount: item.salesLineAmount,
            supplyLineAmount: item.supplyLineAmount,
          })),
        });

        const supplierRecipients = await tx.user.findMany({ where: { status: 'ACTIVE', roles: { some: { role: { code: 'SUPPLIER' } } }, scopes: { some: { scopeType: 'SUPPLIER', supplierId } } }, select: { id: true } });
        if (supplierRecipients.length) await tx.notification.createMany({ data: supplierRecipients.map(user => ({ recipientId: user.id, eventKey: `ORDER_READY:${supplierOrder.id}`, channel: 'IN_APP', title: supplierOrder.prepaymentRuleSnapshot ? '新订单待供应商确认' : '新订单待发货', body: `订单 ${supplierOrder.supplierOrderNo} 已由采购确认，请查看订单并处理。`, payload: { type: 'ORDER_DELIVERY', supplierOrderId: supplierOrder.id } })), skipDuplicates: true });
        createdOrderIds.push(supplierOrder.id);
        await tx.fundingAllocation.updateMany({ where: { requestId: request.id, supplierId, active: true }, data: { supplierOrderId: supplierOrder.id } });
      }

      const pendingSupplierIds = plans.filter(plan => !plan.canGenerate).map(plan => plan.supplierId);
      const status = pendingSupplierIds.length ? PurchaseRequestStatus.PARTIAL_PUSHED : PurchaseRequestStatus.CONFIRMED;
      await tx.purchaseRequest.update({
        where: { id: request.id },
        data: {
          status,
          confirmedAt: new Date(),
          procurementConfirmedAt: pendingSupplierIds.length ? null : new Date(),
          shortfallAmount: plans.filter(plan => !plan.canGenerate).reduce((sum, plan) => sum.plus(plan.shortfall), new Decimal(0)),
          ...(pendingSupplierIds.length ? { paymentStatus: PaymentStatus.UNPAID } : {}),
          financeReturnedReason: null,
          version: { increment: 1 },
        },
      });

      // A request that was previously only partly funded may already have
      // supplier orders. Revisit them when its last supplier group is confirmed.
      const readyIds = status === PurchaseRequestStatus.CONFIRMED
        ? (await tx.supplierOrder.findMany({ where: { requestId: request.id, mergedIntoId: null, withdrawnAt: null }, select: { id: true } })).map(order => order.id)
        : createdOrderIds;
      return { supplierOrderIds: await autoMergeConfirmedOrders(tx, readyIds), status, pendingSupplierIds };
    };
    const result = transaction ? await execute(transaction) : await this.database.client.$transaction(execute);

    return {
      requestId: request.id,
      ...result,
    };
  }

  async withdraw(id: string, expectedVersion: number, reason: string, transaction?: Prisma.TransactionClient) {
    const execute = async (tx: Prisma.TransactionClient) => {
      await lockPricePublication(tx);
      await lockCatalog(tx, true);
      const initial = await tx.purchaseRequest.findUnique({ where: { id } });
      if (!initial) throw new NotFoundException({ code: 'PURCHASE_REQUEST_NOT_FOUND', message: '下货单不存在' });
      await lockFundingRequest(tx, initial.storeId, id);
      await requireRequestVersion(tx, id, expectedVersion);
      const request = await tx.purchaseRequest.findUniqueOrThrow({ where: { id }, include: {
        supplierOrders: { where: { withdrawnAt: null }, include: { _count: { select: { shipments: { where: { withdrawnAt: null } }, paymentAllocations: true, settlementItemSnapshots: true } } } },
      } });
      if (request.status !== 'CONFIRMED' || !request.supplierOrders.length) throw new ConflictException({ code: 'PURCHASE_REQUEST_NOT_WITHDRAWABLE', message: '仅已确认且尚未履约的下货单可以撤回' });
      if (request.supplierOrders.some(order => !!(order.prepaymentRuleSnapshot && order.supplierConfirmedAt) || !['DRAFT', 'PUSHED', 'ACCEPTED'].includes(order.status) || order.firstShippedAt || order._count.shipments || order._count.paymentAllocations || order._count.settlementItemSnapshots)
        || await tx.fundingAllocation.count({ where: { requestId: id, OR: [{ netPaid: { gt: 0 } }, { clearingItems: { some: {} } }] } })) {
        throw new ConflictException({ code: 'PURCHASE_REQUEST_ALREADY_EXECUTED', message: '已有发货、付款或结算记录，不能撤回；请按异常或售后流程处理' });
      }
      const withdrawnAt = new Date();
      const orderIds = request.supplierOrders.map(order => order.id);
      await tx.supplierOrder.updateMany({ where: { id: { in: orderIds } }, data: { status: 'CANCELED', withdrawnAt, withdrawnReason: reason, version: { increment: 1 } } });
      // Release every reservation while the request is canceled; do not reserve again until a new confirmation/edit.
      await tx.purchaseRequest.update({ where: { id }, data: { status: 'CANCELED' } });
      await synchronizeRequestFunding(tx, id);
      await tx.purchaseRequest.update({ where: { id }, data: { status: 'PENDING_PROCUREMENT', procurementConfirmedAt: null, confirmedAt: null, financeReviewedAt: null,
        returnedToStore: false, rejectedAt: null, rejectedReason: null, paymentStatus: 'UNPAID', paidAmount: 0, shortfallAmount: 0, version: { increment: 1 } } });
      const recipients = await tx.userScope.findMany({ where: { scopeType: 'SUPPLIER', supplierId: { in: request.supplierOrders.map(order => order.supplierId) }, user: { status: 'ACTIVE' } } });
      const notifications = recipients.flatMap(scope => request.supplierOrders.filter(order => order.supplierId === scope.supplierId).map(order => ({ recipientId: scope.userId,
        eventKey: `PROCUREMENT_WITHDRAW:${order.id}`, channel: 'IN_APP' as const, title: '采购已撤回订单', body: `${order.supplierOrderNo} 已撤回，请勿继续发货。原因：${reason}`,
        payload: { type: 'ORDER_DELIVERY', supplierOrderId: order.id } })));
      if (notifications.length) await tx.notification.createMany({ data: notifications, skipDuplicates: true });
      return this.get(id, undefined, tx);
    };
    return transaction ? execute(transaction) : this.database.client.$transaction(execute);
  }

  async reject(id: string, expectedVersion: number, reason: string, transaction?: Prisma.TransactionClient): Promise<RejectPurchaseRequestResult> {
    const request = await (transaction ?? (this.database.client as Prisma.TransactionClient)).purchaseRequest.findUnique({ where: { id } });
    if (!request) {
      throw new NotFoundException({
        code: 'PURCHASE_REQUEST_NOT_FOUND',
        message: 'Purchase request was not found',
      });
    }

    if (request.version !== expectedVersion) {
      throw new ConflictException({
        code: 'VERSION_CONFLICT',
        message: 'Purchase request version has changed',
        details: { expectedVersion, currentVersion: request.version },
      });
    }

    if (request.status === PurchaseRequestStatus.CANCELED) {
      return {
        requestId: request.id,
        status: request.status,
        version: request.version,
        rejectedAt: request.rejectedAt?.toISOString() ?? null,
      };
    }

    if (request.status !== PurchaseRequestStatus.PENDING_PROCUREMENT && request.status !== PurchaseRequestStatus.PENDING_FUNDS && request.status !== PurchaseRequestStatus.PENDING_FINANCE) {
      throw new ConflictException({
        code: 'PURCHASE_REQUEST_NOT_REJECTABLE',
        message: 'Purchase request cannot be rejected in its current status',
        details: { status: request.status },
      });
    }

    const execute = async (tx: Prisma.TransactionClient) => {
      await lockFundingRequest(tx, request.storeId, request.id);
      await requireRequestVersion(tx, request.id, expectedVersion);
      if (await tx.supplierOrder.count({ where: { requestId: request.id, withdrawnAt: null } })) throw new ConflictException({ code: 'PURCHASE_REQUEST_NOT_REJECTABLE', message: '已生成订单，请先撤回采购确认，不能直接退回门店' });
      const rejected = await tx.purchaseRequest.update({
      where: { id: request.id },
      data: {
        status: PurchaseRequestStatus.CANCELED,
        returnedToStore: true,
        procurementConfirmedAt: null,
        confirmedAt: null,
        financeReviewedAt: null,
        financeReturnedReason: null,
        rejectedAt: new Date(),
        rejectedReason: reason,
        version: { increment: 1 },
      },
      });
      await synchronizeRequestFunding(tx, request.id);
      const recipients = await tx.userScope.findMany({ where: { storeId: request.storeId, user: { status: 'ACTIVE' } } });
      if (recipients.length) await tx.notification.createMany({ data: recipients.map(scope => ({ recipientId: scope.userId, eventKey: `PROCUREMENT_RETURN:${id}:${rejected.version}`, channel: 'IN_APP' as const,
        title: '下货单已退回', body: `${request.requestNo} 已退回，请修改后重新提交。原因：${reason}`, payload: { type: 'PURCHASE_REQUEST', purchaseRequestId: id } })), skipDuplicates: true });
      return rejected;
    };
    const rejected = transaction ? await execute(transaction) : await this.database.client.$transaction(execute);

    return {
      requestId: rejected.id,
      status: rejected.status,
      version: rejected.version,
      rejectedAt: rejected.rejectedAt?.toISOString() ?? null,
    };
  }
}

function isStoreScope(type?: string): boolean {
  return type === 'STORE' || type === 'STORE_FINANCE';
}

function toPurchaseRequestSummaryView(request: PurchaseRequest): PurchaseRequestSummaryView {
  return {
    returnedToStore: request.returnedToStore,
    rejectedReason: request.rejectedReason,
    procurementConfirmedAt: request.procurementConfirmedAt?.toISOString() ?? null,
    financeReviewedAt: request.financeReviewedAt?.toISOString() ?? null,
    financeReturnedReason: request.financeReturnedReason ?? null,
    storedValueOnReceipt: request.storedValueOnReceipt,
    id: request.id,
    requestNo: request.requestNo,
    storeId: request.storeId,
    templateId: request.templateId,
    status: request.status,
    paymentStatus: request.paymentStatus,
    salesGoodsAmount: request.salesGoodsAmount.toFixed(2),
    supplyGoodsAmount: request.supplyGoodsAmount.toFixed(2),
    paidAmount: request.paidAmount.toFixed(2),
    shortfallAmount: request.shortfallAmount.toFixed(2),
    version: request.version,
    submittedAt: request.submittedAt.toISOString(),
    confirmedAt: request.confirmedAt?.toISOString() ?? null,
    rejectedAt: request.rejectedAt?.toISOString() ?? null,
  };
}

function toPurchaseRequestDetailView(
  request: PurchaseRequest & { items: RequestItem[]; supplierOrders: SupplierOrder[] },
): PurchaseRequestDetailView {
  return {
    ...toPurchaseRequestSummaryView(request),
    rejectedReason: request.rejectedReason,
    items: request.items.map(toPurchaseRequestItemView),
    supplierOrders: request.supplierOrders.map(toSupplierOrderSummaryView),
  };
}

function toPurchaseRequestItemView(item: RequestItem): PurchaseRequestItemView {
  return {
    ...transactionUnitView(item.unitSnapshot, item.salesUnitPrice.toString(), item.supplyUnitPrice.toString()),
    id: item.id,
    productId: item.productId,
    supplierId: item.supplierId,
    priceVersionId: item.priceVersionId,
    supplyPriceVersionId: item.supplyPriceVersionId,
    quantity: item.quantity.toString(),
    salesUnitPrice: item.salesUnitPrice.toString(),
    supplyUnitPrice: item.supplyUnitPrice.toString(),
    salesLineAmount: item.salesLineAmount.toFixed(2),
    supplyLineAmount: item.supplyLineAmount.toFixed(2),
  };
}

function toSupplierOrderSummaryView(order: SupplierOrder): SupplierOrderSummaryView {
  return {
    nonDefaultSupplier: order.nonDefaultSupplier,
    id: order.id,
    supplierOrderNo: order.supplierOrderNo,
    supplierId: order.supplierId,
    status: order.status,
    fulfillmentStatus: order.fulfillmentStatus,
    salesGoodsAmount: order.salesGoodsAmount.toFixed(2),
    supplyGoodsAmount: order.supplyGoodsAmount.toFixed(2),
    pushedAt: order.pushedAt?.toISOString() ?? null,
    version: order.version,
  };
}

function findDuplicate(values: string[]): string | null {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) {
      return value;
    }
    seen.add(value);
  }
  return null;
}

function toIneligibleReassignment(
  requestItemId: string,
  productId: string | null,
  currentSupplierId: string | null,
  targetSupplierId: string,
  reason: string,
): ReassignPurchaseRequestPreviewItem {
  return {
    requestItemId,
    productId,
    currentSupplierId,
    targetSupplierId,
    eligible: false,
    reason,
    salesUnitPrice: null,
    supplyUnitPrice: null,
    salesLineAmount: null,
    supplyLineAmount: null,
    priceVersionId: null,
    supplyPriceVersionId: null,
  };
}

export function makeRequestNo(): string {
  const now = new Date();
  const stamp = [
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    String(now.getUTCDate()).padStart(2, '0'),
    String(now.getUTCHours()).padStart(2, '0'),
    String(now.getUTCMinutes()).padStart(2, '0'),
    String(now.getUTCSeconds()).padStart(2, '0'),
  ].join('');
  return `PR${stamp}${String(randomInt(0, 1_000_000)).padStart(6, '0')}`;
}

export function makeSupplierOrderNo(): string {
  const now = new Date();
  const stamp = [
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    String(now.getUTCDate()).padStart(2, '0'),
    String(now.getUTCHours()).padStart(2, '0'),
    String(now.getUTCMinutes()).padStart(2, '0'),
    String(now.getUTCSeconds()).padStart(2, '0'),
  ].join('');
  return `SO${stamp}${String(randomInt(0, 1_000_000)).padStart(6, '0')}`;
}
