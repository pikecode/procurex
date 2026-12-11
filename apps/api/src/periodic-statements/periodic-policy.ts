import { ForbiddenException } from '@nestjs/common';
import { assignedStoreIds, type BusinessScope } from '../auth/store-scope.js';
export type StatementActor = { id: string; traceId?: string; actorUserId?: string; displayName?: string; roles: string[]; scope?: BusinessScope };
export const stages = ['PURCHASE', 'CHEF', 'COMPANY_FINANCE', 'STORE_FINANCE', 'DIRECTOR', 'APPROVED'] as const;
export const stageLabels: Record<string, string> = { PURCHASE: '待采购确认', CHEF: '待门店厨政确认', COMPANY_FINANCE: '待公司财务确认', STORE_FINANCE: '待门店财务确认', DIRECTOR: '待总经理确认', APPROVED: '确认完成', RETURNED: '已退回采购' };
const stageRoles: Record<string, string[]> = { PURCHASE: ['PURCHASER', 'PURCHASE_FOLLOWER'], RETURNED: ['PURCHASER', 'PURCHASE_FOLLOWER'], CHEF: ['STORE', 'REGION_CHEF'], COMPANY_FINANCE: ['HQ_FINANCE', 'REGION_FINANCE'], STORE_FINANCE: ['STORE_FINANCE'], DIRECTOR: ['GENERAL_MANAGER'] };
export function visibleStatement(actor: StatementActor, doc: { storeId: string; supplierId: string; kind: string; workflowVersion?: number }) {
  if (actor.roles.some(role => ['ADMIN', 'PURCHASER', 'HQ_FINANCE'].includes(role)) && (!actor.scope || actor.scope.type === 'COMPANY')) return true;
  if (actor.roles.includes('GENERAL_MANAGER') && actor.scope?.type === 'COMPANY') return true;
  if (actor.scope?.type === 'MULTI_STORE') { try { return assignedStoreIds(actor.scope)!.includes(doc.storeId); } catch { return false; } }
  if (['STORE', 'STORE_FINANCE'].includes(actor.scope?.type ?? '')) return actor.scope?.storeId === doc.storeId;
  return actor.roles.includes('SUPPLIER') && actor.scope?.type === 'SUPPLIER' && (doc.kind === 'DIRECT' || doc.workflowVersion === 2) && actor.scope.supplierId === doc.supplierId;
}
export function canConfirmStatement(actor: StatementActor, doc: { stage: string; storeId: string; supplierId: string; kind: string; workflowVersion?: number }) {
  if (doc.workflowVersion === 2) return visibleStatement(actor, doc) && (actor.roles.includes('ADMIN') ? doc.stage !== 'PAID' : billingStageRoles(doc.stage).some(role=>actor.roles.includes(role)));
  return visibleStatement(actor, doc) && doc.stage !== 'APPROVED' && (actor.roles.includes('ADMIN') || (stageRoles[doc.stage] ?? []).some(role => actor.roles.includes(role)));
}
export function canGenerateStatements(actor: StatementActor) {
  return actor.roles.some(role => ['ADMIN', 'PURCHASER', 'PURCHASE_FOLLOWER'].includes(role));
}
export function assertStatementScope(actor: StatementActor, doc: { storeId: string; supplierId: string; kind: string; workflowVersion?: number }) {
  if (!visibleStatement(actor, doc)) throw new ForbiddenException({ code: 'STATEMENT_SCOPE_MISMATCH', message: '该结算单不在当前账号授权范围内' });
}
export function nextStatementStage(stage: string, action: string) {
  if (action === 'RETURN' || action === 'WITHDRAW') return 'RETURNED';
  if (stage === 'RETURNED') return 'CHEF';
  return stages[stages.indexOf(stage as typeof stages[number]) + 1];
}
export function shanghaiDay(now = new Date()) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now); }

export const billingStages = ['SETTLEMENT_PENDING', 'MANAGER_REVIEW', 'SUPPLIER_CONFIRM', 'PAYMENT_REQUEST', 'FINANCE_REVIEW', 'PAYMENT_READY', 'PAID'] as const;
Object.assign(stageLabels, { SETTLEMENT_PENDING: '待采购发起', MANAGER_REVIEW: '待采购经理审核', SUPPLIER_CONFIRM: '待供应商确认', PAYMENT_REQUEST: '待采购请款', FINANCE_REVIEW: '待财务确认', PAYMENT_READY: '待登记出纳付款', PAID: '已结清' });
const billingRoles: Record<string, string[]> = { SETTLEMENT_PENDING: ['PURCHASER', 'PURCHASE_FOLLOWER'], MANAGER_REVIEW: ['PURCHASER'], SUPPLIER_CONFIRM: ['SUPPLIER'], PAYMENT_REQUEST: ['PURCHASER', 'PURCHASE_FOLLOWER'], FINANCE_REVIEW: ['HQ_FINANCE', 'REGION_FINANCE'], PAYMENT_READY: ['PURCHASER', 'PURCHASE_FOLLOWER'] };
export function nextBillingStage(stage: string, action: string) {
 const index = billingStages.indexOf(stage as typeof billingStages[number]);
 if (index < 0 || stage === 'PAID') return undefined;
 return action === 'RETURN' ? billingStages[index - 1] : action === 'CONFIRM' ? billingStages[index + 1] : undefined;
}
export function billingStageRoles(stage: string) { return billingRoles[stage] ?? []; }
export function isStoreStatementView(actor: StatementActor) { return ['STORE','STORE_FINANCE','MULTI_STORE'].includes(actor.scope?.type ?? '') && !actor.roles.some(role=>['PURCHASER','PURCHASE_FOLLOWER','REGION_FINANCE','HQ_FINANCE','ADMIN','GENERAL_MANAGER'].includes(role)); }
