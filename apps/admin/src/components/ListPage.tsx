import { OrderProducts, type ProductsTarget } from './OrderProducts';
import { inOrderRange, orderGroup } from '../lib/orderFilters';
import { useState, type ReactNode } from 'react';
import { Alert, Button, Input, Select, Table, Tooltip } from 'antd';
import type { TableColumnsType, TableProps } from 'antd';
import { Plus, RotateCcw, Search } from 'lucide-react';

export interface BaseRow { id: string; name: string; status?: string }
export type ServerListQuery = {
  page: number;
  pageSize: number;
  search: string;
  from: string;
  to: string;
  filters: Record<string, string>;
};
export function ListPage<T extends BaseRow>({ title, rows, columns, loading, error, reload, create, tools, filters = [], dateFilter, productsFor, rowSelection, searchPlaceholder = '名称、编号、联系人', emptyHint, server }: {
  title: string; rows: T[]; columns: TableColumnsType<T>; loading: boolean; error: string; reload: () => void;
  create?: () => void; tools?: ReactNode;
  searchPlaceholder?: string;
  /** 有筛选条件时的空态说明。默认的「暂无数据」不回答「是没数据还是筛没了」。 */
  emptyHint?: string;
  rowSelection?: TableProps<T>['rowSelection'];
  productsFor?: (row: T) => ProductsTarget | undefined;
  dateFilter?: { key: keyof T; label: string };
  filters?: { key: keyof T; label: string; options: { value: string; label: string }[] }[];
  server?: { total: number; page: number; pageSize: number; onQueryChange: (next: ServerListQuery) => void };
}) {
  const [search, setSearch] = useState(''); const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1); const [size, setSize] = useState(server?.pageSize ?? 10);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [group, setGroup] = useState<string>();
  const grouped = dateFilter && filters.find(item => ['status', 'displayState'].includes(String(item.key)));
  const emitServer = (next: Partial<ServerListQuery>) => {
    if (!server) return;
    server.onQueryChange({
      page: next.page ?? page,
      pageSize: next.pageSize ?? size,
      search: next.search ?? search,
      from: next.from ?? from,
      to: next.to ?? to,
      filters: next.filters ?? values,
    });
  };
  const reset = () => {
    setGroup(undefined); setSearch(''); setValues({}); setPage(1); setFrom(''); setTo('');
    emitServer({ page: 1, search: '', from: '', to: '', filters: {} });
  };
  const filtered = server ? rows : rows.filter(row => (!dateFilter || inOrderRange(row[dateFilter.key], from, to))
    && (!grouped || !group || orderGroup(String(row[grouped.key])) === group)
    && Object.values(row).filter(value => typeof value === 'string').join(' ').toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
    && filters.every(filter => !values[String(filter.key)] || row[filter.key] === values[String(filter.key)] as unknown as typeof row[typeof filter.key]));
  // scroll.x 写死会和实际列宽脱节：表格要么溢出容器，要么撑不到右边，固定列的行为随之失准。
  // 这里按显式列宽加未指定列的基准宽度算一个下限，保证容器永远装得下，固定右侧也才有意义。
  const [preview, setPreview] = useState<ProductsTarget>();
  const displayed = columns.slice();
  if (productsFor) {
    const action = displayed.findIndex(c => c.title === '操作');
    displayed.splice(action < 0 ? displayed.length : action, 0, {
      title: '商品预览', width: 105, fixed: 'right',
      render: (_, row) => {
        const target = productsFor(row);
        return target && <Button type="link" size="small" aria-label={'查看商品' + target.number} onClick={() => setPreview(target)}>查看商品</Button>;
      },
    });
  }
  const explicit = displayed.reduce((sum, column) => sum + (typeof column.width === 'number' ? column.width : 0), 0);
  const flexible = columns.filter(column => typeof column.width !== 'number').length * 140;
  const scrollX = Math.max(900, explicit + flexible);
  // 筛选生效却查空，和根本没有数据，是两种完全不同的处境，文案要分开说。
  const filteredOut = Boolean(search.trim() || from || to || group) || filters.some(filter => values[String(filter.key)]);
  const emptyText = filteredOut
    ? (emptyHint ?? '没有符合筛选条件的记录')
    : `暂无${title.replace(/管理$|列表$/, '')}`;
  return <section className="list-page">
    {preview && <OrderProducts target={preview} onClose={() => setPreview(undefined)} />}
    <div className="page-heading"><h1>{title}</h1><div className="actions">{tools}
      <Tooltip title="刷新列表"><Button aria-label="刷新列表" icon={<RotateCcw size={16} />} onClick={reload} loading={loading} /></Tooltip>
      {create && <Button type="primary" icon={<Plus size={16} />} onClick={create}>新增</Button>}
    </div></div>
    <div className="filter-bar">
      <Input className="search-input" aria-label={`搜索${title}`} placeholder={searchPlaceholder} prefix={<Search size={16} />} value={search} allowClear
        onChange={event => { const next = event.target.value; setSearch(next); setPage(1); emitServer({ search: next, page: 1 }); }} />
      {dateFilter && <label className="order-date-filter">{dateFilter.label}
        <Input type="date" aria-label={dateFilter.label + '起始日期'} value={from} max={to || undefined} onChange={e => { const next = e.target.value; setFrom(next); setPage(1); emitServer({ from: next, page: 1 }); }} />
        至
        <Input type="date" aria-label={dateFilter.label + '结束日期'} value={to} min={from || undefined} onChange={e => { const next = e.target.value; setTo(next); setPage(1); emitServer({ to: next, page: 1 }); }} />
      </label>}
      {from && to && from > to && <span role="alert">结束日期不能早于起始日期</span>}
      {grouped && !server && <Select aria-label="订单分组" placeholder="全部分组" value={group} allowClear
        options={['履约中', '异常与退回', '已完成', '已关闭'].filter(name => grouped.options.some(o => orderGroup(o.value) === name)).map(label => ({ value: label, label }))}
        onChange={next => {
          setGroup(next);
          setValues(current => ({ ...current, [String(grouped.key)]: '' }));
          setPage(1);
        }} />}
      {filters.map(filter => <Select key={String(filter.key)} aria-label={filter.label} placeholder={filter.label} allowClear value={values[String(filter.key)] || undefined}
        options={filter === grouped && group ? filter.options.filter(o => orderGroup(o.value) === group) : filter.options} onChange={value => { const nextFilters = { ...values, [String(filter.key)]: value || '' }; setValues(nextFilters); setPage(1); emitServer({ filters: nextFilters, page: 1 }); }} />)}
      <Tooltip title="重置筛选"><Button aria-label="重置筛选" icon={<RotateCcw size={16} />} onClick={reset} /></Tooltip>
    </div>
    {error && <Alert type="error" showIcon title={error} action={<Button size="small" onClick={reload}>重试</Button>} />}
    {/* 首次加载时还没有任何行，表格只剩表头，数据到达后会突然长高。
       用等高的骨架行占位，避免这个高度跳变。已有数据时仍交给 antd 的 loading 指示。 */}
    {loading && !filtered.length && !error ? <div className="table-skeleton" aria-busy="true" aria-label="加载中">
      {Array.from({ length: Math.min(size, 8) }, (_, index) => <div className="table-skeleton-row" key={index}>
        <span className="table-skeleton-bar" style={{ width: `${28 + ((index * 13) % 22)}%` }} />
        <span className="table-skeleton-bar" style={{ width: `${12 + ((index * 7) % 10)}%` }} />
      </div>)}
    </div> : <Table<T> rowKey="id" size="small" loading={loading} columns={displayed} dataSource={filtered} rowSelection={rowSelection} scroll={{ x: scrollX }}
      locale={{ emptyText: <div className="list-empty">
        <span>{emptyText}</span>
        {filteredOut ? <Button type="link" size="small" onClick={reset}>清除筛选</Button> : null}
      </div> }}
      pagination={server ? {
        current: server.page,
        pageSize: server.pageSize,
        total: server.total,
        showSizeChanger: true,
        pageSizeOptions: [10, 20, 50, 100],
        showTotal: total => `共 ${total} 条`,
        onChange: (current, pageSize) => {
          const nextPage = pageSize !== server.pageSize ? 1 : current;
          setPage(nextPage);
          setSize(pageSize);
          emitServer({ page: nextPage, pageSize });
        },
      } : { current: Math.min(page, Math.max(1, Math.ceil(filtered.length / size))), pageSize: size, showSizeChanger: true,
        pageSizeOptions: [10, 20, 50, 100], showTotal: total => `共 ${total} 条`, onChange: (current, pageSize) => { setPage(pageSize !== size ? 1 : current); setSize(pageSize); } }} />}
  </section>;
}
