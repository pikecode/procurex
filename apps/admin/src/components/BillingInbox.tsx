import { useCallback, useEffect, useState } from 'react';
import { Button } from 'antd';
import { useNavigate } from 'react-router-dom';
import { request } from '../lib/api';

type InboxData = {
  confirmations: {id: string; version: number}[];
  followUps: {key: string; storeId:string; supplierId:string; storeName: string; supplierName: string; periodStart: string; periodEnd: string;
    orders: {id: string; no: string; firstShippedAt: string}[]}[];
};

export function useBillingInbox(enabled: boolean, identity: string) {
  const [snapshot, setSnapshot] = useState<{identity: string; data?: InboxData; failed?: boolean}>();
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let loading = false;
    const load = async () => {
      if (document.hidden || loading) return;
      loading = true;
      try {
        const data = await request<InboxData>('/periodic-statements/inbox', {signal:controller.signal});
        if (!Array.isArray(data?.confirmations) || !Array.isArray(data?.followUps)) throw new Error();
        if (!controller.signal.aborted) setSnapshot({identity,data});
      } catch {
        if (!controller.signal.aborted) setSnapshot({identity,failed:true});
      } finally { loading = false; }
    };
    void load();
    const timer = setInterval(load,30000);
    document.addEventListener('visibilitychange',load);
    return () => {controller.abort(); clearInterval(timer); document.removeEventListener('visibilitychange',load);};
  },[enabled,identity,revision]);
  const current = enabled && snapshot?.identity === identity ? snapshot : undefined;
  const data = current?.data;
  const count = data ? data.confirmations.length + data.followUps.length : 0;
  return {data,count,failed:current?.failed,refresh};
}

export type Inbox = ReturnType<typeof useBillingInbox>;
export function BillingInbox({inbox}:{inbox:Inbox}) {
  const navigate = useNavigate();
  if (!inbox.count) return null;
  const filter = inbox.data?.confirmations.length ? 'todo' : 'follow';
  return <Button className="billing-inbox" onClick={()=>navigate('/periodic-statements?filter='+filter)}
    aria-label={`待处理账单${inbox.count}张`} title={`待我确认 ${inbox.data?.confirmations.length} · 待跟进收货 ${inbox.data?.followUps.length}`}>
    <span className="billing-inbox-full">待处理账单（{inbox.count}）</span>
    <span className="billing-inbox-short">账单（{inbox.count}）</span>
  </Button>;
}
