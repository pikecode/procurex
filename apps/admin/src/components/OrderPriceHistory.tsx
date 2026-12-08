import { useEffect, useState } from 'react';
import { Alert, Button, Collapse } from 'antd';
import { request } from '../lib/api';
type Change = { orderItemId: string; productName?: string; previousSalesPrice?: string; newSalesPrice?: string; salesDelta?: string; previousSupplyPrice?: string; newSupplyPrice?: string; supplyDelta?: string };
type Record = { id: string; reason: string; createdAt: string; actor: { displayName: string }; after?: { changes?: Change[] } };
export function OrderPriceHistory({ orderId }: { orderId: string }) {
  const [rows, setRows] = useState<Record[]>([]), [error, setError] = useState(''), [revision, setRevision] = useState(0);
  useEffect(() => { const controller = new AbortController(); setRows([]); setError('');
    request<Record[]>(`/supplier-orders/${orderId}/price-adjustments`, { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setRows(value); }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [orderId, revision]);
  if (error) return <Alert type="error" title={`改价记录读取失败：${error}`} action={<Button onClick={() => setRevision(value => value + 1)}>重试</Button>} />;
  if (!rows.length) return null;
  return <Collapse items={[{ key: 'history', label: `结算价修改记录（${rows.length}）`, children: rows.map(row => <section key={row.id}><p>{new Date(row.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })} 北京时间 · {row.actor.displayName}</p><p>{row.reason}</p>{row.after?.changes?.map(change => <div key={change.orderItemId}><strong>{change.productName || '商品'}</strong>{change.newSalesPrice !== undefined && <p>门店结算价 ¥{change.previousSalesPrice} → ¥{change.newSalesPrice}；差额 ¥{change.salesDelta}</p>}{change.newSupplyPrice !== undefined && <p>供货价 ¥{change.previousSupplyPrice} → ¥{change.newSupplyPrice}；差额 ¥{change.supplyDelta}</p>}</div>)}</section>) }]} />;
}
