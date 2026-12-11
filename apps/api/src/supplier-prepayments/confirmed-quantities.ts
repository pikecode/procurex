import { BadRequestException } from '@nestjs/common';
import { Decimal } from 'decimal.js';

type Line = { id: string; quantity: Decimal.Value; salesUnitPrice: Decimal.Value; supplyUnitPrice: Decimal.Value };
/** Original quantities remain immutable; every confirmation is bounded against that original. */
export function previewConfirmedQuantities(lines: Line[], input: unknown) {
  if (!Array.isArray(input)) throw new BadRequestException('请提交商品确认数量列表');
  const selected = new Map<string, Decimal>();
  for (const row of input) {
    if (!row || typeof row !== 'object' || typeof row.orderItemId !== 'string' || selected.has(row.orderItemId)) throw new BadRequestException('商品确认数量重复或格式无效');
    const line = lines.find(line => line.id === row.orderItemId);
    if (!line || typeof row.quantity !== 'string' || !/^(0|[1-9]\d*)(\.\d{1,6})?$/.test(row.quantity)) throw new BadRequestException('确认数量必须为非负数，最多6位小数，且商品须属于本订单');
    const quantity = new Decimal(row.quantity);
    if (quantity.gte(new Decimal(line.quantity).plus(1))) throw new BadRequestException('确认数量必须小于原订购量加1');
    selected.set(line.id, quantity);
  }
  const items = lines.map(line => {
    const quantity = selected.get(line.id) ?? new Decimal(line.quantity);
    return { id: line.id, quantity, salesLineAmount: quantity.mul(line.salesUnitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP), supplyLineAmount: quantity.mul(line.supplyUnitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP) };
  });
  if (!items.some(item => item.quantity.gt(0))) throw new BadRequestException('整单无货请使用整单缺货关闭，不能确认零数量付款');
  return { items, salesGoodsAmount: items.reduce((sum, item) => sum.plus(item.salesLineAmount), new Decimal(0)), supplyGoodsAmount: items.reduce((sum, item) => sum.plus(item.supplyLineAmount), new Decimal(0)) };
}
