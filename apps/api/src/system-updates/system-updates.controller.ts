import { Body, Controller, Delete, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { BusinessScopeGuard } from '../auth/business-scope.guard.js';
import { RequireRoles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { throwIfInvalid } from '../common/request-contract.js';
import { validateUuid, type ValidationIssue } from '../../../../packages/domain/src/validation.js';
import {
  SystemUpdatesService,
  type SystemUpdateView,
  type UpdateCategory,
  type UpdateScope,
  type UpsertSystemUpdateInput,
} from './system-updates.service.js';

const CATEGORIES: UpdateCategory[] = ['新增功能', '功能优化', 'bug修改'];
const SCOPES: UpdateScope[] = ['网页后台', '微信小程序', '服务端'];

type UpsertBody = {
  date?: unknown;
  version?: unknown;
  title?: unknown;
  category?: unknown;
  scopes?: unknown;
  summary?: unknown;
  highlights?: unknown;
  releaseStatus?: unknown;
  confirmedEffort?: unknown;
};

function requireText(value: unknown, field: string, max: number, issues: ValidationIssue[]): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    issues.push({
      field,
      code: `INVALID_${field.toUpperCase()}`,
      message: `${field} must be a non-empty string up to ${max} characters`,
    });
    return '';
  }
  return value.trim();
}

function parseUpsertBody(body: UpsertBody): UpsertSystemUpdateInput {
  const issues: ValidationIssue[] = [];
  const date = requireText(body.date, 'date', 10, issues);
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    issues.push({ field: 'date', code: 'INVALID_DATE', message: 'date must be YYYY-MM-DD' });
  }
  const version = requireText(body.version, 'version', 120, issues);
  const title = requireText(body.title, 'title', 200, issues);
  const summary = requireText(body.summary, 'summary', 2000, issues);
  const releaseStatus = requireText(body.releaseStatus, 'releaseStatus', 200, issues);

  let category: UpdateCategory = '功能优化';
  if (typeof body.category === 'string' && CATEGORIES.includes(body.category as UpdateCategory)) {
    category = body.category as UpdateCategory;
  } else {
    issues.push({ field: 'category', code: 'INVALID_CATEGORY', message: 'Invalid update category' });
  }

  let scopes: UpdateScope[] = [];
  if (Array.isArray(body.scopes) && body.scopes.length > 0 && body.scopes.every(item => typeof item === 'string' && SCOPES.includes(item as UpdateScope))) {
    scopes = [...new Set(body.scopes as UpdateScope[])];
  } else {
    issues.push({ field: 'scopes', code: 'INVALID_SCOPES', message: 'scopes must be a non-empty array of valid scopes' });
  }

  let highlights: string[] = [];
  if (Array.isArray(body.highlights)) {
    highlights = body.highlights
      .filter((item): item is string => typeof item === 'string')
      .map(item => item.trim())
      .filter(Boolean);
  } else if (body.highlights !== undefined) {
    issues.push({ field: 'highlights', code: 'INVALID_HIGHLIGHTS', message: 'highlights must be an array of strings' });
  }

  let confirmedEffort: string | null = null;
  if (body.confirmedEffort !== undefined && body.confirmedEffort !== null && body.confirmedEffort !== '') {
    const raw = typeof body.confirmedEffort === 'number' ? String(body.confirmedEffort) : typeof body.confirmedEffort === 'string' ? body.confirmedEffort.trim() : '';
    if (!raw || !/^\d+(\.\d{1,2})?$/.test(raw)) {
      issues.push({ field: 'confirmedEffort', code: 'INVALID_CONFIRMED_EFFORT', message: 'confirmedEffort must be a non-negative number with up to 2 decimals' });
    } else {
      confirmedEffort = raw;
    }
  }

  throwIfInvalid(issues);
  return { date, version, title, category, scopes, summary, highlights, releaseStatus, confirmedEffort };
}

@Controller('system-updates')
@UseGuards(AuthGuard, RolesGuard, BusinessScopeGuard)
@RequireRoles('ADMIN', 'GENERAL_MANAGER', 'PURCHASER', 'HQ_FINANCE')
export class SystemUpdatesController {
  constructor(private readonly service: SystemUpdatesService) {}

  @Get()
  list(): Promise<SystemUpdateView[]> {
    return this.service.list();
  }

  @Post()
  create(@Req() request: AuthenticatedRequest, @Body() body: UpsertBody): Promise<SystemUpdateView> {
    return this.service.create(parseUpsertBody(body), request.auth!.user.id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: UpsertBody): Promise<SystemUpdateView> {
    throwIfInvalid(validateUuid('id', id));
    return this.service.update(id, parseUpsertBody(body));
  }

  @Delete(':id')
  remove(@Param('id') id: string): Promise<{ deleted: true; id: string }> {
    throwIfInvalid(validateUuid('id', id));
    return this.service.remove(id);
  }
}
