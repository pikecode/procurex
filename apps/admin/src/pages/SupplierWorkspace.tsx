import { CombinedPicking } from '../components/CombinedPicking';
import { OrderPriceHistory } from '../components/OrderPriceHistory';
import { orderDisplayState, orderDisplayLabels } from '../../../../packages/domain/src/order-display-state';
import { OrderDelivery } from '../components/OrderDelivery';
import { OrderEvidence, OrderEvidenceSummary } from '../components/OrderEvidence';
import { OrderPrepayment } from '../components/OrderPrepayment';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, App, Button, Descriptions, Input, Modal, Popconfirm, Result, Table, Tabs, Tag } from 'antd';
import { Eye, EyeOff, PackageCheck, Printer, Truck, X } from 'lucide-react';
import { SupplierOrderPrint } from '../components/SupplierOrderPrint';
import { money } from '../lib/money';
import { modalWidth } from '../lib/theme';
import { request, type User } from '../lib/api';
import { useRows } from '../lib/useRows';
import { useWorkflowCommand } from '../lib/useWorkflowCommand';
import { workflowName, workflowTime, type ShippingOrder } from '../lib/workflowTypes';
import { ListPage } from '../components/ListPage';
import { ShipmentEditor } from './ShipmentEditor';

const rejectable = (order: ShippingOrder) => ['PUSHED', 'ACCEPTED'].includes(order.status) && order.fulfillmentStatus === 'PENDING' && !order.firstShippedAt;
export default function SupplierWorkspace({ user }: { user: User }) {
  if (!user.roles.includes('SUPPLIER') || !user.scope?.supplierId) return <Result status="403" title="供应商账号尚未绑定供应商" />;
  return <Workspace key={`${user.id}:${user.scope.supplierId}`} user={user} supplierId={user.scope.supplierId} />;
}
function Workspace({ user, supplierId }: { user: User; supplierId: string }) {
  const list = useRows<ShippingOrder>(`/supplier-orders?supplierId=${encodeURIComponent(supplierId)}`);
  const command = useWorkflowCommand(user.id); const { message } = App.useApp();
  const [order, setOrder] = useState<ShippingOrder>(); const [error, setError] = useState(''); const [reading, setReading] = useState(false);
  const [editor, setEditor] = useState<'ship' | 'reject' | 'close'>(); const [reason, setReason] = useState('');
  const [printId, setPrintId] = useState('');
  const [params] = useSearchParams(); const linkedOrder = params.get('order');
  useEffect(() => {
    if (!linkedOrder) return;
    const controller = new AbortController(); setReading(true); setOrder(undefined); setError('');
    request<ShippingOrder>(`/supplier-orders/${linkedOrder}`, { signal: controller.signal }).then(value => {
      if ((value.id !== linkedOrder && value.redirectedFromId !== linkedOrder) || value.supplierId !== supplierId) throw new Error('订单不属于当前供应商。');
      if (!controller.signal.aborted) setOrder(value);
    }).catch(failure => { if (!controller.signal.aborted) setError(failure.message); }).finally(() => { if (!controller.signal.aborted) setReading(false); });
    return () => controller.abort();
  }, [linkedOrder, supplierId]);
  async function read(id: string) {
    const value = await request<ShippingOrder>(`/supplier-orders/${id}`);
    if ((value.id !== id && value.redirectedFromId !== id) || value.supplierId !== supplierId) throw new Error('订单不属于当前供应商。');
    return value;
  }
  async function open(id: string) {
    setReading(true); setError(''); setOrder(undefined);
    try { setOrder(await read(id)); } catch (failure) { setError((failure as Error).message); } finally { setReading(false); }
  }
  function saved() { setEditor(undefined); setOrder(undefined); list.reload(); }
  async function recover() {
    const pending = command.pending;
    if (!pending || !/^\/supplier-orders\/[0-9a-f-]{36}\/(reject|close-no-supply|shipments|freight-confirmations)$/.test(pending.path)) { setError('此提交不能在供应商工作台恢复，请核查原操作。'); return; }
    try { await read(pending.path.split('/')[2]); if (await command.recover()) { message.success('原提交已确认'); saved(); } } catch (failure) { setError((failure as Error).message); }
  }
  const [view, setView] = useState('orders');
  return <>
    <Tabs activeKey={view} onChange={setView} items={[{ key: 'orders', label: '订单处理' }, { key: 'products', label: '供货商品' }]} />
    {(error || command.error) && <Alert type="error" showIcon title={error || command.error} />}
    {command.pending && <Alert type="warning" showIcon title={`待确认提交：${command.pending.label}`} action={<Button loading={command.busy} onClick={recover}>恢复原提交</Button>} />}
    {view === 'orders' && <ListPage productsFor={row => ({ source: 'supplier-orders', id: row.id, number: row.supplierOrderNo })} dateFilter={{ key: 'createdAt', label: '下单日期' }} title="供应商工作台" rows={list.rows.filter(row => row.supplierId === supplierId).map(row => ({ ...row, name: row.supplierOrderNo, displayState: orderDisplayState(row) === 'ACCEPTED' ? 'PUSHED' : orderDisplayState(row) }))} loading={list.loading || reading} error={list.error} reload={list.reload}
      tools={<CombinedPicking rows={list.rows} supplierId={supplierId} command={command} onSaved={() => { saved(); message.success("合并成功，请按新订单发货"); }} />}
      searchPlaceholder="搜索订单号或门店"
      filters={[{ key: 'storeId', label: '收货门店', options: [...new Map(list.rows.filter(row => row.supplierId === supplierId).map(row => [row.storeId, { value: row.storeId, label: row.storeName || row.storeId }])).values()] }, { key: 'displayState', label: '处理状态', options: Object.entries(orderDisplayLabels).filter(([key]) => key !== 'ACCEPTED').map(([value, label]) => ({ value, label })) }]}
      columns={[{ title: '备注与凭证', width:260, render:(_,row)=><OrderEvidenceSummary groups={row.orderEvidence}/> }, { title: '订单编号', dataIndex: 'supplierOrderNo', width: 235 }, { title: '门店', dataIndex: 'storeName' }, { title: '处理状态', dataIndex: 'displayState', render: value => <Tag color={value === 'COMPLETED' ? 'success' : value === 'REJECTED' ? 'error' : value === 'CANCELED' ? 'default' : 'processing'}>{orderDisplayLabels[value] || value}</Tag> }, { title: '履约状态', dataIndex: 'fulfillmentStatus', render: workflowName }, { title: '供货金额（含运费）', render: (_, row) => money(row.supplyTotalAmount || row.supplyGoodsAmount) }, { title: '创建时间', dataIndex: 'createdAt', render: workflowTime }, { title: '操作', fixed: 'right', align: 'right' as const, width: 180, render: (_, row) => <RowActions ariaLabel={row.supplierOrderNo} actions={[{ key: 'view', label: '查看', icon: <Eye size={15} />, onClick: () => open(row.id) }, { key: 'print', label: '打印销售单', icon: <Printer size={15} />, onClick: () => setPrintId(row.id) }]} /> }]} />}
    {view === 'products' && <ManagedProducts supplierId={supplierId} />}
    <Modal open={Boolean(order)} title={order?.supplierOrderNo} width={modalWidth.wide} footer={null} maskClosable={false} closable={!command.busy && !editor} onCancel={() => setOrder(undefined)}>
      {order && <>
        {order.deliveryState === 'NO_SUPPLY' && <Alert type="warning" title="已关闭 · 整单缺货" description={`缺货原因：${order.deliveryNote || '-'}。本单无发货/收货，当前应付0，已付款请跟进退款待办。`}/>}<OrderPriceHistory key={`history:${order.version}`} orderId={order.id} /><OrderDelivery key={`${order.id}:${order.version}`} orderId={order.id} user={user} command={command} onChange={() => { list.reload(); void read(order.id).then(setOrder).catch(e => setError(e.message)); }} /><OrderEvidence groups={order.orderEvidence} shipments={order.shipments}/><OrderPrepayment orderId={order.id} user={user} onChange={() => { list.reload(); void read(order.id).then(setOrder).catch(e => setError(e.message)); }} />
        <Descriptions size="small" column={{ xs: 1, sm: 2 }} items={[{ key: 'status', label: '订单状态', children: workflowName(order.status) }, { key: 'amount', label: '供货金额', children: order.supplyGoodsAmount }, { key: 'address', label: '收货地址', children: order.destination?.address || '-' }, { key: 'contact', label: '收货联系人', children: `${order.destination?.contactName || '-'} ${order.destination?.contactPhone || ''}` }]} />
        <div className="actions workflow-actions">
          <Button icon={<Printer size={16} />} disabled={Boolean(editor) || command.busy} onClick={() => setPrintId(order.id)}>打印销售单</Button>
          {['PUSHED', 'ACCEPTED', 'PARTIAL_SHIPPED', 'SHIPPED'].includes(order.status) && <Button icon={<Truck size={16} />} disabled={command.blocked} onClick={() => setEditor('ship')}>发货与补发</Button>}
          {rejectable(order) && <Button disabled={command.blocked} onClick={()=>{setReason('');setEditor('close');}}>整单缺货，结束供货</Button>}
          {rejectable(order) && <Button danger icon={<X size={16} />} disabled={command.blocked} onClick={() => { setReason(''); setEditor('reject'); }}>拒单</Button>}
        </div>
        <div className="order-focus"><strong>{order.storeName || '未记录名称'}</strong> · 首次发货 {workflowTime(order.firstShippedAt)}</div>
        <Table className="order-products" rowKey="id" size="small" pagination={false} scroll={{ x: 650 }} dataSource={order.items} columns={[{ title: '商品', dataIndex: 'productName' }, { title: '订货数量', dataIndex: 'quantity' }, { title: '单位', render: (_, row) => row.unitName || row.unitSnapshot?.salesUnitName || '-' }, { title: '已发货', dataIndex: 'shippedQuantity' }, { title: '已收货', dataIndex: 'receivedQuantity' }, { title: '待发货', dataIndex: 'remainingToShipQuantity' }, { title: '供货金额', dataIndex: 'supplyLineAmount' }]} />
        {Boolean(order.freightConfirmations?.length) && <><h2>历史运费申请</h2><Table rowKey="id" size="small" pagination={false} dataSource={order.freightConfirmations || []} columns={[{ title: '金额', dataIndex: 'amount' }, { title: '原因', dataIndex: 'reason' }, { title: '状态', dataIndex: 'status', render: workflowName }]} /></>}
      </>}
    </Modal>
    {printId && <SupplierOrderPrint key={`${user.id}:${printId}`} id={printId} user={user} onClose={() => setPrintId('')} />}
    {order && editor === 'ship' && <ShipmentEditor orderId={order.id} supplierId={supplierId} onRecover={recover} command={command} onClose={() => setEditor(undefined)} onSaved={saved} />}
    <Modal open={editor === 'reject'||editor === 'close'} zIndex={1200} title={editor==='close'?'整单缺货，结束供货':'确认拒单'} maskClosable={false} closable={!command.busy} onCancel={() => setEditor(undefined)} footer={<Button danger type="primary" loading={command.busy} disabled={command.blocked || !reason.trim()} onClick={async () => {
      if (!order || command.blocked) return;
      try { const current = await read(order.id); if (!rejectable(current) || current.version !== order.version) { setOrder(current); setEditor(undefined); throw new Error('订单已变化，请重新核对后操作。'); }
        if (await command.submit({ path: `/supplier-orders/${order.id}/${editor==='close'?'close-no-supply':'reject'}`, method: 'POST', body: { expectedVersion: current.version, reason: reason.trim() }, label: editor==='close'?'整单缺货结束供货':'供应商拒单' })) { message.success(editor==='close'?'供货已结束，已付款请跟进退款':'拒单已确认'); saved(); }
      } catch (failure) { setError((failure as Error).message); }
    }}>{editor==='close'?'确认结束供货':'确认拒单'}</Button>}>
      {editor==='close'&&<Alert type="warning" title="整单全部不供货，不生成发货或收货记录；已付款货款及运费全额进入退款待办，需收款方核实到账。"/>}<Input.TextArea aria-label={editor==='close'?'整单缺货原因':'拒单原因'} rows={3} maxLength={300} value={reason} disabled={command.blocked} onChange={event => setReason(event.target.value)} placeholder={editor==='close'?'整单缺货原因（必填）':'拒单原因'} />
      {command.error && <Alert type="error" showIcon title={command.error} />}
      {command.pending && <Button loading={command.busy} onClick={recover}>恢复原提交</Button>}
    </Modal>
  </>;
}

