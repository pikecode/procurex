import { Injectable, NotFoundException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { settlementPeriod, type SettlementCycle } from '../../../../packages/domain/src/settlement-period.js';
import { PaymentAllocationState, SupplierOrderStatus } from '../../../../packages/backend/generated/prisma/enums.js';
import type { Shipment, Supplier, SupplierOrder } from '../../../../packages/backend/generated/prisma/client.js';
import { DatabaseService } from '../database/database.service.js';
import { summarizeAllocations } from '../payment-records/payment-records.service.js';
import { adjustmentDocumentViewId } from '../adjustments/adjustments.service.js';
import { enrichStatementLines, type StatementOrderDetails } from './statement-order-details.js';
import { validateUuid } from '../../../../packages/domain/src/validation.js';

export type SupplierStatementStatus = 'OPEN' | 'SETTLED';

export type ListSupplierStatementsInput = {
  supplierId?: string;
  cycle?: SettlementCycle;
  settlementStatus?: SupplierStatementStatus;
};

export type SupplierStatementSummaryView = {
  id: string;
  type: 'SUPPLIER_TOTAL';
  supplierId: string;
  cycle: SettlementCycle;
  periodKey: string;
  periodStart: string;
  periodEndExclusive: string;
  settlementStatus: SupplierStatementStatus;
  goodsAmount: string;
  freightAmount: string;
  totalAmount: string;
  confirmedPaidAmount: string;
  pendingPaymentAmount: string;
  payableAmount: string;
  adjustmentAmount: string;
  adjustmentSettlementItemIds: string[];
  adjustmentItems: Array<{ settlementItemId: string; amount: string; adjustmentId?: string; supplierOrderId?: string }>;
  storeCount: number;
  lineCount: number;
  nonDefaultSupplier?: boolean;
};

export type SupplierStatementDetailView = SupplierStatementSummaryView & {
  lines: Array<SupplierStatementLineView & StatementOrderDetails>;
};

export type SupplierStatementLineView = {
  settlementItemId: string;
  supplierOrderId: string;
  supplierOrderNo: string;
  nonDefaultSupplier?: boolean;
  storeId: string;
  goodsAmount: string;
  freightAmount: string;
  totalAmount: string;
  sourceRevision: number;
  amountBasis: 'CURRENT_ORDER' | 'FROZEN';
  firstShippedAt: string;
  priceAdjustments: PriceAdjustmentSourceView[];
};

type PriceAdjustmentSourceView = { id: string; runId: string; orderItemId: string; salesDelta: string; supplyDelta: string; createdAt: string };

type StatementOrder = SupplierOrder & { supplier: Supplier; shipments: Shipment[]; priceChangeRuns: Array<{ runId: string; adjustment: { id: string; orderItemId: string; salesDelta: import('decimal.js').Decimal; supplyDelta: import('decimal.js').Decimal; createdAt: Date } | null }> };

type StatementGroup = {
  id: string;
  supplierId: string;
  cycle: SettlementCycle;
  periodKey: string;
  periodStart: string;
  periodEndExclusive: string;
  lines: SupplierStatementLineView[];
  storeIds: Set<string>;
  paymentSummary: { pendingAmount: Decimal; confirmedAmount: Decimal };
  adjustmentAmount: Decimal;
  adjustmentSettlementItemIds: string[];
  adjustmentItems: Array<{ settlementItemId: string; amount: string; adjustmentId?: string; supplierOrderId?: string }>;
};

@Injectable()
export class SupplierStatementsService {
  constructor(private readonly database: DatabaseService) {}

  async list(input: ListSupplierStatementsInput): Promise<SupplierStatementSummaryView[]> {
    const groups = await this.loadGroups(input);
    return groups.map(toSummaryView);
  }

  async get(id: string, scope?: { type?: string; supplierId?: string }): Promise<SupplierStatementDetailView> {
    const key = decodeStatementId(id);
    if (scope?.type === 'SUPPLIER' && scope.supplierId !== key.supplierId) throw new NotFoundException({ code: 'SUPPLIER_STATEMENT_NOT_FOUND', message: 'Supplier statement was not found' });
    const groups = await this.loadGroups({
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
        code: 'SUPPLIER_STATEMENT_NOT_FOUND',
        message: 'Supplier statement was not found',
      });
    }
    return { ...toSummaryView(group), lines: await enrichStatementLines(this.database.client, group.lines) };
  }

  private async loadGroups(input: ListSupplierStatementsInput): Promise<StatementGroup[]> {
    const orders = await this.database.client.supplierOrder.findMany({
      where: {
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
      if (!order.firstShippedAt || order.settlementMode === 'SUPPLIER_TERM') {
        continue;
      }
      const cycle = normalizeCycle(order.settlementCycleSnapshot);
      if (input.cycle && cycle !== input.cycle) {
        continue;
      }
      const period = settlementPeriod(cycle, order.firstShippedAt);
      const periodEndExclusive = addOneDay(period.endDate);
      const periodKey = `${cycle}:${period.startDate}:${periodEndExclusive}`;
      const key = `${order.supplierId}:${periodKey}${cycle === 'IMMEDIATE' ? `:${order.id}` : ''}`;
      const group =
        groups.get(key) ??
        {
          id: encodeStatementId({
            supplierId: order.supplierId,
            cycle,
            periodStart: period.startDate,
            periodEndExclusive,
            orderId: cycle === 'IMMEDIATE' ? order.id : undefined,
          }),
          supplierId: order.supplierId,
          cycle,
          periodKey,
          periodStart: period.startDate,
          periodEndExclusive,
          lines: [],
          storeIds: new Set<string>(),
          paymentSummary: { pendingAmount: new Decimal(0), confirmedAmount: new Decimal(0) },
          adjustmentAmount: new Decimal(0), adjustmentSettlementItemIds: [], adjustmentItems: [],
        };
      group.lines.push(toLineView(order, snapshotsById.get(encodeSettlementItemId('SUPPLIER_PAYABLE', order.id))));
      group.storeIds.add(order.storeId);
      groups.set(key, group);
    }

    const adjustmentDocuments = await this.database.client.adjustmentDocument?.findMany({ where: { supplierId: input.supplierId, side: 'SUPPLIER' } }) ?? [];
    const adjustmentOrders = adjustmentDocuments.length ? await this.database.client.supplierOrder.findMany({
      where: { id: { in: adjustmentDocuments.map(document => document.supplierOrderId) } }, select: { id: true, settlementMode: true },
    }) : [];
    const companyOrderIds = new Set(adjustmentOrders.filter(order => order.settlementMode !== 'SUPPLIER_TERM').map(order => order.id));
    for (const document of adjustmentDocuments) {
      if (!companyOrderIds.has(document.supplierOrderId)) continue;
      const period = parsePeriodKey(document.settlementPeriodKey);
      if (!period || (input.cycle && input.cycle !== period.cycle)) continue;
      const key = `${document.supplierId}:${document.settlementPeriodKey}${period.cycle === 'IMMEDIATE' ? `:${document.supplierOrderId}` : ''}`;
      const group = groups.get(key) ?? {
        id: encodeStatementId({ supplierId: document.supplierId, cycle: period.cycle, periodStart: period.periodStart, periodEndExclusive: period.periodEndExclusive, orderId: period.cycle === 'IMMEDIATE' ? document.supplierOrderId : undefined }),
        supplierId: document.supplierId, cycle: period.cycle, periodKey: document.settlementPeriodKey,
        periodStart: period.periodStart, periodEndExclusive: period.periodEndExclusive, lines: [], storeIds: new Set<string>(),
        paymentSummary: { pendingAmount: new Decimal(0), confirmedAmount: new Decimal(0) }, adjustmentAmount: new Decimal(0), adjustmentSettlementItemIds: [], adjustmentItems: [],
      };
      group.adjustmentAmount = group.adjustmentAmount.plus(document.amount);
      group.storeIds.add(document.storeId);
      const adjustmentSettlementItemId = encodeAdjustmentSettlementItemId(document.id, document.supplierOrderId, 'SUPPLIER');
      group.adjustmentSettlementItemIds.push(adjustmentSettlementItemId);
      group.adjustmentItems.push({ settlementItemId: adjustmentSettlementItemId, amount: new Decimal(document.amount).toFixed(2),
        adjustmentId: adjustmentDocumentViewId(document), supplierOrderId: document.supplierOrderId });
      groups.set(key, group);
    }

    const allGroups = [...groups.values()];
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
      return byPeriod || left.supplierId.localeCompare(right.supplierId);
    });
  }
}

