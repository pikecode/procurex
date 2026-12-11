import { useSearchParams } from 'react-router-dom';
import { OrderEvidence } from '../components/OrderEvidence';
import { useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Descriptions, Input, Modal, Select, Space, Table, Tag, Timeline } from 'antd';
import { ApiError, request, type User } from '../lib/api';
import { useRows } from '../lib/useRows';
import { AccountEvidenceUpload } from '../components/AccountEvidenceUpload';
import { PrivateEvidence, type EvidenceFile } from '../components/PrivateEvidence';

type Product = { id: string; productName: string; quantity: string; unitName: string; unitPrice: string; amount?: string };
type Row = { workflowVersion?:number;canReturn?:boolean;actionLabel?:string;priceLabel?:string;storeSettlementAmount?:string;paymentRecordId?:string; id: string; statementNo: string; storeName: string; supplierName: string; periodStart: string; periodEndExclusive: string; totalAmount: string; goodsAmount: string; freightAmount: string; adjustmentAmount: string; stage: string; stageLabel: string; version: number; batch: number; canConfirm: boolean; canWithdraw: boolean; confirmedPaidAmount?: string; pendingPaymentAmount?: string; missingStages?: string[]; content?: { lines: Array<{ supplierOrderId: string; supplierOrderNo: string; totalAmount: string; items: Product[];evidence?:any[] }>; adjustments: Array<{ settlementItemId: string; amount: string }> }; confirmations?: Array<{ id: string; actorName: string; stepLabel: string; action: string; fromStage: string; toStage: string; note: string; createdAt: string; evidenceFiles: EvidenceFile[] }> };
const money = (value?: string) => Number(value || 0).toFixed(2);
export default function PeriodicStatements({ user }: { user: User }) {
  const [params]=useSearchParams();
  const data = useRows<Row>('/periodic-statements'); const [filter, setFilter] = useState('todo'); const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Row>(); const [error, setError] = useState(''); const [loading, setLoading] = useState(false); const [saving, setSaving] = useState(false); const [note, setNote] = useState('');
  const [businessDate,setBusinessDate]=useState(new Date(Date.now()+8*3600000).toISOString().slice(0,10));
  const [files, setFiles] = useState<EvidenceFile[]>([]); const [uploading, setUploading] = useState(false); const sequence = useRef(0); const flight = useRef(false);
  const storageKey = 'procurex-periodic-pending:' + user.id;
  const [pending, setPending] = useState<{ id: string; key: string; body: object } | undefined>(() => { try { return JSON.parse(localStorage.getItem(storageKey) || 'null') || undefined; } catch { return undefined; } });
  useEffect(() => { if (pending) localStorage.setItem(storageKey, JSON.stringify(pending)); else localStorage.removeItem(storageKey); }, [pending, storageKey]);
  const { message } = App.useApp();
  const canGenerate = user.roles.some(role => ['ADMIN', 'PURCHASER', 'PURCHASE_FOLLOWER'].includes(role));
  async function open(row: Row) { if (saving || uploading) return; const n = ++sequence.current; const target = pending && pending.id !== row.id ? { id: pending.id } as Row : row; setSelected(target); setLoading(true); setNote(''); setFiles([]); setError(''); try { const detail = await request<Row>('/periodic-statements/' + target.id); if (n === sequence.current) setSelected(detail); } catch (failure) { if (n === sequence.current) setError((failure as Error).message); } finally { if (n === sequence.current) setLoading(false); } }
  async function submit(action: string) {
    if (!selected || flight.current || saving || uploading) return;
    if (!note.trim() && !pending) { setError('请填写确认或退回意见'); return; }
    if(!pending&&action==='CONFIRM'&&selected.workflowVersion===2&&selected.stage==='PAYMENT_READY'&&(!files.length||!businessDate)){setError('请填写实际付款日期并上传付款凭证');return;}
    const command = pending || { id: selected.id, key: crypto.randomUUID(), body: { expectedVersion: selected.version, action, note: note.trim(), evidenceFileIds: files.map(file => file.id), ...(selected.workflowVersion===2&&selected.stage==='PAYMENT_READY'&&action==='CONFIRM'?{businessDate}:{}) } };
    flight.current = true; setSaving(true); setPending(command); setError('');
    try { await request('/periodic-statements/' + command.id + '/decide', { method: 'POST', headers: { 'idempotency-key': command.key }, body: command.body }); setPending(undefined); data.reload(); message.success('账单确认已提交'); setSaving(false); await open(selected); }
    catch (failure) { if (failure instanceof ApiError && [400, 404, 409, 422].includes(failure.status)) setPending(undefined); setError((failure as Error).message); }
    finally { flight.current = false; setSaving(false); }
  }
  useEffect(()=>{const id=params.get('id');if(id&&!pending)void open({id}as Row);},[params.get('id')]);
  useEffect(() => { if (pending && !selected) void open({ id: pending.id } as Row); }, [pending?.id]);
  const rows = data.rows.filter(row => (filter === 'todo' ? row.canConfirm : filter === 'all' || row.stage === filter) && [row.storeName, row.supplierName, row.statementNo].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  return <><div className="page-heading"><h1>账期结算确认</h1><Space><Button onClick={data.reload}>刷新</Button>{canGenerate && <Button disabled={saving} onClick={async () => { setSaving(true); try { const result = await request<{ createdCount: number }>('/periodic-statements/generate', { method: 'POST' }); message.success(`已生成${result.createdCount}张结算单`); data.reload(); } catch (failure) { setError((failure as Error).message); } finally { setSaving(false); } }}>生成到期结算单</Button>}</Space></div>
    {(data.error || error) && <Alert type="error" title={error || data.error} />}
    <Space className="filter-bar"><Select value={filter} onChange={setFilter} style={{ width: 150 }} options={[{ value: 'todo', label: '待我确认' }, { value: 'all', label: '全部' }, { value:'PAID',label:'已结清' }, { value: 'APPROVED', label: '旧单确认完成' }, { value: 'RETURNED', label: '已退回' }]} /><Input.Search placeholder="门店、供应商或结算单号" value={search} onChange={event => setSearch(event.target.value)} allowClear /></Space>
    <Table<Row> rowKey="id" loading={data.loading} dataSource={rows} scroll={{ x: 1100 }} columns={[{ title: '结算单号', dataIndex: 'statementNo', width: 290 }, { title: '门店', dataIndex: 'storeName' }, { title: '供应商', dataIndex: 'supplierName' }, { title: '账期开始', dataIndex: 'periodStart', width: 120 }, { title: '批次', dataIndex: 'batch', width: 75 }, { title: '结算金额', render: (_, row) => `¥${money(row.totalAmount)}`, width: 130 }, { title: '确认状态', render: (_, row) => <Tag color={row.stage === 'APPROVED' || row.stage === 'PAID' ? 'green' : 'gold'}>{row.stageLabel}</Tag>, width: 180 }, { title: '操作', render: (_, row) => <Button type="link" onClick={() => open(row)}>查看确认单</Button>, width: 120 }]} />
    <Modal title="账期结算确认" open={!!selected} width={920} footer={null} maskClosable={false} onCancel={() => { if (!saving && !uploading) { sequence.current++; setSelected(undefined); setError(''); } }}>
      {error && <Alert type="error" title={error} />}{loading ? <p>正在读取结算单</p> : selected && <>
        <Descriptions column={2} items={[{ key: 'no', label: '结算单号', children: selected.statementNo }, { key: 'stage', label: '当前环节', children: selected.stageLabel }, { key: 'store', label: '门店', children: selected.storeName }, { key: 'supplier', label: '供应商', children: selected.supplierName }, { key: 'amount', label: '结算金额', children: `¥${money(selected.totalAmount)}` }, { key: 'paid', label: '已付 / 待确认付款', children: `¥${money(selected.confirmedPaidAmount)} / ¥${money(selected.pendingPaymentAmount)}` }]} />
        {selected.storeSettlementAmount!=null&&<p>门店销售结算金额 ¥{money(selected.storeSettlementAmount)} · 供应商供货结算金额 ¥{money(selected.totalAmount)}</p>}
        <Alert type="info" title="账单确认与付款分别跟踪；冻结金额的修正通过差额补充单处理。" />
        {!!selected.missingStages?.length && canGenerate && <Alert type="warning" title={`尚缺对应人员：${selected.missingStages.join('、')}`} />}
        {selected.content?.lines.map(line => <section className="price-band" key={line.supplierOrderId}><h3>{line.supplierOrderNo} · ¥{money(line.totalAmount)}</h3><Table<Product> size="small" rowKey="id" pagination={false} dataSource={line.items} columns={[{ title: '商品', dataIndex: 'productName' }, { title: '实收', render: (_, item) => `${Number(item.quantity)} ${item.unitName}` }, { title: selected.priceLabel || '销售价格', render: (_, item) => `¥${money(item.unitPrice)}` }, { title: '金额', render: (_, item) => item.amount == null ? '—' : `¥${money(item.amount)}` }]} /><OrderEvidence groups={line.evidence}/></section>)}
        {!!selected.content?.adjustments.length && <p>差额调整合计 ¥{money(selected.adjustmentAmount)}</p>}
        <Timeline items={selected.confirmations?.map(item => ({ children: <><strong>{item.actorName} · {item.action === 'RETURN' || item.action === 'WITHDRAW' ? (selected.workflowVersion===2?'退回上一步':'退回采购') : item.action === 'RESUBMIT' ? '重新提交' : '已确认'}</strong><p>{item.stepLabel} · {new Date(item.createdAt).toLocaleString('zh-CN')}</p><p>{item.note}</p><PrivateEvidence files={item.evidenceFiles} /></> }))} />
        {pending ? <Alert type="warning" title="提交结果待核对，请使用原提交重试。" action={<Button loading={saving} onClick={() => submit('CONFIRM')}>核对原提交</Button>} /> : (selected.canConfirm || selected.canWithdraw) && <><Input.TextArea maxLength={500} showCount value={note} disabled={saving || uploading} onChange={event => setNote(event.target.value)} placeholder="填写确认或退回意见（必填）" />{selected.workflowVersion===2&&selected.stage==='PAYMENT_READY'&&<><Alert type="warning" title="仅在出纳实际付款后登记。必须上传付款凭证，登记后结清，不能普通退回。"/><Input aria-label="实际付款日期" type="date" value={businessDate} onChange={event=>setBusinessDate(event.target.value)}/></>}<AccountEvidenceUpload purpose={selected.workflowVersion===2&&selected.stage==='PAYMENT_READY'?'PAYMENT':'STATEMENT_CONFIRMATION'} files={files} onChange={setFiles} uploading={uploading} onUploading={setUploading} disabled={saving} onError={setError} /><Space>{(selected.canReturn || selected.workflowVersion!==2&&selected.canConfirm && !['PURCHASE', 'RETURNED'].includes(selected.stage)) && <Button disabled={saving || uploading} onClick={() => submit('RETURN')}>{selected.workflowVersion===2?'退回上一步':'退回采购'}</Button>}{selected.canWithdraw && !selected.canConfirm && <Button disabled={saving || uploading} onClick={() => submit('WITHDRAW')}>撤回确认</Button>}{selected.canConfirm && <Button type="primary" disabled={saving || uploading} loading={saving} onClick={() => submit('CONFIRM')}>{selected.actionLabel || (selected.stage === 'DIRECTOR' ? '最终确认账单' : selected.stage === 'RETURNED' ? '重新提交' : '确认并流转')}</Button>}</Space></>}
      </>}
    </Modal>
  </>;
}
