import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultTemplateSupplier, selectTemplateSuppliers } from '../../apps/admin/src/lib/templateSuppliers.js';

test('template multi-selection retains supplier prices and promotes one default', () => {
  const original = [{ supplierId: 'a', priority: 0, salesPrice: '12.00' }, { supplierId: 'b', priority: 10, salesPrice: '13.00' }];
  const selected = selectTemplateSuppliers(original, ['a', 'b', 'c']);
  assert.deepEqual(selected.map(row => row.priority), [0, 10, 20]);
  const promoted = defaultTemplateSupplier(selected, 'b');
  assert.equal(promoted[0]?.supplierId, 'b');
  assert.equal(promoted[0]?.salesPrice, '13.00');
  assert.equal(promoted[1]?.salesPrice, '12.00');
  assert.equal(selectTemplateSuppliers(promoted, ['a', 'c'])[0]?.supplierId, 'a');
  assert.deepEqual(original.map(row => row.priority), [0, 10]);
});

test('template supplier choices distinguish association from missing quote and retain zero quotes',async()=>{
 const {templateSupplierChoices}=await import('../../apps/admin/src/lib/templateSuppliers.js');
 const product={id:'p',name:'p',sku:null,categoryId:'c',isActive:true,defaultSalesPrice:'9',minOrderQty:'1',orderMultiple:'1',supplierIds:['a','b','c'],supplierPurchasePrices:[{supplierId:'a',supplyPrice:'0'},{supplierId:'c',supplyPrice:'4'}]};
 const suppliers=['a','b','c','d'].map(id=>({id,name:id,status:id==='c'?'DISABLED':'ACTIVE',isArchived:false,defaultSettlementMode:'COMPANY_TERM',defaultSettlementCycle:'MONTHLY'}));
 const rows=templateSupplierChoices(product,suppliers);assert.equal(rows.length,3);assert.equal(rows[0]!.issue,'');assert.match(rows[1]!.issue,/供货价/);assert.match(rows[2]!.issue,/停用/);
});
