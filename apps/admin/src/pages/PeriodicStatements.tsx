import type { Inbox } from '../components/BillingInbox';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { StatementCopies } from '../components/StatementCopies';
import { statementTitle, type StatementView, type StatementAmounts } from '../components/StatementDocument';
import { useEffect, useRef, useState } from 'react';
import { Alert, App, Button, DatePicker, Descriptions, Input, Modal, Select, Space, Table, Tag, Timeline } from 'antd';
import { ApiError, request, type User } from '../lib/api';
import { useRows } from '../lib/useRows';
import { AccountEvidenceUpload } from '../components/AccountEvidenceUpload';
import { PrivateEvidence, type EvidenceFile } from '../components/PrivateEvidence';

type Row = { cycle?:string; supplierReviewAmount?:string; workflowVersion?:number;canReturn?:boolean;actionLabel?:string;priceLabel?:string;storeSettlementAmount?:string;paymentRecordId?:string; id: string; storeId:string; supplierId:string; statementNo: string; storeName: string; supplierName: string; periodStart: string; periodEndExclusive: string; totalAmount: string; goodsAmount: string; freightAmount: string; adjustmentAmount: string; stage: string; stageLabel: string; version: number; batch: number; canConfirm: boolean; canWithdraw: boolean; confirmedPaidAmount?: string; pendingPaymentAmount?: string; missingStages?: string[]; content?: StatementView; storeDocument?: StatementView & StatementAmounts; confirmations?: Array<{ id: string; actorName: string; stepLabel: string; action: string; fromStage: string; toStage: string; note: string; createdAt: string; evidenceFiles: EvidenceFile[] }> };
const money = (value?: string) => Number(value || 0).toFixed(2);
export default function PeriodicStatements({ user, inbox }: { user: User; inbox: Inbox }) {
  const [params] = useSearchParams();
  const location = useLocation();
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [store, setStore] = useState<string>();
  const [supplier, setSupplier] = useState<string>();
  const dialogTop = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState<Parameters<NonNullable<React.ComponentProps<typeof DatePicker.RangePicker>['onChange']>>[0]>(null);
  const data = useRows<Row>('/periodic-statements');
  const todo = new Set(inbox.data?.confirmations.map(row=>row.id) ?? data.rows.filter(row=>row.canConfirm).map(row=>row.id));
  const followUps = inbox.data?.followUps ?? [];
  const version = JSON.stringify(inbox.data?.confirmations);
  const previous = useRef(version);
  useEffect(() => {
    if (previous.current !== version) data.reload();
    previous.current = version;
  }, [version,data.reload]);
  function reload() { data.reload(); inbox.refresh(); }
  function shortcut(next:string) { setFilter(next); setSearch(''); setRange(null); setStore(undefined); setSupplier(undefined); }
  useEffect(() => {
    const mode = params.get('filter');
    shortcut(mode === 'todo' || mode === 'follow' ? mode : 'all');
  }, [location.key]);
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
    try { await request('/periodic-statements/' + command.id + '/decide', { method: 'POST', headers: { 'idempotency-key': command.key }, body: command.body }); setPending(undefined); reload(); message.success('账单确认已提交'); setSaving(false); await open(selected); }
    catch (failure) { if (failure instanceof ApiError && [400, 404, 409, 422].includes(failure.status)) setPending(undefined); setError((failure as Error).message); }
    finally { flight.current = false; setSaving(false); }
  }
  useEffect(()=>{const id=params.get('id');if(id&&!pending)void open({id}as Row);},[params.get('id')]);
  useEffect(() => { if (pending && !selected) void open({ id: pending.id } as Row); }, [pending?.id]);
  const from = range?.[0]?.format('YYYY-MM');
  const to = range?.[1]?.format('YYYY-MM');
  const matches = (start:string, end:string, fields:string[], inclusiveEnd=false) =>
    (!from || end > from+'-01' || (inclusiveEnd && end===from+'-01')) && (!to || start.slice(0,7) <= to) &&
    fields.join(' ').toLowerCase().includes(search.trim().toLowerCase());
  const names = [...data.rows, ...followUps];
  const options = (kind: 'store' | 'supplier') => [...new Map(names.filter(row=>row[`${kind}Id`]).map(row=>[row[`${kind}Id`],{value:row[`${kind}Id`],label:row[`${kind}Name`]}])).values()].sort((a,b)=>a.label.localeCompare(b.label,'zh-CN'));
  const stageOptions = [
    ['SETTLEMENT_PENDING','待采购发起'],['MANAGER_REVIEW','待采购经理审核'],['SUPPLIER_CONFIRM','待供应商确认'],
    ['PAYMENT_REQUEST','待采购请款'],['FINANCE_REVIEW','待财务确认'],['PAYMENT_READY','待登记出纳付款'],['PAID','已结清'],
    ['PURCHASE','旧单待采购确认'],['CHEF','旧单待厨政确认'],['COMPANY_FINANCE','旧单待公司财务'],
    ['STORE_FINANCE','旧单待门店财务'],['DIRECTOR','旧单待总经理'],['APPROVED','旧单确认完成'],['RETURNED','旧单已退回'],
  ].map(([value,label])=>({value,label}));
  const partyMatches = (row: {storeId:string;supplierId:string}) => (!store || row.storeId===store) && (!supplier || row.supplierId===supplier);
  const rows = data.rows.filter(row => (filter === 'todo' ? todo.has(row.id) : filter === 'all' || row.stage === filter)
    && partyMatches(row) && matches(row.periodStart,row.periodEndExclusive,[row.storeName,row.supplierName,row.statementNo]));
  const followRows = followUps.filter(group => partyMatches(group) && matches(group.periodStart,group.periodEnd,
    [group.storeName,group.supplierName,...group.orders.map(order=>order.no)],true));
  return <><div className="page-heading"><h1>账期结算确认</h1><Space><Button onClick={reload}>刷新</Button>{canGenerate && <Button disabled={saving} onClick={async () => { setSaving(true); try { const result = await request<{ createdCount: number }>('/periodic-statements/generate', { method: 'POST' }); message.success(`已生成${result.createdCount}张结算单`); reload(); } catch (failure) { setError((failure as Error).message); } finally { setSaving(false); } }}>生成到期结算单</Button>}</Space></div>
    {(data.error || error) && <Alert type="error" title={error || data.error} />}
    {inbox.failed && <Alert type="warning" title="待办更新失败，请刷新重试" />}
    <Space className="filter-bar" wrap>
      <Button type={filter==='todo'?'primary':'default'} onClick={()=>shortcut('todo')}>待我确认（{todo.size}）</Button>
      {(followUps.length>0 || filter==='follow') && <Button type={filter==='follow'?'primary':'default'} onClick={()=>shortcut('follow')}>待跟进收货（{followUps.length}）</Button>}
      <Select aria-label="账单状态与当前环节" value={filter} onChange={setFilter} style={{width:130}} options={[
        {value:'all',label:'全部'},{value:'todo',label:'待我确认'},...(followUps.length || filter==='follow'?[{value:'follow',label:'待跟进收货'}]:[]),
        ...stageOptions]} />
      <Select aria-label="筛选门店" placeholder="全部门店" allowClear showSearch value={store} onChange={setStore} options={options('store')} style={{width:180}}/>
      <Select aria-label="筛选供应商" placeholder="全部供应商" allowClear showSearch value={supplier} onChange={setSupplier} options={options('supplier')} style={{width:180}}/>
      <DatePicker.RangePicker picker="month" placeholder={['起始月份','结束月份']} value={range} onChange={setRange} style={{width:245}}/>
      <Input.Search placeholder={filter==='follow'?'门店、供应商或订单号':'门店、供应商或结算单号'} value={search} onChange={event=>setSearch(event.target.value)} allowClear />
      <Button type="link" onClick={()=>shortcut('all')}>重置</Button>
    </Space>
    {filter === 'follow' ? <>
      <Alert type="info" title="以下账期仍有在途订单，全部收货完成后系统自动出单。当前不能请款。" />
      <Table rowKey="key" dataSource={followRows} scroll={{x:800}} columns={[
        {title:'账期',render:(_,group)=>group.periodStart+' 至 '+group.periodEnd},
        {title:'门店',dataIndex:'storeName'}, {title:'供应商',dataIndex:'supplierName'},
        {title:'未完成订单 · 首次发货',render:(_,group)=>group.orders.map(order=><div key={order.id}>
          <Link to={'/supplier-orders?order='+order.id}>{order.no}</Link> · {new Date(order.firstShippedAt).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'})}
        </div>)},
      ]}/>
    </> :
    <Table<Row> key={JSON.stringify([filter,search,store,supplier,from,to])} rowKey="id" loading={data.loading} dataSource={rows} scroll={{ x: 1100 }} columns={[{ title: '结算单号', dataIndex: 'statementNo', width: 290 }, { title: '门店', dataIndex: 'storeName' }, { title: '供应商', dataIndex: 'supplierName' }, { title: '账期开始', dataIndex: 'periodStart', width: 120 }, { title: '批次', dataIndex: 'batch', width: 75 }, { title: '结算金额', render: (_, row) => `¥${money(row.totalAmount)}`, width: 130 }, { title: '确认状态', render: (_, row) => <Tag color={row.stage === 'APPROVED' || row.stage === 'PAID' ? 'green' : 'gold'}>{row.stageLabel}</Tag>, width: 180 }, { title: '操作', render: (_, row) => <Button type="link" onClick={() => open(row)}>查看确认单</Button>, width: 120 }]} />
    }
    <Modal classNames={{wrapper:"statement-scroll-container",body:"statement-dialog-body"}} title={<div className="statement-dialog-title">{selected?.periodStart ? statementTitle(selected) : '账期结算确认'}</div>} open={!!selected} width={920} footer={null} maskClosable={false} onCancel={() => { if (!saving && !uploading) { sequence.current++; setSelected(undefined); setError(''); } }}>
      <div ref={dialogTop} tabIndex={-1} aria-label="账单顶部" />
      <div className="statement-back-top"><Button onBlur={event=>{if(!event.relatedTarget)dialogTop.current?.focus({preventScroll:true});}} onClick={()=>{const top=dialogTop.current;const scroller=top?.closest<HTMLElement>('.statement-scroll-container');top?.focus({preventScroll:true});scroller?.scrollTo({top:0,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}}>返回顶部</Button></div>
      {error && <Alert type="error" title={error} />}{loading ? <p>正在读取结算单</p> : selected && <>
        <Descriptions column={{xs:1,sm:2}} items={[{ key: 'no', label: '结算单号', children: selected.statementNo }, { key: 'stage', label: '当前环节', children: selected.stageLabel }, { key: 'store', label: '门店', children: selected.storeName }, { key: 'supplier', label: '供应商', children: selected.supplierName }, { key: 'amount', label: '结算金额', children: `¥${money(selected.totalAmount)}` }, { key: 'paid', label: '已付 / 待确认付款', children: `¥${money(selected.confirmedPaidAmount)} / ¥${money(selected.pendingPaymentAmount)}` }]} />
        {selected.supplierReviewAmount!=null && <p>财务审核 · 供应商应付金额 ¥{money(selected.supplierReviewAmount)}</p>}
        {selected.storeSettlementAmount!=null&&<p>门店销售结算金额 ¥{money(selected.storeSettlementAmount)} · 供应商供货结算金额 ¥{money(selected.totalAmount)}</p>}
        <Alert type="info" title="账单确认与付款分别跟踪；冻结金额的修正通过差额补充单处理。" />
        {!!selected.missingStages?.length && canGenerate && <Alert type="warning" title={`尚缺对应人员：${selected.missingStages.join('、')}`} />}
        {selected.content && <StatementCopies key={selected.id} statement={selected} view={selected.content}
          storeDocument={user.scope?.type==='COMPANY' && user.roles.some(role=>['PURCHASER','HQ_FINANCE'].includes(role)) ? selected.storeDocument : undefined} />}
        <Timeline items={selected.confirmations?.map(item => ({ children: <><strong>{item.actorName} · {item.action === 'RETURN' || item.action === 'WITHDRAW' ? (selected.workflowVersion===2?'退回上一步':'退回采购') : item.action === 'RESUBMIT' ? '重新提交' : '已确认'}</strong><p>{item.stepLabel} · {new Date(item.createdAt).toLocaleString('zh-CN')}</p><p>{item.note}</p><PrivateEvidence files={item.evidenceFiles} /></> }))} />
        {pending ? <Alert type="warning" title="提交结果待核对，请使用原提交重试。" action={<Button loading={saving} onClick={() => submit('CONFIRM')}>核对原提交</Button>} /> : (selected.canConfirm || selected.canWithdraw) && <><Input.TextArea maxLength={500} showCount value={note} disabled={saving || uploading} onChange={event => setNote(event.target.value)} placeholder="填写确认或退回意见（必填）" />{selected.workflowVersion===2&&selected.stage==='PAYMENT_READY'&&<><Alert type="warning" title="仅在出纳实际付款后登记。必须上传付款凭证，登记后结清，不能普通退回。"/><Input aria-label="实际付款日期" type="date" value={businessDate} onChange={event=>setBusinessDate(event.target.value)}/></>}<AccountEvidenceUpload purpose={selected.workflowVersion===2&&selected.stage==='PAYMENT_READY'?'PAYMENT':'STATEMENT_CONFIRMATION'} files={files} onChange={setFiles} uploading={uploading} onUploading={setUploading} disabled={saving} onError={setError} /><Space>{(selected.canReturn || selected.workflowVersion!==2&&selected.canConfirm && !['PURCHASE', 'RETURNED'].includes(selected.stage)) && <Button disabled={saving || uploading} onClick={() => submit('RETURN')}>{selected.workflowVersion===2?'退回上一步':'退回采购'}</Button>}{selected.canWithdraw && !selected.canConfirm && <Button disabled={saving || uploading} onClick={() => submit('WITHDRAW')}>撤回确认</Button>}{selected.canConfirm && <Button type="primary" disabled={saving || uploading} loading={saving} onClick={() => submit('CONFIRM')}>{selected.actionLabel || (selected.stage === 'DIRECTOR' ? '最终确认账单' : selected.stage === 'RETURNED' ? '重新提交' : '确认并流转')}</Button>}</Space></>}
      </>}
    </Modal>
  </>;
}
