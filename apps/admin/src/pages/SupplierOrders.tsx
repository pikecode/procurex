import { OrderPriceHistory } from '../components/OrderPriceHistory';
import { OrderDelivery } from '../components/OrderDelivery';
import { orderDisplayState, orderDisplayLabels } from '../../../../packages/domain/src/order-display-state';
import { OrderEvidence, OrderEvidenceSummary } from '../components/OrderEvidence';
import { OrderPrepayment } from '../components/OrderPrepayment';
import { useEffect, useState } from 'react';
import { SupplierPriceNotice } from '../components/SupplierPriceNotice';
import { Link, useSearchParams } from 'react-router-dom';
import { Alert, App, Button, Descriptions, Modal, Popconfirm, Spin, Table, Tag, Tooltip } from 'antd';
import { Check, Coins, Eye, RotateCcw, Truck, X } from 'lucide-react';
import { ShipmentEditor } from './ShipmentEditor';
import { FreightEditor } from './FreightEditor';
import { ReceiptEditor, type ShipmentDetail } from './ReceiptEditor';
import { PrivateEvidence } from '../components/PrivateEvidence';
import { ListPage } from '../components/ListPage';
import { modalWidth } from '../lib/theme';
import { hasRole, request, type User } from '../lib/api';
import { usePagedRows } from '../lib/usePagedRows';
import { useRows } from '../lib/useRows';
import { canRecoverWorkflow, useWorkflowCommand } from '../lib/useWorkflowCommand';
import { workflowName, workflowTime, type Order, type ShippingOrder, type Purchase, type ShipmentSummary } from '../lib/workflowTypes';

type Shipment = ShipmentDetail & { trackingNo: string | null; shippedAt: string };
function displayState(order: Parameters<typeof orderDisplayState>[0]) {
  const state = orderDisplayState(order);
  return state === 'ACCEPTED' ? 'PUSHED' : state;
}

const DIRECT_ORDER_STATUSES = new Set(['PUSHED', 'PARTIAL_SHIPPED', 'SHIPPED', 'COMPLETED', 'CANCELED', 'REJECTED', 'WITHDRAWN', 'NO_SUPPLY']);
const ALL_DISPLAY_STATES = ['PUSHED', 'PENDING_PURCHASE_PAYMENT', 'PARTIAL_SHIPPED', 'SHIPPED', 'COMPLETED', 'CANCELED', 'REJECTED', 'WITHDRAWN', 'NO_SUPPLY'];

