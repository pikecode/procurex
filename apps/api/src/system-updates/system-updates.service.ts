import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service.js';

export type UpdateCategory = '新增功能' | '功能优化' | 'bug修改';
export type UpdateScope = '网页后台' | '微信小程序' | '服务端';

export type SystemUpdateView = {
  id: string;
  date: string;
  version: string;
  title: string;
  category: UpdateCategory;
  scopes: UpdateScope[];
  summary: string;
  highlights: string[];
  releaseStatus: string;
  confirmedEffort: string | null;
  createdAt: string;
  updatedAt: string;
};

export type UpsertSystemUpdateInput = {
  date: string;
  version: string;
  title: string;
  category: UpdateCategory;
  scopes: UpdateScope[];
  summary: string;
  highlights: string[];
  releaseStatus: string;
  confirmedEffort?: string | null;
};

const INITIAL_UPDATES: UpsertSystemUpdateInput[] = [
  {
    date: '2026-12-25',
    version: '小程序 1.12.2（开发版）',
    title: '统一小程序财务与区域角色的账期结算单界面',
    category: '功能优化',
    scopes: ['微信小程序'],
    summary: '此前公司财务与区域管理在小程序查看账款时仍显示旧版样式，本次将其统一升级为与门店、供应商一致的新版账期结算单界面。',
    highlights: [
      '公司财务与区域工作台接入新版账期结算单浏览与多维度筛选（月份、门店、供应商、审批环节）。',
      '原旧版收付款、门店及供应商账单收拢至「查看其他及历史记录」折叠区，方便查阅且不干扰主界面。',
    ],
    releaseStatus: '小程序 1.12.2 开发版已上传（待真机体验与提审）',
  },
  {
    date: '2026-12-25',
    version: '后台已上线 · 小程序 1.12.1',
    title: '优化订单与下货单加载速度，减少手机端网络超时提示',
    category: '功能优化',
    scopes: ['网页后台', '微信小程序', '服务端'],
    summary: '随着订单积累到七百余单，原全量加载方式在手机弱网下容易转圈或提示网络失败；本次改为按页加载并精简列表无效数据传输。',
    highlights: [
      '网页后台「供应商订单」「采购收货审核」「下货单」改为服务端分页，每次仅加载当前页 20 条数据。',
      '小程序看订单列表时不再提前拉取每笔单据的图片凭证，点开详情时再按需加载。',
      '小程序采购待办改用专用待办查询，不再全量拉取历史已完成订单。',
    ],
    releaseStatus: '网页后台与服务端已上线 · 小程序已合并至 1.12.2 开发版',
  },
  {
    date: '2026-12-25',
    version: '后台已上线 · 小程序 1.12.0',
    title: '1224 采购履约与账期结算需求落地（凭证权限、现结报销、审核退回）',
    category: '新增功能',
    scopes: ['网页后台', '微信小程序', '服务端'],
    summary: '集中解决采购看图权限、长账单筛查体验、现结订单报销请款及异常收货流转问题。',
    highlights: [
      '修复公司采购经理无法查看他人上传的履约凭证图片问题；账单内不同步骤图文用虚线分隔、订单用实线分隔，新增一键返回顶部。',
      '网页后台新增「现结订单」页面，支持订单收货及确认完成后导出带图文的 PDF / PNG 正式报销凭证，标明付款状态防重请款。',
      '网页后台新增「采购收货审核」独立管理页，支持审核退回门店；异常收货重核数量一致后直接进入采购确认，缩短流转链路。',
      '网页与小程序账期结算单补齐按门店、供应商、起止月份及审批环节筛选，并区分同名主体。',
    ],
    releaseStatus: '网页后台与服务端已上线 · 小程序已合并至 1.12.2 开发版',
  },
  {
    date: '2026-12-22',
    version: '后台已上线 · 小程序 1.11.1',
    title: '修复采购工作台频繁提示“网络连接失败”及传输压缩优化',
    category: 'bug修改',
    scopes: ['微信小程序', '网页后台'],
    summary: '排查并修复采购账号加载工作台时待办错误误报和重复请求问题，并启用服务端数据压缩以大幅减小传输体积。',
    highlights: [
      '区分请求超时与连接失败，待办加载失败独立提示并在恢复后自动清除，不再与业务提交错误混在一起。',
      '合并同一上下文重复订单读取，采购首页延后加载非首屏统计。',
      '网关启用 JSON 响应压缩，订单列表传输体积显著下降。',
    ],
    releaseStatus: '网页后台已上线 · 小程序已合并至 1.12.2 开发版',
  },
  {
    date: '2026-12-21',
    version: '后台与服务端已上线',
    title: '账期结算单在途跟进、双价独立导出与改价标记',
    category: '功能优化',
    scopes: ['网页后台', '服务端'],
    summary: '完善账期结算单到期在途提醒与双价视角导出能力，确保采购与财务按授权分别导出对应价格账单。',
    highlights: [
      '新增全部及月份筛选、菜单待办角标、账期到期在途提醒跟进。',
      '采购经理与总部财务可按权限分别导出不同价格视角账期单，并优化 PDF 文件体积。',
      '修复同一修订空备注覆盖历史文字的情况，补充商品改价标记展示。',
    ],
    releaseStatus: '网页后台与服务端已上线',
  },
];

