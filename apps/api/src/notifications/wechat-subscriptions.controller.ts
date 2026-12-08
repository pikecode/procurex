import { BadRequestException, Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { WechatSubscriptionsService } from './wechat-subscriptions.service.js';
@Controller('notifications/wechat')
@UseGuards(AuthGuard)
export class WechatSubscriptionsController {
  constructor(private readonly wechat: WechatSubscriptionsService) {}
  @Get('config') config() { return this.wechat.config(); }
  @Post('authorize') authorize(@Req() request: AuthenticatedRequest, @Body() body: { code?: unknown; templateId?: unknown }) {
    if (request.auth!.user.actorUserId || typeof body?.code !== 'string' || !body.code || body.code.length > 256 || typeof body.templateId !== 'string') throw new BadRequestException({ code: 'INVALID_WECHAT_AUTHORIZATION', message: '请使用本人账号重新点击微信订阅授权' });
    return this.wechat.authorize(request.auth!.user.id, body.code, body.templateId);
  }
  @Post('revoke') revoke(@Req() request: AuthenticatedRequest) { return this.wechat.revoke(request.auth!.user.id); }
}
