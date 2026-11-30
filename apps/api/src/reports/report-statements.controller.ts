import { BadRequestException, Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { BusinessScopeGuard } from '../auth/business-scope.guard.js';
import { RequireRoles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { AllowAssignedStores, ASSIGNED_STORE_ROLES, storeFilter } from '../auth/store-scope.js';
import { DatabaseService } from '../database/database.service.js';
import { DirectStatementsService } from '../direct-statements/direct-statements.service.js';
import { StoreStatementsService } from '../store-statements/store-statements.service.js';
import { SupplierStatementsService } from '../supplier-statements/supplier-statements.service.js';
import { displaySalesUnitName, readUnitDisplayNames } from '../catalog/transaction-units.js';
import { parseFilters, scopedFilters } from './reports.controller.js';
import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';

@Controller('reports/statements')
@UseGuards(AuthGuard, RolesGuard, BusinessScopeGuard)
@AllowAssignedStores()
@RequireRoles('GENERAL_MANAGER', 'REGION_CHEF', 'ADMIN', 'HQ_FINANCE', 'PURCHASER', 'STORE', 'STORE_FINANCE', 'SUPPLIER', ...ASSIGNED_STORE_ROLES)
export class ReportStatementsController {
  constructor(private readonly db: DatabaseService, private readonly direct: DirectStatementsService,
    private readonly stores: StoreStatementsService, private readonly suppliers: SupplierStatementsService) {}

  @Get()
  async list(@Query() query: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    const filters = scopedFilters(parseFilters(query, true), request);
    if ((Date.parse(filters.to!) - Date.parse(filters.from!)) / 86400000 > 92) throw new BadRequestException({ code: 'REPORT_RANGE_TOO_LARGE', message: '统计区间不能超过三个月' });
    const supplier = filters.amountBasis === 'SUPPLIER_RECEIVABLE';
    const [direct, company, names, storeNames] = await Promise.all([
      this.direct.list(filters),
      supplier ? this.suppliers.list({ supplierId: filters.supplierId }) : this.stores.list(filters),
      this.db.client.supplier.findMany({ where: { id: filters.supplierId }, select: { id: true, name: true } }),
      this.db.client.store.findMany({ where: { id: storeFilter(filters.storeId, filters.storeIds) }, select: { id: true, name: true } }),
    ]);
    const rows = [...direct.map(row => ({ ...row, kind: 'DIRECT' })), ...company.map(row => ({ ...row, kind: supplier ? 'SUPPLIER' : 'STORE' }))];
    const result = [];
    for (const row of rows) {
      if (row.cycle === 'IMMEDIATE' || row.periodStart > filters.to! || row.periodEndExclusive <= filters.from!) continue;
      // Supplier company bills can cover multiple stores. Filter by membership, never prorate paid money.
      if (supplier && filters.storeId && row.kind === 'SUPPLIER') {
        const detail = await this.suppliers.get(row.id, request.auth?.user.scope);
        if (!detail.lines.some(line => line.storeId === filters.storeId)) continue;
      }
      const storeId = 'storeId' in row ? row.storeId : null;
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      result.push({ ...row, supplierName: names.find(name => name.id === row.supplierId)?.name ?? '',
        storeName: storeNames.find(name => name.id === storeId)?.name ?? '', wholeSupplierBill: row.kind === 'SUPPLIER',
        periodClosed: row.periodEndExclusive <= today });
    }
    const confirmationDocs = await this.db.client.periodicStatement?.findMany({ where: { storeId: storeFilter(filters.storeId, filters.storeIds), supplierId: filters.supplierId, ...(supplier ? { kind: 'DIRECT' } : {}), periodStart: { lte: filters.to }, periodEndExclusive: { gt: filters.from } }, select: { id: true, statementNo: true, kind: true, storeId: true, supplierId: true, cycle: true, periodStart: true, periodEndExclusive: true, stage: true, batch: true }, orderBy: { batch: 'asc' } }) ?? [];
    result.sort((a, b) => b.periodStart.localeCompare(a.periodStart) || a.supplierName.localeCompare(b.supplierName) || a.id.localeCompare(b.id));
    const withConfirmations = result.map(row => ({ ...row, confirmationDocuments: confirmationDocs.filter(doc => doc.kind === row.kind && doc.storeId === ('storeId' in row ? row.storeId : undefined) && doc.supplierId === row.supplierId && doc.cycle === row.cycle && doc.periodStart === row.periodStart && doc.periodEndExclusive === row.periodEndExclusive) }));
    result.sort((a, b) => b.periodStart.localeCompare(a.periodStart) || a.supplierName.localeCompare(b.supplierName) || a.id.localeCompare(b.id));
    const pending = await this.db.client.supplierOrder.findMany({ where: {
      storeId: storeFilter(filters.storeId, filters.storeIds), supplierId: filters.supplierId,
      status: { in: ['PUSHED', 'ACCEPTED', 'PARTIAL_SHIPPED', 'SHIPPED'] }, settlementMode: { in: ['COMPANY_TERM', 'SUPPLIER_TERM'] },
      firstShippedAt: { gte: new Date(`${filters.from}T00:00:00+08:00`), lt: new Date(Date.parse(`${filters.to}T00:00:00+08:00`) + 86400000) },
    }, select: { id: true, supplierOrderNo: true, supplier: { select: { name: true } }, store: { select: { name: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    return { statements: withConfirmations, inTransitOrders: pending.map(row => ({ id: row.id, supplierOrderNo: row.supplierOrderNo, supplierName: row.supplier.name, storeName: row.store.name })),
      payableAmount: result.reduce((total, row) => total.plus(row.payableAmount), new Decimal(0)).toFixed(2),
      pendingPaymentAmount: result.reduce((total, row) => total.plus(row.pendingPaymentAmount), new Decimal(0)).toFixed(2) };
  }

  @Get(':kind/:id')
  async detail(@Param('kind') kind: string, @Param('id') id: string, @Req() request: AuthenticatedRequest) {
    const filters = scopedFilters({}, request), supplier = filters.amountBasis === 'SUPPLIER_RECEIVABLE';
    if (!['DIRECT', 'STORE', 'SUPPLIER'].includes(kind) || (supplier && kind === 'STORE') || (!supplier && kind === 'SUPPLIER')) {
      throw new BadRequestException({ code: 'INVALID_STATEMENT_KIND', message: '账单类型不适用于当前身份' });
    }
    const detail = kind === 'DIRECT' ? await this.direct.get(id, request.auth?.user.scope)
      : kind === 'STORE' ? await this.stores.get(id, request.auth?.user.scope) : await this.suppliers.get(id, request.auth?.user.scope);
    const orders = await this.db.client.supplierOrder.findMany({ where: { id: { in: detail.lines.map(line => line.supplierOrderId) },
      storeId: storeFilter(filters.storeId, filters.storeIds), supplierId: filters.supplierId },
      include: { store: { select: { name: true } }, supplier: { select: { name: true } },
        items: { include: { product: { select: { name: true } } } },
        shipments: { where: { withdrawnAt: null }, select: { shipmentNo: true, receipts: { where: { isCurrent: true, hasException: true }, select: { note: true, exceptionStatus: true, exceptionResponse: true, exceptionResolution: true, exceptionReplies: { select: { id: true, note: true, decision: true, createdAt: true }, orderBy: { createdAt: 'asc' } } } } } } } });
    const names = await readUnitDisplayNames(this.db.client as Prisma.TransactionClient, orders.flatMap(order => order.items.map(item => item.unitSnapshot)));
    const products = new Map<string, { key: string; productName: string; unitName: string; quantity: Decimal }>();
    const lines = detail.lines.map(line => {
      const order = orders.find(order => order.id === line.supplierOrderId);
      const items = (order?.items ?? []).map(item => {
        const unitName = displaySalesUnitName(item.unitSnapshot, names) ?? '历史单位未记录';
        const unitId = (item.unitSnapshot as { salesUnitId?: string } | null)?.salesUnitId ?? 'legacy';
        const key = `${item.productId}:${unitId}`;
        const row = products.get(key) ?? { key, productName: item.product.name, unitName, quantity: new Decimal(0) };
        row.quantity = row.quantity.plus(item.receivedQuantity); products.set(key, row);
        return { id: item.id, productName: item.product.name, unitName, quantity: item.receivedQuantity.toString() };
      });
      return { supplierOrderId: line.supplierOrderId, supplierOrderNo: line.supplierOrderNo, goodsAmount: line.goodsAmount, freightAmount: line.freightAmount, totalAmount: line.totalAmount,
        storeName: order?.store.name ?? '', supplierName: order?.supplier.name ?? '', items,
        exceptions: (order?.shipments ?? []).flatMap(batch => batch.receipts.map(receipt => ({ shipmentNo: batch.shipmentNo, note: receipt.note, status: receipt.exceptionStatus, response: receipt.exceptionResponse, resolution: receipt.exceptionResolution, actions: receipt.exceptionReplies.map(reply => ({ id: reply.id, note: reply.note, decision: reply.decision, createdAt: reply.createdAt.toISOString() })) }))) };
    });
    return { ...detail, lines, products: [...products.values()].map(row => ({ ...row, quantity: row.quantity.toString() })) };
  }
}
