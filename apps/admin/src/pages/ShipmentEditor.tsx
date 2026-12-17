import { OrderEvidence } from '../components/OrderEvidence';
import { useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Descriptions, Form, Input, InputNumber, Modal, Popconfirm, Radio, Select, Spin, Table } from 'antd';
import { Check, Copy, Eye, RotateCcw } from 'lucide-react';
import { modalWidth } from '../lib/theme';
import { request } from '../lib/api';
import { decimalRule } from '../lib/catalogTypes';
import { useUnsavedGuard } from '../lib/useUnsavedGuard';
import { useRows } from '../lib/useRows';
import type { useWorkflowCommand } from '../lib/useWorkflowCommand';
import type { ShippingOrder, ShipmentInput, ShipmentPreview } from '../lib/workflowTypes';

type Draft = { completeDelivery: boolean; note?: string; deliveryMode: 'SELF' | 'LOGISTICS'; carrierId?: string; trackingNo?: string; freight?: string; items: { orderItemId: string; shipQuantity: string; gapAllocations: { gapId: string; quantity: string }[] }[] };
const positive = (value: string) => /[1-9]/.test(value);
function Destination({ order }: { order: ShippingOrder }) {
  const { message } = App.useApp();
  const destination = order.destination;
  const store = destination?.name || order.storeName;
  const contact = [destination?.contactName, destination?.contactPhone].filter(Boolean).join(' ');
  const text = [store, destination?.address, contact].filter(Boolean).join('\n');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      message.success('已复制收货信息');
    } catch {
      message.error('复制失败，请选中收货信息手动复制');
    }
  }
  return <Descriptions size="small" column={{ xs: 1, sm: 2 }} items={[
    { key: 'no', label: '供应商订单', children: order.supplierOrderNo },
    { key: 'store', label: '收货门店', children: <strong>{store || '未配置'}</strong> },
    { key: 'name', label: '收货人', children: destination?.contactName || '未配置' },
    { key: 'phone', label: '收货电话', children: destination?.contactPhone || '未配置' },
    { key: 'dest', label: '收货地址', span: 2, children: <span>{destination?.address || '未配置'}
      <Button size="small" type="link" icon={<Copy size={14}/>} disabled={!text} onClick={copy}>复制收货信息</Button>
    </span> },
  ]} />;
}

