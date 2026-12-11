import { settledReceiptQuantity } from '../supplier-orders/fulfillment-status.js';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { SettlementMode, SupplierOrderStatus } from '../../../../packages/backend/generated/prisma/enums.js';
import { DatabaseService } from '../database/database.service.js';
import { assignedStoreIds, storeFilter, type BusinessScope } from '../auth/store-scope.js';
import { readUnitDisplayNames, displaySalesUnitName, readUnitSnapshot } from '../catalog/transaction-units.js';
import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';

export type ReportFilters = { from?: string; to?: string; storeId?: string; storeIds?: string[]; supplierId?: string; productId?: string; amountBasis?: 'SALES' | 'SUPPLY' | 'SUPPLIER_RECEIVABLE'; activityState?: 'completed' | 'inProgress'; productUnitId?: string; profitDateBasis?: 'completedAt' | 'firstShippedAt'; includeItems?: boolean };
export type ReportType = 'order-amounts' | 'product-quantities' | 'profit';
export type ExportHealthView = {
  generatedAt: string;
  leaseMinutes: number;
  recentWindowHours: number;
  totalJobsSampled: number;
  byStatus: Array<{ status: string; count: number }>;
  staleProcessing: Array<{ jobId: string; reportType: string; createdAt: string; ageMinutes: number; error: string | null }>;
  recentFailures: Array<{ jobId: string; reportType: string; createdAt: string; error: string | null }>;
};
const currency = 'CNY';
const exportProcessingLeaseMs = 10 * 60 * 1000;
const exportHealthWindowMs = 24 * 60 * 60 * 1000;

