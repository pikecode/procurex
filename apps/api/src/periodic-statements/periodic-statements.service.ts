import { billingInbox } from './billing-inbox.js';
import { manualPriceMarks, mergeEvidence } from './statement-display.js';
import { orderEvidence, orderEvidenceInclude, type OrderEvidence } from '../common/order-evidence.js';
import { decideBilling, type BillingDecision } from './billing-actions.js';
import { generateBillingDocuments, type BillingContent } from './billing-generation.js';
import { billingStages, isStoreStatementView } from './periodic-policy.js';
import { settledReceiptQuantity } from '../supplier-orders/fulfillment-status.js';
import { randomUUID, createHash } from 'node:crypto';
import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, type OnModuleInit, type OnModuleDestroy } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import type { Prisma, PeriodicStatement } from '../../../../packages/backend/generated/prisma/client.js';
import { DatabaseService } from '../database/database.service.js';
import { DirectStatementsService } from '../direct-statements/direct-statements.service.js';
import { StoreStatementsService } from '../store-statements/store-statements.service.js';
import { assignedStoreIds, storeFilter } from '../auth/store-scope.js';
import { displaySalesUnitName, readUnitDisplayNames, readUnitSnapshot } from '../catalog/transaction-units.js';
import { lockPricePublication } from '../pricing/price-checkpoint.js';
import { visibleStatement, assertStatementScope, canConfirmStatement, canGenerateStatements, nextStatementStage, shanghaiDay, stageLabels, type StatementActor } from './periodic-policy.js';
const conflict = (message: string): never => { throw new ConflictException({ code: 'STATEMENT_CHANGED', message }); };
type ContentLine = { settlementItemId: string; supplierOrderId: string; supplierOrderNo: string; goodsAmount: string; freightAmount: string; totalAmount: string; sourceRevision: number; goodsReconciliationAmount?: string; nonDefaultSupplier?: boolean; items: Array<{ id: string; productId: string; productName: string; unitId: string | null; unitName: string; quantity: string; unitPrice: string; amount: string }>; exceptions: unknown[] };
export type StatementContent = { lines: ContentLine[]; adjustments: Array<{ settlementItemId: string; amount: string; supplierOrderId: string; supplierOrderNo?: string; reason?: string; originalPeriodKey?: string }> };
@Injectable()
export class PeriodicStatementsService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<unknown>;
  private readonly logger = new Logger(PeriodicStatementsService.name);
  constructor(private readonly database: DatabaseService) {}
  onModuleInit() { if (process.env.PERIODIC_STATEMENTS_AUTO_GENERATE === 'off') return; this.timer = setInterval(() => { void this.tick(); }, 60_000); this.timer.unref(); }
  async onModuleDestroy() { if (this.timer) clearInterval(this.timer); await this.running; }
  tick() {
    if (!this.running) this.running = this.generate().catch(error => this.logger.error('账期自动出账失败，可重试', (error as Error).message)).finally(() => { this.running = undefined; });
    return this.running;
  }
  async generate(actor?: StatementActor, now = new Date()) {
    if (actor && !canGenerateStatements(actor)) throw new ForbiddenException();
    const legacy = await this.generateLegacy(actor, now, true);
    const result = await this.database.client.$transaction(async tx => {
      await lockPricePublication(tx, true);
      const locked = await tx.$queryRaw<Array<{ locked: boolean }>>`SELECT pg_try_advisory_xact_lock(810092) AS locked`;
      if (!locked[0]?.locked) return {createdCount:0,busy:true};
      const rows = await generateBillingDocuments(tx, actor, now);
      for (const row of rows) { await this.notify(tx,row); if(actor) await this.audit(tx,actor,row.id,'billing.generate',{version:row.version,workflowVersion:2}); }
      return {createdCount:rows.length,busy:false};
    }, {timeout:60000});
    return {createdCount:legacy.createdCount+result.createdCount,busy:legacy.busy||result.busy};
  }
  async generateLegacy(actor?: StatementActor, now = new Date(), existingOnly = false) {
    if (actor && !canGenerateStatements(actor)) throw new ForbiddenException();
    const today = shanghaiDay(now);
    return this.database.client.$transaction(async tx => {
      await lockPricePublication(tx);
      const locked = await tx.$queryRaw<Array<{ locked: boolean }>>`SELECT pg_try_advisory_xact_lock(810092) AS locked`;
      if (!locked[0]?.locked) return { createdCount: 0, busy: true };
      const scope = actor?.scope;
      const filters = scope?.type === 'MULTI_STORE' ? { storeIds: assignedStoreIds(scope) } : {};
      const database = { client: tx } as unknown as DatabaseService;
      const summaries = [...(await new DirectStatementsService(database).list(filters)).map(row => ({ ...row, kind: 'DIRECT' })), ...(await new StoreStatementsService(database).list(filters)).map(row => ({ ...row, kind: 'STORE' }))];
      let createdCount = 0;
      for (const summary of summaries) {
        if (existingOnly && !await tx.periodicStatement.findFirst({where:{workflowVersion:1,kind:summary.kind,storeId:summary.storeId,supplierId:summary.supplierId,cycle:summary.cycle,periodStart:summary.periodStart,periodEndExclusive:summary.periodEndExclusive}})) continue;
        if (summary.cycle === 'IMMEDIATE' || summary.periodEndExclusive > today) continue;
        const bill = summary.kind === 'DIRECT' ? await new DirectStatementsService(database).get(summary.id, scope) : await new StoreStatementsService(database).get(summary.id, scope);
        const allIds = [...bill.lines.map(line => line.settlementItemId), ...bill.adjustmentItems.map(item => item.settlementItemId)];
        const used = new Set((await tx.periodicStatementLine.findMany({ where: { settlementItemId: { in: allIds } }, select: { settlementItemId: true } })).map(row => row.settlementItemId));
        const selectedLines = bill.lines.filter(line => !used.has(line.settlementItemId));
        const selectedAdjustments = bill.adjustmentItems.filter(item => !used.has(item.settlementItemId));
        if (!selectedLines.length && !selectedAdjustments.length) continue;
        const decodeOrderId = (id: string): string => (JSON.parse(Buffer.from(id, 'base64url').toString()) as { supplierOrderId: string }).supplierOrderId;
        const orderIds = [...new Set([...selectedLines.map(line => line.supplierOrderId), ...selectedAdjustments.map(item => decodeOrderId(item.settlementItemId))])].sort();
        for (const id of orderIds) await tx.$queryRaw`SELECT id FROM "SupplierOrder" WHERE id = ${id}::uuid FOR UPDATE`;
        const orders = await tx.supplierOrder.findMany({ where: { id: { in: orderIds } }, include: { store: { select: { name: true } }, supplier: { select: { name: true } }, shipments: { where: { withdrawnAt: null }, include: { receipts: { where: { isCurrent: true, hasException: true }, select: { note: true, exceptionStatus: true, exceptionResponse: true, exceptionResolution: true } } } }, items: { include: { product: { select: { name: true } } } } } });
        const names = await readUnitDisplayNames(tx, orders.flatMap(order => order.items.map(item => item.unitSnapshot)));
        const lines: ContentLine[] = [];
        for (const line of selectedLines) {
          const order = orders.find(order => order.id === line.supplierOrderId)!;
          if (order.status !== 'COMPLETED') conflict('订单状态已变化，请重新生成结算单');
          const existing = await tx.settlementItemSnapshot.findUnique({ where: { settlementItemId: line.settlementItemId } });
          if (!existing && order.version !== line.sourceRevision) conflict('订单金额版本已变化，请重新生成结算单');
          await tx.settlementItemSnapshot.createMany({ data: [{ settlementItemId: line.settlementItemId, supplierOrderId: order.id, kind: summary.kind === 'DIRECT' ? 'DIRECT' : 'STORE_RECEIVABLE', goodsAmount: line.goodsAmount, freightAmount: line.freightAmount, totalAmount: line.totalAmount, sourceVersion: line.sourceRevision }, ...(summary.kind === 'STORE' ? [{ settlementItemId: Buffer.from(JSON.stringify({ kind: 'SUPPLIER_PAYABLE', supplierOrderId: order.id })).toString('base64url'), supplierOrderId: order.id, kind: 'SUPPLIER_PAYABLE', goodsAmount: order.supplyGoodsAmount.toFixed(2), freightAmount: line.freightAmount, totalAmount: order.supplyGoodsAmount.plus(line.freightAmount).toFixed(2), sourceVersion: order.version }] : [])], skipDuplicates: true });
          lines.push({ settlementItemId: line.settlementItemId, supplierOrderId: order.id, supplierOrderNo: order.supplierOrderNo, goodsAmount: line.goodsAmount, freightAmount: line.freightAmount, totalAmount: line.totalAmount, sourceRevision: line.sourceRevision, nonDefaultSupplier: order.nonDefaultSupplier,
            items: order.items.map(item => ({ id: item.id, productId: item.productId, productName: item.product.name, unitId: readUnitSnapshot(item.unitSnapshot)?.salesUnitId ?? null, unitName: displaySalesUnitName(item.unitSnapshot, names) ?? '历史单位未记录', quantity: settledReceiptQuantity(item).toString(), receivedQuantity: item.receivedQuantity.toString(), normalLossQuantity: (item.normalLossQuantity ?? 0).toString(), unitPrice: item.salesUnitPrice.toString(), amount: settledReceiptQuantity(item).mul(item.salesUnitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2) })),
            exceptions: order.shipments.flatMap(batch => batch.receipts.map(receipt => ({ shipmentNo: batch.shipmentNo, note: receipt.note, status: receipt.exceptionStatus, response: receipt.exceptionResponse, resolution: receipt.exceptionResolution }))) });
        }
        for (const line of lines) {
          const itemAmount = line.items.reduce((total, item) => total.plus(item.amount), new Decimal(0));
          line.goodsReconciliationAmount = new Decimal(line.goodsAmount).minus(itemAmount).toFixed(2);
        }
        const adjustmentIds = selectedAdjustments.map(item => (JSON.parse(Buffer.from(item.settlementItemId, 'base64url').toString()) as { adjustmentDocumentId: string }).adjustmentDocumentId);
        const adjustmentSources = await tx.adjustmentDocument.findMany({ where: { id: { in: adjustmentIds } } });
        const content: StatementContent = { lines, adjustments: selectedAdjustments.map(item => {
          const sourceId = (JSON.parse(Buffer.from(item.settlementItemId, 'base64url').toString()) as { adjustmentDocumentId: string }).adjustmentDocumentId;
          const source = adjustmentSources.find(row => row.id === sourceId);
          const supplierOrderId = decodeOrderId(item.settlementItemId);
          return { ...item, supplierOrderId, supplierOrderNo: orders.find(order => order.id === supplierOrderId)?.supplierOrderNo,
            originalPeriodKey: source?.originalPeriodKey, reason: source?.sourceDiscrepancyId ? '收货差异调整' : source?.sourceRejectedOrderId ? '拒单退款调整' : source?.shipmentAdjustmentKind === 'RECEIPT_SETTLEMENT' ? '收货结算数量调整' : source?.sourceShipmentId ? '发货或运费调整' : source?.sourcePriceChangeId ? '价格调整' : '结算差额调整' };
        }) };
        const sourceKey = `${summary.kind}:${summary.storeId}:${summary.supplierId}:${summary.cycle}:${summary.periodStart}:${summary.periodEndExclusive}`;
        const previous = await tx.periodicStatement.aggregate({ where: { sourceKey }, _max: { batch: true } });
        const amount = (key: 'goodsAmount' | 'freightAmount') => lines.reduce((total, line) => total.plus(line[key]), new Decimal(0));
        const goods = amount('goodsAmount'), freight = amount('freightAmount'), adjustment = selectedAdjustments.reduce((total, item) => total.plus(item.amount), new Decimal(0));
        const doc = await tx.periodicStatement.create({ data: { statementNo: `PS${today.replaceAll('-', '')}${randomUUID().replaceAll('-', '').slice(0, 16).toUpperCase()}`, sourceKey, batch: (previous._max.batch ?? 0) + 1, kind: summary.kind, storeId: summary.storeId, supplierId: summary.supplierId,
          storeName: orders[0]?.store.name ?? '', supplierName: orders[0]?.supplier.name ?? summary.supplierName, cycle: summary.cycle, periodStart: summary.periodStart, periodEndExclusive: summary.periodEndExclusive,
          goodsAmount: goods, freightAmount: freight, adjustmentAmount: adjustment, totalAmount: goods.plus(freight).plus(adjustment), content: JSON.parse(JSON.stringify(content)) as Prisma.InputJsonValue,
          lines: { create: [...lines.map(line => ({ settlementItemId: line.settlementItemId, supplierOrderId: line.supplierOrderId })), ...content.adjustments.map(item => ({ settlementItemId: item.settlementItemId, supplierOrderId: item.supplierOrderId }))] } } });
        await this.notify(tx, doc);
        if (actor) await this.audit(tx, actor, doc.id, 'statement.generate', { version: doc.version });
        createdCount++;
      }
      return { createdCount, busy: false };
    }, { timeout: 60_000 });
  }
  private where(actor: StatementActor): Prisma.PeriodicStatementWhereInput {
    if (actor.roles.some(role => ['ADMIN', 'PURCHASER', 'HQ_FINANCE'].includes(role)) && (!actor.scope || actor.scope.type === 'COMPANY')) return {};
    if (actor.roles.includes('GENERAL_MANAGER') && actor.scope?.type === 'COMPANY') return {};
    if (actor.scope?.type === 'MULTI_STORE') return { storeId: storeFilter(undefined, assignedStoreIds(actor.scope)) };
    if (['STORE', 'STORE_FINANCE'].includes(actor.scope?.type ?? '') && actor.scope?.storeId) return { storeId: actor.scope.storeId };
    if (actor.roles.includes('SUPPLIER') && actor.scope?.supplierId) return { supplierId: actor.scope.supplierId, OR: [{kind:'DIRECT'},{workflowVersion:2}] };
    throw new ForbiddenException();
  }
  inbox(actor: StatementActor, now = new Date()) {
    return billingInbox(this.database.client, actor, this.where(actor), now);
  }
  async list(actor: StatementActor, query: { from?: string; to?: string; storeId?: string; supplierId?: string; todo?: boolean } = {}) {
    const rows = await this.database.client.periodicStatement.findMany({ where: { AND: [this.where(actor), { ...(query.storeId ? { storeId: query.storeId } : {}), ...(query.supplierId ? { supplierId: query.supplierId } : {}), ...(query.from && query.to ? { periodStart: { lte: query.to }, periodEndExclusive: { gt: query.from } } : {}) }] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    return rows.filter(row => !query.todo || canConfirmStatement(actor, row)).map(row => this.summary(row, actor));
  }
  private summary(row: PeriodicStatement, actor: StatementActor, storeDocumentOnly = false) {
    const store = row.workflowVersion === 2 && (storeDocumentOnly || isStoreStatementView(actor));
    const content = row.content as unknown as BillingContent;
    const amounts = store ? content.storeView : row;
    const dual = row.workflowVersion === 2 && !store && !actor.roles.includes('SUPPLIER');
    return { workflowVersion:row.workflowVersion, paymentRecordId: store ? null : row.paymentRecordId,
      priceLabel:row.workflowVersion===2&&!store&&row.kind!=='DIRECT'?'供货结算价':'门店结算价',
      ...(storeDocumentOnly
        ? { supplierReviewAmount: row.totalAmount.toFixed(2) } : {}),
      ...(dual?{storeSettlementAmount:content.storeView.totalAmount}:{}),
      canReturn:row.workflowVersion===2&&canConfirmStatement(actor,row)&&!['SETTLEMENT_PENDING','PAID'].includes(row.stage),
      actionLabel:row.workflowVersion===2?({SETTLEMENT_PENDING:'发起账单审核',MANAGER_REVIEW:'审核并提交供应商',SUPPLIER_CONFIRM:'确认账单',PAYMENT_REQUEST:'发起请款',FINANCE_REVIEW:'审核请款',PAYMENT_READY:'登记实际付款并结清'} as Record<string,string>)[row.stage]:undefined,
      id: row.id, statementNo: row.statementNo, kind: row.kind, storeId: row.storeId, supplierId: row.supplierId, storeName: row.storeName, supplierName: row.supplierName, cycle: row.cycle, periodStart: row.periodStart, periodEndExclusive: row.periodEndExclusive, batch: row.batch, stage: row.stage, stageLabel: stageLabels[row.stage], version: row.version, goodsAmount: new Decimal(amounts.goodsAmount).toFixed(2), freightAmount: new Decimal(amounts.freightAmount).toFixed(2), adjustmentAmount: new Decimal(amounts.adjustmentAmount).toFixed(2), totalAmount: new Decimal(amounts.totalAmount).toFixed(2), createdAt: row.createdAt.toISOString(), approvedAt: row.approvedAt?.toISOString() ?? null, canConfirm: canConfirmStatement(actor, row), canGenerate: canGenerateStatements(actor), canWithdraw: row.workflowVersion===1 && canGenerateStatements(actor) && !['PURCHASE', 'RETURNED', 'APPROVED'].includes(row.stage) };
  }
  async get(actor: StatementActor, id: string, client = 'WEB') {
    const row = await this.database.client.periodicStatement.findFirst({ where: { AND: [{ id }, this.where(actor)] }, include: { confirmations: { include: { evidenceFiles: { select: { id: true, filename: true, mimeType: true } } }, orderBy: { createdAt: 'asc' } }, lines: { select: { settlementItemId: true } } } });
    if (!row) throw new NotFoundException();
    // Display metadata is read live; immutable prices, quantities and totals are untouched.
    const source = row.content as unknown as { lines?: { supplierOrderId: string }[]; storeView?: { lines?: { supplierOrderId: string }[] } };
    const orderIds = [...new Set([...(source.lines || []), ...(source.storeView?.lines || [])].map(line => line.supplierOrderId))];
    const displayOrders = orderIds.length ? await this.database.client.supplierOrder.findMany({
      where: { id: { in: orderIds }, storeId: row.storeId, supplierId: row.supplierId },
      select: { id: true, createdAt: true, firstShippedAt: true, fulfillmentStatus: true, status: true, receiptReviewState: true, receiptReviewNote: true, deliveryNote: true,
        shipments: { ...orderEvidenceInclude, where: { withdrawnAt: null } } }
    }) : [];
    // Read only this public workflow's reason. Never expose generic audit before/after,
    // internal payment notes, pricing changes or actor scopes in an external bill.
    const publicStages: Record<string, string> = {
      'supplier-order.receipt-review': '采购收货审核', 'supplier-order.finish-delivery': '供应商结束发货',
      'supplier-order.raise-objection': '门店整单异议', 'supplier-order.respond-objection': '供应商整单异议回复',
      'supplier-order.confirm-receipt': '门店完成收货'
    };
    const reviews = orderIds.length ? await this.database.client.auditLog.findMany({
      where: { entityType: 'SupplierOrder', entityId: { in: displayOrders.map(order => order.id) }, action: { in: Object.keys(publicStages) } },
      select: { id: true, entityId: true, action: true, reason: true, createdAt: true, actor: { select: { displayName: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
    }) : [];
    const metadata = new Map(displayOrders.map(order => [order.id, {
      createdAt: order.createdAt.toISOString(), firstShippedAt: order.firstShippedAt?.toISOString(),
      lastShippedAt: order.shipments.map(batch => batch.shippedAt.toISOString()).sort().at(-1),
      receivedAt: order.shipments.flatMap(batch => batch.receipts.filter(receipt => receipt.isCurrent).map(receipt => receipt.createdAt.toISOString())).sort().at(-1),
      fulfillmentStatus: order.fulfillmentStatus, status: order.status, receiptReviewState: order.receiptReviewState,
      evidence: [...orderEvidence(order.shipments),
        ...([{action:'supplier-order.finish-delivery',note:order.deliveryNote}, {action:'supplier-order.receipt-review',note:order.receiptReviewNote}])
          .filter(item => item.note && !reviews.some(review => review.entityId === order.id && review.action === item.action && review.reason === item.note))
          .map(item => ({id:order.id+':'+item.action, label:publicStages[item.action]+' · 当前记录', note:item.note, files:[]})),
        ...reviews.filter(review => review.entityId === order.id && review.reason).map(review => ({
        id: review.id, label: `${publicStages[review.action]} · ${review.actor.displayName} · ${review.createdAt.toISOString()}`, note: review.reason, files: []
      }))]
    }]));
    const marks = await manualPriceMarks(this.database.client, [...metadata.keys()]);
    const enrich = <T>(value: T, side: 'SUPPLIER' | 'STORE'): T => {
      if (!value || typeof value !== 'object') return value;
      const content = value as T & { lines?: { supplierOrderId: string; evidence?: OrderEvidence; items: { id: string }[] }[]; storeView?: unknown };
      return { ...content, ...(Array.isArray(content.lines) ? { lines: content.lines.map(line => {
        const display = metadata.get(line.supplierOrderId);
        return { ...line, ...display, evidence: mergeEvidence(line.evidence, display?.evidence),
          items: line.items.map(item => ({ ...item, priceChange: marks[side].get(item.id) })) };
      }) } : {}),
        ...(content.storeView ? { storeView: enrich(content.storeView, 'STORE') } : {}) };
    };
    row.content = enrich(row.content, row.workflowVersion === 2 && row.kind === 'STORE' ? 'SUPPLIER' : 'STORE');
    // Limit the regional web document to the store side. Keep the supplier review
    // total separate, and preserve the existing mobile and notification contract.
    const storeDocumentOnly = client === 'WEB' && row.workflowVersion === 2 && row.kind === 'STORE'
      && actor.scope?.type === 'MULTI_STORE' && actor.roles.includes('REGION_FINANCE');
    const storeSide = storeDocumentOnly || isStoreStatementView(actor);
    const visibleContent = row.workflowVersion===2 ? (storeSide?(row.content as unknown as BillingContent).storeView:row.content as unknown as BillingContent):null;
    const visibleIds = visibleContent ? [...visibleContent.lines.map(line=>line.settlementItemId),...visibleContent.adjustments.map(line=>line.settlementItemId)] : row.lines.map(line=>line.settlementItemId);
    const allocations = await this.database.client.paymentAllocation.findMany({ where: { settlementItemId: { in: visibleIds }, state: { in: ['RESERVED', 'CONFIRMED'] } }, select: { amount: true, state: true } });
    const paid = allocations.filter(item => item.state === 'CONFIRMED').reduce((sum, item) => sum.plus(item.amount), new Decimal(0));
    const pending = allocations.filter(item => item.state === 'RESERVED').reduce((sum, item) => sum.plus(item.amount), new Decimal(0));
    const offsets=visibleContent?await this.database.client.differenceDisposalItem.findMany({where:{targetDebitItemId:{in:visibleIds},disposal:{status:{in:['PENDING','CONFIRMED']}}},select:{amount:true,disposal:{select:{status:true}}}}):[];
    const offset=offsets.reduce((sum,item)=>sum.plus(item.amount),new Decimal(0));
    const positiveGross=visibleContent?[...visibleContent.lines.map(line=>line.totalAmount),...visibleContent.adjustments.filter(line=>new Decimal(line.amount).gt(0)).map(line=>line.amount)].reduce((sum,value)=>sum.plus(value),new Decimal(0)):row.totalAmount;
    const related = await this.database.client.periodicStatement.findMany({ where: { sourceKey: row.sourceKey, id: { not: id } }, orderBy: { batch: 'asc' } });
    const candidates = await this.actors(this.database.client as Prisma.TransactionClient);
    const missingStages = (row.workflowVersion===2?billingStages.filter(stage=>stage!=='PAID'):['PURCHASE', 'CHEF', 'COMPANY_FINANCE', 'STORE_FINANCE', 'DIRECTOR']).filter(stage => !candidates.some(candidate => !candidate.roles.includes('ADMIN') && canConfirmStatement(candidate, { ...row, stage })));
    const canExportBoth = row.workflowVersion === 2 && row.kind === 'STORE' &&
      actor.scope?.type === 'COMPANY' && (actor.roles.includes('PURCHASER') || (client === 'WEB' && actor.roles.includes('HQ_FINANCE'))) && !actor.roles.includes('SUPPLIER');
    return { ...this.summary(row, actor, storeDocumentOnly),
      ...(canExportBoth ? { storeDocument: (row.content as unknown as BillingContent).storeView } : {}),
      content: row.workflowVersion===2 ? (storeSide?(row.content as unknown as BillingContent).storeView:(({storeView,...view})=>view)(row.content as unknown as BillingContent)) : row.content as unknown as StatementContent, relatedStatements: related.map(item => this.summary(item, actor)), confirmations: row.confirmations.map(item => ({ id: item.id, actorName: item.actorName, action: item.action, fromStage: item.fromStage, toStage: item.toStage, stepLabel: item.fromStage === 'RETURNED' ? '采购重新提交' : (stageLabels[item.fromStage] ?? item.fromStage).replace(/^待/, ''), note: item.note, createdAt: item.createdAt.toISOString(), evidenceFiles: row.workflowVersion===2&&row.kind==='STORE'&&storeSide&&item.fromStage==='PAYMENT_READY'?[]:item.evidenceFiles })), missingStages: missingStages.map(stage => stageLabels[stage]), confirmedPaidAmount: paid.toFixed(2), pendingPaymentAmount: pending.toFixed(2), payableAmount: Decimal.max(0, positiveGross.minus(paid).minus(pending).minus(offset)).toFixed(2) };
  }
  async decide(actor: StatementActor, id: string, input: BillingDecision, requestKey: string) {
    const routing = await this.database.client.periodicStatement.findUnique({where:{id},select:{workflowVersion:true}});
    if(routing?.workflowVersion===2)return this.database.client.$transaction(tx=>decideBilling(tx,actor,id,input,requestKey,row=>this.notify(tx,row)),{timeout:30000});
    const hash = createHash('sha256').update(JSON.stringify({ ...input, effectiveUserId: actor.id })).digest('hex');
    return this.database.client.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "PeriodicStatement" WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.periodicStatement.findUnique({ where: { id } });
      if (!row) throw new NotFoundException();
      assertStatementScope(actor, row);
      const actorId = actor.actorUserId ?? actor.id;
      const existing = await tx.statementConfirmation.findUnique({ where: { statementId_actorUserId_requestKey: { statementId: id, actorUserId: actorId, requestKey } } });
      if (existing) {
        if (existing.requestHash !== hash) conflict('相同提交标识不能用于不同内容');
        if (!canConfirmStatement(actor, { ...row, stage: existing.fromStage }) && !(existing.action === 'WITHDRAW' && canGenerateStatements(actor))) throw new ForbiddenException();
        return { id, confirmationId: existing.id, stage: existing.toStage, version: input.expectedVersion + 1 };
      }
      if (!input.note.trim() || input.note.length > 500 || !['CONFIRM', 'RETURN', 'WITHDRAW'].includes(input.action) || input.evidenceFileIds.length > 6 || new Set(input.evidenceFileIds).size !== input.evidenceFileIds.length) conflict('请填写有效意见并检查图片数量');
      if (row.version !== input.expectedVersion || row.stage === 'APPROVED') conflict('结算单已由其他人员处理，请刷新');
      const withdraw = input.action === 'WITHDRAW';
      if (!(withdraw ? canGenerateStatements(actor) && !['PURCHASE', 'RETURNED'].includes(row.stage) : canConfirmStatement(actor, row))) throw new ForbiddenException();
      if (input.action === 'RETURN' && ['PURCHASE', 'RETURNED'].includes(row.stage)) conflict('当前结算单已在采购处理环节');
      const files = await tx.fileObject.findMany({ where: { id: { in: input.evidenceFileIds }, ownerId: actor.id, purpose: 'STATEMENT_CONFIRMATION', status: 'READY', statementConfirmationId: null, mimeType: { startsWith: 'image/' } } });
      if (files.length !== input.evidenceFileIds.length) conflict('凭证未上传完成、已被使用或不属于当前账号');
      const next = nextStatementStage(row.stage, input.action) ?? conflict('无效的确认阶段');
      const action = await tx.statementConfirmation.create({ data: { statementId: id, actorUserId: actorId, actorName: actor.displayName ?? actor.id, action: row.stage === 'RETURNED' && input.action === 'CONFIRM' ? 'RESUBMIT' : input.action, fromStage: row.stage, toStage: next, note: input.note, requestKey, requestHash: hash } });
      const linked = await tx.fileObject.updateMany({ where: { id: { in: input.evidenceFileIds }, ownerId: actor.id, status: 'READY', purpose: 'STATEMENT_CONFIRMATION', statementConfirmationId: null }, data: { statementConfirmationId: action.id } });
      if (linked.count !== input.evidenceFileIds.length) conflict('图片已被其他记录使用，请重试');
      const updated = await tx.periodicStatement.update({ where: { id }, data: { stage: next, version: { increment: 1 }, ...(next === 'APPROVED' ? { approvedAt: new Date() } : {}) } });
      await this.audit(tx, actor, id, 'statement.' + action.action.toLowerCase(), { fromStage: row.stage, stage: next, version: updated.version, note: input.note });
      await this.notify(tx, updated);
      return { id, confirmationId: action.id, stage: next, version: updated.version };
    });
  }
  private async actors(tx: Prisma.TransactionClient): Promise<StatementActor[]> {
    const users = await tx.user.findMany({ where: { status: 'ACTIVE' }, include: { roles: { include: { role: true } }, scopes: { include: { stores: true, storeGroups: { include: { group: { include: { stores: { select: { id: true } } } } } } } } } });
    return users.map(user => { const scope = user.scopes[0]; return { id: user.id, displayName: user.displayName, roles: user.roles.map(item => item.role.code), scope: scope ? { type: scope.scopeType, storeId: scope.storeId ?? undefined, supplierId: scope.supplierId ?? undefined, storeGroupIds: scope.storeGroups.map(item => item.groupId), storeIds: [...new Set([...scope.stores.map(item => item.storeId), ...scope.storeGroups.filter(item => item.group.status === 'ACTIVE').flatMap(item => item.group.stores.map(store => store.id))])] } : undefined }; });
  }
  private async notify(tx: Prisma.TransactionClient, doc: PeriodicStatement) {
    const completed = doc.stage === 'PAID' || doc.stage === 'APPROVED';
    const participants = completed ? new Set((await tx.statementConfirmation.findMany({ where: { statementId: doc.id }, select: { actorUserId: true } })).map(row=>row.actorUserId)) : new Set<string>();
    const recipients = (await this.actors(tx)).filter(actor => canConfirmStatement(actor, doc) || completed && visibleStatement(actor, doc)
      && (participants.has(actor.id) || actor.roles.some(role=>['SUPPLIER','STORE','STORE_FINANCE'].includes(role))));
    const first = await tx.periodicStatementLine.findFirst({ where: { statementId: doc.id } });
    if (recipients.length) await tx.notification.createMany({ data: recipients.map(actor => ({ recipientId: actor.id, channel: 'IN_APP', eventKey: `statement:${doc.id}:${doc.version}`, title: completed ? (doc.stage==='PAID'?'账期结算已结清':'账期结算确认完成') : stageLabels[doc.stage] ?? '账期结算确认', body: `${doc.storeName} · ${doc.supplierName} · ${this.summary(doc, actor).totalAmount}元`, payload: { inAppOnly: true, type: 'PERIODIC_STATEMENT', statementId: doc.id, ...(first ? { supplierOrderId: first.supplierOrderId } : {}) } })), skipDuplicates: true });
  }
  private audit(tx: Prisma.TransactionClient, actor: StatementActor, id: string, action: string, after: object) {
    return tx.auditLog.create({ data: { actorUserId: actor.actorUserId ?? actor.id, activeScope: { ...(actor.scope ?? {}), effectiveUserId: actor.id }, action, entityType: 'PeriodicStatement', entityId: id, traceId: actor.traceId ?? randomUUID(), after: after as Prisma.InputJsonValue } });
  }
}
