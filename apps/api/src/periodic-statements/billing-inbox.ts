import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';
import { settlementPeriod, type SettlementCycle } from '../../../../packages/domain/src/settlement-period.js';
import { assignedStoreIds } from '../auth/store-scope.js';
import { canConfirmStatement, shanghaiDay, type StatementActor } from './periodic-policy.js';

type FollowUp = {
  key: string; storeId: string; supplierId: string; storeName: string; supplierName: string; periodStart: string; periodEnd: string;
  orders: { id: string; no: string; firstShippedAt: Date }[];
};

// An overdue period is a live reminder, never a second payable document.
export async function billingInbox(db: Prisma.TransactionClient, actor: StatementActor,
  where: Prisma.PeriodicStatementWhereInput, now: Date) {
  const groups = new Map<string, FollowUp>();
  const today = shanghaiDay(now);
  const purchaser = actor.roles.some(role => ['PURCHASER','PURCHASE_FOLLOWER'].includes(role));
  const scoped = actor.scope?.type === 'MULTI_STORE';
  if (purchaser && (scoped || actor.scope?.type === 'COMPANY' || !actor.scope)) {
    const orders = await db.supplierOrder.findMany({
      where: { withdrawnAt: null, status: { in: ['PARTIAL_SHIPPED','SHIPPED'] },
        ...(scoped ? {storeId: {in: assignedStoreIds(actor.scope)}} : {}),
        settlementMode: {in: ['COMPANY_TERM','SUPPLIER_TERM']}, settlementCycleSnapshot: {not:'IMMEDIATE'},
        firstShippedAt: {lt: new Date(today+'T00:00:00+08:00')} },
      select: { id:true, supplierOrderNo:true, firstShippedAt:true, settlementMode:true, settlementCycleSnapshot:true,
        storeId:true, supplierId:true, store:{select:{name:true}}, supplier:{select:{name:true}} },
      orderBy: [{firstShippedAt:'asc'}, {id:'asc'}],
    });
    for (const order of orders) {
      if (!order.firstShippedAt || !order.settlementCycleSnapshot) continue;
      const period = settlementPeriod(order.settlementCycleSnapshot as SettlementCycle, order.firstShippedAt);
      if (period.endDate >= today) continue;
      const kind = order.settlementMode === 'SUPPLIER_TERM' ? 'DIRECT' : 'STORE';
      const key = [kind,order.storeId,order.supplierId,period.cycle,period.startDate].join(':');
      if (!groups.has(key)) groups.set(key, {key,storeId:order.storeId,supplierId:order.supplierId,storeName:order.store.name,supplierName:order.supplier.name,
        periodStart:period.startDate,periodEnd:period.endDate,orders:[]});
      groups.get(key)!.orders.push({id:order.id,no:order.supplierOrderNo,firstShippedAt:order.firstShippedAt});
    }
  }
  const pending = await db.periodicStatement.findMany({
    where: {AND:[where,{stage:{notIn:['PAID','APPROVED']}}]},
    select:{id:true,kind:true,storeId:true,supplierId:true,cycle:true,periodStart:true,stage:true,workflowVersion:true,version:true},
    orderBy:{id:'asc'},
  });
  const confirmations = pending.filter(row => canConfirmStatement(actor,row)
    && !groups.has([row.kind,row.storeId,row.supplierId,row.cycle,row.periodStart].join(':')))
    .map(({id,version})=>({id,version}));
  return {confirmations, followUps:[...groups.values()]};
}
