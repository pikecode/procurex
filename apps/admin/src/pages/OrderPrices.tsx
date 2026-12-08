import { Decimal } from 'decimal.js';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Input, Modal, Select, Space, Table, Tabs, Typography } from 'antd';
import { useWorkflowCommand } from '../lib/useWorkflowCommand';
import { request, type User } from '../lib/api';

type Line = { id: string; productName: string; salesUnitPrice: string; supplyUnitPrice: string; settlementQuantity: string };
type Order = { id: string; supplierOrderNo: string; storeName: string; supplierName: string; createdAt: string; completedAt?: string; settlementMode: string; settlementCycleSnapshot: string; requiresPrepayment?: boolean; version: number; manualPriceChangeCount?: number; items: Line[] };
type History = { id: string; reason: string; createdAt: string; actor: { displayName: string }; after: { changes: Array<{ orderItemId: string; previousSalesPrice: string; newSalesPrice: string; previousSupplyPrice: string; newSupplyPrice: string; salesDelta: string; supplyDelta: string }> } };
const priceChanged = (next: string, previous: string) => { try { return !new Decimal(next).eq(previous); } catch { return true; } };
export default function OrderPrices({ user }: { user: User }) {
  const command = useWorkflowCommand(user.id);
  const [rows, setRows] = useState<Order[]>([]), [error, setError] = useState(''), [loading, setLoading] = useState(false), [busy, setBusy] = useState(false);
  const [search, setSearch] = useState(''), [store, setStore] = useState<string>(), [supplier, setSupplier] = useState<string>(), [from, setFrom] = useState(''), [to, setTo] = useState(''), [tab, setTab] = useState('eligible');
  const [selected, setSelected] = useState<Order>(), [history, setHistory] = useState<History[]>([]), [draft, setDraft] = useState<Record<string, { salesPrice: string; supplyPrice: string }>>({}), [reason, setReason] = useState('');
  const lock = useRef(false), sequence = useRef(0);
  const eligible = (row: Order) => !!row.completedAt && Date.now() >= Date.parse(row.completedAt) && Date.now() - Date.parse(row.completedAt) <= 30 * 86400000 && !row.requiresPrepayment && !(row.settlementCycleSnapshot === 'IMMEDIATE' && ['COMPANY_TERM', 'SUPPLIER_TERM'].includes(row.settlementMode));
  async function reload() { setLoading(true); try { setRows(await request<Order[]>('/supplier-orders?status=COMPLETED')); } catch (e) { setError((e as Error).message); } finally { setLoading(false); } }
  useEffect(() => { void reload(); return () => { sequence.current++; }; }, []);
  async function open(row: Order) {
    const seq = ++sequence.current; setLoading(true); setError('');
    try {
      const [order, records] = await Promise.all([request<Order>(`/supplier-orders/${row.id}`), request<History[]>(`/supplier-orders/${row.id}/price-adjustments`)]);
      if (sequence.current !== seq) return;
      setSelected(order); setHistory(records); setReason(''); setDraft(Object.fromEntries(order.items.map(item => [item.id, { salesPrice: item.salesUnitPrice, supplyPrice: item.supplyUnitPrice }])));
    } catch (e) { if (sequence.current === seq) setError((e as Error).message); } finally { if (sequence.current === seq) setLoading(false); }
  }
  const changes = selected?.items.filter(item => draft[item.id] && (priceChanged(draft[item.id].salesPrice, item.salesUnitPrice) || priceChanged(draft[item.id].supplyPrice, item.supplyUnitPrice))) ?? [];
  async function submit() {
    if (!selected || lock.current || command.blocked) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const saved = await command.submit({ path: `/supplier-orders/${selected.id}/settlement-prices`, method: 'POST', label: '已完成订单改价', body: { expectedVersion: selected.version, reason, items: changes.map(item => ({ orderItemId: item.id, ...(priceChanged(draft[item.id].salesPrice, item.salesUnitPrice) ? { salesPrice: draft[item.id].salesPrice } : {}), ...(priceChanged(draft[item.id].supplyPrice, item.supplyUnitPrice) ? { supplyPrice: draft[item.id].supplyPrice } : {}) })) } });
      if (saved) { setSelected(undefined); await reload(); }
    } catch (e) { setError((e as Error).message); } finally { lock.current = false; setBusy(false); }
  }
  const amount = (quantity: string, price?: string) => { try { return new Decimal(quantity).mul(price || '0').toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2); } catch { return '—'; } };
  const priceInput = (item: Line, field: 'salesPrice' | 'supplyPrice') => <Input aria-label={`${item.productName}${field === 'salesPrice' ? '门店结算价' : '供货价'}`} inputMode="decimal" value={draft[item.id]?.[field]} disabled={busy || !selected || !eligible(selected)} onChange={e => { if (/^\d{0,12}(\.\d{0,2})?$/.test(e.target.value)) setDraft(current => ({ ...current, [item.id]: { ...current[item.id], [field]: e.target.value } })); }} />;
  const options = (field: 'storeName' | 'supplierName') => [...new Set(rows.map(row => row[field]))].map(value => ({ value, label: value }));
  const filtered = rows.filter(row => (tab === 'history' ? (row.manualPriceChangeCount ?? 0) > 0 : eligible(row)) && (!search || row.supplierOrderNo.includes(search.trim())) && (!store || row.storeName === store) && (!supplier || row.supplierName === supplier) && (!from || new Date(row.createdAt).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }) >= from) && (!to || new Date(row.createdAt).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }) <= to));
  return <>
    <Typography.Title level={2}>已完成订单改价</Typography.Title>
    <Alert type="info" showIcon title="仅采购经理可修改完成30天内的非现结订单。原账单及付款流水保留，已出账差额另行结算。" />
    {(error || command.error) && <Alert type="error" showIcon title={error || command.error} />}
    {command.pending && <Alert type="warning" title="有一笔提交尚未确认，请先恢复原提交。" action={<Button loading={command.busy} onClick={async () => { if (await command.recover()) { setSelected(undefined); await reload(); } }}>恢复原提交</Button>} />}
    <Tabs activeKey={tab} onChange={setTab} items={[{ key: 'eligible', label: '可改价订单' }, { key: 'history', label: '已改价订单' }]} />
    <Space wrap><Input aria-label="订单号" placeholder="搜索订单号" value={search} onChange={e => setSearch(e.target.value)} /><Select aria-label="门店" allowClear placeholder="全部门店" options={options('storeName')} value={store} onChange={setStore} style={{ minWidth: 170 }} /><Select aria-label="供应商" allowClear placeholder="全部供应商" options={options('supplierName')} value={supplier} onChange={setSupplier} style={{ minWidth: 170 }} /><Input aria-label="开始日期" type="date" value={from} onChange={e => setFrom(e.target.value)} /><Input aria-label="结束日期" type="date" value={to} onChange={e => setTo(e.target.value)} /><Button onClick={() => void reload()} loading={loading}>刷新</Button></Space>
    <Table<Order> rowKey="id" loading={loading} dataSource={filtered} scroll={{ x: 900 }} columns={[{ title: '订单号', dataIndex: 'supplierOrderNo' }, { title: '门店', dataIndex: 'storeName' }, { title: '供应商', dataIndex: 'supplierName' }, { title: '完成时间', dataIndex: 'completedAt', render: value => value ? new Date(value).toLocaleString('zh-CN') : '—' }, { title: '操作', render: (_, row) => <Button onClick={() => void open(row)}>查看及改价</Button> }]} />
    <Modal title={selected ? `结算价核对 · ${selected.supplierOrderNo}` : ''} open={!!selected} width={1000} maskClosable={!busy} closable={!busy} onCancel={() => { if (!busy) setSelected(undefined); }} footer={<Space wrap><Button disabled={busy} onClick={() => setSelected(undefined)}>关闭</Button><Button type="primary" loading={busy} disabled={command.blocked || !selected || !eligible(selected) || !changes.length || !reason.trim() || changes.some(item => !Number(draft[item.id].salesPrice) || !Number(draft[item.id].supplyPrice))} onClick={() => Modal.confirm({ title: '确认修改结算价格？', content: `本次修改${changes.length}个商品。余额和挂账将按差额调整；已出账记录不覆盖。`, okText: '确认改价', cancelText: '返回核对', onOk: submit })}>确认改价</Button></Space>}>
      {error && <Alert type="error" title={error} />}
      <Table<Line> rowKey="id" pagination={false} dataSource={selected?.items} scroll={{ x: 750 }} columns={[{ title: '商品', dataIndex: 'productName' }, { title: '结算数量', dataIndex: 'settlementQuantity' }, { title: '原门店价', dataIndex: 'salesUnitPrice' }, { title: '新门店价', render: (_, item) => priceInput(item, 'salesPrice') }, { title: '原供货价', dataIndex: 'supplyUnitPrice' }, { title: '新供货价', render: (_, item) => priceInput(item, 'supplyPrice') }, { title: '新门店货款', render: (_, item) => amount(item.settlementQuantity, draft[item.id]?.salesPrice) }, { title: '新供货货款', render: (_, item) => amount(item.settlementQuantity, draft[item.id]?.supplyPrice) }]} />
      <Input.TextArea aria-label="改价原因" placeholder="改价原因（必填）" maxLength={500} value={reason} disabled={busy} onChange={e => setReason(e.target.value)} />
      <Typography.Title level={4}>修改记录</Typography.Title>
      {history.length ? history.map(record => <section key={record.id}><p>{new Date(record.createdAt).toLocaleString('zh-CN')} · {record.actor.displayName} · {record.reason}</p><Table rowKey="orderItemId" pagination={false} dataSource={record.after.changes} columns={[{ title: '商品', dataIndex: 'orderItemId', render: id => selected?.items.find(item => item.id === id)?.productName ?? id }, { title: '原门店价', dataIndex: 'previousSalesPrice' }, { title: '新门店价', dataIndex: 'newSalesPrice' }, { title: '原供货价', dataIndex: 'previousSupplyPrice' }, { title: '新供货价', dataIndex: 'newSupplyPrice' }, { title: '销售差额', dataIndex: 'salesDelta' }, { title: '供货差额', dataIndex: 'supplyDelta' }]} /></section>) : <p>暂无修改记录</p>}
    </Modal>
  </>;
}
