import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { toMoney } from '../../../../packages/domain/src/money.js';
import { Prisma } from '../../../../packages/backend/generated/prisma/client.js';
import { DatabaseService } from '../database/database.service.js';
import { lockPricePublication } from './price-checkpoint.js';
import { effectivePriceVersion } from './effective-price.js';

export type PriceQuote = {
  supplyVersionId: string | null;
  templateId: string | null;
  scopeId: string;
  versionId: string;
  productId: string;
  supplierId: string;
  salesPrice: string;
  supplyPrice: string;
  effectiveAt: string;
  reason: string;
  revision: number;
  runId?: string;
};

export type PriceChangeRunView = {
  id: string;
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
  affectedOrderCount: number;
  salesDelta: string;
  supplyDelta: string;
  priceVersionIds: string[];
  orders: Array<{
    supplierOrderId: string;
    status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
    skipReason: string | null;
    salesDelta: string;
    supplyDelta: string;
    adjustment: { id: string; previousSalesPrice: string; newSalesPrice: string; previousSupplyPrice: string; newSupplyPrice: string } | null;
  }>;
  createdAt: string;
};

export type PriceChangeAdjustmentView = {
  id: string;
  supplierOrderId: string;
  orderItemId: string;
  previousSalesPrice: string;
  newSalesPrice: string;
  previousSupplyPrice: string;
  newSupplyPrice: string;
  salesDelta: string;
  supplyDelta: string;
  createdAt: string;
};

export type PublishPriceInput = {
  templateId?: string;
  productId: string;
  supplierId: string;
  salesPrice: string;
  supplyPrice: string;
  effectiveAt: Date;
  reason: string;
};

export type PriceImpactPreviewInput = Omit<PublishPriceInput, 'reason'>;

export type PriceImpactPreview = {
  scopeId: string;
  effectiveAt: string;
  affectedOrderCount: number;
  salesDelta: string;
  supplyDelta: string;
  orders: Array<{ supplierOrderId: string; supplierOrderNo: string; salesDelta: string; supplyDelta: string }>;
};

@Injectable()
export class PricingService {
  constructor(private readonly database: DatabaseService) {}

