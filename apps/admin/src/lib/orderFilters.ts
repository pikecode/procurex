const beijing = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });

export function inOrderRange(value: unknown, from: string, to: string) {
  if (!from && !to) return true;
  if (typeof value !== 'string') return false;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  const day = beijing.format(date);
  return (!from || day >= from) && (!to || day <= to);
}

export function orderGroup(status: string) {
  if (['NO_SUPPLY', 'WITHDRAWN', 'CANCELED', 'REJECTED', 'SUPERSEDED'].includes(status)) return '已关闭';
  if (['COMPLETED', 'RESOLVED'].includes(status)) return '已完成';
  if (['DISPUTED', 'REPLENISHING', 'RETURNED', 'OPEN', 'REPLENISH_PENDING'].includes(status)) return '异常与退回';
  return '履约中';
}
