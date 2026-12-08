export type SaleSchedule = { enabled: boolean; from?: string; to?: string; weekdays?: number[]; windows?: Array<{ start: string; end: string }> };
const dateValid = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
export function parseSaleSchedule(value: unknown): SaleSchedule {
  const fail = (): never => { throw new Error('售卖时间格式无效，请核对日期、星期和时段'); };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  const row = value as SaleSchedule;
  if (typeof row.enabled !== 'boolean') return fail();
  if (!row.enabled) return { enabled: false };
  if ((row.from !== undefined && !dateValid(row.from)) || (row.to !== undefined && !dateValid(row.to)) || (row.from && row.to && row.from > row.to)) return fail();
  if (!Array.isArray(row.weekdays) || !row.weekdays.length || new Set(row.weekdays).size !== row.weekdays.length || row.weekdays.some(day => !Number.isInteger(day) || day < 0 || day > 6)) return fail();
  if (!Array.isArray(row.windows) || !row.windows.length || row.windows.length > 12 || row.windows.some(window => !window || !/^([01]\d|2[0-3]):[0-5]\d$/.test(window.start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(window.end) || window.start === window.end)) return fail();
  return { enabled: true, ...(row.from ? { from: row.from } : {}), ...(row.to ? { to: row.to } : {}), weekdays: [...row.weekdays], windows: row.windows.map(window => ({ start: window.start, end: window.end })) };
}
/** Shanghai time, inclusive dates, half-open windows; overnight hours belong to the starting day. */
export function isWithinSaleSchedule(value: unknown, at = new Date()): boolean {
  if (value == null) return true;
  let row: SaleSchedule; try { row = parseSaleSchedule(value); } catch { return false; }
  if (!row.enabled) return true;
  const local = new Date(at.getTime() + 8 * 3600000);
  const day = local.toISOString().slice(0, 10), time = local.toISOString().slice(11, 16);
  const previous = new Date(local.getTime() - 86400000);
  const allowed = (date: string, weekday: number) => (!row.from || date >= row.from) && (!row.to || date <= row.to) && row.weekdays!.includes(weekday);
  return row.windows!.some(window => window.start < window.end
    ? allowed(day, local.getUTCDay()) && time >= window.start && time < window.end
    : (allowed(day, local.getUTCDay()) && time >= window.start) || (allowed(previous.toISOString().slice(0, 10), previous.getUTCDay()) && time < window.end));
}
