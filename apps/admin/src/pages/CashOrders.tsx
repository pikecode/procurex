import { useEffect, useState } from 'react';
import { Alert, App, Button, Modal, Space, Spin } from 'antd';
import { Link } from 'react-router-dom';
import { getSession, request } from '../lib/api';
import { useRows } from '../lib/useRows';
import { ListPage } from '../components/ListPage';
import { OrderEvidence, type ProofGroup } from '../components/OrderEvidence';
import { type EvidenceFile } from '../components/PrivateEvidence';
import { saveDocument } from '../lib/ledgerExport';
import { workflowName, workflowTime } from '../lib/workflowTypes';
import css from '../components/StatementDocument.css?inline';
import '../components/StatementDocument.css';

type CashOrder = { id:string; supplierOrderNo:string; storeId:string; storeName:string; supplierId:string; supplierName:string; status:string; createdAt:string; totalAmount:string; receiptReviewState?:string };
type Voucher = { id:string; no:string; createdAt:string; completedAt:string; storeName:string; supplierName:string; priceLabel:string;
  goodsAmount:string;freightAmount:string;totalAmount:string;paidAmount:string;pendingPaymentAmount:string;remainingAmount:string;overpaidAmount:string;paymentStatus:string;
  items:{id:string;productName:string;unitName:string;quantity:string;unitPrice:string;amount:string}[];evidence:ProofGroup[];
  payments:{id:string;no:string;status:string;businessDate:string;amount:string;files:EvidenceFile[]}[] };
const paymentLabels:Record<string,string> = {PAID:'已付款',PARTIAL:'部分付款',UNPAID:'未付款',OVERPAID:'原付款超额'};

function VoucherDocument({doc,exporting=false}:{doc:Voucher;exporting?:boolean}) {
  const groups = [...doc.evidence,...doc.payments.map(payment=>({id:payment.id,label:`付款凭证 · ${payment.no} · ${payment.status==='CONFIRMED'?'已确认':'待确认'} · ${workflowTime(payment.businessDate)} · 本订单关联 ¥${payment.amount}`,note:null,files:payment.files}))];
  return <article className="statement-document">
    <h2>现结订单报销凭证</h2><p>订单号：{doc.no}</p><p>下单日期：{workflowTime(doc.createdAt)} · 完成日期：{workflowTime(doc.completedAt)}</p>
    <p>门店：{doc.storeName} · 供应商：{doc.supplierName}</p><p>金额口径：{doc.priceLabel} · 数量口径：最终结算数量</p>
    <p>付款状态（原付款记录）：{paymentLabels[doc.paymentStatus]} · 已确认付款 ¥{doc.paidAmount} · 待确认付款 ¥{doc.pendingPaymentAmount}</p>
    <p>原付款未覆盖金额（含待确认付款）¥{doc.remainingAmount} · 原付款超额 ¥{doc.overpaidAmount}</p>
    <p>本凭证用于核对，不新增付款。退款、抵扣请在结算差异中核对，避免重复请款。</p>
    <table><thead><tr><th>商品</th><th>单位</th><th>最终结算数量</th><th>单价</th><th>金额</th></tr></thead><tbody>{doc.items.map(item=><tr key={item.id}><td>{item.productName}</td><td>{item.unitName}</td><td>{item.quantity}</td><td>{item.unitPrice}</td><td>{item.amount}</td></tr>)}</tbody></table>
    <p>货款 ¥{doc.goodsAmount} · 运费 ¥{doc.freightAmount} · 合计 ¥{doc.totalAmount}</p>
    {exporting ? groups.map(group=><section key={group.id}><h3 className="statement-step-label">{group.label}</h3><p style={{whiteSpace:'pre-wrap'}}>{group.note}</p>{group.files.map(file=><div key={file.id} data-proof-id={file.id}>附件：{file.filename}{!file.mimeType.startsWith('image/') && '（随凭证单独下载原文件）'}</div>)}</section>) : <OrderEvidence groups={groups}/>}
  </article>;
}

