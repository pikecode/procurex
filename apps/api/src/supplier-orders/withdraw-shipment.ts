import { ConflictException, NotFoundException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';
import { synchronizePrepaymentSettlement } from '../supplier-prepayments/prepayment-settlement.js';

// The caller holds the funding/order/settlement locks, also used by receipt creation.
export async function withdrawShipment(tx: Prisma.TransactionClient, orderId: string, shipmentId: string | undefined, expectedVersion: number, note: string | undefined, actorUserId?: string) {
  const order = await tx.supplierOrder.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
  const batch = shipmentId ? await tx.shipment.findFirst({ where: { id: shipmentId, supplierOrderId: orderId }, include: { items: { include: { gapAllocations: true } }, receipts: true, revisions: { include: { items: true } } } }) : null;
  if (!batch) throw new NotFoundException({code:'SHIPMENT_NOT_FOUND',message:'发货批次不存在'});
  if (batch.withdrawnAt) return { id: orderId, shipmentId: batch.id, version: order.version, withdrawn: true, status: order.status, deliveryState: order.deliveryState };
  if (order.version !== expectedVersion) throw new ConflictException({code:'VERSION_CONFLICT',message:'订单已变化，请刷新核对'});
  if (!note?.trim() || note.trim().length > 500) throw new ConflictException({code:'WITHDRAWAL_REASON_REQUIRED',message:'请填写撤回原因（最多500字）'});
  if (['COMPLETED','CANCELED','REJECTED'].includes(order.status) || batch.receipts.length || order.deliveryReview || batch.items.some(item=>item.gapAllocations.length)) throw new ConflictException({code:'SHIPMENT_WITHDRAWAL_LOCKED',message:'该批次已收货、已用于异议或补发，不能撤回'});
  const later = await tx.shipment.count({ where: { supplierOrderId: orderId, withdrawnAt: null, sequence: { gt: batch.sequence } } });
  if (later) throw new ConflictException({code:'LATER_SHIPMENT_EXISTS',message:'请先撤回较新的未签收批次，再撤回本批次'});
  if (await tx.adjustmentDocument.count({where:{supplierOrderId:orderId}})) throw new ConflictException({code:'SHIPMENT_FINANCIAL_LOCKED',message:'订单已产生结算调整，请由采购核对处理，不能直接撤回'});
  const now = new Date();
  // Preserve the complete original batch and immutable revisions. Active quantitative effects are explicitly reversed.
  await tx.shipment.update({where:{id:batch.id},data:{withdrawnAt:now,withdrawalNote:note.trim(),withdrawalSnapshot:JSON.parse(JSON.stringify({batch,actorUserId})),freight:0,freightConfirmationId:null}});
  for (const line of batch.items) {
    const item=order.items.find(item=>item.id===line.orderItemId)!;
    const shipped=item.shippedQuantity.minus(line.quantity);
    if(shipped.lt(0))throw new ConflictException({code:'SHIPMENT_TOTAL_MISMATCH',message:'累计发货数量不一致，请联系采购核对'});
    await tx.shipmentItem.update({where:{id:line.id},data:{quantity:0,permanentlyReduced:0,salesLineAmount:0,supplyLineAmount:0}});
    const all=await tx.shipmentItem.findMany({where:{orderItemId:item.id},include:{gapAllocations:true}});
    const replacements=all.reduce((sum,row)=>sum.plus(row.gapAllocations.reduce((q,gap)=>q.plus(gap.quantity),new Decimal(0))),new Decimal(0));
    await tx.orderItem.update({where:{id:item.id},data:{shippedQuantity:shipped,freeOverdeliveryQuantity:Decimal.max(0,shipped.minus(replacements).minus(item.confirmedQuantity ?? item.quantity))}});
  }
  if(batch.freightConfirmationId)await tx.freightConfirmation.update({where:{id:batch.freightConfirmationId},data:{status:'CONFIRMED',usedAt:null,version:{increment:1}}});
  const remaining=await tx.shipment.count({where:{supplierOrderId:orderId,withdrawnAt:null}});
  const updated=await tx.supplierOrder.update({where:{id:orderId},data:{status:remaining?'PARTIAL_SHIPPED':'ACCEPTED',fulfillmentStatus:remaining?'PARTIAL_SHIPPED':'PENDING',deliveryState:'IN_PROGRESS',deliveryCompletedAt:null,deliveryNote:null,version:{increment:1}}});
  // Keep original first-shipment pricing timestamp and all payment facts; no repricing or automatic refund.
  await synchronizePrepaymentSettlement(tx,orderId);
  const users=await tx.user.findMany({where:{status:'ACTIVE',scopes:{some:{scopeType:'STORE',storeId:order.storeId}}},select:{id:true}});
  if(users.length)await tx.notification.createMany({data:users.map(user=>({recipientId:user.id,eventKey:`SHIPMENT_WITHDRAWN:${batch.id}`,channel:'IN_APP',title:'供应商已撤回未签收发货',body:`订单 ${order.supplierOrderNo} 的批次 ${batch.shipmentNo} 已撤回，原因：${note.trim()}`,payload:{type:'ORDER_DELIVERY',supplierOrderId:orderId}})),skipDuplicates:true});
  return {id:orderId,shipmentId:batch.id,version:updated.version,withdrawn:true,status:updated.status,deliveryState:updated.deliveryState};
}
