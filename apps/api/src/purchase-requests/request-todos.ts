import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';
export async function notifyProcurementRequest(tx: Prisma.TransactionClient, request: { id: string; storeId: string; requestNo: string; version: number }) {
  const store = await tx.store.findUniqueOrThrow({ where: { id: request.storeId }, select: { name: true, group: { select: { id: true } } } });
  const recipients = await tx.user.findMany({ where: { status: 'ACTIVE', roles: { some: { role: { code: { in: ['PURCHASER', 'PURCHASE_FOLLOWER'] } } } } },
    include: { roles: { include: { role: true } }, scopes: { include: { stores: true, storeGroups: { include: { group: { select: { status: true } } } } } } } });
  const allowed = recipients.filter(user => user.roles.some(entry => entry.role.code === 'PURCHASER') || user.scopes.some(scope => scope.scopeType === 'MULTI_STORE' && (scope.stores.some(row => row.storeId === request.storeId) || scope.storeGroups.some(row => row.groupId === store.group?.id && row.group.status === 'ACTIVE'))));
  if (allowed.length) await tx.notification.createMany({ data: allowed.map(user => ({ recipientId: user.id, eventKey: `PROCUREMENT_REQUEST:${request.id}:${request.version}`, channel: 'IN_APP', title: '门店下货待采购确认', body: `${store.name} · ${request.requestNo} 请核对并确认采购。`, payload: { type: 'PURCHASE_REQUEST', purchaseRequestId: request.id } })), skipDuplicates: true });
}
