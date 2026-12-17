import { orderEvidence, orderEvidenceInclude } from '../common/order-evidence.js';
import { randomUUID } from 'node:crypto';
import { Decimal } from 'decimal.js';
import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';
import { settlementPeriod, type SettlementCycle } from '../../../../packages/domain/src/settlement-period.js';
import { settledReceiptQuantity } from '../supplier-orders/fulfillment-status.js';
import { displaySalesUnitName, readUnitDisplayNames, readUnitSnapshot } from '../catalog/transaction-units.js';
import { assignedStoreIds } from '../auth/store-scope.js';
import { shanghaiDay, type StatementActor } from './periodic-policy.js';

export type BillingLine = { createdAt?:string; firstShippedAt?: string; settlementItemId: string; supplierOrderId: string; supplierOrderNo: string; sourceRevision: number; goodsAmount: string; freightAmount: string; totalAmount: string; goodsReconciliationAmount: string; items: Array<{ id: string; category?:string; parentCategory?:string; productId: string; productName: string; unitId: string | null; unitName: string; orderedQuantity: string; shippedQuantity: string; receivedQuantity: string; normalLossQuantity: string; quantity: string; unitPrice: string; amount: string }>; exceptions: unknown[]; evidence?: ReturnType<typeof orderEvidence> };
export type BillingAdjustment = { settlementItemId: string; supplierOrderId: string; supplierOrderNo?: string; amount: string; reason?: string; originalPeriodKey?: string };
export type BillingView = { goodsAmount: string; freightAmount: string; adjustmentAmount: string; totalAmount: string; lines: BillingLine[]; adjustments: BillingAdjustment[] };
export type BillingContent = BillingView & { storeView: BillingView };
export const settlementId = (kind: string, supplierOrderId: string) => Buffer.from(JSON.stringify({ kind, supplierOrderId })).toString('base64url');
export const adjustmentId = (id: string, supplierOrderId: string, side: string) => Buffer.from(JSON.stringify({ kind: 'ADJUSTMENT', adjustmentDocumentId: id, supplierOrderId, adjustmentSide: side })).toString('base64url');
const endExclusive = (end: string) => new Date(Date.parse(end + 'T00:00:00Z') + 86400000).toISOString().slice(0,10);
function totals(lines: BillingLine[], adjustments: BillingAdjustment[]): BillingView {
 const sum = (field: 'goodsAmount' | 'freightAmount') => lines.reduce((sum, row) => sum.plus(row[field]), new Decimal(0));
 const goods = sum('goodsAmount'), freight = sum('freightAmount'), adjustment = adjustments.reduce((sum,row)=>sum.plus(row.amount),new Decimal(0));
 return { goodsAmount:goods.toFixed(2),freightAmount:freight.toFixed(2),adjustmentAmount:adjustment.toFixed(2),totalAmount:goods.plus(freight).plus(adjustment).toFixed(2),lines,adjustments };
}
/** Called under the exclusive publication lock: quantity, price, shipment and funding writers cannot race snapshots. */
export async function generateBillingDocuments(tx: Prisma.TransactionClient, actor: StatementActor | undefined, now: Date) {
 const orders = await tx.supplierOrder.findMany({ where: { ...(actor?.scope?.type === 'MULTI_STORE' ? {storeId:{in:assignedStoreIds(actor.scope)}}:{}), withdrawnAt:null, settlementMode:{in:['COMPANY_TERM','SUPPLIER_TERM']},settlementCycleSnapshot:{not:'IMMEDIATE'},firstShippedAt:{not:null},status:{in:['PARTIAL_SHIPPED','SHIPPED','COMPLETED']} }, include:{store:{select:{name:true}},supplier:{select:{name:true}},items:{include:{product:{select:{name:true,category:{select:{name:true,parent:{select:{name:true}}}}}}}},shipments:{where:{withdrawnAt:null},include:{receipts:{where:{isCurrent:true},select:{hasException:true,note:true,exceptionStatus:true,exceptionResponse:true,exceptionResolution:true}}}},settlementItemSnapshots:true} });
 const evidence=orders.length?await tx.shipment.findMany({...orderEvidenceInclude,where:{withdrawnAt:null,supplierOrderId:{in:orders.map(order=>order.id)}}}):[];
 const adjustments=await tx.adjustmentDocument.findMany({where:{supplierOrderId:{in:orders.map(row=>row.id)}}});
 const existing=await tx.periodicStatement.findMany({select:{sourceKey:true,batch:true,workflowVersion:true}});
 const used=new Set((await tx.periodicStatementLine.findMany({select:{settlementItemId:true}})).map(row=>row.settlementItemId));
 const names=await readUnitDisplayNames(tx,orders.flatMap(order=>order.items.map(item=>item.unitSnapshot)));
 type Order=typeof orders[number];
 const groups=new Map<string,{kind:string;storeId:string;supplierId:string;cycle:string;periodStart:string;periodEndExclusive:string;orders:Order[];adjustments:typeof adjustments}>();
 function group(order:Order,cycle:string,start:string,end:string) {
  const kind=order.settlementMode==='SUPPLIER_TERM'?'DIRECT':'STORE';
  const key=`${kind}:${order.storeId}:${order.supplierId}:${cycle}:${start}:${end}`;
  if(!groups.has(key))groups.set(key,{kind,storeId:order.storeId,supplierId:order.supplierId,cycle,periodStart:start,periodEndExclusive:end,orders:[],adjustments:[]});
  return groups.get(key)!;
 }
 for(const order of orders){const period=settlementPeriod(order.settlementCycleSnapshot as SettlementCycle,order.firstShippedAt!);group(order,period.cycle,period.startDate,endExclusive(period.endDate)).orders.push(order);}
 for(const doc of adjustments){const order=orders.find(row=>row.id===doc.supplierOrderId)!;if(order.settlementMode==='SUPPLIER_TERM'&&doc.side!=='STORE')continue;const [cycle,start,end]=doc.settlementPeriodKey.split(':');if(!['WEEKLY','HALF_MONTHLY','MONTHLY'].includes(cycle!)||!start||!end)continue;group(order,cycle!,start,end).adjustments.push(doc);}
 const created=[];
 for(const [sourceKey,g]of groups){
  if(g.periodEndExclusive>shanghaiDay(now)||existing.some(row=>row.sourceKey===sourceKey&&row.workflowVersion===1))continue;
  if(g.orders.some(row=>row.status!=='COMPLETED'))continue;
  // Adjustment-only periods must also wait for any order in that complete billing period.
  const blocking=await tx.supplierOrder.count({where:{storeId:g.storeId,supplierId:g.supplierId,withdrawnAt:null,settlementMode:g.kind==='DIRECT'?'SUPPLIER_TERM':'COMPANY_TERM',settlementCycleSnapshot:g.cycle,firstShippedAt:{gte:new Date(g.periodStart+'T00:00:00+08:00'),lt:new Date(g.periodEndExclusive+'T00:00:00+08:00')},status:{in:['PARTIAL_SHIPPED','SHIPPED']}}});
  if(blocking)continue;
  const lines:BillingLine[]=[],storeLines:BillingLine[]=[],claims:Array<{settlementItemId:string;supplierOrderId:string}>=[];
  for(const order of g.orders){
   for(const side of g.kind==='DIRECT'?['DIRECT']:['SUPPLIER_PAYABLE','STORE_RECEIVABLE']){
    const id=settlementId(side,order.id);if(used.has(id))continue;
    const snapshot=order.settlementItemSnapshots.find(row=>row.settlementItemId===id);
    const freight=snapshot?.freightAmount??order.shipments.reduce((sum,row)=>sum.plus(row.freight),new Decimal(0));
    const goods=snapshot?.goodsAmount??(side==='SUPPLIER_PAYABLE'?order.supplyGoodsAmount:order.salesGoodsAmount);
    const amount=snapshot?.totalAmount??goods.plus(freight);
    const items=order.items.map(item=>{const quantity=settledReceiptQuantity(item);const price=side==='SUPPLIER_PAYABLE'?(snapshot?item.originalSupplyUnitPrice??item.supplyUnitPrice:item.supplyUnitPrice):(snapshot?item.originalSalesUnitPrice??item.salesUnitPrice:item.salesUnitPrice);return {id:item.id,productId:item.productId,productName:item.product.name,category:item.product.category.name,parentCategory:item.product.category.parent?.name??'',unitId:readUnitSnapshot(item.unitSnapshot)?.salesUnitId??null,unitName:displaySalesUnitName(item.unitSnapshot,names)??'历史单位未记录',orderedQuantity:item.quantity.toString(),shippedQuantity:item.shippedQuantity.toString(),receivedQuantity:item.receivedQuantity.toString(),normalLossQuantity:item.normalLossQuantity.toString(),quantity:quantity.toString(),unitPrice:price.toString(),amount:quantity.mul(price).toDecimalPlaces(2,Decimal.ROUND_HALF_UP).toFixed(2)};});
    const line:BillingLine={createdAt:order.createdAt.toISOString(),firstShippedAt:order.firstShippedAt?.toISOString(),settlementItemId:id,supplierOrderId:order.id,supplierOrderNo:order.supplierOrderNo,sourceRevision:snapshot?.sourceVersion??order.version,goodsAmount:goods.toFixed(2),freightAmount:freight.toFixed(2),totalAmount:amount.toFixed(2),evidence:orderEvidence(evidence.filter(batch=>batch.supplierOrderId===order.id)),goodsReconciliationAmount:goods.minus(items.reduce((sum,row)=>sum.plus(row.amount),new Decimal(0))).toFixed(2),items,exceptions:order.shipments.flatMap(batch=>batch.receipts.filter(row=>row.hasException).map(row=>({shipmentNo:batch.id,note:row.note,status:row.exceptionStatus,response:row.exceptionResponse,resolution:row.exceptionResolution})))};
    (side==='STORE_RECEIVABLE'?storeLines:lines).push(line);claims.push({settlementItemId:id,supplierOrderId:order.id});
    await tx.settlementItemSnapshot.createMany({data:[{settlementItemId:id,supplierOrderId:order.id,kind:side,goodsAmount:goods,freightAmount:freight,totalAmount:amount,sourceVersion:order.version}],skipDuplicates:true});
   }
  }
  const supplierAdjustments:BillingAdjustment[]=[],storeAdjustments:BillingAdjustment[]=[];
  for(const doc of g.adjustments){const id=adjustmentId(doc.id,doc.supplierOrderId,doc.side);if(used.has(id))continue;const row={settlementItemId:id,supplierOrderId:doc.supplierOrderId,supplierOrderNo:orders.find(order=>order.id===doc.supplierOrderId)?.supplierOrderNo,amount:doc.amount.toFixed(2),reason:'订单结算差额调整',originalPeriodKey:doc.originalPeriodKey};(g.kind==='DIRECT'||doc.side==='SUPPLIER'?supplierAdjustments:storeAdjustments).push(row);claims.push({settlementItemId:id,supplierOrderId:doc.supplierOrderId});}
  if(!claims.length)continue;
  const supplierView=totals(lines,supplierAdjustments),storeView=g.kind==='DIRECT'?supplierView:totals(storeLines,storeAdjustments);
  const first=orders.find(order=>order.storeId===g.storeId&&order.supplierId===g.supplierId)!;
  const content:BillingContent={...supplierView,storeView};
  const doc=await tx.periodicStatement.create({data:{workflowVersion:2,stage:'SETTLEMENT_PENDING',statementNo:'PS'+randomUUID().replaceAll('-','').toUpperCase(),sourceKey,batch:Math.max(0,...existing.filter(row=>row.sourceKey===sourceKey).map(row=>row.batch))+1,kind:g.kind,storeId:g.storeId,supplierId:g.supplierId,storeName:first.store.name,supplierName:first.supplier.name,cycle:g.cycle,periodStart:g.periodStart,periodEndExclusive:g.periodEndExclusive,goodsAmount:supplierView.goodsAmount,freightAmount:supplierView.freightAmount,adjustmentAmount:supplierView.adjustmentAmount,totalAmount:supplierView.totalAmount,content:JSON.parse(JSON.stringify(content)),lines:{create:claims}}});
  claims.forEach(row=>used.add(row.settlementItemId));created.push(doc);
 }
 return created;
}
