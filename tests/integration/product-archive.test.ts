import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { CatalogService } from '../../apps/api/src/catalog/catalog.service.js';
import { PricingService } from '../../apps/api/src/pricing/pricing.service.js';

test('archive blocks unfinished business then detaches templates and retains completed order and price history', async()=>{
 const db=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})});const database={client:db} as never;const code=randomUUID();
 try{
 const category=await db.category.create({data:{code,name:code}}),unit=await db.unit.create({data:{code,name:'件'}});
 const product=await db.product.create({data:{sku:code,name:code,categoryId:category.id,baseUnitId:unit.id}});
 const supplier=await db.supplier.create({data:{code,name:code,deliveryMode:'SELF',defaultSettlementMode:'COMPANY_TERM',defaultSettlementCycle:'MONTHLY'}});
 await db.supplierProduct.create({data:{productId:product.id,supplierId:supplier.id}});
 const pricing=new PricingService(database);const price=await pricing.publishPrice({productId:product.id,supplierId:supplier.id,salesPrice:'12',supplyPrice:'10',effectiveAt:new Date('2020-01-01'),reason:'archive test'});
 const template=await db.orderTemplate.create({data:{code,name:code,items:{create:{productId:product.id,suppliers:{create:{supplierId:supplier.id}}}}}});
 const store=await db.store.create({data:{code,name:code}});
 const request=await db.purchaseRequest.create({data:{requestNo:code,storeId:store.id,templateId:template.id,status:'CONFIRMED',items:{create:{productId:product.id,supplierId:supplier.id,quantity:'1',salesUnitPrice:'12',supplyUnitPrice:'10',salesLineAmount:'12',supplyLineAmount:'10'}}}});
 const order=await db.supplierOrder.create({data:{supplierOrderNo:code,requestId:request.id,storeId:store.id,supplierId:supplier.id,status:'PUSHED',items:{create:{productId:product.id,quantity:'1',salesUnitPrice:'12',supplyUnitPrice:'10',salesLineAmount:'12',supplyLineAmount:'10'}}}});
 const service=new CatalogService(database,pricing);const version=product.updatedAt.getTime();
 await assert.rejects(service.deleteProduct(product.id,version));assert.equal(await db.templateItem.count({where:{productId:product.id}}),1);
 await db.purchaseRequest.update({where:{id:request.id},data:{status:'COMPLETED'}});await db.supplierOrder.update({where:{id:order.id},data:{status:'COMPLETED'}});
 await service.deleteProduct(product.id,version);
 const archived=await db.product.findUniqueOrThrow({where:{id:product.id}});assert.ok(archived.deletedAt);assert.equal(archived.isActive,false);
 assert.equal(await db.templateItem.count({where:{productId:product.id}}),0);assert.equal(await db.orderItem.count({where:{productId:product.id}}),1);
 assert.ok(await db.priceVersion.findUnique({where:{id:price.versionId}}));assert.equal((await db.supplierProduct.findUniqueOrThrow({where:{supplierId_productId:{supplierId:supplier.id,productId:product.id}}})).supplyEnabled,false);
 assert.equal((await service.listProducts()).some(p=>p.id===product.id),false);
 }finally{await db.$disconnect();}
});
