import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Alert, Button, Modal, Select, Space, Spin } from 'antd';
import { Printer } from 'lucide-react';
import { getSession, request, type User } from '../lib/api';
import { money } from '../lib/money';
import { workflowTime } from '../lib/workflowTypes';
import './PurchasePrint.css';
import './SupplierOrderPrint.css';

type Line = { id: string; name: string; unit: string; quantity: string; unitPrice: string; amount: string };
type Sheet = {noSupplyClosed?:boolean; id: string; no: string; supplierName: string; storeName: string; deliveryPhone: string; completed: boolean; splitDelivery: boolean; nonDefaultSupplier: boolean;
  destination?: { address: string | null; contactName: string | null; contactPhone: string | null }; items: Line[]; freight: string; total: string;
  batches: { id: string; no: string; sequence: number; date: string; freight: string; items: Line[] }[] };

export function SupplierOrderPrint({ id, user, onClose }: { id: string; user: User; onClose: () => void }) {
  const [host] = useState(() => Object.assign(document.createElement('div'), { className: 'purchase-print-container supplier-print-container' }));
  const [sheet, setSheet] = useState<Sheet>();
  const [batchId, setBatchId] = useState(''); const [paper, setPaper] = useState('a4');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const lock = useRef(false); const alive = useRef(false); const controller = useRef<AbortController | undefined>(undefined);
  async function read(signal: AbortSignal) {
    if (getSession()?.user.id !== user.id) throw new Error('登录账号已变化，请重新打开订单');
    const value = await request<Sheet>(`/supplier-orders/${encodeURIComponent(id)}/print`, { signal });
    if (getSession()?.user.id !== user.id || value.id !== id) throw new Error('订单或登录身份已变化，请重新打开');
    return value;
  }
  useEffect(() => {
    alive.current = true; document.body.appendChild(host);
    const abort = new AbortController(); controller.current = abort;
    read(abort.signal).then(value => {
      if (!abort.signal.aborted) { setSheet(value); setBatchId([...value.batches].sort((a, b) => b.sequence - a.sequence)[0]?.id || ''); }
    }).catch(failure => { if (!abort.signal.aborted) setError(failure.message); });
    return () => { alive.current = false; controller.current?.abort(); host.remove(); };
  }, [id, host]);
  async function print() {
    if (lock.current || !sheet) return;
    lock.current = true; setBusy(true); setError('');
    const abort = new AbortController(); controller.current = abort;
    try {
      const fresh = await read(abort.signal);
      if (!alive.current || abort.signal.aborted) return;
      if (batchId && !fresh.batches.some(batch => batch.id === batchId)) throw new Error('发货批次已变化，请关闭后重新打开');
      flushSync(() => setSheet(fresh)); window.print();
    } catch (failure) { if (alive.current && !abort.signal.aborted) { setError((failure as Error).message); setSheet(undefined); } }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  const batch = sheet?.batches.find(value => value.id === batchId);
  const lines = batch?.items || sheet?.items || [];
  const dates = (sheet?.batches || []).map(value => value.date).sort();
  const firstDate = dates[0]; const lastDate = dates[dates.length - 1];
  const shippingDate = batch ? workflowTime(batch.date) : firstDate
    ? `${workflowTime(firstDate)}${lastDate && lastDate !== firstDate ? ` 至 ${workflowTime(lastDate)}` : ''}` : '________________';
  // API supplies exact decimal totals. Add rounded cents only for the selected batch.
  const cents = (value: string) => { const [whole, part = ''] = value.split('.'); return BigInt(whole) * 100n + BigInt(part.padEnd(2, '0').slice(0, 2)); };
  const totalCents = batch ? batch.items.reduce((sum, line) => sum + cents(line.amount), cents(batch.freight)) : 0n;
  const batchTotal = `${totalCents / 100n}.${String(totalCents % 100n).padStart(2, '0')}`;
  return <Modal title="销售单打印预览" open getContainer={host} width={1000} zIndex={1600} mask={{ closable: false }} onCancel={onClose} closable={!busy} keyboard={!busy}
    footer={<><Button disabled={busy} onClick={onClose}>关闭</Button><Button type="primary" icon={<Printer size={16} />} loading={busy} disabled={!sheet} onClick={print}>打印</Button></>}>
    <div className="supplier-print-tools"><Space wrap>
      <Select aria-label="打印纸张" value={paper} disabled={busy} onChange={setPaper} options={[{ value: 'a4', label: 'A4' }, { value: 'continuous', label: '三联纸 241×140mm' }]} />
      <Select aria-label="打印范围" value={batchId} disabled={busy || !sheet} onChange={setBatchId} style={{ minWidth: 240 }} options={[{ value: '', label: '整张订单' }, ...(sheet?.batches || []).map(value => ({ value: value.id, label: `第 ${value.sequence} 批 · ${value.no}` }))]} />
    </Space><p>打印时选择匹配纸张、实际尺寸，并关闭浏览器页眉页脚。</p></div>
    {error && <Alert type="error" showIcon title={error} />}{!sheet && !error && <Spin />}
    {sheet && <div className="supplier-print-preview"><article className={`purchase-print-sheet supplier-print-sheet ${paper}`}>
      <style>{`@media print { @page { size: ${paper === 'a4' ? 'A4 portrait' : '241mm 140mm'}; margin: 8mm; } }`}</style>
      <h1>{sheet.supplierName} 销售单</h1>{sheet.noSupplyClosed&&<p>整单缺货，供货已结束；无发货/收货，应付0，已付款另行退款。</p>}
      <dl><div><dt>订单号</dt><dd>{sheet.no}</dd></div><div><dt>收货门店</dt><dd>{sheet.storeName}</dd></div>
        <div><dt>出货日期</dt><dd>{shippingDate}</dd></div>
        <div><dt>联系人</dt><dd>{sheet.destination?.contactName || '-'}　{sheet.destination?.contactPhone || ''}</dd></div>
        <div className="print-address"><dt>收货地址</dt><dd>{sheet.destination?.address || '-'}</dd></div>
        {batch && <div className="print-address"><dt>发货批次</dt><dd>第 {batch.sequence} 批 · {batch.no}</dd></div>}</dl>
      {!batch && <p className="supplier-print-scope">整张订单 · {sheet.completed ? '按实收结算' : '当前有效订单'}{sheet.batches.length > 1 ? ` · 共 ${sheet.batches.length} 批发货` : ''}</p>}
      <table><thead><tr><th>产品名称</th><th>{batch ? '本批数量' : sheet.completed ? '结算数量' : '订单数量'}</th><th>单位</th><th>单价</th><th>金额</th><th>实收</th><th>备注</th></tr></thead>
        <tbody>{lines.map(line => <tr key={line.id}><td>{line.name}</td><td>{Number(line.quantity).toString()}</td><td>{line.unit}</td><td>{money(line.unitPrice)}</td><td>{money(line.amount)}</td><td /><td /></tr>)}</tbody></table>
      <div className="supplier-print-totals"><span>运费：¥{money(batch?.freight || sheet.freight)}</span>
        {batch && sheet.splitDelivery && <span>当批合计：¥{batchTotal}</span>}<strong>订单合计：¥{money(sheet.total)}</strong></div>
      {sheet.nonDefaultSupplier && <p>不同供应商，价格可能有浮动，以最终结算单价格为准</p>}
      <p>备注：____________________________________________________________</p>
      <div className="supplier-print-sign"><span>收货单位及经手人：________________</span><span>送货联系电话：{sheet.deliveryPhone || '________________'}</span></div>
    </article></div>}
  </Modal>;
}
