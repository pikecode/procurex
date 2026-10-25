import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { ScopeUser } from '../auth/store-scope.js';
export const recipientRoles = ['STORE', 'STORE_FINANCE', 'SUPPLIER', 'PURCHASER', 'PURCHASE_FOLLOWER', 'HQ_FINANCE', 'REGION_FINANCE', 'REGION_MANAGER', 'REGION_CHEF'];
export const storeRoles = ['STORE', 'STORE_FINANCE', 'PURCHASE_FOLLOWER', 'REGION_FINANCE', 'REGION_MANAGER', 'REGION_CHEF'];
export type Target = { roles: string[]; storeIds: string[]; supplierIds: string[] };
export type Run = {text:string;bold?:boolean;italic?:boolean;underline?:boolean;strike?:boolean};
export type Block = { type: 'paragraph' | 'heading' | 'list'; text: string; bold?: boolean; runs?:Run[];headingLevel?:number;listStyle?:'ordered'|'bullet';align?:'left'|'center'|'right' };
export function canPublish(user: ScopeUser) { return user.roles.some(r => ['ADMIN', 'PURCHASER', 'PURCHASE_FOLLOWER'].includes(r)); }
export function assertPublisher(user: ScopeUser) { if (!canPublish(user)) throw new ForbiddenException({ code: 'ANNOUNCEMENT_FORBIDDEN', message: '仅采购经理或采购跟单可发布公告' }); }
const invalid = (message: string): never => { throw new BadRequestException({ code: 'ANNOUNCEMENT_INVALID', message }); };
export function parseAnnouncement(input: Record<string, unknown>) {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title || title.length > 160) invalid('请输入160字以内公告标题');
  if (!Array.isArray(input.content) || !input.content.length || input.content.length > 100) invalid('请填写公告正文，最多100段');
  const content: Block[] = (input.content as unknown[]).map(value => {
    const block = value as Block;
    if (!block || !['paragraph', 'heading', 'list'].includes(block.type) || typeof block.text !== 'string' || block.text.length > 5000 || (block.bold !== undefined && typeof block.bold !== 'boolean')) invalid('正文段落格式不正确');
    if(block.headingLevel!==undefined&&![1,2,3].includes(block.headingLevel))invalid('标题级别无效');
    if(block.align!==undefined&&!['left','center','right'].includes(block.align))invalid('正文对齐格式无效');
    if(block.listStyle!==undefined&&!['ordered','bullet'].includes(block.listStyle))invalid('列表格式无效');
    let runs:Run[]|undefined;
    if(block.runs!==undefined){
      if(!Array.isArray(block.runs)||block.runs.length>500)invalid('正文样式格式无效');
      runs=block.runs.map(run=>{if(!run||typeof run.text!=='string'||run.text.length>5000||['bold','italic','underline','strike'].some(k=>run[k as keyof Run]!==undefined&&typeof run[k as keyof Run]!=='boolean'))invalid('正文文字样式无效');return {text:run.text,...Object.fromEntries(['bold','italic','underline','strike'].filter(k=>run[k as keyof Run]===true).map(k=>[k,true]))};});
      if(runs.map(r=>r.text).join('')!==block.text)invalid('正文文字与排版内容不一致');
    }
    return { type: block.type, text: runs?block.text:block.text.trim(), bold: !!block.bold,...(runs?{runs}:{}),...(block.headingLevel?{headingLevel:block.headingLevel}:{}),...(block.align?{align:block.align}:{}),...(block.listStyle?{listStyle:block.listStyle}:{}) };
  });
  if(!content.some(b=>b.text.trim()))invalid('请填写公告正文');
  if (content.reduce((n,b) => n+b.text.length,0) > 30000) invalid('公告正文不能超过30000字');
  const raw = input.target as Target;
  if (!raw || !Array.isArray(raw.roles) || !raw.roles.length || raw.roles.some(r => !recipientRoles.includes(r))) invalid('请选择有效的接收角色');
  const ids = (values: unknown): string[] => { if (!Array.isArray(values) || values.length > 1000 || values.some(v => typeof v !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))) invalid('请选择有效的接收范围'); return [...new Set((values as string[]).map(v=>v.toLowerCase()))]; };
  const target: Target = { roles: [...new Set(raw.roles)], storeIds: ids(raw.storeIds), supplierIds: ids(raw.supplierIds) };
  if (target.roles.some(r => storeRoles.includes(r)) && !target.storeIds.length) invalid('请选择接收门店');
  if (target.roles.includes('SUPPLIER') && !target.supplierIds.length) invalid('请选择接收供应商');
  if (typeof input.pinned !== 'boolean') invalid('置顶选项格式不正确');
  const fileIds = ids(input.fileIds ?? []); if(fileIds.length > 6) invalid('最多上传6张公告图片');
  const publishAt = input.publishAt ? new Date(String(input.publishAt)) : null;
  if (publishAt && !Number.isFinite(publishAt.getTime())) invalid('请选择有效发布时间');
  return {title,content,target,pinned: input.pinned as boolean,fileIds,publishAt};
}
export function matchesTarget(user: ScopeUser, target: Target) {
  return user.roles.some(role => {
    if (!target.roles.includes(role)) return false;
    if (role === 'SUPPLIER') return !!user.scope?.supplierId && target.supplierIds.includes(user.scope.supplierId);
    if (storeRoles.includes(role)) return [user.scope?.storeId,...(user.scope?.storeIds ?? [])].some(id => !!id && target.storeIds.includes(id));
    return true;
  });
}
