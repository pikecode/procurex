import assert from 'node:assert/strict';
import test from 'node:test';
import { WechatSubscriptionsService, wechatConfig, wechatData } from '../../apps/api/src/notifications/wechat-subscriptions.service.js';
test('wechat remains disabled without an approved template and explicit activation', () => {
  assert.equal(wechatConfig({}).enabled, false);
  const env = { WECHAT_APP_ID: 'id', WECHAT_APP_SECRET: 'secret', WECHAT_TODO_TEMPLATE_ID: 'template', WECHAT_SUBSCRIPTIONS_ENABLED: 'true', WECHAT_TODO_TEMPLATE_FIELDS: '{"thing1":"title","thing2":"body"}' };
  assert.equal(wechatConfig(env).enabled, true);
  assert.equal(wechatConfig({ ...env, WECHAT_TODO_TEMPLATE_FIELDS: '{"thing1":"secret"}' }).enabled, false);
  assert.equal(wechatConfig({ ...env, WECHAT_APP_SECRET: '' }).enabled, false);
});
test('wechat template values follow configured sources and Unicode length limits', () => {
  const data = wechatData({ thing1: 'title', phrase2: 'body', character_string3: 'orderNo' }, { title: '菌'.repeat(30), body: 'SO202612080123456789 请处理订单', createdAt: '2026-12-08T00:00:00Z' });
  assert.equal([...data.thing1!.value].length, 20); assert.equal(data.phrase2!.value.length, 5); assert.equal(data.character_string3!.value, 'SO202612080123456789');
});


test('station-only progress does not request a WeChat token or consume subscription authorization',async()=>{
 const env={WECHAT_APP_ID:'fixture',WECHAT_APP_SECRET:'fixture',WECHAT_TODO_TEMPLATE_ID:'fixture',WECHAT_SUBSCRIPTIONS_ENABLED:'true',WECHAT_TODO_TEMPLATE_FIELDS:'{"thing1":"title"}'};
 const previous=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));let transports=0,claims=0;
 Object.assign(process.env,env);
 try{
  const service=new WechatSubscriptionsService({client:{wechatBinding:{findMany:async()=>[{userId:'u',templateId:'fixture',authorizedAt:new Date(0)}]},$transaction:async()=>{claims++;}}}as never,
   {notificationIdentity:async()=>({roles:['PURCHASER']})}as never,
   {list:async()=>({notifications:[{id:'progress',channel:'IN_APP',status:'UNREAD',createdAt:new Date().toISOString(),payload:{inAppOnly:true}}]})}as never);
  Object.defineProperty(service,'call',{value:async()=>{transports++;throw new Error('unexpected external request');}});
  await service.process();assert.equal(transports,0);assert.equal(claims,0);
 }finally{for(const [key,value]of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});
