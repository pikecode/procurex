import { ConflictException } from '@nestjs/common';
import { Decimal } from 'decimal.js';

export const PURCHASE_PREPAYMENT_RULE = 'COMPANY_IMMEDIATE_V1';

// The switch is consulted only when creating an order; subsequent operations use
// the persisted snapshot so disabling new orders cannot release unpaid orders.
export function prepaymentRuleSnapshot(mode: string, cycle: string, enabled: boolean): string | null {
  return enabled && mode === 'COMPANY_TERM' && cycle === 'IMMEDIATE' ? PURCHASE_PREPAYMENT_RULE : null;
}

export function confirmedPrepaymentAmount(goodsAmount: string, freight: string): string {
  if (!/^(0|[1-9]\d{0,17})(\.\d{1,2})?$/.test(freight)) {
    throw new ConflictException({ code: 'INVALID_CONFIRMED_FREIGHT', message: '请明确填写非负运费，最多两位小数' });
  }
  const goods = new Decimal(goodsAmount);
  if (!goods.isFinite() || goods.isNegative() || goods.decimalPlaces() > 2) {
    throw new ConflictException({ code: 'INVALID_CONFIRMED_GOODS_AMOUNT', message: '订单商品金额无效' });
  }
  const total = goods.plus(freight);
  if (total.gte('1000000000000000000')) throw new ConflictException({ code: 'PREPAYMENT_AMOUNT_EXCEEDED', message: '付款金额超出范围' });
  return total.toFixed(2);
}

export function assertPrepaymentShipmentReleased(rule: string | null | undefined, paidAt: Date | null | undefined): void {
  if (rule && !paidAt) throw new ConflictException({ code: 'PURCHASE_PAYMENT_REQUIRED', message: '请等待供应商确认订单及采购登记付款后再发货' });
}

export function prepaymentShipmentFreight(confirmedFreight: string, hasShipment: boolean): string {
  return hasShipment ? '0.00' : new Decimal(confirmedFreight).toFixed(2);
}

// Registered payments reserve payable funds even before receipt acknowledgement.
// Keep an overpaid amount rather than discarding the negative balance.
export function prepaymentBalance(finalPayable: string, registeredPrepayment: string, otherReservedPayments = '0') {
  const balance = new Decimal(finalPayable).minus(registeredPrepayment).minus(otherReservedPayments);
  return { remainingPayable: Decimal.max(balance, 0).toFixed(2), overpaid: Decimal.max(balance.negated(), 0).toFixed(2) };
}
