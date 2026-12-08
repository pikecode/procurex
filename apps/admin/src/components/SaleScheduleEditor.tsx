import { useState } from 'react';
import { Alert, Button, Input, Modal, Select, Space, Switch } from 'antd';
import { request } from '../lib/api';
import { parseSaleSchedule, type SaleSchedule } from '../../../../packages/domain/src/sale-schedule';

type Product = { id: string; name: string; version: number; saleSchedule?: unknown };
export function SaleScheduleEditor({ products, close, saved }: { products: Product[]; close: () => void; saved: () => void }) {
  const existing = products.length === 1 ? products[0].saleSchedule as SaleSchedule | undefined : undefined;
  const [draft, setDraft] = useState<SaleSchedule>(existing?.enabled ? existing : { enabled: false, weekdays: [0, 1, 2, 3, 4, 5, 6], windows: [{ start: '06:00', end: '22:00' }] });
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function save() { if (busy) return; setBusy(true); setError(''); try { const schedule = parseSaleSchedule(draft); await request('/products/sale-schedules', { method: 'POST', body: { schedule, items: products.map(product => ({ id: product.id, expectedVersion: product.version })) } }); saved(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }
  return <Modal open title={`售卖时间 · ${products.length}个商品`} onCancel={() => { if (!busy) close(); }} confirmLoading={busy} onOk={() => void save()} okText="确认覆盖设置" cancelText="取消" closable={!busy} maskClosable={!busy}>
    <p>{products.map(product => product.name).join('、')}</p>
    <Alert type="info" title="仅限制门店提交订货的时间，已有效提交的下货单不受采购确认延迟影响。批量保存将覆盖所选商品原设置。" />
    {error && <Alert type="error" title={error} />}
    <Space><span>启用售卖时间限制</span><Switch checked={draft.enabled} disabled={busy} onChange={enabled => setDraft(current => ({ ...current, enabled }))} /></Space>
    {draft.enabled && <>
      <p>日期范围（留空为永久）</p><Space wrap><Input type="date" aria-label="售卖开始日期" value={draft.from || ''} onChange={e => setDraft(current => ({ ...current, from: e.target.value || undefined }))} /><Input type="date" aria-label="售卖结束日期" value={draft.to || ''} onChange={e => setDraft(current => ({ ...current, to: e.target.value || undefined }))} /></Space>
      <p>可订货星期</p><Select mode="multiple" aria-label="可订货星期" style={{ width: '100%' }} value={draft.weekdays} onChange={weekdays => setDraft(current => ({ ...current, weekdays }))} options={['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'].map((label, value) => ({ label, value }))} />
      <p>每日时段（北京时间，结束时间不含；跨午夜按起始日归属）</p>
      {draft.windows?.map((window, index) => <Space key={index} wrap><Input type="time" aria-label={`时段${index + 1}开始`} value={window.start} onChange={e => setDraft(current => ({ ...current, windows: current.windows?.map((item, i) => i === index ? { ...item, start: e.target.value } : item) }))} /><span>至</span><Input type="time" aria-label={`时段${index + 1}结束`} value={window.end} onChange={e => setDraft(current => ({ ...current, windows: current.windows?.map((item, i) => i === index ? { ...item, end: e.target.value } : item) }))} /><Button onClick={() => setDraft(current => ({ ...current, windows: current.windows?.filter((_, i) => i !== index) }))}>移除</Button></Space>)}
      <Button disabled={(draft.windows?.length ?? 0) >= 12} onClick={() => setDraft(current => ({ ...current, windows: [...(current.windows ?? []), { start: '06:00', end: '22:00' }] }))}>增加时段</Button>
    </>}
  </Modal>;
}
