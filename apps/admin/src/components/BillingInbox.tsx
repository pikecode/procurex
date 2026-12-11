import { useEffect, useState } from 'react';
import { Button } from 'antd';
import { useNavigate } from 'react-router-dom';
import { request } from '../lib/api';
export function BillingInbox({identity}:{identity:string}) {
 const [count,setCount]=useState(0);const navigate=useNavigate();
 useEffect(()=>{let live=true;const controller=new AbortController();setCount(0);const refresh=async()=>{if(document.hidden)return;try{const rows=await request<Array<{id:string}>>('/periodic-statements?todo=true',{signal:controller.signal});if(live)setCount(rows.length);}catch{if(live)setCount(0);}};void refresh();const timer=setInterval(()=>void refresh(),30000);document.addEventListener('visibilitychange',refresh);return()=>{live=false;controller.abort();clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};},[identity]);
 return count>0?<Button className="billing-inbox" onClick={()=>navigate('/periodic-statements')} aria-label={`待处理账单${count}张`}><span className="billing-inbox-full">待处理账单（{count}）</span><span className="billing-inbox-short">账单（{count}）</span></Button>:null;
}
