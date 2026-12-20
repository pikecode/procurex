const period = require('./report-period');
const stages = [
  ['', '全部确认流程'], ['SETTLEMENT_PENDING', '待采购发起'], ['MANAGER_REVIEW', '待采购经理审核'],
  ['SUPPLIER_CONFIRM', '待供应商确认'], ['PAYMENT_REQUEST', '待采购请款'], ['FINANCE_REVIEW', '待财务确认'],
  ['PAYMENT_READY', '待登记出纳付款'], ['PAID', '已结清'], ['PURCHASE', '旧单待采购确认'],
  ['CHEF', '旧单待厨政确认'], ['COMPANY_FINANCE', '旧单待公司财务'], ['STORE_FINANCE', '旧单待门店财务'],
  ['DIRECTOR', '旧单待总经理'], ['APPROVED', '旧单确认完成'], ['RETURNED', '旧单已退回']
].map(([id, name]) => ({ id, name }));
const currentMonth = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 7);
function query(month, storeId = '', todo = false) {
  const range = period.month(month);
  return '/periodic-statements?from=' + range.from + '&to=' + range.to + (storeId ? '&storeId=' + encodeURIComponent(storeId) : '') + (todo ? '&todo=true' : '');
}
function filter(rows, stage = '', search = '') {
  const term = search.trim().toLowerCase();
  return rows.filter(row => (!stage || row.stage === stage) && (!term || [row.storeName, row.supplierName, row.statementNo].some(value => String(value || '').toLowerCase().includes(term))));
}
module.exports = { stages, currentMonth, query, filter };
