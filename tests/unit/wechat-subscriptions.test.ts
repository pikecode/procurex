import assert from 'node:assert/strict';
import test from 'node:test';
import { wechatConfig, wechatData } from '../../apps/api/src/notifications/wechat-subscriptions.service.js';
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
