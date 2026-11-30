import { Injectable, NotFoundException } from '@nestjs/common';
import { assignedStoreIds, assertAssignedStore, storeFilter, type BusinessScope } from '../auth/store-scope.js';
import { Decimal } from 'decimal.js';
import { settlementPeriod, type SettlementCycle } from '../../../../packages/domain/src/settlement-period.js';
import { PaymentAllocationState, SupplierOrderStatus } from '../../../../packages/backend/generated/prisma/enums.js';
import type { Shipment, Supplier, SupplierOrder } from '../../../../packages/backend/generated/prisma/client.js';
import { DatabaseService } from '../database/database.service.js';
import { summarizeAllocations } from '../payment-records/payment-records.service.js';
import { adjustmentDocumentViewId } from '../adjustments/adjustments.service.js';
import { enrichStatementLines, type StatementOrderDetails } from '../supplier-statements/statement-order-details.js';
import { validateUuid } from '../../../../packages/domain/src/validation.js';

export type SupplierStoreStatementStatus = 'OPEN' | 'SETTLED';

export type ListSupplierStoreStatementsInput = {
  storeIds?: string[];
  storeId?: string;
  supplierId?: string;
  cycle?: SettlementCycle;
  settlementStatus?: SupplierStoreStatementStatus;
};

export type SupplierStoreStatementSummaryView = {
  id: string;
  parentStatementId: string;
  type: 'SUPPLIER_STORE';
  storeId: string;
  storeName: string;
  supplierId: string;
  cycle: SettlementCycle;
  periodKey: string;
  periodStart: string;
  periodEndExclusive: string;
  settlementStatus: SupplierStoreStatementStatus;
  goodsAmount: string;
  freightAmount: string;
  totalAmount: string;
  confirmedPaidAmount: string;
  pendingPaymentAmount: string;
  payableAmount: string;
  adjustmentAmount: string;
  adjustmentSettlementItemIds: string[];
  adjustmentItems: Array<{ settlementItemId: string; amount: string; adjustmentId?: string; supplierOrderId?: string }>;
  lineCount: number;
  nonDefaultSupplier?: boolean;
};

export type SupplierStoreStatementDetailView = SupplierStoreStatementSummaryView & {
  lines: Array<SupplierStoreStatementLineView & StatementOrderDetails>;
};

export type SupplierStoreStatementLineView = {
  settlementItemId: string;
  supplierOrderId: string;
  supplierOrderNo: string;
  nonDefaultSupplier?: boolean;
  goodsAmount: string;
  freightAmount: string;
  totalAmount: string;
  sourceRevision: number;
  amountBasis: 'CURRENT_ORDER' | 'FROZEN';
  firstShippedAt: string;
  priceAdjustments: Array<{ id: string; runId: string; orderItemId: string; salesDelta: string; supplyDelta: string; createdAt: string }>;
};

type StatementOrder = SupplierOrder & { supplier: Supplier; shipments: Shipment[]; priceChangeRuns: Array<{ runId: string; adjustment: { id: string; orderItemId: string; salesDelta: import('decimal.js').Decimal; supplyDelta: import('decimal.js').Decimal; createdAt: Date } | null }> };

type StatementGroup = {
  id: string;
  parentStatementId: string;
  storeId: string;
  storeName: string;
  supplierId: string;
  cycle: SettlementCycle;
  periodKey: string;
  periodStart: string;
  periodEndExclusive: string;
  lines: SupplierStoreStatementLineView[];
  paymentSummary: { pendingAmount: Decimal; confirmedAmount: Decimal };
  adjustmentAmount: Decimal;
  adjustmentSettlementItemIds: string[];
  adjustmentItems: Array<{ settlementItemId: string; amount: string; adjustmentId?: string; supplierOrderId?: string }>;
};

@Injectable()
export class SupplierStoreStatementsService {
  constructor(private readonly database: DatabaseService) {}

