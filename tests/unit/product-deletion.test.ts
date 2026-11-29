import assert from 'node:assert/strict';
import test from 'node:test';
import { CatalogService } from '../../apps/api/src/catalog/catalog.service.js';
for (const blocked of ['request', 'order', null]) test(`product archive checks active business and preserves historical references: ${blocked}`, async () => {
 const changes: string[]=[];
 const tx={ $executeRaw:async()=>1,
  templateConfigurationNotice:{upsert:async({create}:any)=>{assert.equal(create.productId,'product');assert.equal(create.templateId,'template');changes.push('notice');}},
  product:{findUnique:async()=>({id:'product',name:'Product',updatedAt:new Date(1000)}),update:async({data}:any)=>{assert.equal(data.isActive,false);assert.ok(data.deletedAt instanceof Date);changes.push('archive');}},
  requestItem:{findMany:async()=>blocked==='request'?[{requestId:'request'}]:[]},
  orderItem:{findMany:async()=>blocked==='order'?[{supplierOrderId:'order'}]:[]},
  templateItem:{findMany:async()=>[{templateId:'template'}],deleteMany:async()=>changes.push('unlink-template')},
  supplierProduct:{updateMany:async()=>changes.push('disable-supply')},
  orderTemplate:{update:async()=>changes.push('invalidate-template')},
 };
 const service=new CatalogService({client:{$transaction:async(work:any)=>work(tx)}} as never,{} as never);
 if(blocked){await assert.rejects(service.deleteProduct('product',1000),/不能删除/);assert.deepEqual(changes,[]);}
 else {assert.deepEqual(await service.deleteProduct('product',1000),{id:'product',deleted:true});assert.deepEqual(changes,['notice','unlink-template','disable-supply','invalidate-template','archive']);}
});
