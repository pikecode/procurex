import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Table } from 'antd';
import { combinedProducts } from '../../../../packages/domain/src/combined-shipment';
import type { useWorkflowCommand } from '../lib/useWorkflowCommand';
import { request } from '../lib/api';
import type { ShippingOrder } from '../lib/workflowTypes';

export function CombinedPicking({ rows, supplierId, command, onSaved }: { command: ReturnType<typeof useWorkflowCommand>; onSaved: () => void; rows: ShippingOrder[]; supplierId: string }) {
  const [selected, setSelected] = useState<ShippingOrder>();
  const [orders, setOrders] = useState<ShippingOrder[]>([]);
  const [error, setError] = useState('');
  const groups = rows.filter(row => row.supplierId === supplierId && row.combinedOrderIds?.length);
  useEffect(() => {
    const controller = new AbortController();
    setOrders([]);
    setError('');
    if (selected) {
      Promise.all(selected.combinedOrderIds!.map(async id => {
        const source = rows.find(o => o.id === id);
        const order = await request<ShippingOrder>('/supplier-orders/' + encodeURIComponent(id), { signal: controller.signal });
        if (!source || source.version !== order.version || order.id !== id || order.storeId !== selected.storeId ||
            order.supplierId !== supplierId || order.firstShippedAt || !['PUSHED','ACCEPTED'].includes(order.status)) {
          throw new Error('订单有变化，请刷新后重新核对');
        }
        return order;
      })).then(values => { if (!controller.signal.aborted) setOrders(values); })
        .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    }
    return () => controller.abort();
  }, [selected, rows, supplierId]);
  if (!groups.length) return null;
  const products = combinedProducts(orders.flatMap(order => order.items.map(item => ({
    orderId: order.id, itemId: item.id, name: item.productName || item.productId,
    unit: item.unitName || item.unitSnapshot?.salesUnitName || '', unitId: item.unitSnapshot?.salesUnitId,
    productId: item.productId, price: item.supplyUnitPrice, quantity: item.remainingToShipQuantity ?? item.quantity,
  }))));
  return <>
    {groups.map(group => <Button key={group.id} onClick={() => setSelected(group)}>
      {group.storeName} · 合并备货 {group.combinedOrderIds!.length} 单
    </Button>)}
    <Modal open={!!selected} title={selected?.storeName + ' · 合并备货清单'} okText="确认生成新订单" cancelText="暂不合并" confirmLoading={command.busy}
      okButtonProps={{ disabled: !orders.length || command.blocked || !!error }}
      onOk={async () => {
        if (!selected || !orders.length || command.blocked) return;
        if (await command.submit({ method: 'POST', path: '/supplier-orders/' + selected.id + '/combine',
          body: { orders: orders.map(({ id, version }) => ({ id, version })) }, label: '合并订单' })) {
          setSelected(undefined);
          onSaved();
        }
      }}
      onCancel={() => { if (!command.busy) setSelected(undefined); }} width={760}>
      {command.error && <Alert type="error" title={command.error} />}
      {error ? <Alert type="error" title={error} /> : <>
        <p>{orders.map(order => order.supplierOrderNo).join('、')}</p>
        <p>确认后生成一张新订单，后续只处理新单。原单号保留供追溯。</p>
        <Table className="order-products" size="small" pagination={false} scroll={{ x: 520 }}
          loading={!orders.length} dataSource={products} rowKey={item => item.sources[0].itemId}
          columns={[{ title:'商品', dataIndex:'name' }, { title:'单位', dataIndex:'unit' }, { title:'供货价', dataIndex:'price' },
            { title:'各单待发量', render: (_, row) => orders.map(order => row.sources.filter(s => s.orderId === order.id).map(s => s.quantity).join('+') || '0').join(' / ') },
            { title:'合计待发', dataIndex:'quantity' }]} />
      </>}
    </Modal>
  </>;
}