  async list(input: ListSupplierStoreStatementsInput): Promise<SupplierStoreStatementSummaryView[]> {
    const groups = await this.loadGroups(input);
    return groups.map(toSummaryView);
  }

  async get(id: string, scope?: BusinessScope): Promise<SupplierStoreStatementDetailView> {
    const key = decodeStatementId(id);
    assertAssignedStore(scope, key.storeId);
    if (scope?.type === 'SUPPLIER' && scope.supplierId !== key.supplierId) throw new NotFoundException({ code: 'SUPPLIER_STORE_STATEMENT_NOT_FOUND', message: 'Supplier store statement was not found' });
    const groups = await this.loadGroups({
      storeIds: assignedStoreIds(scope),
      storeId: key.storeId,
      supplierId: scope?.type === 'SUPPLIER' ? scope.supplierId : key.supplierId,
      cycle: key.cycle,
      settlementStatus: undefined,
    });
    const group = groups.find(
      (item) =>
        item.periodStart === key.periodStart &&
        item.periodEndExclusive === key.periodEndExclusive &&
        item.id === id,
    );
    if (!group) {
      throw new NotFoundException({
        code: 'SUPPLIER_STORE_STATEMENT_NOT_FOUND',
        message: 'Supplier store statement was not found',
      });
    }
    return { ...toSummaryView(group), lines: await enrichStatementLines(this.database.client, group.lines) };
  }

