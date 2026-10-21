import { Decimal } from 'decimal.js';

export type ConfirmationSupplier = { supplierId: string; mode: string; amount: string };

// Spend each shared account budget once, and keep a supplier's goods together.
export function planSupplierConfirmation(groups: ConfirmationSupplier[], storedAvailable: Decimal.Value, creditAvailable: Decimal.Value) {
  const budgets: Record<string, Decimal> = { STORED_VALUE: Decimal.max(0, storedAvailable), CREDIT: Decimal.max(0, creditAvailable) };
  return [...groups].sort((a, b) => a.supplierId.localeCompare(b.supplierId)).map(group => {
    const budget = budgets[group.mode];
    const required = new Decimal(group.amount);
    const canGenerate = !budget || budget.gte(required);
    const shortfall = budget ? Decimal.max(0, required.minus(budget)) : new Decimal(0);
    if (budget && canGenerate) budgets[group.mode] = budget.minus(required);
    return { ...group, canGenerate, available: budget?.toFixed(2) ?? group.amount, shortfall: shortfall.toFixed(2) };
  });
}
