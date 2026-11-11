import { useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Checkbox, Drawer, Form, Input, Modal, Select, Space, Table, Tag, Tree, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { request, type User } from '../lib/api';
import './PriceManagement.css';
import { useRows } from '../lib/useRows';

type CategoryNode = { key: string; title: string; children?: CategoryNode[] };
type Cell = { id: string; name: string; associated: boolean; enabled: boolean; salesPrice: string | null; inherited: boolean; scheduled: boolean };
type Supplier = { id: string; name: string; enabled: boolean; supplyPrice: string | null; templates: Cell[] };
type Product = { id: string; name: string; sku: string | null; unit: string; referencePrice: string | null; isActive: boolean; suppliers: Supplier[] };
type Matrix = { total: number; templates: { id: string; name: string }[]; products: Product[] };
type Row = { key: string; product: Product; supplier?: Supplier; children?: Row[] };
type Preview = { id: string; expiresAt: string; templateCount: number; storeCount: number; warnings: string[]; nextEffectiveAt: string | null; product: { name: string; unit: string }; changes: { kind: string; templateId?: string; name: string; before: string | null; after: string; effectiveAt: string }[] };
type History = { id: string; publishedAt: string; preview: Preview };
const amount = (value: string | null) => {
  if (value === null) return '未配置';
  const [whole, fraction = ''] = value.split('.');
  const cents = BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2)) + (Number(fraction[2] ?? '0') >= 5 ? 1n : 0n);
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
};
const priceRules = [{ pattern: /^(0|[1-9]\d{0,13})(\.\d{1,2})?$/, message: '请输入非负价格，最多2位小数' }];
function PriceInput({ value = '', onChange, ...props }: { value?: string; onChange?: (value: string) => void; id?: string; disabled?: boolean }) {
  const { message } = App.useApp();
  return <Input {...props} value={value} inputMode="decimal" autoComplete="off" placeholder="请输入价格，最多2位小数" onBlur={() => { if (value) onChange?.(amount(value)); }}
    onChange={event => {
      const next = event.target.value;
      if (next === '' || /^(0|[1-9]\d{0,13})(\.\d{0,2})?$/.test(next)) onChange?.(next);
      else message.warning({ key: 'invalid-price-input', content: '价格仅支持非负数字，最多14位整数、2位小数' });
    }} />;
}
export default function PriceManagement({ user }: { user: User }) {
  const { message, modal } = App.useApp(); const [form] = Form.useForm();
  const [search, setSearch] = useState(''); const [templateSearch, setTemplateSearch] = useState(''); const [supplierId, setSupplierId] = useState<string>(); const [categoryId, setCategoryId] = useState<string | undefined>(() => sessionStorage.getItem('price-category') || undefined);
  const suppliers = useRows<{ id: string; name: string }>('/suppliers'); const categories = useRows<{ id: string; name: string; parentId: string | null }>('/categories');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [visibleTemplates, setVisibleTemplates] = useState<string[] | undefined>();
  const [singleTemplateId, setSingleTemplateId] = useState<string>();
  const [extraKinds, setExtraKinds] = useState(false);
  const [editedProductId, setEditedProductId] = useState<string>();
  const [expandedCategories, setExpandedCategories] = useState<string[]>([]);
  const [categorySearch, setCategorySearch] = useState('');
  const [page, setPage] = useState(1); const [revision, setRevision] = useState(0); const [data, setData] = useState<Matrix>(); const [loading, setLoading] = useState(false); const [error, setError] = useState('');
  const [editing, setEditing] = useState<Row>(); const [kinds, setKinds] = useState<string[]>([]); const [selected, setSelected] = useState<string[]>([]); const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false); const lock = useRef(false); const [history, setHistory] = useState<History[]>([]); const [detail, setDetail] = useState<Preview>();
  useEffect(() => {
    const abort = new AbortController(); setLoading(true); setError('');
    const q = new URLSearchParams({ search, templateSearch, page: String(page), ...(supplierId ? { supplierId } : {}), ...(categoryId ? { categoryId } : {}) });
    request<Matrix>(`/price-management?${q}`, { signal: abort.signal }).then(setData).catch(e => { if (!abort.signal.aborted) setError(e.message); }).finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [search, templateSearch, supplierId, categoryId, page, revision]);
  useEffect(() => { request<History[]>('/price-management/history').then(setHistory).catch(e => setError(e.message)); }, [revision, user.id]);
  const filter = (run: () => void) => { run(); setPage(1); setSelected([]); setEditing(undefined); setPreview(undefined); };
  const categoryNodes = (parentId: string | null, ancestors: string[] = []): CategoryNode[] => categories.rows.filter(c => (c.parentId ?? null) === parentId && !ancestors.includes(c.id)).flatMap(c => {
    const children = categoryNodes(c.id, [...ancestors, c.id]);
    return !categorySearch || c.name.toLowerCase().includes(categorySearch.toLowerCase()) || children.length ? [{ key: c.id, title: c.name, children }] : [];
  });
  const open = (row: Row, kind: string, templateId?: string) => { setSingleTemplateId(templateId); setExtraKinds(false); setEditing(row); setKinds([kind]); setSelected(templateId ? [templateId] : []); setPreview(undefined); setError(''); form.resetFields(); };
  const closeEditor = () => {
    if (busy) return;
    if (form.isFieldsTouched() || preview) modal.confirm({ title: '保留未提交的修改？', content: '继续编辑可保留当前内容，放弃后不会发布价格。', okText: '继续编辑', cancelText: '放弃修改', onCancel: () => { setEditing(undefined); setPreview(undefined); } });
    else setEditing(undefined);
  };
  useEffect(() => { if (categoryId) sessionStorage.setItem('price-category', categoryId); else sessionStorage.removeItem('price-category'); }, [categoryId]);
  useEffect(() => {
    const ids: string[] = []; let id = categoryId;
    while (id && !ids.includes(id)) { ids.push(id); id = categories.rows.find(c => c.id === id)?.parentId ?? undefined; }
    setExpandedCategories(previous => [...new Set([...previous, ...ids])]);
  }, [categoryId, categories.rows]);
  const choices = editing?.supplier?.templates.filter(t => t.associated && t.enabled) ?? [];
  const previewChange = async () => {
    if (!editing || lock.current) return;
    const values = await form.validateFields().catch(() => null); if (!values) return;
    if (!kinds.length || (kinds.includes('salesPrice') && !selected.length)) { setError('请选择价格类型及适用模板'); return; }
    lock.current = true; setBusy(true); setError('');
    try {
      const input = { productId: editing.product.id, ...(editing.supplier && kinds.some(k => k !== 'referencePrice') ? { supplierId: editing.supplier.id } : {}), templateIds: selected,
        ...Object.fromEntries(kinds.map(k => [k, amount(String(values[k]))])), reason: values.reason,
        ...(values.effectiveAt ? { effectiveAt: new Date(values.effectiveAt).toISOString() } : {}) };
      setPreview(await request<Preview>('/price-management/preview', { method: 'POST', body: input }));
    } catch (e) { setError((e as Error).message); } finally { lock.current = false; setBusy(false); }
  };
  const publish = async () => {
    if (!preview || lock.current) return; lock.current = true; setBusy(true); setError('');
    try {
      await request(`/price-management/${preview.id}/publish`, { method: 'POST', body: {} });
      setEditedProductId(editing?.product.id); message.success('价格已发布；采购已确认订单保持原价'); setPreview(undefined); setEditing(undefined); setRevision(v => v + 1);
    } catch (e) { setError((e as Error).message); } finally { lock.current = false; setBusy(false); }
  };
  const columns: ColumnsType<Row> = [
    { title: '商品 / 供应商', key: 'name', width: 190, fixed: 'left', render: (_, r) => <><strong>{r.product.name}</strong><div className="price-product-meta">{[r.product.sku, r.product.unit].filter(Boolean).join(' · ')}</div><div className="price-row-supplier">{r.supplier?.name ?? '暂无供应商'}</div></> },
    { title: '参考价', width: 90, align: 'right', render: (_, r) => <Button type="link" aria-label={`修改参考价 ${r.product.name}`} disabled={!r.product.isActive} onClick={() => open(r, 'referencePrice')}>{amount(r.product.referencePrice)}</Button> },
    { title: '供货价', width: 90, align: 'right', render: (_, r) => r.supplier ? <Button type="link" aria-label={`修改供货价 ${r.supplier.name} ${r.product.name}`} disabled={!r.supplier.enabled || r.supplier.supplyPrice === null} onClick={() => open(r, 'supplyPrice')}>{amount(r.supplier.supplyPrice)}</Button> : '—' },
    ...(data?.templates ?? []).filter(t => !visibleTemplates || visibleTemplates.includes(t.id)).map(t => ({ title: <span className="price-template-title" title={t.name}>{t.name}</span>, key: t.id, width: 150, align: 'right' as const, render: (_: unknown, r: Row) => {
      const c = r.supplier?.templates.find(c => c.id === t.id);
      if (!c?.associated) return <Typography.Text type="secondary">未关联</Typography.Text>;
      return <div><Button type="link" aria-label={`修改 ${r.product.name} ${r.supplier!.name} ${t.name} 售价`} disabled={!r.supplier?.enabled || !c.enabled || c.salesPrice === null} onClick={() => open(r, 'salesPrice', t.id)}>{amount(c.salesPrice)}<span className="price-cell-edit">修改</span></Button>{!c.enabled ? <Tag>停用</Tag> : null}{c.scheduled && <Tag color="blue">待生效</Tag>}</div>;
    } })),
    { title: '操作', width: 155, fixed: 'right', render: (_, r) => r.supplier && <Button size="small" disabled={!r.supplier.enabled || r.supplier.supplyPrice === null} onClick={() => open(r, 'salesPrice')}>统一多个模板价格</Button> },
  ];
  const changeColumns: ColumnsType<Preview['changes'][number]> = [
    { title: '修改对象', dataIndex: 'name' }, { title: '原价', dataIndex: 'before', render: amount }, { title: '新价', dataIndex: 'after', render: amount },
    { title: '生效时间', dataIndex: 'effectiveAt', render: v => v === 'IMMEDIATE' ? '立即生效' : new Date(v).toLocaleString('zh-CN') },
  ];
  return <section className="page price-management"><div className="price-page-heading"><div><h1>统一价格管理</h1><p>按分类查看商品，统一维护供应商供货价与模板门店售价</p></div><Button onClick={() => setHistoryOpen(true)}>调价记录</Button></div>
    {(error || suppliers.error || categories.error) && <Alert type="error" showIcon message={error || suppliers.error || categories.error} />}
    <div className="price-browser"><aside className="price-categories" aria-label="商品分类导航">
      <h2>商品分类</h2><Input placeholder="搜索分类" aria-label="搜索价格分类" allowClear value={categorySearch} onChange={e => setCategorySearch(e.target.value)} />
      <Button type={!categoryId ? 'primary' : 'text'} block onClick={() => filter(() => setCategoryId(undefined))}>全部商品</Button>
      <Space><Button type="link" size="small" onClick={() => setExpandedCategories(categories.rows.map(c => c.id))}>展开全部</Button><Button type="link" size="small" onClick={() => setExpandedCategories([])}>收起全部</Button></Space>
      <Tree key={`${categorySearch}:${categories.rows.map(c => c.id).join()}`} blockNode expandedKeys={categorySearch ? categories.rows.map(c => c.id) : expandedCategories} onExpand={keys => setExpandedCategories(keys.map(String))} selectedKeys={categoryId ? [categoryId] : []} treeData={categoryNodes(null)} onSelect={keys => { if (keys[0]) filter(() => setCategoryId(String(keys[0]))); }} />
      {categorySearch && !categoryNodes(null).length && <Typography.Text type="secondary">没有匹配的分类</Typography.Text>}
    </aside><div className="price-products"><div className="price-scope"><strong>{categories.rows.find(c => c.id === categoryId)?.name ?? '全部商品'}</strong><span>共 {data?.total ?? 0} 个商品</span></div><div className="price-toolbar-note">各模板售价可独立设置。点击单元格「修改」只改该模板；「统一多个模板价格」仅将勾选模板改为相同价格。</div>
    <Space wrap style={{ margin: '16px 0' }}>
      <Input.Search placeholder="商品名称或编码" allowClear onSearch={v => filter(() => setSearch(v))} style={{ width: 230 }} />
      <Select placeholder="供应商" allowClear showSearch optionFilterProp="label" options={suppliers.rows.map(s => ({ value: s.id, label: s.name }))} onChange={v => filter(() => setSupplierId(v))} style={{ width: 180 }} />
      <Input.Search placeholder="筛选订货模板" allowClear onSearch={v => filter(() => setTemplateSearch(v))} style={{ width: 220 }} />
      <Select mode="multiple" aria-label="显示模板" placeholder="显示全部模板" maxTagCount={1} allowClear value={visibleTemplates} options={data?.templates.map(t => ({ value: t.id, label: t.name }))} onChange={ids => setVisibleTemplates(ids.length ? ids : undefined)} style={{ width: 200 }} />
      <Button onClick={() => setRevision(v => v + 1)}>刷新</Button>
    </Space>
    <Table<Row> className="price-matrix" rowKey="key" size="small" rowClassName={r => r.product.id === editedProductId ? 'price-recently-edited' : ''}
      loading={loading} columns={columns} scroll={{ scrollToFirstRowOnChange: false, x: 'max-content', y: 'max(240px, calc(100dvh - 520px))' }} dataSource={data?.products.flatMap(p => p.suppliers.length ? p.suppliers.map(s => ({ key: `${p.id}:${s.id}`, product: p, supplier: s })) : [{ key: p.id, product: p }])}
      pagination={{ current: page, pageSize: 20, total: data?.total, showSizeChanger: false, onChange: setPage, showTotal: total => `共 ${total} 个商品` }} />
    </div></div>
    <Drawer title="调价记录" open={historyOpen} onClose={() => setHistoryOpen(false)} width={800}><Table<History> size="small" rowKey="id" dataSource={history} columns={[
      { title: '商品', render: (_, h) => h.preview.product.name }, { title: '模板数', render: (_, h) => h.preview.templateCount },
      { title: '发布时间', dataIndex: 'publishedAt', render: v => new Date(v).toLocaleString('zh-CN') }, { title: '操作', render: (_, h) => <Button type="link" onClick={() => setDetail(h.preview)}>变更明细</Button> },
    ]} />
    </Drawer>
    <Drawer title={`${kinds.includes('salesPrice') ? singleTemplateId ? '修改单个模板售价' : '统一多个模板价格' : '调整价格'} · ${editing?.product.name ?? ''}${editing?.supplier ? ` / ${editing.supplier.name}` : ''}`} width="min(780px, 100vw)" open={!!editing} onClose={closeEditor} maskClosable={false} destroyOnHidden>
      {error && <Alert type="error" message={error} />}
      <div className="price-edit-context"><strong>{editing?.product.name}</strong><span>{editing?.supplier?.name} · 单位：{editing?.product.unit}</span><p>参考价仅修改商品参考值；供货价影响该供应商所有模板；售价仅影响所选模板。</p></div>
      {!preview ? <>
        <Space><Tag color="green">{kinds.map(k => ({ referencePrice: '商品参考价', supplyPrice: '供应商供货价', salesPrice: '模板门店售价' }[k])).join('、')}</Tag>{!singleTemplateId && <Button type="link" onClick={() => setExtraKinds(v => !v)}>同时修改其他价格</Button>}</Space>
        {extraKinds && <Checkbox.Group value={kinds} disabled={busy} onChange={v => setKinds(v as string[])} options={[{ label: '商品参考价', value: 'referencePrice' }, ...(editing?.supplier ? [{ label: '供应商供货价', value: 'supplyPrice' }, { label: '模板门店售价', value: 'salesPrice' }] : [])]} />}
        {kinds.includes('salesPrice') && !singleTemplateId && <><h3>1. 选择要统一价格的模板</h3><p>仅勾选的模板会改为同一价格，其他模板保持原价。</p><Space><Checkbox checked={!!choices.length && selected.length === choices.length} indeterminate={selected.length > 0 && selected.length < choices.length} onChange={e => setSelected(e.target.checked ? choices.map(c => c.id) : [])}>全选当前筛选结果（含所有分页）</Checkbox><span>已选 {selected.length} / {choices.length} 个适用模板</span></Space>
          <Table<Cell> rowKey="id" size="small" dataSource={choices} pagination={{ pageSize: 8 }} rowSelection={{ selectedRowKeys: selected, onChange: ids => setSelected(ids as string[]), preserveSelectedRowKeys: true }} columns={[{ title: '订货模板', dataIndex: 'name' }, { title: '当前售价', dataIndex: 'salesPrice', render: amount }]} />
          <Typography.Text type="secondary">未关联或已停用模板不可选择，不会自动添加关联。</Typography.Text></>}
        {kinds.includes('salesPrice') && singleTemplateId && <Alert type="info" showIcon message={`仅修改：${choices.find(t => t.id === singleTemplateId)?.name ?? ''}`} description={`当前售价 ¥${amount(choices.find(t => t.id === singleTemplateId)?.salesPrice ?? null)} / ${editing?.product.unit}。其他模板售价保持不变。`} />}
        {kinds.includes('salesPrice') && !singleTemplateId && <h3>2. 设置所选模板的新价格</h3>}
        <Form form={form} layout="vertical" disabled={busy} style={{ marginTop: 16 }}>
          {kinds.map(k => <Form.Item key={k} name={k} label={{ referencePrice: '新商品参考价（立即生效）', supplyPrice: '新供应商供货价（影响所有模板）', salesPrice: singleTemplateId ? '该模板新售价' : '所选模板统一新售价' }[k]} rules={[{ required: true }, ...priceRules]}><PriceInput /></Form.Item>)}
          {kinds.some(k => k !== 'referencePrice') && <Form.Item name="effectiveAt" label="生效时间（留空立即生效）"><Input type="datetime-local" /></Form.Item>}
          <Form.Item name="reason" label="调价原因" rules={[{ required: true, whitespace: true }]}><Input.TextArea maxLength={500} /></Form.Item>
        </Form>

        <Button type="primary" loading={busy} onClick={previewChange} style={{ marginTop: 16 }}>预览修改</Button>
      </> : <>
        <Alert type="info" message="仅以下列出的价格发生变更，其他模板保持原价。" />
        <p>将修改 {preview.templateCount} 个模板，涉及 {preview.storeCount} 家门店。已确认订单不受影响。</p>
        {preview.warnings.map(w => <Alert key={w} type="warning" showIcon message={w} />)}
        {preview.nextEffectiveAt && <Alert type="info" message={`存在后续价格版本：${new Date(preview.nextEffectiveAt).toLocaleString('zh-CN')}，届时按对应版本生效。`} />}
        <Table rowKey={r => `${r.kind}:${r.templateId ?? ''}`} dataSource={preview.changes} columns={changeColumns} pagination={{ pageSize: 10 }} />
        <Space><Button disabled={busy} onClick={() => setPreview(undefined)}>返回修改</Button><Button type="primary" aria-label="确认发布" loading={busy} onClick={publish}>确认发布</Button></Space>
        <p>预览有效至 {new Date(preview.expiresAt).toLocaleTimeString('zh-CN')}。提交结果不明时可重复点击确认，同一预览不会重复改价。</p>
      </>}
    </Drawer>
    <Modal title="变更明细" open={!!detail} onCancel={() => setDetail(undefined)} footer={null} width={760}><Table rowKey={r => `${r.kind}:${r.templateId ?? ''}`} dataSource={detail?.changes} columns={changeColumns} /></Modal>
  </section>;
}
