import type { ValidationIssue } from '../../../../packages/domain/src/validation.js';

export type PaginatedList<T> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
};

export type PaginationQuery = {
  page?: unknown;
  pageSize?: unknown;
  search?: unknown;
  from?: unknown;
  to?: unknown;
  includeEvidence?: unknown;
  todoOnly?: unknown;
};

export type PaginationInput = {
  page?: number;
  pageSize?: number;
  search?: string;
  from?: string;
  to?: string;
  includeEvidence?: boolean;
  todoOnly?: boolean;
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function parsePositiveInt(value: unknown, field: string, max: number, issues: ValidationIssue[]): number | undefined {
  if (value === undefined || value === '') return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    issues.push({
      field,
      code: `INVALID_${field.toUpperCase()}`,
      message: `${field} must be an integer between 1 and ${max}`,
    });
    return undefined;
  }
  return parsed;
}

function parseBooleanFlag(value: unknown, field: string, issues: ValidationIssue[]): boolean | undefined {
  if (value === undefined || value === '') return undefined;
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  issues.push({
    field,
    code: `INVALID_${field.toUpperCase()}`,
    message: `${field} must be true or false`,
  });
  return undefined;
}

function parseDateParam(value: unknown, field: string, issues: ValidationIssue[]): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !DATE_PATTERN.test(value.trim())) {
    issues.push({
      field,
      code: `INVALID_${field.toUpperCase()}`,
      message: `${field} must be formatted as YYYY-MM-DD`,
    });
    return undefined;
  }
  const normalized = value.trim();
  const parsed = new Date(`${normalized}T00:00:00+08:00`);
  if (Number.isNaN(parsed.getTime())) {
    issues.push({
      field,
      code: `INVALID_${field.toUpperCase()}`,
      message: `${field} is not a valid calendar date`,
    });
    return undefined;
  }
  return normalized;
}

/**
 * Parses shared pagination, keyword search, date range and lightweight-view query parameters.
 */
export function parsePaginationQuery(query: PaginationQuery, issues: ValidationIssue[]): PaginationInput {
  const page = parsePositiveInt(query.page, 'page', 10000, issues);
  const pageSize = parsePositiveInt(query.pageSize, 'pageSize', 100, issues);
  let search: string | undefined;
  if (query.search !== undefined && query.search !== '') {
    if (typeof query.search !== 'string') {
      issues.push({ field: 'search', code: 'INVALID_SEARCH', message: 'search must be a string' });
    } else {
      const trimmed = query.search.trim();
      if (trimmed) search = trimmed;
    }
  }
  const from = parseDateParam(query.from, 'from', issues);
  const to = parseDateParam(query.to, 'to', issues);
  if (from && to && from > to) {
    issues.push({ field: 'to', code: 'INVALID_DATE_RANGE', message: 'from must not be later than to' });
  }
  const includeEvidence = parseBooleanFlag(query.includeEvidence, 'includeEvidence', issues);
  const todoOnly = parseBooleanFlag(query.todoOnly, 'todoOnly', issues);
  return { page, pageSize, search, from, to, includeEvidence, todoOnly };
}

/**
 * Converts YYYY-MM-DD boundaries (Asia/Shanghai) into a Prisma DateTime filter.
 */
export function buildDateRangeFilter(from?: string, to?: string): { gte?: Date; lte?: Date } | undefined {
  if (!from && !to) return undefined;
  return {
    ...(from ? { gte: new Date(`${from}T00:00:00.000+08:00`) } : {}),
    ...(to ? { lte: new Date(`${to}T23:59:59.999+08:00`) } : {}),
  };
}

/**
 * Builds a paginated envelope when page or pageSize is requested.
 */
export function toPaginatedList<T>(items: T[], total: number, page: number, pageSize: number): PaginatedList<T> {
  return {
    items,
    total,
    page,
    pageSize,
    hasMore: page * pageSize < total,
  };
}
