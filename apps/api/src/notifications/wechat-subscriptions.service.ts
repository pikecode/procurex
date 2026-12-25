import { ConflictException, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { AuthService } from '../auth/auth.service.js';
import { NotificationsService } from './notifications.service.js';
type FieldSource = 'title' | 'body' | 'orderNo' | 'time';
export function wechatConfig(env = process.env) {
  let fields: Record<string, FieldSource> = {};
  try { fields = JSON.parse(env.WECHAT_TODO_TEMPLATE_FIELDS || '{}'); } catch { /* Disabled until valid configuration is supplied. */ }
  const valid = fields && !Array.isArray(fields) && typeof fields === 'object' && Object.keys(fields).length > 0 && Object.entries(fields).every(([key, value]) => /^(thing|character_string|time|phrase|date)\d+$/.test(key) && ['title', 'body', 'orderNo', 'time'].includes(value));
  return { enabled: env.WECHAT_SUBSCRIPTIONS_ENABLED === 'true' && !!env.WECHAT_APP_ID && !!env.WECHAT_APP_SECRET && !!env.WECHAT_TODO_TEMPLATE_ID && valid,
    appId: env.WECHAT_APP_ID || '', secret: env.WECHAT_APP_SECRET || '', templateId: env.WECHAT_TODO_TEMPLATE_ID || '', fields: valid ? fields : {} };
}
export function wechatData(fields: Record<string, FieldSource>, notice: { title: string; body: string; createdAt: string }) {
  const values = { title: notice.title, body: notice.body, orderNo: /SO\d+/.exec(notice.body)?.[0] || '请查看订单', time: new Date(notice.createdAt).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 16) };
  return Object.fromEntries(Object.entries(fields).map(([key, source]) => [key, { value: [...values[source]].slice(0, key.startsWith('phrase') ? 5 : key.startsWith('thing') ? 20 : 32).join('') }]));
}
@Injectable()
export class WechatSubscriptionsService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private flight?: Promise<void>;
  private token?: { value: string; expires: number };
  constructor(private readonly database: DatabaseService, private readonly auth: AuthService, private readonly notifications: NotificationsService) {}
  onModuleInit() { if (wechatConfig().enabled) { this.timer = setInterval(() => { if (!this.flight) this.flight = this.process().catch(() => {}).finally(() => { this.flight = undefined; }); }, 15000); this.timer.unref(); } }
  async onModuleDestroy() { if (this.timer) clearInterval(this.timer); await this.flight; }
  config() { const config = wechatConfig(); return { enabled: config.enabled, templateId: config.enabled ? config.templateId : null }; }
  private async call(url: string, body?: unknown) {
    const response = await fetch(url, { ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('WECHAT_TRANSPORT_FAILED');
    return await response.json() as { errcode?: number; openid?: string; access_token?: string; expires_in?: number };
  }
  async authorize(userId: string, code: string, templateId: string) {
    const config = wechatConfig();
    if (!config.enabled || templateId !== config.templateId) throw new ConflictException({ code: 'WECHAT_NOT_CONFIGURED', message: '微信订阅消息尚未配置完成，站内待办仍可正常使用' });
    let result; try { result = await this.call(`https://api.weixin.qq.com/sns/jscode2session?${new URLSearchParams({ appid: config.appId, secret: config.secret, js_code: code, grant_type: 'authorization_code' })}`); } catch { throw new ConflictException({ code: 'WECHAT_LOGIN_FAILED', message: '微信授权验证失败，请稍后重试' }); }
    if (result.errcode || !result.openid) throw new ConflictException({ code: 'WECHAT_LOGIN_FAILED', message: '微信授权已失效，请重新点击订阅' });
    await this.database.client.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${result.openid}::text, 0))`;
      // A device switched to another business account no longer receives the previous account's messages.
      await tx.wechatBinding.deleteMany({ where: { openId: result.openid!, userId: { not: userId } } });
      const existing = await tx.wechatBinding.findUnique({ where: { userId } });
      await tx.wechatBinding.upsert({ where: { userId }, create: { userId, openId: result.openid!, templateId, remaining: 1 }, update: { openId: result.openid!, templateId, remaining: Math.min(100, (existing && existing.openId === result.openid && existing.templateId === templateId ? existing.remaining : 0) + 1), authorizedAt: new Date() } });
    });
    return { authorized: true };
  }
  async revoke(userId: string) { await this.database.client.wechatBinding.deleteMany({ where: { userId } }); return { revoked: true }; }
  async process() {
    const config = wechatConfig(); if (!config.enabled) return;
    const bindings = await this.database.client.wechatBinding.findMany({ where: { remaining: { gt: 0 }, templateId: config.templateId }, take: 100, orderBy: { updatedAt: 'asc' } });
    for (const binding of bindings) {
      const user = await this.auth.notificationIdentity(binding.userId); if (!user) continue;
      const inbox = await this.notifications.list(binding.userId, user);
      const notices = inbox.notifications.filter(row => row.channel === 'IN_APP' && (row.payload as {inAppOnly?:boolean} | null)?.inAppOnly !== true && row.status === 'UNREAD' && Date.parse(row.createdAt) >= binding.authorizedAt.getTime() && Date.now() - Date.parse(row.createdAt) < 86400000);
      for (const notice of notices) {
        let token: string;
        try {
          if (!this.token || this.token.expires < Date.now()) {
            const result = await this.call(`https://api.weixin.qq.com/cgi-bin/token?${new URLSearchParams({ grant_type: 'client_credential', appid: config.appId, secret: config.secret })}`);
            if (!result.access_token) break;
            this.token = { value: result.access_token, expires: Date.now() + Math.max(60, (result.expires_in ?? 7200) - 120) * 1000 };
          }
          token = this.token.value;
        } catch { break; }
        const claimed = await this.database.client.$transaction(async tx => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${binding.userId}::text, 0))`;
          if (await tx.wechatDelivery.findUnique({ where: { notificationId: notice.id } })) return null;
          const changed = await tx.wechatBinding.updateMany({ where: { userId: binding.userId, openId: binding.openId, templateId: config.templateId, remaining: { gt: 0 } }, data: { remaining: { decrement: 1 } } });
          if (!changed.count) return null;
          return tx.wechatDelivery.create({ data: { notificationId: notice.id, userId: binding.userId } });
        });
        if (!claimed) continue;
        try {
          const result = await this.call(`https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=${encodeURIComponent(token)}`, { touser: binding.openId, template_id: config.templateId, page: 'pages/login/index', miniprogram_state: process.env.NODE_ENV === 'production' ? 'formal' : 'developer', lang: 'zh_CN', data: wechatData(config.fields, notice) });
          if (typeof result.errcode !== 'number') throw new Error('WECHAT_RESULT_UNCONFIRMED');
          await this.database.client.wechatDelivery.update({ where: { id: claimed.id }, data: { status: result.errcode ? 'FAILED' : 'SENT', errorCode: result.errcode ? String(result.errcode) : null, finishedAt: new Date() } });
          if (result.errcode === 43101) await this.database.client.wechatBinding.updateMany({ where: { userId: binding.userId, openId: binding.openId }, data: { remaining: 0 } });
          if (result.errcode === 40001 || result.errcode === 42001) this.token = undefined;
        } catch {
          // Unknown delivery result must never trigger an automatic duplicate send.
          await this.database.client.wechatDelivery.update({ where: { id: claimed.id }, data: { status: 'UNKNOWN', errorCode: 'DELIVERY_UNCONFIRMED', finishedAt: new Date() } });
        }
      }
    }
  }
}
