import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Table } from 'antd';
import { Decimal } from 'decimal.js';
import { getSession, request } from '../lib/api';
import type { WorkflowItem } from '../lib/workflowTypes';

export type ProductsTarget = { source: 'purchase-requests' | 'supplier-orders'; id: string; number: string };

export function OrderProducts({ target, onClose }: { target: ProductsTarget; onClose: () => void }) {
  const [items, setItems] = useState<WorkflowItem[]>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError(''); setItems(undefined);
    request<{ id: string; items: WorkflowItem[] }>(`/${target.source}/${encodeURIComponent(target.id)}`, { signal: controller.signal })
      .then(order => {
        if (controller.signal.aborted) return;
        if (order.id !== target.id || !Array.isArray(order.items)) throw new Error('订单信息不匹配，请刷新列表');
        setItems(order.items);
      })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [target, retry]);
  const user = getSession()?.user;
  const supplier = user?.scope?.type === 'SUPPLIER';
  const dual = user?.scope?.type === 'COMPANY' && user.roles.some(role => ['ADMIN','PURCHASER','HQ_FINANCE','GENERAL_MANAGER'].includes(role));
  const sides = supplier ? ['supply'] as const : dual ? ['sales','supply'] as const : ['sales'] as const;
  const amount = (value?: string) => value == null ? '—' : '¥' + new Decimal(value).toFixed(2);
  const columns = sides.flatMap(side => [
    { title: side === 'supply' ? '供货单价' : '门店销售单价', render: (_: unknown, row: WorkflowItem) => amount(side === 'supply' ? row.supplyUnitPrice : row.salesUnitPrice) },
    { title: side === 'supply' ? '供货小计' : '门店销售小计', render: (_: unknown, row: WorkflowItem) => amount(side === 'supply' ? row.supplyLineAmount : row.salesLineAmount) },
  ]);
  return <Modal open title={`订单商品 · ${target.number}`} width={dual ? 1050 : 850} footer={null} onCancel={onClose}>
    {error ? <Alert type="error" title={error} action={<Button onClick={() => setRetry(v => v + 1)}>重试</Button>} /> :
      <Table<WorkflowItem> className="order-products" rowKey="id" loading={!items} dataSource={items} size="small" pagination={false}
        scroll={{ x: dual ? 900 : 680, y: '55vh' }}
        summary={() => <Table.Summary.Row><Table.Summary.Cell index={0} colSpan={target.source === 'supplier-orders' ? 5 : 3}>商品金额合计</Table.Summary.Cell>{sides.map((side,index) => { const key=side==='supply'?'supplyLineAmount':'salesLineAmount'; const total=items?.every(item=>item[key]!=null)?items.reduce((sum,item)=>sum.plus(item[key]),new Decimal(0)).toString():undefined;return <Table.Summary.Cell key={side} index={(target.source === 'supplier-orders' ? 5 : 3)+index*2} colSpan={2}>{side==='supply'?'供货合计':'门店销售合计'} {amount(total)}</Table.Summary.Cell>;})}</Table.Summary.Row>} columns={[
          { title: '商品', render: (_, row) => row.productName || row.productId },
          { title: '单位', render: (_, row) => row.unitName || row.unitSnapshot?.salesUnitName || '—' },
          { title: '订购', dataIndex: 'quantity' },
          ...(target.source === 'supplier-orders' ? [
            { title: '已发', dataIndex: 'shippedQuantity' },
            { title: '已收', dataIndex: 'receivedQuantity' },
          ] : []),
          ...columns,
        ]} />}
  </Modal>;
}
