import type { ValidationIssue } from '../../../../packages/domain/src/validation.js';

/** Legacy mini clients permit leading zeroes. Keep the string type and decimal precision checks intact. */
export function normalizeOrderQuantity(value: unknown): unknown {
  return typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) ? value.replace(/^0+(?=\d)/, '') : value;
}

export function orderInputMessage(issue?: ValidationIssue): string {
  const item = /^items\.(\d+)\.(.+)$/.exec(issue?.field ?? '');
  if(item){
    const prefix=`第${Number(item[1])+1}项商品`;
    if(item[2]==='quantity')return `${prefix}的数量格式不正确，请输入数字，最多6位小数`;
    if(item[2]==='expectedProductVersion')return `${prefix}的资料版本失效，请刷新商品目录后重新选择`;
    if(item[2]==='unitId')return `${prefix}的订货单位无效，请刷新商品目录后重新选择`;
    return `${prefix}的信息无效，请刷新商品目录后重新选择`;
  }
  if(issue?.field==='storeId')return '门店信息无效，请重新进入订货页面';
  if(issue?.field==='items')return '请先选择需要订购的商品';
  return '订货信息校验失败，请刷新商品目录后重新核对';
}
