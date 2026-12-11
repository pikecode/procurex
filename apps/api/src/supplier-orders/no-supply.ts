import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';
import { synchronizeRequestFunding } from '../purchase-requests/request-funding.js';

export const NO_SUPPLY = 'NO_SUPPLY';
// Caller holds the funding/settlement locks. Order/payment rows serialize offline-payment registration and acknowledgement.
export async function closeNoSupply(tx:Prisma.TransactionClient,id:string,expectedVersion:number,reason:string|undefined){
 await tx.$queryRaw`SELECT id FROM "SupplierOrder" WHERE id=${id}::uuid FOR UPDATE`;
 const order=await tx.supplierOrder.findUniqueOrThrow({where:{id},include:{items:true,shipments: { where: { withdrawnAt: null } }}});
 if(order.status==='CANCELED'&&order.deliveryState===NO_SUPPLY)return {id,version:order.version,status:order.status,deliveryState:order.deliveryState};
 if(order.version!==expectedVersion)throw new ConflictException({code:'VERSION_CONFLICT',message:'订单已变化，请刷新后核对'});
 if(!reason?.trim()||reason.trim().length>500)throw new ConflictException({code:'NO_SUPPLY_REASON_REQUIRED',message:'请填写500字以内的整单缺货原因'});
 if(!['PUSHED','ACCEPTED'].includes(order.status)||order.firstShippedAt||order.shipments.length||order.items.some(row=>row.shippedQuantity.gt(0)||row.receivedQuantity.gt(0)||row.normalLossQuantity.gt(0)||row.freeOverdeliveryQuantity.gt(0)))throw new ConflictException({code:'NO_SUPPLY_ALREADY_SHIPPED',message:'仅整单从未发货的订单可结束供货，已发货请按批次处理'});
 if(order.paymentClaimedBy&&!order.prepaymentRegisteredAt)throw new ConflictException({code:'PAYMENT_IN_PROGRESS',message:'采购正在处理付款，请先核实是否已转账；确认未转账并释放付款后再结束供货'});
 const now=new Date();const updated=await tx.supplierOrder.update({where:{id},data:{status:'CANCELED',fulfillmentStatus:'CANCELED',deliveryState:NO_SUPPLY,deliveryCompletedAt:now,deliveryNote:reason.trim(),version:{increment:1}}});
 // Preserve the original ordered quantity, prices, goods amount and payment evidence; the closed obligation is zero.
 for(const item of order.items)await tx.orderItem.update({where:{id:item.id},data:{closedQuantity:item.confirmedQuantity ?? item.quantity}});
 const others=await tx.supplierOrder.count({where:{requestId:order.requestId,withdrawnAt:null,status:{not:'CANCELED'}}});
 await tx.purchaseRequest.update({where:{id:order.requestId},data:{...(others===0?{status:'CANCELED'}:{}),version:{increment:1}}});
 await synchronizeRequestFunding(tx,order.requestId,{sourceId:id});
 const allocations=await tx.paymentAllocation.findMany({where:{supplierOrderId:id,state:{in:['RESERVED','CONFIRMED']},payment:{status:{in:['PENDING','CONFIRMED']}}},orderBy:{paymentId:'asc'}});
 const groups=new Map<string,Decimal>();for(const row of allocations)groups.set(row.paymentId,(groups.get(row.paymentId)??new Decimal(0)).plus(row.amount));
 for(const [paymentId,amount] of groups){
  if(amount.lte(0))continue;
  await tx.$queryRaw`SELECT id FROM "PaymentRecord" WHERE id=${paymentId}::uuid FOR UPDATE`;
  const payment=await tx.paymentRecord.findUniqueOrThrow({where:{id:paymentId}});if(payment.status==='REJECTED')continue;
  const prior=await tx.overpayment.findUnique({where:{paymentId_sourceSupplierOrderId:{paymentId,sourceSupplierOrderId:id}}});if(prior)continue;
  const min=await tx.overpayment.aggregate({where:{paymentId,storeId:order.storeId,supplierId:order.supplierId},_min:{sourceRevision:true}});
  const credit=await tx.overpayment.create({data:{paymentId,sourceSupplierOrderId:id,storeId:order.storeId,supplierId:order.supplierId,amount,sourceRevision:Math.min(-1,min._min.sourceRevision??-1)-1}});
  const direction=payment.direction==='STORE_TO_COMPANY'?'COMPANY_TO_STORE':payment.direction==='STORE_TO_SUPPLIER'?'SUPPLIER_TO_STORE':'SUPPLIER_TO_COMPANY';
  await tx.differenceDisposal.create({data:{disposalNo:`NS-${randomUUID()}`,direction,method:'OFFLINE_RETURN',storeId:order.storeId,supplierId:order.supplierId,amount,businessDate:new Date(new Date(now.getTime()+8*3600000).toISOString().slice(0,10)),reason:`整单缺货：${reason.trim()}`.slice(0,300),items:{create:{overpaymentId:credit.id,amount,sourceVersion:credit.sourceRevision}}}});
 }
 const recipients=await tx.user.findMany({where:{status:'ACTIVE',OR:[{roles:{some:{role:{code:{in:['ADMIN','HQ_FINANCE','PURCHASER']}}}}},{scopes:{some:{scopeType:'STORE',storeId:order.storeId}}},{scopes:{some:{scopeType:'SUPPLIER',supplierId:order.supplierId}}}]},select:{id:true}});
 if(recipients.length)await tx.notification.createMany({data:recipients.map(user=>({recipientId:user.id,eventKey:`NO_SUPPLY:${id}`,channel:'IN_APP',title:'整单缺货，供货已结束',body:`订单 ${order.supplierOrderNo} 因整单缺货已结束供货；无发货及收货记录。${groups.size?'已登记付款的退款请在退款待办中跟进。':''}原因：${reason.trim()}`,payload:{type:'ORDER_DELIVERY',supplierOrderId:id}})),skipDuplicates:true});
 return {id,version:updated.version,status:updated.status,deliveryState:updated.deliveryState};
}
