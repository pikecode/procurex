import { PrivateEvidence } from './PrivateEvidence';
import type { ShipmentSummary } from '../lib/workflowTypes';
export type ProofGroup={id:string;label:string;note:string|null;files:import('./PrivateEvidence').EvidenceFile[]} ;
export function OrderEvidenceSummary({groups}:{groups?:ProofGroup[]}) {
 if(!groups?.length)return null;
 const count=groups.reduce((total,row)=>total+row.files.length,0);
 return <div style={{maxWidth:300,overflowWrap:'anywhere'}}><span>{groups.map(row=>row.note).filter(Boolean).join('；').slice(0,80)}</span>{count>0&&<small style={{display:'block',color:'#526960'}}>凭证 {count} 个 · 进入详情查看</small>}</div>;
}
export function OrderEvidence({shipments,groups}:{shipments?:ShipmentSummary[];groups?:ProofGroup[]}) {
 if(groups?.length)return <section className="price-band"><h2>订单备注与图片凭证</h2>{groups.map(group=><div key={group.id} style={{padding:"12px 0",borderTop:"1px dashed #b8cbbf"}}><strong>{group.label}</strong><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{group.note}</p><PrivateEvidence files={group.files}/></div>)}</section>;
 const rows=(shipments??[]).filter(row=>row.note||row.evidenceFiles?.length||row.receiptNote||row.receiptEvidenceFiles?.length||row.receiptExceptionReplies?.length);
 if(!rows.length)return null;
 return <section className="price-band"><h2>订单备注与图片凭证</h2>{rows.map(row=><section key={row.id} style={{padding:'12px 0',borderBottom:'1px solid #eee'}}><h3>{row.shipmentNo} · {row.kind==='REPLENISHMENT'?'补发':'发货'}</h3>{(row.note||row.evidenceFiles?.length)?<><strong>发货资料</strong>{row.note&&<p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{row.note}</p>}<PrivateEvidence files={row.evidenceFiles??[]}/></>:null}{(row.receiptNote||row.receiptEvidenceFiles?.length)?<><strong>收货资料</strong>{row.receiptNote&&<p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{row.receiptNote}</p>}<PrivateEvidence files={row.receiptEvidenceFiles??[]}/></>:null}{row.receiptExceptionReplies?.map(reply=><div key={reply.id}><strong>异常处理 · {reply.actorName} · {new Date(reply.createdAt).toLocaleString()}</strong><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{reply.note}</p><PrivateEvidence files={reply.evidenceFiles}/></div>)}</section>)}</section>;
}
