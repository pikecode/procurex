import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Input, Modal, Select, Space, Spin } from 'antd';
import Decimal from 'decimal.js';
import { hasRole, request, type User } from '../lib/api';
import { canRecoverWorkflow, useWorkflowCommand } from '../lib/useWorkflowCommand';

type Line = { id: string; productName: string; quantity: string; confirmedQuantity?: string | null; receivedQuantity: string; normalLossQuantity?: string };
type Batch = { id: string; shipmentNo: string; canWithdraw?: boolean; receiptId?: string; receiptExceptionStatus?: string; receiptExceptionDecision?: string; canConfirmReceiptException?: boolean; receiptDifferences?: { missingQuantity: string }[] };
type Delivery = { id: string; version: number; status: string; deliveryState?: string; shipmentCount?: number; pendingReceiptCount?: number; openReceiptExceptionCount?: number; shortageAgreementRequired?: boolean; unagreedShortageItems?: { orderItemId: string; quantity: string }[]; items: Line[]; shipments: Batch[] };
type Action = { path: string; title: string; receiptId?: string; shipmentId?: string; decision?: string; shortage?: boolean; response?: string; reasonRequired?: boolean; items?: { orderItemId: string; quantity: string }[] };

// Uses the same command endpoints and version checks as the mini program.
export function OrderDelivery({ orderId, user, onChange, command }: { orderId: string; user: User; onChange: () => void; command: ReturnType<typeof useWorkflowCommand> }) {
  const [order, setOrder] = useState<Delivery>(); const [error, setError] = useState(''); const [revision, setRevision] = useState(0);
  const [action, setAction] = useState<Action>(); const [reason, setReason] = useState(''); const [paid, setPaid] = useState<string[]>([]);
  useEffect(() => { const controller = new AbortController(); setOrder(undefined); setError(''); setAction(undefined); setPaid([]);
    request<Delivery>(`/supplier-orders/${orderId}`, { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setOrder(value); }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [orderId, revision]);
  const refresh = () => { setAction(undefined); setRevision(value => value + 1); onChange(); };
  const open = (value: Action) => { setAction(value); setReason(''); setPaid([]); };
  const store = hasRole(user, 'STORE', 'ADMIN'), supplier = hasRole(user, 'SUPPLIER', 'ADMIN');
  if (!store && !supplier) return null;
  if (error && !order) return <Alert type="error" title={error} action={<Button onClick={() => setRevision(value => value + 1)}>重试履约状态</Button>} />;
  if (!order) return <Spin size="small" />;
  if (['COMPLETED', 'CANCELED', 'REJECTED'].includes(order.status)) return null;
  const ready = ['FINISHED', 'DECLINED'].includes(order.deliveryState || '') && order.shipments.length > 0 && order.pendingReceiptCount === 0 && !order.openReceiptExceptionCount;
  const surplus = order.items.filter(item => new Decimal(item.receivedQuantity).plus(item.normalLossQuantity || 0).gt(item.confirmedQuantity ?? item.quantity));
  return <section className="price-band"><h3>订单履约处理</h3>
    {(error || command.error) && <Alert type="error" title={error || command.error} />}
    {command.pending && <Alert type="warning" title={`待确认提交：${command.pending.label}`} action={<Button disabled={!canRecoverWorkflow(user, command.pending?.path)} loading={command.busy} onClick={async () => { if (canRecoverWorkflow(user, command.pending?.path) && await command.recover()) refresh(); }}>恢复原提交</Button>} />}
    <Space wrap>
      {store && ready && !order.shortageAgreementRequired && <Button type="primary" disabled={command.blocked} onClick={() => open({ path: 'confirm-receipt', title: '确认订单收货并结算' })}>确认订单完成</Button>}
      {store && ready && order.shortageAgreementRequired && <Button disabled={command.blocked} onClick={() => open({ path: 'raise-objection', title: '提交未收数量异议', reasonRequired: true, items: order.unagreedShortageItems || [] })}>处理未收数量</Button>}
      {supplier && !['FINISHED', 'DECLINED', 'DISPUTED'].includes(order.deliveryState || '') && order.shipments.length > 0 && <Button disabled={command.blocked} onClick={() => open({ path: 'finish-delivery', title: '确认结束供货', reasonRequired: true })}>结束供货</Button>}
      {supplier && order.deliveryState === 'DISPUTED' && <><Button disabled={command.blocked} onClick={() => open({ path: 'respond-objection', title: '按实收结算', reasonRequired: true, response: 'DECLINE' })}>按实收结算</Button><Button disabled={command.blocked} onClick={() => open({ path: 'respond-objection', title: '安排补发', reasonRequired: true, response: 'REPLENISH' })}>安排补发</Button></>}
    </Space>
    {order.shipments.map(batch => <div key={batch.id}><p>{batch.shipmentNo} {batch.receiptExceptionStatus && `· ${({ REGISTERED: '已登记', SUBMITTED: '待供应商处理', RESPONDED: '待门店确认', RETURNED: '已退回核对', RESOLVED: '已解决' } as Record<string, string>)[batch.receiptExceptionStatus] || batch.receiptExceptionStatus}`}</p><Space wrap>
      {supplier && batch.canWithdraw && <Button disabled={command.blocked} onClick={() => open({ path: 'withdraw-shipment', title: '撤回未签收发货', shipmentId: batch.id, reasonRequired: true })}>撤回发货</Button>}
      {store && batch.receiptId && ['REGISTERED', 'RESPONDED'].includes(batch.receiptExceptionStatus || '') && batch.receiptExceptionDecision !== 'REPLENISH' && <Button disabled={command.blocked} onClick={() => open({ path: 'submit-receipt-exception', title: '提交收货异常', receiptId: batch.receiptId, reasonRequired: true })}>提交异常</Button>}
      {store && batch.receiptId && batch.receiptExceptionStatus === 'RESPONDED' && batch.canConfirmReceiptException !== false && <Button disabled={command.blocked} onClick={() => open({ path: 'confirm-receipt-exception', title: '确认异常处理结果', receiptId: batch.receiptId, reasonRequired: true })}>确认处理结果</Button>}
      {supplier && batch.receiptId && batch.receiptExceptionStatus === 'SUBMITTED' && <Button type="primary" disabled={command.blocked} onClick={() => open({ path: 'respond-receipt-exception', title: '处理收货异常', receiptId: batch.receiptId, reasonRequired: true, shortage: batch.receiptDifferences?.some(item => new Decimal(item.missingQuantity).gt(0)), decision: batch.receiptDifferences?.some(item => new Decimal(item.missingQuantity).gt(0)) ? 'ACCEPT_SHORTAGE' : 'HANDLED' })}>处理收货异常</Button>}
    </Space></div>)}
    <Modal open={!!action} title={action?.title} onCancel={() => { if (!command.busy) setAction(undefined); }} confirmLoading={command.busy} okButtonProps={{ disabled: command.blocked || !!action?.reasonRequired && !reason.trim() }} onOk={async () => {
      if (!action || command.blocked) return;
      const body = { expectedVersion: order.version, ...(reason.trim() ? { reason: reason.trim() } : {}), ...(action.receiptId ? { receiptId: action.receiptId } : {}), ...(action.shipmentId ? { shipmentId: action.shipmentId } : {}), ...(action.decision ? { decision: action.decision } : {}), ...(action.response ? { response: action.response } : {}), ...(action.items ? { items: action.items } : {}), ...(action.path === 'confirm-receipt' ? { paidOverdeliveryItemIds: paid } : {}) };
      if (await command.submit({ path: `/supplier-orders/${order.id}/${action.path}`, method: 'POST', label: action.title, body })) refresh();
    }}>
      {action?.path === 'confirm-receipt' && <><Alert type="info" title="默认超发部分免费；仅勾选商品按确认数量支付超发部分。提交后订单完成，按当前有效结算价计算。" /><Checkbox.Group value={paid} onChange={values => setPaid(values as string[])} options={surplus.map(item => ({ value: item.id, label: `${item.productName}：订购${item.quantity}，收货及正常损耗合计${new Decimal(item.receivedQuantity).plus(item.normalLossQuantity || 0)}，同意支付超发部分` }))} /></>}
      {action?.items && <p>本次异议商品：{action.items.map(item => `${order.items.find(line => line.id === item.orderItemId)?.productName || '商品'} ${item.quantity}`).join('；')}</p>}
      {action?.decision && <Select aria-label="异常处理方式" value={action.decision} onChange={decision => setAction({ ...action, decision })} options={[...(!action.shortage ? [{ value: 'HANDLED', label: '已处理' }] : [{ value: 'ACCEPT_SHORTAGE', label: '按实收结算' }, { value: 'REPLENISH', label: '安排补发' }]), { value: 'RETURN', label: '退回门店核对' }]} />}
      <Input.TextArea aria-label="履约处理说明" rows={3} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} placeholder={action?.reasonRequired ? '处理说明（必填）' : '处理说明（选填）'} />
      {command.error && <Alert type="error" title={command.error} />}
    </Modal>
  </section>;
}