@Injectable()
export class ReportsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReportsService.name);
  private timer?: ReturnType<typeof setInterval>;
  private maintenance?: Promise<void>;
  private stopped = false;
  constructor(private readonly database: DatabaseService) {}

  onModuleInit() {
    this.timer = setInterval(() => { void this.runMaintenance(true); }, 5000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.maintenance;
  }

  private runMaintenance(expire = false): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.maintenance) return this.maintenance;
    this.maintenance = (async () => {
      await this.processQueuedExports();
      if (expire) await this.expireExports();
    })().catch(() => { this.logger.error('Export maintenance cycle failed'); })
      .finally(() => { this.maintenance = undefined; });
    return this.maintenance;
  }

  async normalLosses(filters: ReportFilters) {
    const rows = await this.database.client.receiptItem.findMany({
      where: { receipt: { isCurrent: true,
        submittedAt: filters.from && filters.to ? { gte: shanghaiMidnight(filters.from), lt: shanghaiMidnight(addDays(filters.to)) } : undefined,
        shipment: { supplierOrder: { storeId: storeFilter(filters.storeId, filters.storeIds), supplierId: filters.supplierId } } },
        shipmentItem: { orderItem: { productId: filters.productId } } },
      include: { receipt: { include: { shipment: { include: { supplierOrder: { include: { store: true, supplier: true } } } } } },
        shipmentItem: { include: { orderItem: { include: { product: true } } } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    const names = await readUnitDisplayNames(this.database.client as Prisma.TransactionClient, rows.map(row => row.shipmentItem.orderItem.unitSnapshot));
    const groups = new Map<string, { productId: string; productName: string; unit: string; shipped: Decimal; received: Decimal; loss: Decimal }>();
    const details = [];
    for (const row of rows) {
      const item = row.shipmentItem.orderItem, order = row.receipt.shipment.supplierOrder;
      const snapshot = readUnitSnapshot(item.unitSnapshot);
      const unit = displaySalesUnitName(item.unitSnapshot, names) ?? '历史单位未记录';
      // Product + historical sales unit, never add quantities of unlike units.
      const key = `${item.productId}:${snapshot?.salesUnitId ?? unit}`;
      const group = groups.get(key) ?? { productId: item.productId, productName: item.product.name, unit, shipped: new Decimal(0), received: new Decimal(0), loss: new Decimal(0) };
      group.shipped = group.shipped.plus(row.shipmentItem.quantity); group.received = group.received.plus(row.receivedQuantity); group.loss = group.loss.plus(row.normalLossQuantity); groups.set(key, group);
      if (row.normalLossQuantity.lte(0)) continue;
      details.push({ id: row.id, receiptId: row.receiptId, supplierOrderId: order.id, supplierOrderNo: order.supplierOrderNo,
        storeId: order.storeId, storeName: order.store.name, supplierId: order.supplierId, supplierName: order.supplier.name,
        productId: item.productId, productName: item.product.name, unit, submittedAt: row.receipt.submittedAt.toISOString(),
        shippedQuantity: row.shipmentItem.quantity.toString(), receivedQuantity: row.receivedQuantity.toString(), normalLossQuantity: row.normalLossQuantity.toString(),
        lossRate: new Decimal(row.normalLossQuantity).div(row.shipmentItem.quantity).mul(100).toFixed(2), reason: row.receipt.note });
    }
    return { asOf: new Date().toISOString(), dateBasis: 'receiptSubmittedAt', rows: details,
      products: [...groups.values()].filter(group => group.loss.gt(0)).map(group => ({ productId: group.productId, productName: group.productName, unit: group.unit,
        shippedQuantity: group.shipped.toString(), receivedQuantity: group.received.toString(), normalLossQuantity: group.loss.toString(),
        lossRate: group.shipped.gt(0) ? group.loss.div(group.shipped).mul(100).toFixed(2) : '0.00' })) };
  }

  async createExport(userId: string, scope: unknown, reportType: ReportType, filters: ReportFilters) {
    const job = await this.database.client.exportJob.create({ data: { requestedById: userId, reportType, filters, permissionScope: (scope ?? {}) as object, asOf: new Date(), expiresAt: new Date(Date.now() + 7 * 86400000) } });
    setImmediate(() => { void this.runMaintenance(); });
    return { jobId: job.id, status: job.status, createdAt: job.createdAt.toISOString() };
  }

  async exportStatus(id: string, userId: string, roles: string[], scope?: unknown) {
    const job = await this.database.client.exportJob.findFirst({ where: { id, requestedById: userId } });
    if (!job || job.expiresAt <= new Date()) return null;
    if (!authorizedExport(job, roles, scope)) return null;
    return { jobId: job.id, reportType: job.reportType, status: job.status, createdAt: job.createdAt.toISOString(), expiresAt: job.expiresAt.toISOString(), error: job.errorMessage };
  }

  async listExports(userId: string, roles: string[], scope?: unknown) {
    const jobs = await this.database.client.exportJob.findMany({
      where: { requestedById: userId, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return jobs
      .filter((job) => authorizedExport(job, roles, scope))
      .map((job) => ({
        jobId: job.id,
        reportType: job.reportType,
        status: job.status,
        createdAt: job.createdAt.toISOString(),
        expiresAt: job.expiresAt.toISOString(),
        error: job.errorMessage,
      }));
  }

  async exportContent(id: string, userId: string, roles: string[], scope?: unknown) {
    const job = await this.database.client.exportJob.findFirst({ where: { id, requestedById: userId } });
    return !job || job.expiresAt <= new Date() || job.status !== 'READY' || !authorizedExport(job, roles, scope) ? null : job.csvContent;
  }

  async retryExport(id: string, userId: string, roles: string[], scope?: unknown) {
    const job = await this.database.client.exportJob.findFirst({ where: { id, requestedById: userId } });
    if (!job || job.expiresAt <= new Date() || !authorizedExport(job, roles, scope)) return null;
    if (job.status !== 'FAILED') return { retryable: false, status: job.status };
    const claimed = await this.database.client.exportJob.updateMany({ where: { id: job.id, status: 'FAILED', expiresAt: { gt: new Date() } }, data: { status: 'QUEUED', csvContent: null, errorMessage: null } });
    if (claimed.count !== 1) return { retryable: false, status: job.status };
    setImmediate(() => { void this.runMaintenance(); });
    return { retryable: true, job: { jobId: job.id, reportType: job.reportType, status: 'QUEUED', createdAt: job.createdAt.toISOString(), expiresAt: job.expiresAt.toISOString(), error: null } };
  }

  async exportHealth(): Promise<ExportHealthView> {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - exportProcessingLeaseMs);
    const recentFailureCutoff = new Date(now.getTime() - exportHealthWindowMs);
    const jobs = await this.database.client.exportJob.findMany({
      where: { OR: [{ expiresAt: { gt: now } }, { status: 'FAILED', createdAt: { gte: recentFailureCutoff } }] },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const counts = new Map<string, number>();
    for (const job of jobs) counts.set(job.status, (counts.get(job.status) ?? 0) + 1);
    const staleProcessing = jobs
      .filter((job) => job.status === 'PROCESSING' && job.createdAt <= staleBefore && job.expiresAt > now)
      .map((job) => ({ jobId: job.id, reportType: job.reportType, createdAt: job.createdAt.toISOString(), ageMinutes: Math.floor((now.getTime() - job.createdAt.getTime()) / 60000), error: job.errorMessage }));
    const recentFailures = jobs
      .filter((job) => job.status === 'FAILED' && job.createdAt >= recentFailureCutoff)
      .slice(0, 10)
      .map((job) => ({ jobId: job.id, reportType: job.reportType, createdAt: job.createdAt.toISOString(), error: job.errorMessage }));
    return {
      generatedAt: now.toISOString(),
      leaseMinutes: Math.floor(exportProcessingLeaseMs / 60000),
      recentWindowHours: Math.floor(exportHealthWindowMs / 3600000),
      totalJobsSampled: jobs.length,
      byStatus: ['QUEUED', 'PROCESSING', 'READY', 'FAILED'].map((status) => ({ status, count: counts.get(status) ?? 0 })),
      staleProcessing,
      recentFailures,
    };
  }

  private async processQueuedExports() {
    const staleBefore = new Date(Date.now() - exportProcessingLeaseMs);
    const jobs = await this.database.client.exportJob.findMany({
      where: { expiresAt: { gt: new Date() }, OR: [{ status: 'QUEUED' }, { status: 'PROCESSING', createdAt: { lte: staleBefore } }] },
      take: 5,
      orderBy: { createdAt: 'asc' },
    });
    await Promise.all(jobs.map(async (job) => {
      const claimWhere = job.status === 'PROCESSING' ? { id: job.id, status: 'PROCESSING' as const, createdAt: { lte: staleBefore } } : { id: job.id, status: 'QUEUED' as const };
      const claimed = await this.database.client.exportJob.updateMany({ where: claimWhere, data: { status: 'PROCESSING', errorMessage: null } });
      if (claimed.count === 1) await this.generateExport(job.id, job.reportType as ReportType, job.filters as ReportFilters);
    }));
  }

  private async expireExports() {
    await this.database.client.exportJob.updateMany({ where: { expiresAt: { lte: new Date() }, status: { in: ['QUEUED', 'PROCESSING', 'READY', 'FAILED'] } }, data: { status: 'FAILED', csvContent: null, errorMessage: 'Export expired' } });
  }

  private async generateExport(id: string, type: ReportType, filters: ReportFilters) {
    try {
      const data: any = type === 'order-amounts' ? await this.orderAmounts(filters) : type === 'product-quantities' ? await this.productQuantities(filters) : await this.profit(filters);
      const rows: unknown[][] = type === 'order-amounts' ? data.orders.map((r: any) => [r.supplierOrderId, r.storeId, r.supplierId, r.completedAt, r.goodsAmount, r.freightAmount, r.totalAmount, r.supplierOrderNo, r.requestNo])
        : type === 'product-quantities' ? data.products.map((r: any) => [r.productId, r.productName, r.unit, r.quantity])
          : data.rows.map((r: any) => [r.supplierOrderId, r.storeId, r.supplierId, r.productId, r.productName, r.firstShippedAt, r.quantity, r.salesGoodsAmount, r.supplyGoodsAmount, r.profit, r.provisional ? '在途暂估' : '已确认', r.supplierOrderNo, r.requestNo]);
      const headers = type === 'order-amounts' ? ['supplierOrderId','storeId','supplierId','completedAt','goodsAmount','freightAmount','totalAmount','supplierOrderNo','requestNo'] : type === 'product-quantities' ? ['productId','productName','unit','quantity'] : ['supplierOrderId','storeId','supplierId','productId','productName','firstShippedAt','quantity','salesGoodsAmount','supplyGoodsAmount','profit','amountState','supplierOrderNo','requestNo'];
      const csvContent = [headers, ...rows].map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\r\n');
      await this.database.client.exportJob.update({ where: { id }, data: { status: 'READY', csvContent } });
    } catch (error) {
      await this.database.client.exportJob.update({ where: { id }, data: { status: 'FAILED', errorMessage: error instanceof Error ? error.message.slice(0, 500) : 'Export failed' } });
    }
  }

  async options(filters: ReportFilters) {
    const orderScope = { storeId: storeFilter(filters.storeId, filters.storeIds), supplierId: filters.supplierId };
    const [stores, suppliers] = await Promise.all([
      this.database.client.store.findMany({ where: { id: storeFilter(filters.storeId, filters.storeIds),
        ...(filters.supplierId ? { supplierOrders: { some: orderScope } } : {}) }, select: { id: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
      this.database.client.supplier.findMany({ where: { id: filters.supplierId,
        ...(filters.storeId || filters.storeIds ? { supplierOrders: { some: orderScope } } : {}) }, select: { id: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
    ]);
    return { stores, suppliers };
  }

  async activity(filters: ReportFilters, metric: 'generated' | 'completed' | 'inProgress' | 'termForecast', cursor?: { date: string; id: string }) {
    const dateField = metric === 'completed' ? 'completedAt' : 'createdAt';
    const orders = await this.database.client.supplierOrder.findMany({
      where: {
        storeId: storeFilter(filters.storeId, filters.storeIds), supplierId: filters.supplierId,
        status: metric === 'completed' || filters.activityState === 'completed' ? 'COMPLETED' : { in: metric === 'inProgress' || filters.activityState === 'inProgress' ? ['PUSHED', 'ACCEPTED', 'PARTIAL_SHIPPED', 'SHIPPED'] : ['PUSHED', 'ACCEPTED', 'PARTIAL_SHIPPED', 'SHIPPED', 'COMPLETED'] },
        ...(metric === 'termForecast' ? { settlementMode: { in: ['SUPPLIER_TERM', 'COMPANY_TERM'] } } : {}),
        [dateField]: { ...(metric === 'completed' ? { not: null } : {}), ...(filters.from && filters.to ? { gte: shanghaiMidnight(filters.from), lt: shanghaiMidnight(addDays(filters.to)) } : {}) },
        ...(filters.productId ? { items: { some: { productId: filters.productId, ...(filters.productUnitId ? { unitSnapshot: { path: ['salesUnitId'], equals: filters.productUnitId } } : {}) } } } : {}),
        ...(cursor ? { AND: [{ OR: [{ [dateField]: { lt: new Date(cursor.date) } }, { [dateField]: new Date(cursor.date), id: { lt: cursor.id } }] }] } : {}),
      },
      orderBy: [{ [dateField]: 'desc' }, { id: 'desc' }], take: 11,
      include: { store: { select: { name: true } }, supplier: { select: { name: true } }, shipments: { where: { withdrawnAt: null }, select: { freight: true } },
        items: { orderBy: { id: 'asc' }, include: { product: { select: { name: true, imageFile: { select: { id: true } } } } } } },
    });
    const page = orders.slice(0, 10);
    const unitNames = await readUnitDisplayNames(this.database.client as Prisma.TransactionClient, page.flatMap(order => order.items.map(item => item.unitSnapshot)));
    const rows = page.map(order => {
      const completed = order.status === 'COMPLETED';
      const items = order.items.map(item => {
        const quantity = completed ? settledReceiptQuantity(item) : item.quantity;
        const price = reportUnitPrice(item, order.settlementMode, filters.amountBasis);
        return { id: item.id, productId: item.productId, productName: item.product.name, imageFile: item.product.imageFile,
          unitName: displaySalesUnitName(item.unitSnapshot, unitNames) ?? '历史单位未记录', quantity: quantity.toString(),
          unitPrice: new Decimal(price).toFixed(2), goodsAmount: new Decimal(quantity).mul(price).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2) };
      });
      const goodsAmount = sum(items.map(item => item.goodsAmount));
      const freightAmount = sum(order.shipments.map(shipment => shipment.freight));
      return { id: order.id, supplierOrderNo: order.supplierOrderNo, nonDefaultSupplier: order.nonDefaultSupplier, storeName: order.store.name, supplierName: order.supplier.name,
        status: order.status, settlementMode: order.settlementMode, createdAt: order.createdAt.toISOString(), completedAt: order.completedAt?.toISOString() ?? null,
        quantityBasis: completed ? 'RECEIVED' : 'ORDERED', goodsAmount, freightAmount, totalAmount: new Decimal(goodsAmount).plus(freightAmount).toFixed(2), items };
    });
    const last = page.at(-1);
    return { dateBasis: dateField, amountBasis: filters.amountBasis ?? 'SALES', orders: rows,
      nextCursor: orders.length > 10 && last ? { date: (metric === 'completed' ? last.completedAt! : last.createdAt).toISOString(), id: last.id } : null };
  }

  async overview(filters: ReportFilters) {
    const range = filters.from && filters.to ? { gte: shanghaiMidnight(filters.from), lt: shanghaiMidnight(addDays(filters.to)) } : undefined;
    // Fetch both cohorts together: completion this month can belong to an older order.
    const orders = await this.database.client.supplierOrder.findMany({
      where: {
        storeId: storeFilter(filters.storeId, filters.storeIds), supplierId: filters.supplierId,
        status: { in: ['PUSHED', 'ACCEPTED', 'PARTIAL_SHIPPED', 'SHIPPED', 'COMPLETED'] },
        ...(range ? { OR: [{ createdAt: range }, { completedAt: range }] } : {}),
        ...(filters.productId ? { items: { some: { productId: filters.productId } } } : {}),
      },
      select: { supplierId: true, supplier: { select: { name: true } }, status: true, settlementMode: true,
        createdAt: true, completedAt: true, shipments: { where: { withdrawnAt: null }, select: { freight: true } },
        items: { select: { quantity: true, confirmedQuantity: true, receivedQuantity: true, paidOverdelivery: true, freeOverdeliveryQuantity: true, settlementQuantitySnapshot: true, normalLossQuantity: true, salesUnitPrice: true, supplyUnitPrice: true } } },
    });
    const empty = () => ({ generatedAmount: new Decimal(0), generatedCount: 0, completedAmount: new Decimal(0), completedCount: 0,
      inProgressAmount: new Decimal(0), inProgressCount: 0, termForecastAmount: new Decimal(0) });
    const totals = empty();
    const suppliers = new Map<string, ReturnType<typeof empty> & { supplierId: string; supplierName: string }>();
    const inRange = (date: Date | null) => !!date && (!range || (date >= range.gte && date < range.lt));
    for (const order of orders) {
      const group = suppliers.get(order.supplierId) ?? { ...empty(), supplierId: order.supplierId, supplierName: order.supplier.name };
      suppliers.set(order.supplierId, group);
      const completed = order.status === 'COMPLETED';
      const amount = (actual: boolean) => new Decimal(sum(order.items.map(item => new Decimal(actual ? settledReceiptQuantity(item) : item.quantity)
        .mul(reportUnitPrice(item, order.settlementMode, filters.amountBasis)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP))))
        .plus(sum(order.shipments.map(shipment => shipment.freight)));
      const generated = inRange(order.createdAt);
      const closed = completed && inRange(order.completedAt);
      const orderAmount = amount(completed);
      for (const target of [totals, group]) {
        if (generated) {
          target.generatedCount += 1;
          target.generatedAmount = target.generatedAmount.plus(orderAmount);
          if (!completed) {
            target.inProgressCount += 1;
            target.inProgressAmount = target.inProgressAmount.plus(orderAmount);
          }
          if (['SUPPLIER_TERM', 'COMPANY_TERM'].includes(order.settlementMode)) target.termForecastAmount = target.termForecastAmount.plus(orderAmount);
        }
        if (closed) {
          target.completedCount += 1;
          target.completedAmount = target.completedAmount.plus(orderAmount);
        }
      }
    }
    const serialize = (row: ReturnType<typeof empty>) => ({ generatedAmount: row.generatedAmount.toFixed(2), generatedCount: row.generatedCount,
      completedAmount: row.completedAmount.toFixed(2), completedCount: row.completedCount, inProgressAmount: row.inProgressAmount.toFixed(2),
      inProgressCount: row.inProgressCount, termForecastAmount: row.termForecastAmount.toFixed(2) });
    return envelope('createdAt/completedAt', 'Generated orders include unfinished orders; completed amounts use final receipts. Term forecast is not unpaid liability.', {
      from: filters.from, to: filters.to, amountBasis: filters.amountBasis ?? 'SALES',
      dateBases: { generated: 'createdAt', completed: 'completedAt', inProgress: 'createdAt', termForecast: 'createdAt' },
      totals: serialize(totals), suppliers: [...suppliers.values()].map(row => ({ supplierId: row.supplierId, supplierName: row.supplierName, ...serialize(row) })),
    });
  }

  async orderAmounts(filters: ReportFilters) {
    const orders = await this.database.client.supplierOrder.findMany({ where: where(filters, 'completedAt'), include: { request: { select: { requestNo: true } }, store: { select: { name: true } }, supplier: { select: { name: true } }, shipments: { where: { withdrawnAt: null } }, items: { include: { product: { select: { name: true, imageFile: { select: { id: true } }, baseUnit: { select: { name: true } } } } } } }, orderBy: [{ completedAt: 'desc' }, { id: 'desc' }] });
    const unitNames = filters.includeItems ? await readUnitDisplayNames(this.database.client as Prisma.TransactionClient, orders.flatMap(order => order.items.map(item => item.unitSnapshot))) : new Map<string, string>();
    const months = new Map<string, { orderCount: number; goodsAmount: Decimal; freightAmount: Decimal }>();
    const rows = orders.map((order) => {
      const goodsAmount = sum(order.items.map((item) => settledReceiptQuantity(item).mul(reportUnitPrice(item, order.settlementMode, filters.amountBasis)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)));
      const freightAmount = sum(order.shipments.map((shipment) => shipment.freight));
      const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit' }).format(order.completedAt!);
      const total = months.get(month) ?? { orderCount: 0, goodsAmount: new Decimal(0), freightAmount: new Decimal(0) };
      total.orderCount += 1;
      total.goodsAmount = total.goodsAmount.plus(goodsAmount);
      total.freightAmount = total.freightAmount.plus(freightAmount);
      months.set(month, total);
      return { supplierOrderId: order.id, supplierOrderNo: order.supplierOrderNo, requestNo: order.request?.requestNo ?? '', storeName: order.store?.name ?? '', supplierName: order.supplier?.name ?? '', storeId: order.storeId, supplierId: order.supplierId, completedAt: order.completedAt!.toISOString(), goodsAmount, freightAmount, totalAmount: new Decimal(goodsAmount).plus(freightAmount).toFixed(2),
        ...(filters.includeItems ? { items: order.items.map(item => {
          const price = reportUnitPrice(item, order.settlementMode, filters.amountBasis);
          return { id: item.id, productId: item.productId, productName: item.product?.name ?? '', imageFile: item.product?.imageFile ?? null,
            unitName: displaySalesUnitName(item.unitSnapshot, unitNames) ?? '历史单位未记录', receivedQuantity: item.receivedQuantity.toString(), settlementQuantity: settledReceiptQuantity(item).toString(), normalLossQuantity: (item.normalLossQuantity ?? 0).toString(), unitPrice: price.toString(),
            goodsAmount: settledReceiptQuantity(item).mul(price).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2) };
        }) } : {}) };
    });
    return envelope('completedAt', filters.amountBasis === 'SUPPLIER_RECEIVABLE' ? 'Supplier receivable: direct settlement uses store settlement prices; company settlement uses supply prices; freight is included.' : filters.amountBasis === 'SUPPLY' ? 'Completed order supply goods amount plus freight, including every settlement mode.' : 'Completed order sales goods amount plus freight, including every settlement mode.', {
      amountBasis: filters.amountBasis ?? 'SALES',
      months: [...months.entries()].map(([month, totals]) => ({ month, orderCount: totals.orderCount, goodsAmount: totals.goodsAmount.toFixed(2), freightAmount: totals.freightAmount.toFixed(2), totalAmount: totals.goodsAmount.plus(totals.freightAmount).toFixed(2) })),
      orders: rows,
    });
  }

  async productActivity(filters: ReportFilters) {
    const orders = await this.database.client.supplierOrder.findMany({
      where: { storeId: storeFilter(filters.storeId, filters.storeIds), supplierId: filters.supplierId,
        status: { in: ['PUSHED', 'ACCEPTED', 'PARTIAL_SHIPPED', 'SHIPPED', 'COMPLETED'] },
        createdAt: { gte: shanghaiMidnight(filters.from!), lt: shanghaiMidnight(addDays(filters.to!)) } },
      select: { status: true, items: { where: filters.productId ? { productId: filters.productId } : undefined,
        select: { id: true, productId: true, quantity: true, confirmedQuantity: true, receivedQuantity: true, paidOverdelivery: true, freeOverdeliveryQuantity: true, settlementQuantitySnapshot: true, unitSnapshot: true,
          product: { select: { name: true, imageFile: { select: { id: true } }, category: { select: { id: true, name: true, parentId: true, parent: { select: { id: true, name: true } } } } } } } } } });
    const names = await readUnitDisplayNames(this.database.client as Prisma.TransactionClient, orders.flatMap(order => order.items.map(item => item.unitSnapshot)));
    const products = new Map<string, { key: string; productId: string; productName: string; imageFile: { id: string } | null;
      unitName: string; unitId: string | null; categoryId: string; categoryName: string; parentCategoryId: string | null; parentCategoryName: string | null;
      completedQuantity: Decimal; inProgressQuantity: Decimal; completedCount: number; inProgressCount: number }>();
    for (const order of orders) for (const item of order.items) {
      const snapshot = readUnitSnapshot(item.unitSnapshot);
      // Unknown historical units stay isolated instead of being merged into today's unit.
      const key = `${item.productId}:${snapshot?.salesUnitId ?? 'legacy:' + item.id}`;
      const category = item.product.category;
      const row = products.get(key) ?? { key, productId: item.productId, productName: item.product.name, imageFile: item.product.imageFile,
        unitName: displaySalesUnitName(item.unitSnapshot, names) ?? '历史单位未记录', unitId: snapshot?.salesUnitId ?? null, categoryId: category.id, categoryName: category.name,
        parentCategoryId: category.parentId, parentCategoryName: category.parent?.name ?? null,
        completedQuantity: new Decimal(0), inProgressQuantity: new Decimal(0), completedCount: 0, inProgressCount: 0 };
      if (order.status === 'COMPLETED') { row.completedQuantity = row.completedQuantity.plus(item.receivedQuantity); row.completedCount++; }
      else { row.inProgressQuantity = row.inProgressQuantity.plus(item.quantity); row.inProgressCount++; }
      products.set(key, row);
    }
    return envelope('createdAt', 'Generated orders: completed uses receipts, in-progress uses ordered quantities; separate transaction units.', {
      products: [...products.values()].sort((a, b) => a.productName.localeCompare(b.productName, 'zh-CN') || a.key.localeCompare(b.key)).map(row => ({ ...row,
        completedQuantity: row.completedQuantity.toString(), inProgressQuantity: row.inProgressQuantity.toString(),
        totalQuantity: row.completedQuantity.plus(row.inProgressQuantity).toString() })) });
  }

  async productQuantities(filters: ReportFilters) {
    const orders = await this.database.client.supplierOrder.findMany({ where: where(filters, 'completedAt'), include: { items: { where: filters.productId ? { productId: filters.productId } : undefined, include: { product: { include: { baseUnit: true } } } } } });
    const products = new Map<string, { productId: string; productName: string; unit: string; quantity: Decimal }>();
    for (const order of orders) for (const item of order.items) {
      const row = products.get(item.productId) ?? { productId: item.productId, productName: item.product.name, unit: item.product.baseUnit.name, quantity: new Decimal(0) };
      row.quantity = row.quantity.plus(item.receivedQuantity);
      products.set(item.productId, row);
    }
    return envelope('completedAt', 'Sum of final received quantities for completed orders, in each product base unit.', { products: [...products.values()].map((row) => ({ ...row, quantity: row.quantity.toFixed(6) })) });
  }

  async profit(filters: ReportFilters) {
    const dateBasis = filters.profitDateBasis ?? 'firstShippedAt';
    const orderWhere = where(filters, dateBasis);
    const orders = await this.database.client.supplierOrder.findMany({
      where: { ...orderWhere, ...(dateBasis === 'firstShippedAt' ? { status: { in: ['PARTIAL_SHIPPED', 'SHIPPED', 'COMPLETED'] as SupplierOrderStatus[] } } : {}), settlementMode: { not: SettlementMode.SUPPLIER_TERM } },
      include: { request: { select: { requestNo: true } }, store: { select: { name: true } }, supplier: { select: { name: true } }, shipments: { where: { withdrawnAt: null } }, items: { where: filters.productId ? { productId: filters.productId } : undefined, include: { product: { include: { baseUnit: true } }, shipmentItems: { include: { gapAllocations: true } } } } },
      orderBy: [{ [dateBasis]: 'desc' }, { id: 'desc' }],
    });
    const rows = orders.flatMap((order) => order.items.map((item) => {
      const provisional = order.status !== 'COMPLETED';
      const replacements = (item.shipmentItems ?? []).reduce((sum, shipment) => sum.plus(shipment.gapAllocations.reduce((total, gap) => total.plus(gap.quantity), new Decimal(0))), new Decimal(0));
      const quantity = provisional ? Decimal.max(0, Decimal.min(item.confirmedQuantity ?? item.quantity, new Decimal(item.shippedQuantity).minus(replacements))) : settledReceiptQuantity(item);
      const sales = quantity.mul(item.salesUnitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const supply = quantity.mul(item.supplyUnitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      return { provisional, supplierOrderId: order.id, supplierOrderNo: order.supplierOrderNo, requestNo: order.request?.requestNo ?? '', storeName: order.store?.name ?? '', supplierName: order.supplier?.name ?? '', completedAt: order.completedAt?.toISOString() ?? null, storeId: order.storeId, supplierId: order.supplierId, productId: item.productId, productName: item.product.name, unit: item.product.baseUnit.name, firstShippedAt: order.firstShippedAt?.toISOString() ?? null, quantity: quantity.toFixed(6), salesGoodsAmount: sales.toFixed(2), supplyGoodsAmount: supply.toFixed(2), profit: sales.minus(supply).toFixed(2), freightAmount: '0.00' };
    }));
    const totalsFor = (provisional: boolean) => {
      const selected = rows.filter(row => row.provisional === provisional);
      const salesGoodsAmount = sum(selected.map(row => row.salesGoodsAmount));
      const supplyGoodsAmount = sum(selected.map(row => row.supplyGoodsAmount));
      const freightAmount = sum(orders.filter(order => (order.status !== 'COMPLETED') === provisional).map(order => sum(order.shipments.map(shipment => shipment.freight))));
      return { salesGoodsAmount, supplyGoodsAmount, profit: new Decimal(salesGoodsAmount).minus(supplyGoodsAmount).toFixed(2), freightAmount };
    };
    return envelope(dateBasis, 'Non-direct orders. Completed amounts are confirmed; shipped in-transit quantities are provisional. Freight is separate and excluded from profit.', {
      totals: totalsFor(false), estimatedTotals: totalsFor(true), rows,
    });
  }
}

function authorizedExport(job: { reportType: string; permissionScope: unknown; filters?: unknown }, roles: string[], scope?: unknown) {
  if (job.reportType === 'profit' && !roles.some((role) => ['ADMIN', 'HQ_FINANCE', 'PURCHASER', 'GENERAL_MANAGER'].includes(role))) return false;
  // Historical supplier order exports were sales-based; never expose their cached CSV.
  if (job.reportType === 'order-amounts' && roles.includes('SUPPLIER') && !roles.some(role => ['ADMIN', 'HQ_FINANCE', 'PURCHASER', 'GENERAL_MANAGER'].includes(role))
    && !['SUPPLY', 'SUPPLIER_RECEIVABLE'].includes((job.filters as ReportFilters | undefined)?.amountBasis ?? '')) return false;
  const saved = (job.permissionScope ?? {}) as BusinessScope;
  const current = (scope ?? {}) as BusinessScope;
  if (current.type === 'MULTI_STORE') {
    // An old CSV can contain records from stores that have since been revoked.
    const ids = assignedStoreIds(current)!;
    const filters = job.filters as ReportFilters | undefined;
    if (saved.type !== 'MULTI_STORE' || !filters?.storeIds?.length || filters.storeIds.some(id => !ids.includes(id.toLowerCase()))) return false;
  }
  return saved.type === current.type && saved.storeId === current.storeId && saved.supplierId === current.supplierId;
}

function where(filters: ReportFilters, dateField: 'completedAt' | 'firstShippedAt') {
  return {
    status: SupplierOrderStatus.COMPLETED, storeId: storeFilter(filters.storeId, filters.storeIds), supplierId: filters.supplierId,
    [dateField]: { not: null, ...(filters.from && filters.to ? { gte: shanghaiMidnight(filters.from), lt: shanghaiMidnight(addDays(filters.to)) } : {}) },
    ...(filters.productId ? { items: { some: { productId: filters.productId } } } : {}),
  };
}

function envelope<T>(dateBasis: string, metric: string, data: T) { return { dateBasis, asOf: new Date().toISOString(), currency, metric, ...data }; }
function sum(values: Array<string | number | { toString(): string }>): string { return values.reduce<Decimal>((total, value) => total.plus(value.toString()), new Decimal(0)).toFixed(2); }
function addDays(value: string): string { const date = new Date(`${value}T00:00:00.000Z`); date.setUTCDate(date.getUTCDate() + 1); return date.toISOString().slice(0, 10); }
function shanghaiMidnight(value: string): Date { return new Date(`${value}T00:00:00.000+08:00`); }

function reportUnitPrice(item: {supplyUnitPrice: Decimal.Value; salesUnitPrice: Decimal.Value}, mode: string, basis?: ReportFilters['amountBasis']) {
  return basis === 'SUPPLY' || basis === 'SUPPLIER_RECEIVABLE' && mode !== 'SUPPLIER_TERM' ? item.supplyUnitPrice : item.salesUnitPrice;
}