export function ShipmentEditor({ orderId, supplierId, onRecover, command, onClose, onSaved }: { orderId: string; supplierId?: string; onRecover?: () => Promise<void>; command: ReturnType<typeof useWorkflowCommand>; onClose: () => void; onSaved: () => void }) {
  const [order, setOrder] = useState<ShippingOrder | null>(null); const [revision, setRevision] = useState(0); const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [preview, setPreview] = useState<ShipmentPreview | null>(null); const [signature, setSignature] = useState(''); const [busy, setBusy] = useState(false); const lock = useRef(false);
  const [form] = Form.useForm<Draft>(); const { message } = App.useApp(); const invalidate = () => { setPreview(null); setSignature(''); };
  const guard = useUnsavedGuard(form);
  const drafts = Form.useWatch('items', form) as Draft['items'] | undefined;
  const deliveryMode = Form.useWatch('deliveryMode', form);
  const finish = Form.useWatch('completeDelivery', form);
  const shortage = order?.items.some((item, i) => Number(drafts?.[i]?.shipQuantity ?? 0) < Number(item.remainingToShipQuantity ?? 0));
  const carriers = useRows<{ id: string; name: string; isActive: boolean }>('/logistics-companies');
  useEffect(() => {
    const controller = new AbortController(); setOrder(null); setLoading(true); setError(''); invalidate(); form.resetFields();
    request<ShippingOrder>(`/supplier-orders/${orderId}`, { signal: controller.signal }).then(value => {
      if (controller.signal.aborted) return;
      if (supplierId && value.supplierId !== supplierId) throw new Error('订单不属于当前供应商。');
      if (value.id !== orderId || !['PUSHED', 'ACCEPTED', 'PARTIAL_SHIPPED', 'SHIPPED'].includes(value.status)) throw new Error('订单当前状态不能发货，请返回刷新。');
      setOrder(value); form.setFieldsValue({
        completeDelivery: true,
        freight: value.requiresPrepayment ? (value.shipmentCount ? '0.00' : value.confirmedFreight ?? '0.00') : undefined,
        deliveryMode: value.defaultDeliveryMode, items: value.items.map(item => ({ orderItemId: item.id, shipQuantity: item.remainingToShipQuantity ?? '0', gapAllocations: (item.replenishmentGaps || []).filter(gap => ['PENDING', 'PARTIAL_FILLED'].includes(gap.status)).map(gap => ({ gapId: gap.id, quantity: '0' })) })) }); guard.snapshot();
    }).catch(failure => { if (!controller.signal.aborted) setError(failure.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [orderId, supplierId, revision, form]);
  async function draft(): Promise<ShipmentInput> {
    const values = await form.validateFields(); if (!order || loading) throw new Error('请先读取订单。');
    const items = values.items.filter(item => positive(item.shipQuantity) || item.gapAllocations.some(gap => positive(gap.quantity))).map(item => ({ orderItemId: item.orderItemId, shipQuantity: item.shipQuantity, permanentlyReduceQuantity: '0',
      ...(item.gapAllocations.some(gap => positive(gap.quantity)) ? { gapAllocations: item.gapAllocations.filter(gap => positive(gap.quantity)) } : {}) }));
    if (!items.length) throw new Error('请填写至少一项发货数量，整单缺货请使用缺货关闭。');
    return { expectedVersion: order.version, completeDelivery: values.completeDelivery,
      ...(values.completeDelivery && shortage && values.note?.trim() ? { note: values.note.trim() } : {}), deliveryMode: values.deliveryMode, items, freight: values.freight || '0.00', ...(values.deliveryMode === 'LOGISTICS' ? { carrierId: values.carrierId, ...(values.trackingNo?.trim() ? { trackingNo: values.trackingNo.trim() } : {}) } : {}) };
  }
  async function readPreview() {
    if (lock.current || command.blocked) return; lock.current = true; setBusy(true); setError(''); invalidate();
    try {
      const body = await draft(); const result = await request<ShipmentPreview>(`/supplier-orders/${orderId}/shipment-preview`, { method: 'POST', body });
      if (result.supplierOrderId !== orderId || result.version !== body.expectedVersion || result.freightConfirmationId !== (body.freightConfirmationId || null) || !result.totals || !Array.isArray(result.items)
        || result.items.length !== body.items.length || new Set(result.items.map(item => item.orderItemId)).size !== body.items.length || result.items.some(item => !body.items.some(row => row.orderItemId === item.orderItemId) || (!supplierId && !item.salesLineAmount) || !item.supplyLineAmount)) throw new Error('发货预览不完整，请重新读取并预览。');
      setPreview(result); setSignature(JSON.stringify(body));
    } catch (failure) { if (!('errorFields' in (failure as object))) setError((failure as Error).message); }
    finally { lock.current = false; setBusy(false); }
  }
  const requestClose = () => { if (busy || command.busy) return; void guard.confirmDiscard().then(ok => { if (ok) onClose(); }); };
  return <Modal open zIndex={1200} title="发货与补发" width={modalWidth.wide} maskClosable={false} closable={!busy && !command.busy} onCancel={requestClose} footer={<div className="actions workflow-actions">
    <Button onClick={requestClose} disabled={busy || command.busy}>取消</Button><Button aria-label="重新读取发货订单" icon={<RotateCcw size={16} />} disabled={busy || command.blocked} onClick={() => { command.clearError(); setRevision(value => value + 1); }} />
    <Button icon={<Eye size={16} />} loading={busy} disabled={!order || loading || command.blocked} onClick={readPreview}>预览发货</Button>
    <Popconfirm key={revision} zIndex={1400} title={finish ? (shortage ? "确认少发并结束发货？" : "确认发货并结束供货？") : "确认分批发货？"} disabled={!preview || busy || command.blocked} onConfirm={async () => {
      if (busy || command.blocked) return;
      try { const body = await draft(); if (!preview || signature !== JSON.stringify(body)) { invalidate(); throw new Error('内容已变化，请重新预览。'); }
        if (await command.submit({ path: `/supplier-orders/${orderId}/shipments`, method: 'POST', label: '订单发货', body: { ...body } })) { message.success('发货已确认'); onSaved(); } else invalidate();
      } catch (failure) { if (!('errorFields' in (failure as object))) setError((failure as Error).message); }
    }}><Button type="primary" icon={<Check size={16} />} loading={command.busy} disabled={!preview || busy || command.blocked}>确认发货</Button></Popconfirm>
  </div>}>
    {(error || command.error) && <Alert type="error" showIcon title={error || command.error} />}
    {command.pending && supplierId && onRecover && <Alert type="warning" showIcon title={`待确认提交：${command.pending.label}`} action={<Button loading={command.busy} onClick={onRecover}>恢复原提交</Button>} />}
    {command.pending && !supplierId && <Alert type="warning" showIcon title={`待确认提交：${command.pending.label}`} action={<Button loading={command.busy} onClick={async () => { if (await command.recover()) { message.success('原提交已确认'); onSaved(); } }}>恢复原提交</Button>} />}
    {loading ? <Spin /> : order && <Form form={form} layout="vertical" className="compact-form" disabled={busy || command.blocked} onValuesChange={invalidate}>
      <OrderEvidence groups={order.orderEvidence}/><Destination order={order} />
      <div className="form-grid"><Form.Item label="配送方式" name="deliveryMode" rules={[{ required: true, message: '请选择配送方式' }]}><Select aria-label="配送方式" options={[{ value: 'SELF', label: '自配送' }, { value: 'LOGISTICS', label: '物流' }].sort((a, b) => Number(b.value === order.defaultDeliveryMode) - Number(a.value === order.defaultDeliveryMode))} /></Form.Item>
        {deliveryMode === 'LOGISTICS' && <Form.Item label="物流公司" name="carrierId" rules={[{ required: true, message: '请选择物流公司' }]} validateStatus={carriers.error ? 'error' : undefined} help={carriers.error || undefined}><Select aria-label="物流公司" loading={carriers.loading} options={carriers.rows.filter(row => row.isActive).map(row => ({ value: row.id, label: row.name }))} /></Form.Item>}
        {deliveryMode === 'LOGISTICS' && <Form.Item label="物流单号" name="trackingNo" rules={[{ max: 100, message: '最多100字' }]}><Input maxLength={100} /></Form.Item>}
        <Form.Item label="本批运费（元）" name="freight" rules={[decimalRule('运费', false, true)]}><InputNumber disabled={order.requiresPrepayment || busy || command.blocked} aria-label="本批运费" stringMode min="0" precision={2} controls={false} placeholder="0.00" /></Form.Item></div>
      <Form.Item name="completeDelivery" label="发货方式">
        <Radio.Group><Radio value={true}>本批结束发货</Radio><Radio value={false}>分批发货</Radio></Radio.Group>
      </Form.Item>
      <Form.List name="items">{fields => (
        <div className="shipment-grid">
          <table aria-label="填写本次发货">
            <thead><tr><th>商品</th><th>单位</th><th>已发</th><th>待发</th><th>本次发货数量</th></tr></thead>
            <tbody>{fields.map(field => {
              const item = order.items[field.name];
              return <tr key={field.key}>
                <td><strong>{item.productName || item.productId}</strong>
                  <Form.Item name={[field.name, 'orderItemId']} hidden><Input /></Form.Item>
                </td>
                <td>{item.unitName || item.unitSnapshot?.salesUnitName || '历史未核定'}</td>
                <td>{item.shippedQuantity ?? '-'}</td>
                <td>{item.remainingToShipQuantity ?? '-'}</td>
                <td>
                  <Form.Item name={[field.name, 'shipQuantity']} rules={[decimalRule('发货数量')]}>
                    <InputNumber aria-label={`发货数量${item.id}`} stringMode min="0" controls={false} />
                  </Form.Item>
        <Form.List name={[field.name, 'gapAllocations']}>{gaps => gaps.map(gapField => { const gap = item.replenishmentGaps?.find(row => row.id === drafts?.[field.name]?.gapAllocations?.[gapField.name]?.gapId); return <div key={gapField.key}>
          <Form.Item name={[gapField.name, 'gapId']} hidden><Input /></Form.Item><Form.Item label={`补发缺口分配（剩余 ${gap?.remainingQuantity ?? '-'}）`} name={[gapField.name, 'quantity']} rules={[decimalRule('补发数量')]}><InputNumber aria-label={`补发数量${gap?.id}`} stringMode min="0" controls={false} /></Form.Item>
                  </div>; })}</Form.List>
                </td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      )}</Form.List>
      {finish && shortage && <Form.Item name="note" label="少发说明" preserve={false} rules={[{ required: true, whitespace: true, message: '请填写少发原因' }]}>
        <Input.TextArea rows={2} maxLength={500} placeholder="说明缺货商品及原因，如需后续发货请选择分批发货" />
      </Form.Item>}
    </Form>}
    {preview && <section className="price-band"><h2>发货预览</h2><p>{order?.items.some(item=>item.confirmedQuantity!=null)?'现结订单按付款前确认数量发货，不可超过确认量；异常补发按授权数量执行。':'累计普通发货量须小于原订购量加 1，异常补发按授权数量执行。'}</p><Descriptions size="small" column={{ xs: 1, sm: 3 }} items={[{ key: 'ship', label: '发货数量', children: preview.totals.shipQuantity }, { key: 'remain', label: '剩余数量', children: preview.totals.remainingQuantity }, ...(!supplierId ? [{ key: 'sales', label: '销售金额', children: preview.totals.salesGoodsAmount }] : []), { key: 'supply', label: '供货金额', children: preview.totals.supplyGoodsAmount }, { key: 'freight', label: '运费', children: preview.totals.freight }]} />
      <Table rowKey="orderItemId" size="small" pagination={false} scroll={{ x: 650 }} dataSource={preview.items} columns={[{ title: '商品', render: (_, item) => order?.items.find(row => row.id === item.orderItemId)?.productName }, { title: '发货', dataIndex: 'shipQuantity' }, { title: '剩余', dataIndex: 'remainingQuantityAfter' }, ...(!supplierId ? [{ title: '销售金额', dataIndex: 'salesLineAmount' }] : []), { title: '供货金额', dataIndex: 'supplyLineAmount' }]} />
    </section>}
  </Modal>;
}
