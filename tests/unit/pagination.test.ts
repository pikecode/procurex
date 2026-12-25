import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDateRangeFilter, parsePaginationQuery, toPaginatedList } from '../../apps/api/src/common/pagination.js';
import type { ValidationIssue } from '../../packages/domain/src/validation.js';

test('parsePaginationQuery parses valid pagination, date range, search and flags', () => {
  const issues: ValidationIssue[] = [];
  const parsed = parsePaginationQuery({
    page: '2',
    pageSize: '20',
    search: '  SO-1001  ',
    from: '2026-12-01',
    to: '2026-12-25',
    includeEvidence: 'false',
    todoOnly: 'true',
  }, issues);

  assert.deepEqual(issues, []);
  assert.deepEqual(parsed, {
    page: 2,
    pageSize: 20,
    search: 'SO-1001',
    from: '2026-12-01',
    to: '2026-12-25',
    includeEvidence: false,
    todoOnly: true,
  });

  const range = buildDateRangeFilter(parsed.from, parsed.to);
  assert.equal(range?.gte?.toISOString(), '2026-11-30T16:00:00.000Z');
  assert.equal(range?.lte?.toISOString(), '2026-12-25T15:59:59.999Z');
});

test('parsePaginationQuery rejects invalid bounds and inverted date ranges', () => {
  const issues: ValidationIssue[] = [];
  parsePaginationQuery({
    page: '0',
    pageSize: '500',
    from: '2026-12-25',
    to: '2026-12-01',
    includeEvidence: 'yes',
  }, issues);

  assert.deepEqual(issues.map(item => item.code), [
    'INVALID_PAGE',
    'INVALID_PAGESIZE',
    'INVALID_DATE_RANGE',
    'INVALID_INCLUDEEVIDENCE',
  ]);
});

test('toPaginatedList computes hasMore accurately across boundaries', () => {
  const first = toPaginatedList(['a', 'b'], 5, 1, 2);
  assert.equal(first.hasMore, true);
  assert.equal(first.total, 5);

  const last = toPaginatedList(['e'], 5, 3, 2);
  assert.equal(last.hasMore, false);
});
