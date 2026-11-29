import { useEffect, useState } from 'react';
import { Alert, Button, Input, InputNumber, Space, Tag } from 'antd';
import { request, type User } from '../lib/api';
import { AccountEvidenceUpload } from './AccountEvidenceUpload';
import { PrivateEvidence, type EvidenceFile } from './PrivateEvidence';
type View = { remark?:string|null; applicable: boolean; version: number; confirmedAt: string | null; goodsAmount: string; freight: string | null; amount: string | null; claimedBy: string | null; claimantName: string | null; registeredAt: string | null; receiptConfirmed: boolean; finalPayable: string | null; balance: { remainingPayable: string; overpaid: string } | null; evidenceFiles: EvidenceFile[] };
export function OrderPrepayment({ orderId, user, onChange }: { orderId: string; user: User; onChange: () => void }) {
 const [view,setView]=useState<View>();const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [uploading,setUploading]=useState(false);const [freight,setFreight]=useState('');const [reason,setReason]=useState('');const [files,setFiles]=useState<EvidenceFile[]>([]);const [date,setDate]=useState(new Date().toLocaleDateString('en-CA'));
 const permitted=user.roles.some(r=>['ADMIN','PURCHASER','PURCHASE_FOLLOWER','HQ_FINANCE','REGION_FINANCE','SUPPLIER'].includes(r));
 const reload=()=>request<View>(`/supplier-order-prepayments/${orderId}`).then(setView).catch(e=>setError(e.message));
 useEffect(()=>{setView(undefined);setFiles([]);setError('');if(permitted)void reload();},[orderId,permitted]);
 const run=async(action:string,extra:object={})=>{if(busy||!view)return;setBusy(true);setError('');try{await request(`/supplier-order-prepayments/${orderId}/${action}`,{method:'POST',body:{expectedVersion:view.version,...extra}});await reload();onChange();}catch(e){setError((e as Error).message);await reload();}finally{setBusy(false);}};
 if(!permitted)return null;if(error&&!view)return <Alert type="error" message={error}/>;if(!view?.applicable)return null;
 const payer=user.roles.some(r=>['ADMIN','PURCHASER','PURCHASE_FOLLOWER'].includes(r));const manager=user.roles.some(r=>['ADMIN','PURCHASER'].includes(r));const mine=view.claimedBy===user.id;
 return <section className="price-band"><h2>现结付款 <Tag>{view.registeredAt?view.finalPayable?'已完成 / 预付款核对':'已登记付款，可发货':view.confirmedAt?'待采购付款':'待供应商确认'}</Tag></h2>{error&&<Alert type="error" message={error}/>}
 <p>商品供货金额 ¥{view.goodsAmount}　确认运费 ¥{view.freight??'待确认'}　付款合计 ¥{view.amount??'待确认'}</p>
 {!view.confirmedAt&&user.roles.some(r=>['ADMIN','SUPPLIER'].includes(r))&&<Space><InputNumber aria-label="确认运费" stringMode min="0" precision={2} value={freight} onChange={v=>setFreight(String(v??''))}/><Button loading={busy} disabled={!freight} onClick={()=>void run('confirm',{freight})}>确认订单及运费</Button></Space>}
 {view.confirmedAt&&!view.registeredAt&&payer&&<><p>付款处理人：{view.claimantName??'尚未认领'}。请先认领，再线下转账，登记后才允许发货。</p>{!view.claimedBy&&<Button loading={busy} onClick={()=>void run('claim')}>采购付款</Button>}{view.claimedBy&&<><Input placeholder="释放或接管原因，请先核实是否已经转账" value={reason} onChange={e=>setReason(e.target.value)} maxLength={500}/>{mine?<Button disabled={!reason.trim()||busy} onClick={()=>void run('release',{reason})}>确认未转账，释放认领</Button>:manager&&<Button disabled={!reason.trim()||busy} onClick={()=>void run('takeover',{reason})}>核实后接管付款</Button>}</>}
 {mine&&<><Input aria-label="付款说明" placeholder="付款说明（必填）" maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/><Input aria-label="付款日期" type="date" value={date} onChange={e=>setDate(e.target.value)}/><AccountEvidenceUpload purpose="PURCHASE_PREPAYMENT" files={files} onChange={setFiles} uploading={uploading} onUploading={setUploading} disabled={busy} onError={setError}/><Button type="primary" loading={busy} disabled={uploading||!files.length||!date||!reason.trim()} onClick={()=>void run('register',{evidenceFileIds:files.map(f=>f.id),businessDate:date,remark:reason})}>已线下付款，登记并放行发货</Button></>}
 </>}
 {view.registeredAt&&<><Alert type="success" message={`采购已登记付款；供应商${view.receiptConfirmed?'已确认收款':'尚未确认收款'}。登记凭证不等于银行到账。`}/>{view.remark&&<p style={{whiteSpace:'pre-wrap'}}>付款说明：{view.remark}</p>}<PrivateEvidence files={view.evidenceFiles}/></>}
 {view.balance&&<Alert type={Number(view.balance.overpaid)>0?'warning':'info'} message={`最终应付 ¥${view.finalPayable}；待补付 ¥${view.balance.remainingPayable}；超付待处理 ¥${view.balance.overpaid}`}/>}</section>;
}