  private async loadGroups(input: ListSupplierStoreStatementsInput): Promise<StatementGroup[]> {
    const orders = await this.database.client.supplierOrder.findMany({
      where: {
        storeId: storeFilter(input.storeId, input.storeIds),
        supplierId: input.supplierId,
        status: SupplierOrderStatus.COMPLETED,
        settlementMode: { not: 'SUPPLIER_TERM' },
        firstShippedAt: { not: null },
      },
      include: {
        supplier: true,
        shipments: { where: { withdrawnAt: null } },
        priceChangeRuns: { include: { adjustment: true }, where: { status: 'SUCCEEDED' } },
      },
      orderBy: [{ firstShippedAt: 'desc' }, { id: 'desc' }],
    });
    const snapshots = await this.database.client.settlementItemSnapshot?.findMany({
      where: { settlementItemId: { in: orders.map((order) => encodeSettlementItemId('SUPPLIER_PAYABLE', order.id)) } },
    }) ?? [];
    const snapshotsById = new Map(snapshots.map((snapshot) => [snapshot.settlementItemId, snapshot]));

    const groups = new Map<string, StatementGroup>();
    for (const order of orders) {
      if (order.settlementMode === 'SUPPLIER_TERM') continue;
      if (!order.firstShippedAt) {
        continue;
      }
      const cycle = normalizeCycle(order.settlementCycleSnapshot);
      if (input.cycle && cycle !== input.cycle) {
        continue;
      }
      const period = settlementPeriod(cycle, order.firstShippedAt);
      const periodEndExclusive = addOneDay(period.endDate);
      const periodKey = `${cycle}:${period.startDate}:${periodEndExclusive}`;
      const key = `${order.storeId}:${order.supplierId}:${periodKey}${cycle === 'IMMEDIATE' ? `:${order.id}` : ''}`;
      const group =
        groups.get(key) ??
        {
          id: encodeStatementId({
            storeId: order.storeId,
            supplierId: order.supplierId,
            cycle,
            periodStart: period.startDate,
            periodEndExclusive,
            orderId: cycle === 'IMMEDIATE' ? order.id : undefined,
          }),
          parentStatementId: encodeParentStatementId({
            supplierId: order.supplierId,
            cycle,
            periodStart: period.startDate,
            periodEndExclusive,
            orderId: cycle === 'IMMEDIATE' ? order.id : undefined,
          }),
          storeId: order.storeId,
          storeName: '',
          supplierId: order.supplierId,
          cycle,
          periodKey,
          periodStart: period.startDate,
          periodEndExclusive,
          lines: [],
          paymentSummary: { pendingAmount: new Decimal(0), confirmedAmount: new Decimal(0) },
          adjustmentAmount: new Decimal(0), adjustmentSettlementItemIds: [], adjustmentItems: [],
        };
      group.lines.push(toLineView(order, snapshotsById.get(encodeSettlementItemId('SUPPLIER_PAYABLE', order.id))));
      groups.set(key, group);
    }

    const adjustmentDocuments = await this.database.client.adjustmentDocument?.findMany({ where: { storeId: storeFilter(input.storeId, input.storeIds), supplierId: input.supplierId, side: 'SUPPLIER' } }) ?? [];
    const adjustmentOrders = adjustmentDocuments.length ? await this.database.client.supplierOrder.findMany({
      where: { id: { in: adjustmentDocuments.map(document => document.supplierOrderId) } }, select: { id: true, settlementMode: true },
    }) : [];
    const companyOrderIds = new Set(adjustmentOrders.filter(order => order.settlementMode !== 'SUPPLIER_TERM').map(order => order.id));
    for (const document of adjustmentDocuments) {
      if (!companyOrderIds.has(document.supplierOrderId)) continue;
      const period = parsePeriodKey(document.settlementPeriodKey);
      if (!period || (input.cycle && input.cycle !== period.cycle)) continue;
      const key = `${document.storeId}:${document.supplierId}:${document.settlementPeriodKey}${period.cycle === 'IMMEDIATE' ? `:${document.supplierOrderId}` : ''}`;
      const group = groups.get(key) ?? {
        id: encodeStatementId({ storeId: document.storeId, supplierId: document.supplierId, cycle: period.cycle, periodStart: period.periodStart, periodEndExclusive: period.periodEndExclusive, orderId: period.cycle === 'IMMEDIATE' ? document.supplierOrderId : undefined }),
        parentStatementId: encodeParentStatementId({ supplierId: document.supplierId, cycle: period.cycle, periodStart: period.periodStart, periodEndExclusive: period.periodEndExclusive, orderId: period.cycle === 'IMMEDIATE' ? document.supplierOrderId : undefined }),
        storeId: document.storeId, storeName: '', supplierId: document.supplierId, cycle: period.cycle, periodKey: document.settlementPeriodKey,
        periodStart: period.periodStart, periodEndExclusive: period.periodEndExclusive, lines: [],
        paymentSummary: { pendingAmount: new Decimal(0), confirmedAmount: new Decimal(0) }, adjustmentAmount: new Decimal(0), adjustmentSettlementItemIds: [], adjustmentItems: [],
      };
      group.adjustmentAmount = group.adjustmentAmount.plus(document.amount);
      const adjustmentSettlementItemId = encodeAdjustmentSettlementItemId(document.id, document.supplierOrderId, 'SUPPLIER');
      group.adjustmentSettlementItemIds.push(adjustmentSettlementItemId);
      group.adjustmentItems.push({ settlementItemId: adjustmentSettlementItemId, amount: new Decimal(document.amount).toFixed(2),
        adjustmentId: adjustmentDocumentViewId(document), supplierOrderId: document.supplierOrderId });
      groups.set(key, group);
    }

    const allGroups = [...groups.values()];
    const stores = await this.database.client.store?.findMany({ where: { id: { in: [...new Set(allGroups.map(group => group.storeId))] } }, select: { id: true, name: true } }) ?? [];
    const storeNames = new Map(stores.map(store => [store.id, store.name]));
    for (const group of allGroups) group.storeName = storeNames.get(group.storeId) ?? '';
    const allocations = await this.database.client.paymentAllocation?.findMany({
      where: { settlementItemId: { in: allGroups.flatMap((group) => [...group.lines.map((line) => line.settlementItemId), ...group.adjustmentSettlementItemIds]) }, state: { in: [PaymentAllocationState.RESERVED, PaymentAllocationState.CONFIRMED] } },
    }) ?? [];
    const byItem = summarizeAllocations(allocations);
    for (const group of allGroups) {
      for (const itemId of [...group.lines.map((line) => line.settlementItemId), ...group.adjustmentSettlementItemIds]) {
        const summary = byItem.get(itemId);
        if (summary) {
          group.paymentSummary.pendingAmount = group.paymentSummary.pendingAmount.plus(summary.pendingAmount);
          group.paymentSummary.confirmedAmount = group.paymentSummary.confirmedAmount.plus(summary.confirmedAmount);
        }
      }
    }
    return allGroups.filter((group) => !input.settlementStatus || toSettlementStatus(group) === input.settlementStatus).sort((left, right) => {
      const byPeriod = right.periodStart.localeCompare(left.periodStart);
      return byPeriod || left.storeId.localeCompare(right.storeId);
    });
  }
}