type ManagedProduct = { id: string; name: string; sku: string | null; specification: string | null; unitName: string; productActive: boolean; supplyEnabled: boolean; supplyPrice: string | null; version: number };
function ManagedProducts({ supplierId }: { supplierId: string }) {
  const { message } = App.useApp();
  const [items, setItems] = useState<ManagedProduct[]>([]); const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(''); const [error, setError] = useState('');
  async function load() {
    setLoading(true); setError('');
    try { setItems((await request<{ items: ManagedProduct[] }>(`/suppliers/${supplierId}/managed-products`)).items); }
    catch (failure) { setError((failure as Error).message); } finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, [supplierId]);
  async function change(item: ManagedProduct) {
    const next = !item.supplyEnabled;
    setSaving(item.id); setError('');
    try {
      const updated = await request<ManagedProduct>(`/suppliers/${supplierId}/managed-products/${item.id}`, { method: 'PATCH', body: { supplyEnabled: next, expectedVersion: item.version } });
      setItems(current => current.map(row => row.id === updated.id ? updated : row));
      message.success(next ? '商品已上架' : '商品已下架');
    } catch (failure) { setError((failure as Error).message); await load(); } finally { setSaving(''); }
  }
  return <section className="list-page">
    <div className="page-heading"><div><h1>供货商品</h1><p>管理本供应商商品的接单状态；商品资料和供货价由公司采购维护。</p></div><Button onClick={load} loading={loading}>刷新</Button></div>
    {error && <Alert type="error" showIcon title={error} />}
    <Table rowKey="id" size="small" loading={loading} dataSource={items} pagination={{ defaultPageSize: 10, showSizeChanger: true }} scroll={{ x: 760 }} columns={[
      { title: '商品名称', dataIndex: 'name' }, { title: '规格', dataIndex: 'specification', render: value => value || '-' },
      { title: '单位', dataIndex: 'unitName', width: 100 },
      { title: '供货状态', width: 110, render: (_, row) => !row.productActive ? <Tag>商品已停用</Tag> : row.supplyEnabled ? <Tag color="success">已上架</Tag> : <Tag>已下架</Tag> },
      { title: '操作', fixed: 'right', align: 'right' as const, width: 96, render: (_, row) => <RowActions ariaLabel={row.name} actions={[
     row.supplyEnabled
       ? { key: 'listing', label: '下架', icon: <EyeOff size={15} />, danger: true, disabled: !row.productActive || Boolean(saving),
           disabledReason: row.productActive ? undefined : '商品已停用，不能上下架',
           confirm: { title: `下架“${row.name}”？`, description: '门店将不能再向当前供应商新订购此商品，历史订单不受影响。', okText: '确认下架', cancelText: '取消' },
           onClick: () => change(row) }
       : { key: 'listing', label: '上架', icon: <PackageCheck size={15} />, disabled: !row.productActive || Boolean(saving),
           disabledReason: row.productActive ? undefined : '商品已停用，不能上下架', onClick: () => change(row) },
   ]} /> },
    ]} />
  </section>;
}
import { RowActions } from '../components/RowActions';
