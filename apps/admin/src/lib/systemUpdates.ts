export type UpdateCategory = '新增功能' | '功能优化' | 'bug修改';
export type UpdateScope = '网页后台' | '微信小程序' | '服务端';

export type SystemUpdateItem = {
  id: string;
  date: string;
  version: string;
  title: string;
  category: UpdateCategory;
  scopes: UpdateScope[];
  summary: string;
  highlights: string[];
  releaseStatus: string;
  confirmedEffort: string | null;
  createdAt?: string;
  updatedAt?: string;
};
