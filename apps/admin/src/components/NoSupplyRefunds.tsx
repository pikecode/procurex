import {useState} from 'react';
import {Alert,Button,Modal,Table} from 'antd';
import {hasRole,request,type User} from '../lib/api';
import {useRows} from '../lib/useRows';
import {useWorkflowCommand} from '../lib/useWorkflowCommand';
type Refund={id:string;version:number;amount:string;status:string;direction:string;storeId:string;supplierOrderNo:string;storeName:string;supplierName:string;reason:string};
export function NoSupplyRefunds({user}:{user:User}){
 const list=useRows<Refund>('/no-supply-refunds');const command=useWorkflowCommand(user.id);const [error,setError]=useState('');
 const confirmable=(row:Refund)=>row.direction==='SUPPLIER_TO_COMPANY'?hasRole(user,'ADMIN','HQ_FINANCE')&&(!user.scope||['ADMIN','COMPANY'].includes(user.scope.type||'')):hasRole(user,'STORE','STORE_FINANCE')&&user.scope?.storeId===row.storeId;
 async function confirm(row:Refund){try{const fresh=await request<Refund[]>('/no-supply-refunds');const current=fresh.find(item=>item.id===row.id);if(!current||current.version!==row.version||!confirmable(current))throw new Error('退款状态已变化，请刷新核对');if(await command.submit({path:`/difference-disposals/${row.id}/confirm`,method:'POST',label:'确认整单缺货退款到账',body:{expectedVersion:current.version}}))list.reload();}catch(e){setError((e as Error).message);}}
 if(!list.rows.length&&!list.error&&!error&&!command.error&&!command.pending)return null;
 return <section className="price-band"><h2>整单缺货 · 退款待办</h2>{(list.error||error||command.error)&&<Alert type="error" title={list.error||error||command.error}/>}{command.pending&&<Alert type="warning" title="退款确认结果待核对" action={<Button loading={command.busy} onClick={async()=>{if(command.pending?.path.startsWith('/difference-disposals/')){await command.recover();list.reload();}}}>核对提交结果</Button>}/>}
 <Table size="small" rowKey="id" loading={list.loading} pagination={{pageSize:10}} scroll={{x:700}} dataSource={list.rows} columns={[{title:'订单',dataIndex:'supplierOrderNo'},{title:'门店',dataIndex:'storeName'},{title:'供应商',dataIndex:'supplierName'},{title:'待退款',dataIndex:'amount'},{title:'退回路径',render:(_,row)=>row.direction==='SUPPLIER_TO_COMPANY'?'供应商 → 公司':row.direction==='SUPPLIER_TO_STORE'?'供应商 → 门店':'公司 → 门店'},{title:'原因',dataIndex:'reason'},{title:'操作',render:(_,row)=>confirmable(row)?<Button disabled={command.blocked} onClick={()=>Modal.confirm({title:'退款已实际到账？',content:`请核对实际到账 ¥${row.amount}，确认后记录为已退款。`,okText:'已到账，确认',cancelText:'尚未到账',onOk:()=>confirm(row)})}>确认收到退款</Button>:'待收款方核实到账'}]}/></section>;
}