function toView(row: {
  id: string;
  date: string;
  version: string;
  title: string;
  category: string;
  scopes: unknown;
  summary: string;
  highlights: unknown;
  releaseStatus: string;
  confirmedEffort: string | null;
  createdAt: Date;
  updatedAt: Date;
}): SystemUpdateView {
  return {
    id: row.id,
    date: row.date,
    version: row.version,
    title: row.title,
    category: row.category as UpdateCategory,
    scopes: Array.isArray(row.scopes) ? (row.scopes as UpdateScope[]) : [],
    summary: row.summary,
    highlights: Array.isArray(row.highlights) ? (row.highlights as string[]) : [],
    releaseStatus: row.releaseStatus,
    confirmedEffort: row.confirmedEffort,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class SystemUpdatesService {
  constructor(private readonly database: DatabaseService) {}

  async list(): Promise<SystemUpdateView[]> {
    const existingCount = await this.database.client.systemUpdateRecord.count();
    if (existingCount === 0) {
      await this.database.client.systemUpdateRecord.createMany({
        data: INITIAL_UPDATES.map(item => ({
          id: randomUUID(),
          date: item.date,
          version: item.version,
          title: item.title,
          category: item.category,
          scopes: item.scopes,
          summary: item.summary,
          highlights: item.highlights,
          releaseStatus: item.releaseStatus,
          confirmedEffort: item.confirmedEffort ?? null,
        })),
      });
    }
    const rows = await this.database.client.systemUpdateRecord.findMany({
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map(toView);
  }

  async create(input: UpsertSystemUpdateInput, actorId: string): Promise<SystemUpdateView> {
    const created = await this.database.client.systemUpdateRecord.create({
      data: {
        id: randomUUID(),
        date: input.date,
        version: input.version,
        title: input.title,
        category: input.category,
        scopes: input.scopes,
        summary: input.summary,
        highlights: input.highlights,
        releaseStatus: input.releaseStatus,
        confirmedEffort: input.confirmedEffort || null,
        createdById: actorId,
      },
    });
    return toView(created);
  }

  async update(id: string, input: UpsertSystemUpdateInput): Promise<SystemUpdateView> {
    const found = await this.database.client.systemUpdateRecord.findUnique({ where: { id } });
    if (!found) {
      throw new NotFoundException({ code: 'SYSTEM_UPDATE_NOT_FOUND', message: 'System update record was not found' });
    }
    const updated = await this.database.client.systemUpdateRecord.update({
      where: { id },
      data: {
        date: input.date,
        version: input.version,
        title: input.title,
        category: input.category,
        scopes: input.scopes,
        summary: input.summary,
        highlights: input.highlights,
        releaseStatus: input.releaseStatus,
        confirmedEffort: input.confirmedEffort || null,
      },
    });
    return toView(updated);
  }

  async remove(id: string): Promise<{ deleted: true; id: string }> {
    const found = await this.database.client.systemUpdateRecord.findUnique({ where: { id } });
    if (!found) {
      throw new NotFoundException({ code: 'SYSTEM_UPDATE_NOT_FOUND', message: 'System update record was not found' });
    }
    await this.database.client.systemUpdateRecord.delete({ where: { id } });
    return { deleted: true, id };
  }
}
