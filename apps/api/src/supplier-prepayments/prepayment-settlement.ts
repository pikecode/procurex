import { Decimal } from 'decimal.js';
import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';

// The order lock must already be held by receipt/completion callers. A unique
// source revision keeps receipt retries and later acknowledgement idempotent.
export async function synchronizePrepaymentSettlement(tx: Prisma.TransactionClient, orderId: string) {
 const order=await tx.supplierOrder.findUnique({where:{id:orderId},include:{shipments: { where: { withdrawnAt: null }, select:{freight:true}}}});
 if(!order?.prepaymentPaymentId||order.status!=='COMPLETED')return;
 const payment=await tx.paymentRecord.findUniqueOrThrow({where:{id:order.prepaymentPaymentId}});
 const payable=new Decimal(order.supplyGoodsAmount).plus(order.shipments.reduce((sum,s)=>sum.plus(s.freight),new Decimal(0)));
 const excess=Decimal.max(0,new Decimal(payment.amount).minus(payable));
 const key={paymentId:payment.id,storeId:order.storeId,supplierId:order.supplierId,sourceRevision:-1};
 if(excess.gt(0))await tx.overpayment.upsert({where:{paymentId_storeId_supplierId_sourceRevision:key},create:{...key,amount:excess},update:{amount:excess}});
}
