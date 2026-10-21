import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';

export async function usesNonDefaultSupplier(tx: Prisma.TransactionClient, templateId: string, supplierId: string, productIds: string[]): Promise<boolean> {
  const items = await tx.templateItem.findMany({
    where: { templateId, productId: { in: productIds } },
    select: { suppliers: { orderBy: [{ priority: 'asc' }, { supplierId: 'asc' }], take: 1, select: { supplierId: true } } },
  });
  return items.some(item => item.suppliers[0] && item.suppliers[0].supplierId !== supplierId);
}
