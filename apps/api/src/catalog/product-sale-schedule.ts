import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';
import { isWithinSaleSchedule } from '../../../../packages/domain/src/sale-schedule.js';
export async function assertProductsOnSale(tx: Prisma.TransactionClient, ids: string[], at = new Date()) {
  const products = await tx.product.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true, saleSchedule: true } });
  const unavailable = products.filter(product => !isWithinSaleSchedule(product.saleSchedule, at));
  if (unavailable.length) throw new ConflictException({ code: 'PRODUCT_OUTSIDE_SALE_TIME', message: `${unavailable.map(product => product.name).join('、')}不在可订货时间内，请调整购物车后重试`, details: { productIds: unavailable.map(product => product.id) } });
}