function toLineView(order: StatementOrder, snapshot?: { goodsAmount: import('decimal.js').Decimal; freightAmount: import('decimal.js').Decimal; totalAmount: import('decimal.js').Decimal; sourceVersion: number }): SupplierStoreStatementLineView {
  const goodsAmount = snapshot?.goodsAmount ?? new Decimal(order.supplyGoodsAmount);
  const freightAmount = snapshot?.freightAmount ?? order.shipments.reduce((sum, shipment) => sum.plus(shipment.freight), new Decimal(0));
  return {
    settlementItemId: encodeSettlementItemId('SUPPLIER_PAYABLE', order.id),
    supplierOrderId: order.id,
    supplierOrderNo: order.supplierOrderNo,
    nonDefaultSupplier: order.nonDefaultSupplier,
    goodsAmount: goodsAmount.toFixed(2),
    freightAmount: freightAmount.toFixed(2),
    totalAmount: (snapshot?.totalAmount ?? goodsAmount.plus(freightAmount)).toFixed(2),
    sourceRevision: snapshot?.sourceVersion ?? order.version,
    amountBasis: snapshot ? 'FROZEN' : 'CURRENT_ORDER',
    firstShippedAt: order.firstShippedAt!.toISOString(),
    priceAdjustments: (order.priceChangeRuns ?? []).flatMap(({ runId, adjustment }) => adjustment ? [{ id: adjustment.id, runId, orderItemId: adjustment.orderItemId, salesDelta: adjustment.salesDelta.toFixed(2), supplyDelta: adjustment.supplyDelta.toFixed(2), createdAt: adjustment.createdAt.toISOString() }] : []),
  };
}

function encodeSettlementItemId(kind: 'SUPPLIER_PAYABLE', supplierOrderId: string): string {
  return Buffer.from(JSON.stringify({ kind, supplierOrderId })).toString('base64url');
}

function encodeAdjustmentSettlementItemId(adjustmentDocumentId: string, supplierOrderId: string, adjustmentSide: 'STORE' | 'SUPPLIER'): string {
  return Buffer.from(JSON.stringify({ kind: 'ADJUSTMENT', supplierOrderId, adjustmentDocumentId, adjustmentSide })).toString('base64url');
}

function toSummaryView(group: StatementGroup): SupplierStoreStatementSummaryView {
  const goodsAmount = group.lines.reduce((sum, line) => sum.plus(line.goodsAmount), new Decimal(0));
  const freightAmount = group.lines.reduce((sum, line) => sum.plus(line.freightAmount), new Decimal(0));
  const totalAmount = goodsAmount.plus(freightAmount);
  return {
    id: group.id,
    parentStatementId: group.parentStatementId,
    type: 'SUPPLIER_STORE',
    storeId: group.storeId,
    storeName: group.storeName,
    supplierId: group.supplierId,
    cycle: group.cycle,
    periodKey: group.periodKey,
    periodStart: group.periodStart,
    periodEndExclusive: group.periodEndExclusive,
    settlementStatus: toSettlementStatus(group),
    goodsAmount: goodsAmount.toFixed(2),
    freightAmount: freightAmount.toFixed(2),
    totalAmount: totalAmount.toFixed(2),
    confirmedPaidAmount: group.paymentSummary.confirmedAmount.toFixed(2),
    pendingPaymentAmount: group.paymentSummary.pendingAmount.toFixed(2),
    payableAmount: Decimal.max(totalAmount.plus(Decimal.max(group.adjustmentAmount, 0)).minus(group.paymentSummary.confirmedAmount).minus(group.paymentSummary.pendingAmount), 0).toFixed(2),
    adjustmentAmount: group.adjustmentAmount.toFixed(2),
    adjustmentSettlementItemIds: group.adjustmentSettlementItemIds,
    adjustmentItems: group.adjustmentItems,
    lineCount: group.lines.length,
    nonDefaultSupplier: group.lines.some(line => line.nonDefaultSupplier),
  };
}

