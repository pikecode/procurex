import { useCallback, useEffect, useState } from 'react';
import { request } from './api';

export type PaginatedResponse<T> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
};

export type PagedQueryState = {
  page: number;
  pageSize: number;
  search: string;
  from: string;
  to: string;
  filters: Record<string, string>;
};

export function usePagedRows<T>(
  basePath: string | null,
  buildParams?: (query: PagedQueryState) => Record<string, string | number | boolean | undefined>,
  initialPageSize = 20,
) {
  const [query, setQuery] = useState<PagedQueryState>({
    page: 1,
    pageSize: initialPageSize,
    search: '',
    from: '',
    to: '',
    filters: {},
  });
  const [rows, setRows] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  const reload = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    if (!basePath) {
      setRows([]);
      setTotal(0);
      setLoading(false);
      setError('');
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const params = new URLSearchParams();
    params.set('page', String(query.page));
    params.set('pageSize', String(query.pageSize));
    if (query.search.trim()) params.set('search', query.search.trim());
    if (query.from) params.set('from', query.from);
    if (query.to) params.set('to', query.to);
    const extra = buildParams ? buildParams(query) : query.filters;
    for (const [key, value] of Object.entries(extra)) {
      if (value !== undefined && value !== '') params.set(key, String(value));
    }
    const sep = basePath.includes('?') ? '&' : '?';
    const url = `${basePath}${sep}${params.toString()}`;
    const timer = window.setTimeout(() => {
      request<PaginatedResponse<T> | T[]>(url, { signal: controller.signal })
        .then(value => {
          if (controller.signal.aborted) return;
          if (Array.isArray(value)) {
            setRows(value);
            setTotal(value.length);
          } else {
            setRows(value.items);
            setTotal(value.total);
          }
        })
        .catch(failure => {
          if (!controller.signal.aborted) setError(failure.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, query.search ? 200 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [basePath, query, revision]);

  return { rows, total, loading, error, reload, query, setQuery };
}
