import { stageLabels } from '../periodic-statements/periodic-policy.js';
import { Injectable } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { DatabaseService } from '../database/database.service.js';
import { storeFilter } from '../auth/store-scope.js';
import { settledReceiptQuantity } from '../supplier-orders/fulfillment-status.js';
import { orderEvidence, orderEvidenceInclude } from '../common/order-evidence.js';
import { displaySalesUnitName, readUnitDisplayNames } from '../catalog/transaction-units.js';
import { settlementPeriod, type SettlementCycle } from '../../../../packages/domain/src/settlement-period.js';
import type { SettlementLedger, LedgerOrder } from '../../../../packages/domain/src/settlement-ledger.js';
import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';
import type { ReportFilters } from './reports.service.js';

@Injectable()
export class SettlementLedgersService {
  constructor(private readonly database: DatabaseService) {}
  async list(filters: ReportFilters, includeCosts = false, category: 'TERM' | 'OTHER' = 'TERM'): Promise<SettlementLedger[]> {
    const orders = await this.database.client.supplierOrder.findMany({ where: {
      storeId: storeFilter(filters.storeId, filters.storeIds), supplierId: filters.supplierId,
      ...(category === 'TERM' ? { settlementMode: { in: ['COMPANY_TERM', 'SUPPLIER_TERM'] as const }, settlementCycleSnapshot: { not: 'IMMEDIATE' } } : { OR: [{ settlementMode: { in: ['STORED_VALUE', 'CREDIT'] as const } }, { settlementCycleSnapshot: 'IMMEDIATE' }] }),
      status: { in: ['PARTIAL_SHIPPED', 'SHIPPED', 'COMPLETED'] },
      // Read at most the intersecting boundary cycles as well as the selected dates.
      firstShippedAt: { gte: new Date(Date.parse(`${filters.from}T00:00:00+08:00`) - 31 * 86400000), lt: new Date(Date.parse(`${filters.to}T00:00:00+08:00`) + 32 * 86400000) },
    }, include: { store: { select: { name: true } }, supplier: { select: { name: true } },
      items: { include: { product: { select: { name: true, category: { select: { name: true } } } }, shipmentItems: { include: { gapAllocations: true } } } },
      shipments: { where: { withdrawnAt: null }, include: { receipts: { where: { isCurrent: true }, select: { hasException: true, exceptionStatus: true } } } },
      fundingAllocations: { where: { active: true } },
      settlementItemSnapshots: true, paymentAllocations: { where: { state: { in: ['RESERVED', 'CONFIRMED'] } } },
    }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    const evidence = orders.length ? await this.database.client.shipment.findMany({ ...orderEvidenceInclude, where: { withdrawnAt: null, supplierOrderId: { in: orders.map(order => order.id) } } }) : [];
    // Include only the public reason, never the audit payload containing both price sides.
    const priceNotes = orders.length ? await this.database.client.auditLog.findMany({
      where: { entityType: 'SupplierOrder', entityId: { in: orders.map(order => order.id) }, action: 'supplier-order.manual-price' },
      select: { id: true, entityId: true, reason: true, createdAt: true, actor: { select: { displayName: true } } },
      orderBy: { createdAt: 'asc' },
    }) : [];
    const names = await readUnitDisplayNames(this.database.client as Prisma.TransactionClient, orders.flatMap(order => order.items.map(item => item.unitSnapshot)));
    const statements = category==='TERM' && orders.length ? await this.database.client.periodicStatement.findMany({where:{storeId:{in:orders.map(order=>order.storeId)},supplierId:{in:orders.map(order=>order.supplierId)}},select:{id:true,storeId:true,supplierId:true,kind:true,cycle:true,periodStart:true,stage:true,workflowVersion:true,batch:true},orderBy:[{batch:'desc'}]}) : [];
    const groups = new Map<string, SettlementLedger>();
    for (const order of orders) {
      const period = settlementPeriod(category === 'OTHER' ? 'IMMEDIATE' : order.settlementCycleSnapshot as SettlementCycle, order.firstShippedAt!);
      if (period.startDate > filters.to! || period.endDate < filters.from!) continue;
      const supplierView = filters.amountBasis === 'SUPPLIER_RECEIVABLE';
      const supplyBasis = supplierView && order.settlementMode !== 'SUPPLIER_TERM';
      const kind = order.settlementMode === 'SUPPLIER_TERM' ? 'DIRECT' : supplyBasis ? 'SUPPLIER_PAYABLE' : 'STORE_RECEIVABLE';
      const id = Buffer.from(JSON.stringify([order.storeId, order.supplierId, kind, period.cycle, period.startDate, ...(category === 'OTHER' ? [order.id] : [])])).toString('base64url');
      const group = groups.get(id) ?? { id, storeId: order.storeId, storeName: order.store.name, supplierId: order.supplierId, supplierName: order.supplier.name, cycle: period.cycle, periodStart: period.startDate, periodEnd: period.endDate,
        category, settlementMode: order.settlementMode,
        amountBasis: supplyBasis ? 'SUPPLY' : 'SALES', fulfillmentStatus: 'COMPLETED', paymentStatus: 'OPEN', confirmedAmount: '0.00', estimatedAmount: '0.00', forecastAmount: '0.00', confirmedPaidAmount: '0.00', pendingPaymentAmount: '0.00', payableAmount: '0.00', overpaidAmount: '0.00',
        ...(includeCosts && kind !== 'DIRECT' ? { confirmedProfit: '0.00', estimatedProfit: '0.00' } : {}), orders: [], products: [] } as SettlementLedger;
      const provisional = order.status !== 'COMPLETED';
      const items = order.items.map(item => {
        const replacements = item.shipmentItems.reduce((sum, shipment) => sum.plus(shipment.gapAllocations.reduce((amount, gap) => amount.plus(gap.quantity), new Decimal(0))), new Decimal(0));
        const quantity = provisional ? Decimal.max(0, Decimal.min(item.confirmedQuantity ?? item.quantity, new Decimal(item.shippedQuantity).minus(replacements))) : settledReceiptQuantity(item);
        const sales = quantity.mul(item.salesUnitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP), supply = quantity.mul(item.supplyUnitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        return { id: item.id, productName: item.product.name, categoryName: item.product.category.name, unitName: displaySalesUnitName(item.unitSnapshot, names) ?? '历史单位未记录',
          orderedQuantity: item.quantity.toString(), shippedQuantity: item.shippedQuantity.toString(), receivedQuantity: item.receivedQuantity.toString(), normalLossQuantity: item.normalLossQuantity.toString(), quantity: quantity.toString(),
          unitPrice: (supplyBasis ? item.supplyUnitPrice : item.salesUnitPrice).toFixed(2), amount: (supplyBasis ? supply : sales).toFixed(2),
          ...(includeCosts ? { salesAmount: sales.toFixed(2), supplyAmount: supply.toFixed(2), profit: sales.minus(supply).toFixed(2) } : {}) };
      });
      const freight = order.shipments.reduce((sum, batch) => sum.plus(batch.freight), new Decimal(0));
      const goods = items.reduce((sum, item) => sum.plus(item.amount), new Decimal(0));
      const line: LedgerOrder = { id: order.id, supplierOrderNo: order.supplierOrderNo, createdAt: order.createdAt.toISOString(), firstShippedAt: order.firstShippedAt!.toISOString(), completedAt: order.completedAt?.toISOString() ?? null, status: order.status, provisional,
        hasException: order.shipments.some(batch => batch.receipts.some(receipt => receipt.hasException)), goodsAmount: goods.toFixed(2), freightAmount: freight.toFixed(2), totalAmount: goods.plus(freight).toFixed(2),
        frozenAmount: order.settlementItemSnapshots.find(snapshot => snapshot.kind === kind)?.totalAmount.toFixed(2), items, evidence: [...orderEvidence(evidence.filter(batch => batch.supplierOrderId === order.id)), ...priceNotes.filter(note => note.entityId === order.id).map(note => ({ id: note.id, label: `结算改价 · ${note.actor.displayName} · ${note.createdAt.toISOString()}`, note: note.reason, files: [] }))] };
      group.orders.push(line);
      const amountKey = provisional ? 'estimatedAmount' : 'confirmedAmount';
      group[amountKey] = new Decimal(group[amountKey]).plus(line.totalAmount).toFixed(2);
      if (provisional) group.fulfillmentStatus = 'IN_TRANSIT';
      if (includeCosts && kind !== 'DIRECT') { const key = provisional ? 'estimatedProfit' : 'confirmedProfit'; group[key] = items.reduce((sum, item) => sum.plus(item.profit ?? 0), new Decimal(group[key]!)).toFixed(2); }
      for (const allocation of order.paymentAllocations) {
        if (!supplyBasis && ['STORED_VALUE', 'CREDIT'].includes(order.settlementMode)) continue;
        let key; try { key = JSON.parse(Buffer.from(allocation.settlementItemId, 'base64url').toString()) as { kind: string; adjustmentSide?: string }; } catch { continue; }
        if (key.kind !== kind && !(key.kind === 'ADJUSTMENT' && key.adjustmentSide === (supplyBasis ? 'SUPPLIER' : 'STORE'))) continue;
        const field = allocation.state === 'CONFIRMED' ? 'confirmedPaidAmount' : 'pendingPaymentAmount';
        group[field] = new Decimal(group[field]).plus(allocation.amount).toFixed(2);
      }
      if (!supplyBasis && ['STORED_VALUE', 'CREDIT'].includes(order.settlementMode)) {
        // This side was funded through the account ledger, not a second cash payment.
        const accountPaid = (order.fundingAllocations ?? []).reduce((sum, allocation) => sum.plus(allocation.netPaid), new Decimal(0));
        group.confirmedPaidAmount = new Decimal(group.confirmedPaidAmount).plus(accountPaid).toFixed(2);
      }
      for (const [index, item] of items.entries()) {
        const source = order.items[index]!;
        const unitId = (source.unitSnapshot as { salesUnitId?: string } | null)?.salesUnitId ?? `legacy:${source.id}`;
        const key = `${source.productId}:${unitId}`;
        let product = group.products.find(row => row.key === key);
        if (!product) { product = { key, productName: item.productName, categoryName: item.categoryName, unitName: item.unitName, quantity: '0', confirmedQuantity: '0', estimatedQuantity: '0' }; group.products.push(product); }
        product.quantity = new Decimal(product.quantity).plus(item.quantity).toString();
        const field = provisional ? 'estimatedQuantity' : 'confirmedQuantity'; product[field] = new Decimal(product[field]).plus(item.quantity).toString();
      }
      groups.set(id, group);
    }
    return [...groups.values()].map(group => {
      const documents=statements.filter(row=>row.storeId===group.storeId&&row.supplierId===group.supplierId&&row.cycle===group.cycle&&row.periodStart===group.periodStart&&(row.kind==='DIRECT')===(group.settlementMode==='SUPPLIER_TERM')&&!(group.amountBasis==='SUPPLY'&&row.workflowVersion===1&&row.kind==='STORE'));
      const document=documents.find(row=>!['APPROVED','PAID'].includes(row.stage))??documents[0];
      if(document){group.statementId=document.id;group.approvalStage=document.stage;group.approvalStageLabel=stageLabels[document.stage]??document.stage;}
      group.forecastAmount = new Decimal(group.confirmedAmount).plus(group.estimatedAmount).toFixed(2);
      group.payableAmount = Decimal.max(0, new Decimal(group.confirmedAmount).minus(group.confirmedPaidAmount).minus(group.pendingPaymentAmount)).toFixed(2);
      group.overpaidAmount = Decimal.max(0, new Decimal(group.confirmedPaidAmount).minus(group.confirmedAmount)).toFixed(2);
      group.paymentStatus = new Decimal(group.confirmedPaidAmount).gte(group.confirmedAmount) && new Decimal(group.confirmedAmount).gt(0) ? 'SETTLED' : new Decimal(group.confirmedPaidAmount).gt(0) ? 'PARTIAL' : 'OPEN';
      group.products.sort((a, b) => new Decimal(b.quantity).comparedTo(a.quantity) || a.productName.localeCompare(b.productName));
      return group;
    }).sort((a, b) => b.periodStart.localeCompare(a.periodStart) || a.supplierName.localeCompare(b.supplierName) || a.storeName.localeCompare(b.storeName));
  }
}
