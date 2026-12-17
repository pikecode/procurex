import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Table } from 'antd';
import { request } from '../lib/api';
import type { WorkflowItem } from '../lib/workflowTypes';

export type ProductsTarget = { source: 'purchase-requests' | 'supplier-orders'; id: string; number: string };

export function OrderProducts({ target, onClose }: { target: ProductsTarget; onClose: () => void }) {
  const [items, setItems] = useState<WorkflowItem[]>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    request<{ id: string; items: WorkflowItem[] }>(`/${target.source}/${encodeURIComponent(target.id)}`, { signal: controller.signal })
      .then(order => {
        if (controller.signal.aborted) return;
        if (order.id !== target.id || !Array.isArray(order.items)) throw new Error('订单信息不匹配，请刷新列表');
        setItems(order.items);
      })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [target, retry]);
  return <Modal open title={`订单商品 · ${target.number}`} width={720} footer={null} onCancel={onClose}>
    {error ? <Alert type="error" title={error} action={<Button onClick={() => setRetry(v => v + 1)}>重试</Button>} /> :
      <Table<WorkflowItem> className="order-products" rowKey="id" loading={!items} dataSource={items} size="small" pagination={false}
        scroll={{ x: 460, y: '55vh' }} columns={[
          { title: '商品', render: (_, row) => row.productName || row.productId },
          { title: '单位', render: (_, row) => row.unitName || row.unitSnapshot?.salesUnitName || '—' },
          { title: '订购', dataIndex: 'quantity' },
          ...(target.source === 'supplier-orders' ? [
            { title: '已发', dataIndex: 'shippedQuantity' },
            { title: '已收', dataIndex: 'receivedQuantity' },
          ] : []),
        ]} />}
  </Modal>;
}