function toLineView(order: StatementOrder, snapshot?: { goodsAmount: import('decimal.js').Decimal; freightAmount: import('decimal.js').Decimal; totalAmount: import('decimal.js').Decimal; sourceVersion: number }): SupplierStatementLineView {
  const goodsAmount = snapshot?.goodsAmount ?? new Decimal(order.supplyGoodsAmount);
  const freightAmount = snapshot?.freightAmount ?? order.shipments.reduce((sum, shipment) => sum.plus(shipment.freight), new Decimal(0));
  return {
    settlementItemId: encodeSettlementItemId('SUPPLIER_PAYABLE', order.id),
    supplierOrderId: order.id,
    supplierOrderNo: order.supplierOrderNo,
    nonDefaultSupplier: order.nonDefaultSupplier,
    storeId: order.storeId,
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

function toSummaryView(group: StatementGroup): SupplierStatementSummaryView {
  const goodsAmount = group.lines.reduce((sum, line) => sum.plus(line.goodsAmount), new Decimal(0));
  const freightAmount = group.lines.reduce((sum, line) => sum.plus(line.freightAmount), new Decimal(0));
  const totalAmount = goodsAmount.plus(freightAmount);
  const confirmedPaidAmount = group.paymentSummary.confirmedAmount;
  const pendingPaymentAmount = group.paymentSummary.pendingAmount;
  return {
    id: group.id,
    type: 'SUPPLIER_TOTAL',
    supplierId: group.supplierId,
    cycle: group.cycle,
    periodKey: group.periodKey,
    periodStart: group.periodStart,
    periodEndExclusive: group.periodEndExclusive,
    settlementStatus: toSettlementStatus(group),
    goodsAmount: goodsAmount.toFixed(2),
    freightAmount: freightAmount.toFixed(2),
    totalAmount: totalAmount.toFixed(2),
    confirmedPaidAmount: confirmedPaidAmount.toFixed(2),
    pendingPaymentAmount: pendingPaymentAmount.toFixed(2),
    payableAmount: Decimal.max(totalAmount.plus(Decimal.max(group.adjustmentAmount, 0)).minus(confirmedPaidAmount).minus(pendingPaymentAmount), 0).toFixed(2),
    adjustmentAmount: group.adjustmentAmount.toFixed(2),
    adjustmentSettlementItemIds: group.adjustmentSettlementItemIds,
    adjustmentItems: group.adjustmentItems,
    storeCount: group.storeIds.size,
    lineCount: group.lines.length,
    nonDefaultSupplier: group.lines.some(line => line.nonDefaultSupplier),
  };
}

function toSettlementStatus(group: StatementGroup): SupplierStatementStatus {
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
  supplierId: string;
  cycle: SettlementCycle;
  periodStart: string;
  periodEndExclusive: string;
  orderId?: string;
}): string {
  return Buffer.from(JSON.stringify(input)).toString('base64url');
}

function decodeStatementId(id: string): {
  supplierId: string;
  cycle: SettlementCycle;
  periodStart: string;
  periodEndExclusive: string;
} {
  try {
    const parsed = JSON.parse(Buffer.from(id, 'base64url').toString('utf8')) as {
      supplierId?: unknown;
      cycle?: unknown;
      periodStart?: unknown;
      periodEndExclusive?: unknown;
    };
    if (
      typeof parsed.supplierId === 'string' &&
      validateUuid('supplierId', parsed.supplierId).length === 0 &&
      (parsed.cycle === 'WEEKLY' || parsed.cycle === 'HALF_MONTHLY' || parsed.cycle === 'MONTHLY' || parsed.cycle === 'IMMEDIATE') &&
      typeof parsed.periodStart === 'string' &&
      typeof parsed.periodEndExclusive === 'string'
    ) {
      return {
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
    code: 'SUPPLIER_STATEMENT_NOT_FOUND',
    message: 'Supplier statement was not found',
  });
}