  async previewImpact(input: PriceImpactPreviewInput): Promise<PriceImpactPreview> {
    await this.requireTemplatePair(this.database.client, input);
    const scope = await this.database.client.priceScope.findUnique({
      where: { productId_supplierId_templateKey: { productId: input.productId, supplierId: input.supplierId, templateKey: input.templateId ?? '' } },
      include: { versions: { orderBy: [{ effectiveAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] } },
    });
    // Supplier orders are already procurement-confirmed and retain their price snapshots.
    return { scopeId: scope?.id ?? '', effectiveAt: input.effectiveAt.toISOString(),
      affectedOrderCount: 0, salesDelta: '0.00', supplyDelta: '0.00', orders: [] };
  }

  async publishPrice(input: PublishPriceInput, transaction?: Prisma.TransactionClient): Promise<PriceQuote> {
    const execute = async (tx: Prisma.TransactionClient) => {
      await lockPricePublication(tx, true);
      await this.requireTemplatePair(tx, input);
      if (input.templateId) await tx.$queryRaw`SELECT id FROM "OrderTemplate" WHERE id = ${input.templateId}::uuid FOR UPDATE`;
      const scope = await tx.priceScope.upsert({
        where: { productId_supplierId_templateKey: { productId: input.productId, supplierId: input.supplierId, templateKey: input.templateId ?? '' } },
        update: {},
        create: { productId: input.productId, supplierId: input.supplierId, templateKey: input.templateId ?? '' },
      });
      const latest = await tx.priceVersion.findFirst({ where: { scopeId: scope.id }, orderBy: { revision: 'desc' }, select: { revision: true } });
      const supplySource = input.templateId ? await effectivePriceVersion(tx, input.productId, input.supplierId, input.effectiveAt) : null;
      const version = await tx.priceVersion.create({
        data: {
          supplySourceVersionId: supplySource?.supplyVersionId,
          scopeId: scope.id,
          salesPrice: input.salesPrice,
          supplyPrice: input.supplyPrice,
          effectiveAt: input.effectiveAt,
          reason: input.reason,
          revision: (latest?.revision ?? 0) + 1,
        },
      });
      if (input.templateId) {
        const current = await effectivePriceVersion(tx, input.productId, input.supplierId, new Date(), input.templateId);
        if (current) await tx.templateItem.updateMany({
          where: { templateId: input.templateId, productId: input.productId },
          data: { initialSalesPrice: current.salesPrice },
        });
      }
      const impacted: Array<{ supplierOrderId: string; salesDelta: string; supplyDelta: string }> = [];
      const run = await tx.priceChangeRun.create({
        data: {
          affectedOrderCount: impacted.length,
          salesDelta: impacted.reduce((sum, order) => sum.plus(order.salesDelta), toMoney(0)).toFixed(2),
          supplyDelta: impacted.reduce((sum, order) => sum.plus(order.supplyDelta), toMoney(0)).toFixed(2),
          versions: { create: { priceVersionId: version.id } },
          orders: { create: impacted },
        },
      });
      if (input.templateId) {
        const template = await tx.orderTemplate.findUniqueOrThrow({ where: { id: input.templateId }, select: { updatedAt: true } });
        await tx.orderTemplate.update({ where: { id: input.templateId }, data: { updatedAt: new Date(Math.max(Date.now(), template.updatedAt.getTime() + 1)) } });
      }
      return {
        supplyVersionId: input.templateId ? version.supplySourceVersionId : version.id,
        templateId: scope.templateKey || null,
        scopeId: scope.id, versionId: version.id, productId: scope.productId, supplierId: scope.supplierId,
        salesPrice: version.salesPrice.toString(), supplyPrice: version.supplyPrice.toString(),
        effectiveAt: version.effectiveAt.toISOString(), reason: version.reason, revision: version.revision, runId: run.id,
      };
    };
    return transaction ? execute(transaction) : this.database.client.$transaction(execute);
  }

  async getRun(id: string, transaction?: Prisma.TransactionClient): Promise<PriceChangeRunView> {
    const run = await (transaction ?? (this.database.client as Prisma.TransactionClient)).priceChangeRun.findUnique({
      where: { id },
      include: {
        versions: { select: { priceVersionId: true } },
        orders: { orderBy: { supplierOrderId: 'asc' }, include: { adjustment: true } },
      },
    });
    if (!run) throw new NotFoundException({ code: 'PRICE_CHANGE_RUN_NOT_FOUND', message: 'Price change run was not found' });
    return {
      id: run.id,
      status: run.status,
      affectedOrderCount: run.affectedOrderCount,
      salesDelta: run.salesDelta.toString(),
      supplyDelta: run.supplyDelta.toString(),
      priceVersionIds: run.versions.map((version) => version.priceVersionId),
      orders: run.orders.map((order) => ({
        supplierOrderId: order.supplierOrderId,
        status: order.status,
        skipReason: order.skipReason,
        salesDelta: order.salesDelta.toString(),
        supplyDelta: order.supplyDelta.toString(),
        adjustment: order.adjustment
          ? {
              id: order.adjustment.id,
              previousSalesPrice: order.adjustment.previousSalesPrice.toString(),
              newSalesPrice: order.adjustment.newSalesPrice.toString(),
              previousSupplyPrice: order.adjustment.previousSupplyPrice.toString(),
              newSupplyPrice: order.adjustment.newSupplyPrice.toString(),
            }
          : null,
      })),
      createdAt: run.createdAt.toISOString(),
    };
  }

  async processRun(id: string, transaction?: Prisma.TransactionClient): Promise<PriceChangeRunView> {
    const execute = async (tx: Prisma.TransactionClient) => {
      await lockPricePublication(tx);
      await tx.$queryRaw`SELECT id FROM "PriceChangeRun" WHERE id = ${id}::uuid FOR UPDATE`;
      const run = await tx.priceChangeRun.findUnique({
        where: { id },
        include: {
          versions: { include: { priceVersion: { include: { scope: true } } } },
          orders: { where: { status: 'PENDING' } },
        },
      });
      if (!run) throw new NotFoundException({ code: 'PRICE_CHANGE_RUN_NOT_FOUND', message: 'Price change run was not found' });
      if (run.status !== 'PENDING') throw new ConflictException({ code: 'PRICE_CHANGE_RUN_ALREADY_PROCESSED', message: 'Price change run has already been processed' });
      // Retire outstanding legacy repricing work without rewriting confirmed orders.
      // Preserve completed adjustments and their audit trail.
      await tx.priceChangeRunOrder.updateMany({ where: { runId: id, status: 'PENDING' },
        data: { status: 'SUCCEEDED', skipReason: 'PROCUREMENT_CONFIRMED_PRICE_LOCKED', salesDelta: 0, supplyDelta: 0 } });
      const actual = await tx.priceChangeAdjustment.aggregate({ where: { runId: id }, _sum: { salesDelta: true, supplyDelta: true }, _count: true });
      const failedOrders = await tx.priceChangeRunOrder.count({ where: { runId: id, status: 'FAILED' } });
      await tx.priceChangeRun.update({ where: { id }, data: { status: failedOrders ? 'FAILED' : 'SUCCEEDED', affectedOrderCount: actual._count, salesDelta: actual._sum.salesDelta ?? 0, supplyDelta: actual._sum.supplyDelta ?? 0 } });
      return this.getRun(id, tx);
    };
    return transaction ? execute(transaction) : this.database.client.$transaction(execute);
  }

  async listAdjustments(runId: string): Promise<PriceChangeAdjustmentView[]> {
    const run = await this.database.client.priceChangeRun.findUnique({ where: { id: runId }, select: { id: true } });
    if (!run) throw new NotFoundException({ code: 'PRICE_CHANGE_RUN_NOT_FOUND', message: 'Price change run was not found' });
    const adjustments = await this.database.client.priceChangeAdjustment.findMany({ where: { runId }, orderBy: { createdAt: 'asc' } });
    return adjustments.map((adjustment) => ({
      id: adjustment.id,
      supplierOrderId: adjustment.supplierOrderId,
      orderItemId: adjustment.orderItemId,
      previousSalesPrice: adjustment.previousSalesPrice.toString(),
      newSalesPrice: adjustment.newSalesPrice.toString(),
      previousSupplyPrice: adjustment.previousSupplyPrice.toString(),
      newSupplyPrice: adjustment.newSupplyPrice.toString(),
      salesDelta: adjustment.salesDelta.toString(),
      supplyDelta: adjustment.supplyDelta.toString(),
      createdAt: adjustment.createdAt.toISOString(),
    }));
  }

  async getEffectivePrice(productId: string, supplierId: string, at: Date, templateId?: string, transaction?: Prisma.TransactionClient): Promise<PriceQuote> {
    const client = transaction ?? (this.database.client as Prisma.TransactionClient);
    const version = await effectivePriceVersion(client, productId, supplierId, at, templateId);

    if (!version) {
      throw new NotFoundException({
        code: 'PRICE_VERSION_NOT_FOUND',
        message: 'No effective price was found',
      });
    }

    return {
      supplyVersionId: version.supplyVersionId,
      templateId: version.scope.templateKey || null,
      scopeId: version.scopeId,
      versionId: version.id,
      productId: version.scope.productId,
      supplierId: version.scope.supplierId,
      salesPrice: version.salesPrice.toString(),
      supplyPrice: version.supplyPrice.toString(),
      effectiveAt: version.effectiveAt.toISOString(),
      reason: version.reason,
      revision: version.revision,
    };
  }

  async quotePrice(input: { productId: string; supplierId: string; effectiveAt: Date; templateId?: string }): Promise<PriceQuote> {
    await this.requireTemplatePair(this.database.client, input);
    return this.getEffectivePrice(input.productId, input.supplierId, input.effectiveAt, input.templateId);
  }

  async listVersions(scopeId: string): Promise<PriceQuote[]> {
    const scope = await this.database.client.priceScope.findUnique({ where: { id: scopeId } });
    if (!scope) {
      throw new NotFoundException({
        code: 'PRICE_SCOPE_NOT_FOUND',
        message: 'Price scope was not found',
      });
    }

    const versions = await this.database.client.priceVersion.findMany({
      where: { scopeId },
      orderBy: [{ effectiveAt: 'desc' }, { revision: 'desc' }],
    });

    return versions.map((version) => ({
      supplyVersionId: scope.templateKey ? version.supplySourceVersionId : version.id,
      templateId: scope.templateKey || null,
      scopeId: scope.id,
      versionId: version.id,
      productId: scope.productId,
      supplierId: scope.supplierId,
      salesPrice: version.salesPrice.toString(),
      supplyPrice: version.supplyPrice.toString(),
      effectiveAt: version.effectiveAt.toISOString(),
      reason: version.reason,
      revision: version.revision,
    }));
  }

  private async requireTemplatePair(client: Prisma.TransactionClient, input: { templateId?: string; productId: string; supplierId: string; effectiveAt: Date; supplyPrice?: string }) {
    if (!input.templateId) return;
    const item = await client.templateItem.findFirst({ where: { templateId: input.templateId, productId: input.productId,
      template: { isArchived: false }, suppliers: { some: { supplierId: input.supplierId } } } });
    if (!item) throw new ConflictException({ code: 'TEMPLATE_PRICE_PAIR_NOT_ALLOWED', message: 'Product and supplier must be associated with an active template' });
    if (input.supplyPrice !== undefined) {
      const supply = await effectivePriceVersion(client, input.productId, input.supplierId, input.effectiveAt);
      if (!supply || !supply.supplyPrice.equals(input.supplyPrice)) throw new ConflictException({ code: 'TEMPLATE_SUPPLY_PRICE_READ_ONLY', message: 'Template prices must use the effective shared supplier cost; publish cost changes in the shared scope' });
    }
  }
}