export default function SupplierOrders({ user, receiptReview = false }: { user: User; receiptReview?: boolean }) {
  const multiStore = user.scope?.type === 'MULTI_STORE'; const director = hasRole(user, 'GENERAL_MANAGER') && !hasRole(user, 'ADMIN', 'PURCHASER', 'HQ_FINANCE');
  const orders = usePagedRows<Order>('/supplier-orders', query => ({
    storeId: query.filters.storeId,
    supplierId: query.filters.supplierId,
    status: query.filters.displayState && DIRECT_ORDER_STATUSES.has(query.filters.displayState) ? query.filters.displayState : undefined,
    receiptReviewState: receiptReview ? (query.filters.receiptReviewState || 'ANY') : query.filters.receiptReviewState,
  }));
  const suppliers = useRows<{ id: string; name: string }>(multiStore || director ? null : '/suppliers'); const stores = useRows<{ id: string; name: string }>(director ? null : '/stores');
  const supplierChoices = multiStore || director ? [...new Map(orders.rows.map(row => [row.supplierId, { id: row.supplierId, name: row.supplierName || '供应商' }])).values()] : suppliers.rows;
  const storeChoices = director ? [...new Map(orders.rows.map(row => [row.storeId, { id: row.storeId, name: row.storeName || '门店' }])).values()] : stores.rows;
  const [params, setParams] = useSearchParams(); const id = params.get('order'); const [detail, setDetail] = useState<ShippingOrder | null>(null);
  const [editor, setEditor] = useState<'ship' | 'freight' | null>(null); const [review, setReview] = useState<{ id: string; action: 'confirm' | 'reject' }>();
  const [shipments, setShipments] = useState<ShipmentSummary[]>([]); const [loading, setLoading] = useState(false); const [error, setError] = useState(''); const [revision, setRevision] = useState(0);
  const [canReallocate, setCanReallocate] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const [shipmentId, setShipmentId] = useState<string | null>(null); const [shipment, setShipment] = useState<Shipment | null>(null); const [shipmentError, setShipmentError] = useState(''); const [shipmentLoading, setShipmentLoading] = useState(false); const [shipmentRevision, setShipmentRevision] = useState(0);
  const command = useWorkflowCommand(user.id); const { message } = App.useApp(); const canWrite = hasRole(user, 'ADMIN', 'PURCHASER'); const canReadShipment = hasRole(user, 'ADMIN', 'HQ_FINANCE', 'PURCHASER', 'PURCHASE_FOLLOWER', 'REGION_MANAGER', 'REGION_FINANCE');
  const refresh = () => { orders.reload(); setRevision(value => value + 1); };
  useEffect(() => {
    const controller = new AbortController(); setDetail(null); setShipments([]); setError(''); setCanReallocate(false);
    if (!id) { setLoading(false); return; } setLoading(true);
    (async () => {
      const order = await request<ShippingOrder>(`/supplier-orders/${id}`, { signal: controller.signal });
      if (director) { if (!controller.signal.aborted) { setDetail(order); setShipments(((order as ShippingOrder & { shipments?: ShipmentSummary[] }).shipments || []).map(batch => ({ ...batch, receivedAt: batch.receivedAt || null }))); } return; }
      const purchase = await request<Purchase>(`/purchase-requests/${order.requestId}`, { signal: controller.signal });
      if (!controller.signal.aborted) { const summary = purchase.supplierOrders.find(row => row.id === order.id); setDetail(order); setShipments(summary?.shipments || []); setCanReallocate(purchase.status === 'PARTIAL_PUSHED' && summary?.status === 'REJECTED' && !summary.rejectionHandled); }
    })().catch(failure => { if (!controller.signal.aborted) setError(failure.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, revision, director]);
  useEffect(() => {
    const controller = new AbortController(); setShipment(null); setShipmentError('');
    if (!shipmentId) { setShipmentLoading(false); return; } setShipmentLoading(true);
    request<Shipment>(`/shipments/${shipmentId}`, { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setShipment(value); })
      .catch(failure => { if (!controller.signal.aborted) setShipmentError(failure.message); }).finally(() => { if (!controller.signal.aborted) setShipmentLoading(false); });
    return () => controller.abort();
  }, [shipmentId, shipmentRevision]);
  const visibleOrders = orders.rows.filter(order => !orders.query.filters.displayState || displayState(order) === orders.query.filters.displayState);
  const recoveryNotice = command.pending && <Alert type="warning" showIcon title={`存在待确认提交：${command.pending.label}`} action={<Button disabled={!canRecoverWorkflow(user, command.pending.path)} loading={command.busy} onClick={async () => { if (await command.recover()) { refresh(); message.success('原提交已确认'); } }}>恢复原提交</Button>} />;
  const closeEditor = () => { setEditor(null); setReview(undefined); }; const saved = () => { closeEditor(); refresh(); };
  return <>
    {!id && command.error && <Alert type="error" title={command.error} showIcon />}
    {!id && recoveryNotice}
    <ListPage productsFor={row => ({ source: 'supplier-orders', id: row.id, number: row.supplierOrderNo })} dateFilter={{ key: 'createdAt', label: '下单日期' }} title={receiptReview ? "采购收货审核" : "供应商订单"} rows={visibleOrders.map(order => ({ ...order, displayState: displayState(order), name: order.supplierOrderNo, supplierName: order.supplierName || supplierChoices.find(supplier => supplier.id === order.supplierId)?.name || '-' }))}
      loading={orders.loading} error={orders.error || suppliers.error || stores.error} reload={refresh}
      server={{ total: orders.total, page: orders.query.page, pageSize: orders.query.pageSize, onQueryChange: orders.setQuery }}
      filters={[...(receiptReview ? [{ key: 'receiptReviewState' as const, label: '审核状态', options: [{value:'PENDING',label:'待采购确认'},{value:'RETURNED',label:'已退回门店'},{value:'APPROVED',label:'已审核通过'}] }] : []), { key: 'storeId', label: '门店', options: storeChoices.map(row => ({ value: row.id, label: row.name })) }, { key: 'supplierId', label: '供应商', options: supplierChoices.map(row => ({ value: row.id, label: row.name })) }, { key: 'displayState', label: '处理状态', options: ALL_DISPLAY_STATES.map(value => ({ value, label: orderDisplayLabels[value] || value })) }]}
      columns={[...(receiptReview ? [{ title: '收货审核', dataIndex: 'receiptReviewState', width: 140, render: (value: string) => ({PENDING:'待采购确认',RETURNED:'已退回门店',APPROVED:'已审核通过'}[value] || value) }] : []), { title: '备注与凭证', width:260, render:(_,row)=><OrderEvidenceSummary groups={row.orderEvidence}/> }, { title: '订单编号', dataIndex: 'supplierOrderNo', width: 205 }, { title: '来源下货单', dataIndex: 'requestNo', width: 220, render: (value, row) => director ? value || '—' : <Link to={`/purchase-requests?request=${row.requestId}`}>{value || '查看来源'}</Link> }, { title: '门店', dataIndex: 'storeName', width: 155 }, { title: '供应商', dataIndex: 'supplierName', width: 155 }, { title: '处理状态', dataIndex: 'displayState', render: value => <Tag color={value === 'COMPLETED' ? 'green' : ['CANCELED', 'WITHDRAWN', 'NO_SUPPLY', 'REJECTED'].includes(value) ? 'default' : 'orange'}>{orderDisplayLabels[value] || value}</Tag>, width: 160 }, { title: '履约状态', dataIndex: 'fulfillmentStatus', render: workflowName, width: 115 }, { title: '销售金额', dataIndex: 'salesGoodsAmount', width: 110 }, { title: '供货金额', dataIndex: 'supplyGoodsAmount', width: 110 }, { title: '运费', dataIndex: 'freightAmount', width: 100 }, { title: '门店应结金额', dataIndex: 'salesTotalAmount', width: 120 }, { title: '供应商应结金额', dataIndex: 'supplyTotalAmount', width: 130 }, { title: '创建时间', dataIndex: 'createdAt', render: workflowTime, width: 165 }, { title: '操作', align: 'right' as const, width: 88, fixed: 'right', render: (_, row) => <RowActions ariaLabel={row.supplierOrderNo} actions={[{ key: 'view', label: row.displayState === 'PENDING_PURCHASE_PAYMENT' && hasRole(user, 'PURCHASER', 'PURCHASE_FOLLOWER') ? '待处理' : '查看', icon: <Eye size={15} />, onClick: () => setParams({ order: row.id }) }]} /> }]} />
    <Modal title={detail?.supplierOrderNo || '供应商订单详情'} width={modalWidth.full} open={Boolean(id)} onCancel={() => { if (!command.busy && !shipmentId && !editor) setParams({}); }} closable={!command.busy && !shipmentId && !editor} footer={null}>
      {!editor && !receiving && recoveryNotice}
      {!editor && !receiving && command.error && <Alert type="error" title={command.error} showIcon />}
      {loading ? <Spin /> : error ? <Alert type="error" title={error} action={<Button onClick={() => setRevision(value => value + 1)}>重试</Button>} /> : detail && <>
        <OrderPriceHistory key={`history:${detail.version}`} orderId={detail.id} /><OrderDelivery key={`${detail.id}:${detail.version}`} orderId={detail.id} user={user} command={command} onChange={refresh} /><OrderPrepayment orderId={detail.id} user={user} onChange={refresh} />
        <OrderEvidence groups={detail.orderEvidence} shipments={detail.shipments}/><SupplierPriceNotice record={detail} />
        <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 3 }} items={[
          { key: 'store', label: '门店', children: detail.storeName || stores.rows.find(row => row.id === detail.storeId)?.name || '-' }, { key: 'supplier', label: '供应商', children: detail.supplierName || supplierChoices.find(row => row.id === detail.supplierId)?.name || '-' }, { key: 'status', label: '状态', children: workflowName(detail.status) }, { key: 'fulfillment', label: '履约状态', children: workflowName(detail.fulfillmentStatus) }, { key: 'sales', label: '销售金额', children: detail.salesGoodsAmount }, { key: 'supply', label: '供货金额', children: detail.supplyGoodsAmount }, { key: 'freight', label: '运费', children: detail.freightAmount }, { key: 'salesTotal', label: '门店应结金额（含运费）', children: detail.salesTotalAmount }, { key: 'supplyTotal', label: '供应商应结金额（含运费）', children: detail.supplyTotalAmount }, { key: 'contact', label: '收货联系人', children: detail.destination?.contactName || '-' }, { key: 'phone', label: '联系电话', children: detail.destination?.contactPhone || '-' }, { key: 'address', label: '收货地址', children: detail.destination?.address || '-' },
        ]} />
        <div className="actions workflow-actions">{!director && <Link onClick={() => setParams({})} to={`/purchase-requests?request=${detail.requestId}`}><Button icon={<Eye size={16} />}>来源下货单</Button></Link>}
          {hasRole(user, 'ADMIN') && ['PUSHED', 'ACCEPTED', 'PARTIAL_SHIPPED', 'SHIPPED'].includes(detail.status) && <Button disabled={command.blocked} icon={<Truck size={16} />} onClick={() => setEditor('ship')}>发货与补发</Button>}
          {hasRole(user, 'ADMIN') && !['REJECTED', 'CANCELED'].includes(detail.status) && detail.requiresFreightSnapshot !== false && <Button disabled={command.blocked} icon={<Coins size={16} />} onClick={() => { setReview(undefined); setEditor('freight'); }}>申请运费</Button>}
          {canWrite && canReallocate && <Link to={`/purchase-requests?request=${detail.requestId}&rejectedOrder=${detail.id}`}><Button disabled={command.blocked} icon={<RotateCcw size={16} />}>处理拒单</Button></Link>}
          {canWrite && <Popconfirm title="重新核对订单资金？" onConfirm={async () => { if (await command.submit({ path: `/supplier-orders/${detail.id}/reconcile-funding`, method: 'POST', label: '核对订单资金', body: { expectedVersion: detail.version } })) { refresh(); message.success('资金核对已完成'); } }} disabled={command.blocked}><Button icon={<RotateCcw size={16} />} disabled={command.blocked}>核对资金</Button></Popconfirm>}</div>
        <div className="order-focus"><strong>{detail.supplierName || '未记录名称'}</strong> · 首次发货 {workflowTime(detail.firstShippedAt)}</div>
        <Table className="order-products" rowKey="id" size="small" dataSource={detail.items} scroll={{ x: 900 }} pagination={{ defaultPageSize: 10, showSizeChanger: true }} columns={[{ title: '商品', dataIndex: 'productName', width: 180 }, { title: '数量', dataIndex: 'quantity', width: 90 }, { title: '单位', render: (_, row) => row.unitName || row.unitSnapshot?.salesUnitName || '历史未核定', width: 100 }, { title: '已发货', dataIndex: 'shippedQuantity', width: 90 }, { title: '已收货', dataIndex: 'receivedQuantity', width: 90 }, { title: '待发货', dataIndex: 'remainingToShipQuantity', width: 90 }, { title: '销售金额', dataIndex: 'salesLineAmount', width: 110 }, { title: '供货金额', dataIndex: 'supplyLineAmount', width: 110 }]} />
        <section className="price-band"><h2>运费申请</h2><Table rowKey="id" size="small" dataSource={detail.freightConfirmations || []} scroll={{ x: 650 }} pagination={{ defaultPageSize: 10, showSizeChanger: true }} columns={[{ title: '金额', dataIndex: 'amount', width: 100 }, { title: '申请原因', dataIndex: 'reason', width: 240 }, { title: '状态', width: 100, render: (_, row) => row.usedAt ? '已使用' : ({ PENDING: '待审核', CONFIRMED: '已确认', REJECTED: '已驳回' }[row.status] || row.status) }, { title: '申请时间', dataIndex: 'createdAt', render: workflowTime, width: 165 }, { title: '操作', align: 'right' as const, width: 184, render: (_, row) => canWrite && row.status === 'PENDING' && !['REJECTED', 'CANCELED'].includes(detail.status)
     ? <RowActions ariaLabel={row.id} actions={[
       { key: 'confirm', label: '确认运费', icon: <Check size={15} />, disabled: command.blocked, onClick: () => { setReview({ id: row.id, action: 'confirm' }); setEditor('freight'); } },
       { key: 'reject', label: '驳回运费', icon: <X size={15} />, danger: true, disabled: command.blocked, onClick: () => { setReview({ id: row.id, action: 'reject' }); setEditor('freight'); } },
     ]} />
     : '-' }]} /></section>
        <section className="price-band"><h2>发货记录</h2><Table rowKey="id" size="small" dataSource={shipments} scroll={{ x: 680 }} pagination={{ defaultPageSize: 10 }} columns={[{ title: '发货单号', dataIndex: 'shipmentNo', width: 200, render: (value, row) => canReadShipment ? <Button type="link" onClick={() => setShipmentId(row.id)}>{value}</Button> : value }, { title: '类型', dataIndex: 'kind', render: workflowName }, { title: '物流单号', dataIndex: 'trackingNo' }, { title: '发货时间', dataIndex: 'shippedAt', render: workflowTime }, { title: '收货时间', dataIndex: 'receivedAt', render: workflowTime }]} /></section>
      </>}
    </Modal>
    {id && editor === 'ship' && hasRole(user, 'ADMIN') && <ShipmentEditor key={id} orderId={id} command={command} onClose={closeEditor} onSaved={saved} />}
    {id && editor === 'freight' && (review ? canWrite : hasRole(user, 'ADMIN')) && <FreightEditor key={`${id}-${review?.id || 'new'}-${review?.action || ''}`} orderId={id} review={review} command={command} onClose={closeEditor} onSaved={saved} />}
    <Modal zIndex={1200} title={shipment?.shipmentNo || '发货明细'} open={Boolean(shipmentId)} closable={!receiving && !command.busy} onCancel={() => { if (!receiving && !command.busy) setShipmentId(null); }} footer={null} width={modalWidth.wide}>
      {shipmentLoading ? <Spin /> : shipmentError ? <Alert type="error" title={shipmentError} action={<Button onClick={() => setShipmentRevision(value => value + 1)}>重试</Button>} /> : shipment && <>
        <OrderEvidence groups={shipment.orderEvidence}/><Descriptions size="small" column={{ xs: 1, sm: 2 }} items={[{ key: 'tracking', label: '物流单号', children: shipment.trackingNo || '-' }, { key: 'shipped', label: '发货时间', children: workflowTime(shipment.shippedAt) }, { key: 'revision', label: '收货修订', children: shipment.currentReceiptRevision }]} />
        {hasRole(user, 'ADMIN') && (!shipment.currentReceiptRevision || shipment.items.some(item => !item.receiptLocked)) && <div className="actions workflow-actions"><Button disabled={command.blocked} icon={<Check size={16} />} onClick={() => setReceiving(true)}>{shipment.currentReceiptRevision ? '修订收货' : '登记收货'}</Button></div>}
        <Table className="order-products" rowKey="id" size="small" dataSource={shipment.items} scroll={{ x: 600 }} pagination={{ defaultPageSize: 10 }} columns={[{ title: '商品', dataIndex: 'productName' }, { title: '单位', dataIndex: 'unitName', render: value => value || '历史未核定' }, { title: '发货数量', dataIndex: 'shippedQuantity' }, { title: '当前收货数量', dataIndex: 'currentReceivedQuantity', render: value => value ?? '-' }, { title: '差异锁定', dataIndex: 'receiptLocked', render: value => value ? '已锁定' : '未锁定' }]} />
        {!!shipment.evidenceFiles?.length && <section className="price-band"><h2>收货凭证</h2><PrivateEvidence files={shipment.evidenceFiles} /></section>}
      </>}
    </Modal>
    {receiving && shipmentId && hasRole(user, 'ADMIN') && <ReceiptEditor key={shipmentId} shipmentId={shipmentId} command={command} onClose={() => setReceiving(false)} onSaved={() => { setReceiving(false); setShipmentRevision(value => value + 1); refresh(); }} />}
  </>;
}
import { RowActions } from '../components/RowActions';