export default function CashOrders() {
  const orders = useRows<CashOrder>('/cash-orders');
  const [selected,setSelected] = useState<string>();
  const [doc,setDoc] = useState<Voucher>();
  const [error,setError] = useState('');
  const [loading,setLoading] = useState(false), [busy,setBusy] = useState(false);
  const {message} = App.useApp();
  useEffect(()=>{
    if(!selected){setDoc(undefined);return;}
    const controller=new AbortController();setLoading(true);setError('');setDoc(undefined);
    request<Voucher>(`/cash-orders/${selected}/reimbursement`,{signal:controller.signal}).then(value=>{if(!controller.signal.aborted)setDoc(value);})
      .catch(failure=>{if(!controller.signal.aborted)setError(failure.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[selected]);
  async function exportVoucher(format:'pdf'|'png') {
    if(!doc||busy)return;setBusy(true);
    const token=getSession()?.accessToken;
    try {
      if(!token)throw new Error('请重新登录');
      const {renderToStaticMarkup}=await import('react-dom/server');
      const html=document.implementation.createHTMLDocument('现结订单报销凭证');
      const style=html.createElement('style');style.textContent=css;html.head.append(style);
      html.body.innerHTML=renderToStaticMarkup(<VoucherDocument doc={doc} exporting/>);
      const files=[...new Map([...doc.evidence.flatMap(group=>group.files),...doc.payments.flatMap(payment=>payment.files)].map(file=>[file.id,file])).values()];
      const attachments:{file:EvidenceFile;blob:Blob}[]=[];
      for(const file of files){
        const response=await fetch(`/api/v1/files/${encodeURIComponent(file.id)}/download`,{headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(15000)});
        if(!response.ok)throw new Error(`凭证“${file.filename}”读取失败，请重试`);
        const blob=await response.blob();
        if(file.mimeType.startsWith('image/')){
          if(!['image/jpeg','image/png'].includes(blob.type))throw new Error('凭证图片类型不符');
          const src=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;reader.readAsDataURL(blob);});
          for(const placeholder of html.querySelectorAll(`[data-proof-id="${CSS.escape(file.id)}"]`)){const image=html.createElement('img');image.src=src;image.alt=file.filename;placeholder.replaceWith(image);}
        }else attachments.push({file,blob});
      }
      if(token!==getSession()?.accessToken)throw new Error('登录身份已变化，请重新打开单据');
      await saveDocument('<!doctype html>'+html.documentElement.outerHTML,doc.no+'-现结报销凭证',format);
      for(const {file,blob} of attachments){
        if(token!==getSession()?.accessToken)throw new Error('登录身份已变化，请重新打开单据');
        const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=doc.no+'-'+file.filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      }
      message.success(attachments.length?'凭证已导出，非图片附件已单独下载':'凭证已导出');
    }catch(failure){message.error((failure as Error).message);}finally{setBusy(false);}
  }
  const choices=(key:'store'|'supplier')=>[...new Map(orders.rows.map(row=>[row[`${key}Id`],{value:row[`${key}Id`],label:row[`${key}Name`]}])).values()];
  return <>
    <ListPage title="现结订单" rows={orders.rows.map(row=>({...row,name:row.supplierOrderNo}))} loading={orders.loading} error={orders.error} reload={orders.reload}
      searchPlaceholder="订单号、门店或供应商" dateFilter={{key:'createdAt',label:'下单日期'}} filters={[
        {key:'storeId',label:'门店',options:choices('store')},{key:'supplierId',label:'供应商',options:choices('supplier')},
        {key:'status',label:'订单状态',options:[...new Set(orders.rows.map(row=>row.status))].map(value=>({value,label:workflowName(value)}))},
      ]} columns={[
        {title:'订单号',dataIndex:'supplierOrderNo',width:220},{title:'门店',dataIndex:'storeName'},{title:'供应商',dataIndex:'supplierName'},
        {title:'状态',dataIndex:'status',render:workflowName},{title:'下单日期',dataIndex:'createdAt',render:workflowTime,width:180},
        {title:'应结金额',dataIndex:'totalAmount',width:140},{title:'操作',width:240,render:(_,row)=><Space><Link to={'/supplier-orders?order='+row.id}>订单详情</Link><Button disabled={row.status!=='COMPLETED'||['PENDING','RETURNED','REQUIRED'].includes(row.receiptReviewState||'')} onClick={()=>setSelected(row.id)}>报销凭证</Button></Space>},
      ]}/>
    <Modal open={!!selected} title="现结订单报销凭证" width={920} footer={null} maskClosable={!busy} onCancel={()=>{if(!busy)setSelected(undefined);}}>
      {loading?<Spin/>:error?<Alert type="error" title={error}/>:doc&&<>
        <Space wrap><Button disabled={busy} onClick={()=>void exportVoucher('pdf')}>导出报销凭证PDF</Button><Button disabled={busy} onClick={()=>void exportVoucher('png')}>导出报销凭证图片</Button>{busy&&<span role="status">正在准备凭证及附件…</span>}</Space>
        <VoucherDocument doc={doc}/>
      </>}
    </Modal>
  </>;
}
