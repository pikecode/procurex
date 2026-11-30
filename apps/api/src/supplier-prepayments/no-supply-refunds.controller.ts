import { Controller, ForbiddenException, Get, Req, UseGuards } from '@nestjs/common';
import { AuthGuard,type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { RequireRoles } from '../auth/roles.decorator.js';
import { DatabaseService } from '../database/database.service.js';
@Controller('no-supply-refunds')
@UseGuards(AuthGuard,RolesGuard)
export class NoSupplyRefundsController{
 constructor(private readonly database:DatabaseService){}
 @Get()
 @RequireRoles('ADMIN','HQ_FINANCE','PURCHASER','SUPPLIER','STORE','STORE_FINANCE')
 async list(@Req() request:AuthenticatedRequest){
  const user=request.auth!.user,scope=user.scope;
  const company=(!scope||['ADMIN','COMPANY'].includes(scope.type))&&user.roles.some(role=>['ADMIN','HQ_FINANCE','PURCHASER'].includes(role));
  const supplier=scope?.type==='SUPPLIER'&&user.roles.includes('SUPPLIER')&&scope.supplierId;
  const store=scope?.type==='STORE'&&user.roles.some(role=>['STORE','STORE_FINANCE'].includes(role))&&scope.storeId;
  if(!company&&!supplier&&!store)throw new ForbiddenException('仅能查看本人所属单位的退款');
  const rows=await this.database.client.differenceDisposal.findMany({
   where:{status:'PENDING',items:{some:{overpayment:{sourceSupplierOrderId:{not:null}}}},
    ...(!company?supplier?{supplierId:supplier,direction:{in:['SUPPLIER_TO_COMPANY' as const,'SUPPLIER_TO_STORE' as const]}}:{storeId:store as string,direction:{in:['COMPANY_TO_STORE' as const,'SUPPLIER_TO_STORE' as const]}}:{})},
   orderBy:[{createdAt:'asc'},{id:'asc'}],
   include:{items:{include:{overpayment:{include:{sourceSupplierOrder:{select:{id:true,supplierOrderNo:true,deliveryNote:true,store:{select:{name:true}},supplier:{select:{name:true}}}}}}}}}
  });
  return rows.map(row=>{const order=row.items[0]?.overpayment?.sourceSupplierOrder;return{id:row.id,version:row.version,disposalNo:row.disposalNo,status:row.status,direction:row.direction,amount:row.amount.toFixed(2),storeId:row.storeId,supplierId:row.supplierId,supplierOrderId:order?.id,supplierOrderNo:order?.supplierOrderNo,storeName:order?.store.name,supplierName:order?.supplier.name,reason:order?.deliveryNote,createdAt:row.createdAt.toISOString()};});
 }
}