function toSettlementStatus(group: StatementGroup): SupplierStoreStatementStatus {
  const total = group.lines.reduce((sum, line) => sum.plus(line.totalAmount), new Decimal(0)).plus(Decimal.max(group.adjustmentAmount, 0));
  return group.paymentSummary.confirmedAmount.greaterThanOrEqualTo(total) ? 'SETTLED' : 'OPEN';
}

function parsePeriodKey(value: string): { cycle: SettlementCycle; periodStart: string; periodEndExclusive: string } | null {
  const [cycle, periodStart, periodEndExclusive] = value.split(':');
  if ((cycle !== 'WEEKLY' && cycle !== 'HALF_MONTHLY' && cycle !== 'MONTHLY' && cycle !== 'IMMEDIATE') || !periodStart || !periodEndExclusive) return null;
  return { cycle, periodStart, periodEndExclusive };
}

function normalizeCycle(value: string): SettlementCycle {
  if (value === 'WEEKLY' || value === 'HALF_MONTHLY' || value === 'MONTHLY' || value === 'IMMEDIATE') {
    return value;
  }
  return 'MONTHLY';
}

function addOneDay(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function encodeStatementId(input: {
  storeId: string;
  supplierId: string;
  cycle: SettlementCycle;
  periodStart: string;
  periodEndExclusive: string;
  orderId?: string;
}): string {
  return Buffer.from(JSON.stringify(input)).toString('base64url');
}

function encodeParentStatementId(input: {
  supplierId: string;
  cycle: SettlementCycle;
  periodStart: string;
  periodEndExclusive: string;
  orderId?: string;
}): string {
  return Buffer.from(JSON.stringify(input)).toString('base64url');
}

function decodeStatementId(id: string): {
  storeId: string;
  supplierId: string;
  cycle: SettlementCycle;
  periodStart: string;
  periodEndExclusive: string;
} {
  try {
    const parsed = JSON.parse(Buffer.from(id, 'base64url').toString('utf8')) as {
      storeId?: unknown;
      supplierId?: unknown;
      cycle?: unknown;
      periodStart?: unknown;
      periodEndExclusive?: unknown;
    };
    if (
      typeof parsed.storeId === 'string' &&
      typeof parsed.supplierId === 'string' &&
      validateUuid('storeId', parsed.storeId).length === 0 && validateUuid('supplierId', parsed.supplierId).length === 0 &&
      (parsed.cycle === 'WEEKLY' || parsed.cycle === 'HALF_MONTHLY' || parsed.cycle === 'MONTHLY' || parsed.cycle === 'IMMEDIATE') &&
      typeof parsed.periodStart === 'string' &&
      typeof parsed.periodEndExclusive === 'string'
    ) {
      return {
        storeId: parsed.storeId,
        supplierId: parsed.supplierId,
        cycle: parsed.cycle,
        periodStart: parsed.periodStart,
        periodEndExclusive: parsed.periodEndExclusive,
      };
    }
  } catch {
    // Fall through to the uniform not found response.
  }
  throw new NotFoundException({
    code: 'SUPPLIER_STORE_STATEMENT_NOT_FOUND',
    message: 'Supplier store statement was not found',
  });
}
