import assert from 'node:assert/strict';
import test from 'node:test';
import {normalizeOrderQuantity,orderInputMessage} from '../../apps/api/src/purchase-requests/order-input.js';
import {validateDecimalString} from '../../packages/domain/src/validation.js';
test('order quantity accepts legacy leading zeroes without rounding or weakening numeric validation',()=>{
 for(const [input,output] of [['01','1'],['0005.123456','5.123456'],['00.000001','0.000001'],['000','0'],['1.500000','1.500000']])assert.equal(normalizeOrderQuantity(input),output);
 for(const input of [1,null,'1e3','-1','1a','1.0000001'])assert.ok(validateDecimalString('items.0.quantity',normalizeOrderQuantity(input),6).length);
});
test('order validation messages identify the item and guide catalog refresh',()=>{
 assert.match(orderInputMessage({field:'items.4.quantity',code:'INVALID_DECIMAL_STRING',message:'bad'}),/第5项商品.*6位/);
 assert.match(orderInputMessage({field:'items.0.unitId',code:'INVALID_UUID',message:'bad'}),/单位.*刷新/);
 assert.match(orderInputMessage({field:'items.0.expectedProductVersion',code:'INVALID_EXPECTED_VERSION',message:'bad'}),/版本.*刷新/);
});
