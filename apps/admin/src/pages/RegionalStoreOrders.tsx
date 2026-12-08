import { useEffect, useState } from 'react';
import { Alert, Select } from 'antd';
import { useSearchParams } from 'react-router-dom';
import { request, setStoreContext, type User } from '../lib/api';
import StoreOrders from './StoreOrders';
export default function RegionalStoreOrders({ user }: { user: User }) {
  const [params, setParams] = useSearchParams(); const selected = params.get('store') || '';
  const [stores, setStores] = useState<{ id: string; name: string }[]>([]), [error, setError] = useState(''), [ready, setReady] = useState('');
  useEffect(() => { const controller = new AbortController(); setStores([]);
    request<{ stores: { id: string; name: string }[] }>('/reports/options', { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setStores(value.stores); }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [user.id]);
  const allowed = stores.some(store => store.id === selected) && !!user.scope?.storeIds?.includes(selected);
  useEffect(() => { setReady(''); if (!allowed) return;
    setStoreContext(user.id, selected); setReady(selected);
    return () => { setStoreContext(user.id, ''); };
  }, [allowed, user.id, selected]);
  return <><Select aria-label="选择管理门店" placeholder="请选择管理门店" value={selected || undefined} style={{ minWidth: 220 }} options={stores.map(store => ({ value: store.id, label: store.name }))} onChange={store => setParams({ store })} />
    {error && <Alert type="error" title={error} />}
    {allowed && ready === selected ? <StoreOrders key={selected} user={{ ...user, roles: [...new Set([...user.roles, 'STORE'])], scope: { type: 'STORE', storeId: selected } }} /> : <Alert type="info" title="选择授权门店后，可订货、收货和处理异常。汇总报表仍按完整授权门店范围查看。" />}</>;
}
