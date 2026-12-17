function dateText(value, withTime = true) {
  if (!value) return '';
  const date = new Date(new Date(value).getTime() + 8 * 60 * 60 * 1000);
  if (Number.isNaN(date.getTime())) return '';
  const pad = number => String(number).padStart(2, '0');
  const day = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  return withTime ? `${day} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}` : day;
}

function decimalText(value) {
  const text = String(value === undefined || value === null ? '' : value);
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}

// Native dialogs cannot use labels.wxs; keep the same decimal-string rounding.
function moneyText(value) {
  if (value === null || value === undefined || value === '') return '—';
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value));
  if (!match) return '—';
  const fraction = (match[3] || '').padEnd(3, '0');
  let digits = match[2] + fraction.slice(0, 2);
  if (fraction[2] >= '5') {
    let carry = 1;
    let rounded = '';
    for (let i = digits.length - 1; i >= 0; i--) {
      const digit = Number(digits[i]) + carry;
      carry = digit >= 10 ? 1 : 0;
      rounded = (digit % 10) + rounded;
    }
    digits = (carry ? '1' : '') + rounded;
  }
  return `${match[1] && Number(digits) !== 0 ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

function orderStage(order) {
  if (order.returnedToStore) return 'returned';
  if (['pending', 'receive', 'completed', 'canceled'].includes(order.fulfillmentStage)) return order.fulfillmentStage;
  if (['CANCELED', 'CANCELLED', 'REJECTED'].includes(order.status)) return 'canceled';
  if (order.rejectedSupplierCount > 0) return 'pending';
  if (order.status === 'COMPLETED' || (order.supplierCount > 0 && order.completedSupplierCount + (order.canceledSupplierCount || 0) === order.supplierCount && order.completedSupplierCount > 0)) return 'completed';
  if (order.supplierCount > 0 && order.canceledSupplierCount === order.supplierCount) return 'pending';
  return ['PENDING_FUNDS', 'PENDING_PROCUREMENT', 'PENDING_FINANCE', 'DRAFT'].includes(order.status) ? 'pending' : 'receive';
}

// Tones mirror labels.wxs: amber for pending, blue for fulfillment, green for completed.
const STAGE_TONES = { pending: 'warn', receive: 'progress', completed: 'done', canceled: 'muted', returned: 'fail' };
function orderStageTone(order) {
  if (order.rejectedSupplierCount > 0) return 'fail';
  return STAGE_TONES[orderStage(order)] || 'muted';
}
const STATUS_TONES = {
  COMPLETED: 'done', SUCCEEDED: 'done', RECEIVED: 'done', PAID: 'done', SETTLED: 'done',
  CANCELED: 'muted', CANCELLED: 'muted', DRAFT: 'muted',
  REJECTED: 'fail', FAILED: 'fail', SHORT_RECEIVED: 'fail', UNPAID: 'fail', SHORTFALL: 'fail', PENDING_FUNDS: 'fail',
  PENDING_FINANCE: 'progress', PENDING_PROCUREMENT: 'progress', PROCESSING: 'progress', PUSHED: 'progress',
  PARTIAL_PUSHED: 'progress', PARTIAL_SHIPPED: 'progress', PARTIAL_PAID: 'progress', OPEN: 'progress',
};
function statusTone(value) { return STATUS_TONES[value] || 'muted'; }
function previewGroups(preview, products, expandedKey) {
  const groups = [];
  for (const line of preview.items || []) {
    const product = products.find(product => product.id === line.productId) || {};
    let group = groups.find(group => group.supplierId === line.supplierId);
    if (!group) {
      group = { supplierId: line.supplierId, supplierName: product.supplierName || '配送供应商', deliveryContactPhone: product.deliveryContactPhone || '', items: [] };
      groups.push(group);
    }
    group.items.push({ ...line, productName: product.name || '商品', unitName: line.unitName || line.unitSnapshot?.salesUnitName || product.unitName || '',
      purchaseInput: Boolean(line.unitSnapshot?.purchaseUnitId && line.unitSnapshot.inputUnitId === line.unitSnapshot.purchaseUnitId) });
  }
  // Keep the first supplier open unless the admin has opened another, so a long order stays scannable.
  return groups.map((group, index) => {
    const total = group.items.reduce((sum, line) => sum + Number(line.salesLineAmount || 0), 0);
    return { ...group, itemCount: group.items.length, groupAmount: total.toFixed(2), open: expandedKey ? expandedKey === group.supplierId : index === 0 };
  });
}

function requestGroups(items, orders) {
  if (!orders.length) return [];
  const groups = [];
  for (const item of items) {
    let group = groups.find(group => group.supplierId === item.supplierId);
    if (!group) {
      const order = orders.find(order => order.supplierId === item.supplierId) || {};
      group = { supplierId: item.supplierId, supplierName: item.supplierName || order.supplierName || '配送供应商',
        contactName: item.supplierContactName || '', contactPhone: item.supplierContactPhone || '',
        deliveryContactPhone: item.deliveryContactPhone || order.deliveryContactPhone || '', address: item.supplierAddress || '', open: groups.length === 0, items: [] };
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups.map(group => ({ ...group, itemCount: group.items.length,
    groupAmount: group.items.reduce((sum, item) => sum + Number(item.salesLineAmount || 0), 0).toFixed(2) }));
}

function previewSignature(preview) {
  return JSON.stringify({ items: (preview.items || []).map(item => [item.productId, item.quantity, item.salesUnitPrice, item.priceVersionId, item.supplyPriceVersionId, item.unitSnapshot]),
    total: preview.totals && preview.totals.salesGoodsAmount, stored: preview.funding && preview.funding.stored,
    credit: preview.funding && preview.funding.credit });
}

function monthRange() {
  const today = dateText(new Date().toISOString(), false);
  const first = today.slice(0, 8) + '01';
  const nextMonth = new Date(first + 'T00:00:00Z');
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  nextMonth.setUTCDate(0);
  return { from: first, to: nextMonth.toISOString().slice(0, 10) };
}

function reportPreset(preset, now = new Date().toISOString()) {
  const today = dateText(now, false);
  const date = new Date(today + 'T00:00:00Z');
  if (preset === 'today') return { from: today, to: today };
  if (preset === 'week') {
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    return { from: date.toISOString().slice(0, 10), to: today };
  }
  if (preset === 'lastMonth') {
    date.setUTCDate(0);
    return { from: date.toISOString().slice(0, 8) + '01', to: date.toISOString().slice(0, 10) };
  }
  return { from: today.slice(0, 8) + '01', to: today };
}

function reportRangeError(range) {
  const valid = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && !Number.isNaN(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
  if (!valid(range.from) || !valid(range.to)) return '请选择有效的开始和结束日期';
  if (range.from > range.to) return '开始日期不能晚于结束日期';
  const limit = new Date(range.from + 'T00:00:00Z');
  limit.setUTCMonth(limit.getUTCMonth() + 3);
  if (range.to > limit.toISOString().slice(0, 10)) return '查询区间不能超过三个月';
  return '';
}

function reportSummary(orderAmount, productQuantity) {
  const cents = value => {
    const [whole, fraction = ''] = String(value || '0').split('.');
    return Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
  };
  const months = orderAmount.months || [];
  return { amount: (months.reduce((total, row) => total + cents(row.totalAmount), 0) / 100).toFixed(2),
    count: months.reduce((total, row) => total + Number(row.orderCount || 0), 0),
    productCount: (productQuantity.products || []).length };
}

function statementPeriod(statement) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(statement.periodStart || '') || !/^\d{4}-\d{2}-\d{2}$/.test(statement.periodEndExclusive || '')) return '';
  const end = new Date(statement.periodEndExclusive + 'T00:00:00Z');
  if (Number.isNaN(end.getTime())) return '';
  end.setUTCDate(end.getUTCDate() - 1);
  return `${statement.periodStart} 至 ${end.toISOString().slice(0, 10)}`;
}

function checkoutFunding(preview) {
  const cents = value => {
    const text = String(value ?? '');
    if (!/^-?\d+(\.\d{1,2})?$/.test(text)) return null;
    const [whole, fraction = ''] = text.replace('-', '').split('.');
    const result = (Number(whole) * 100 + Number(fraction.padEnd(2, '0'))) * (text.startsWith('-') ? -1 : 1);
    return Number.isSafeInteger(result) ? result : null;
  };
  const stored = preview?.funding?.stored;
  const credit = preview?.funding?.credit;
  const required = cents(stored?.required);
  const creditRequired = credit ? cents(credit.required) : 0;
  const available = cents(stored?.available);
  const creditAvailable = cents(credit?.available);
  const total = cents(preview?.totals?.salesGoodsAmount);
  const format = amount => (amount / 100).toFixed(2);
  return {
    usesStored: required !== null && required > 0,
    usesCredit: creditRequired !== null && creditRequired > 0,
    storedRemaining: required !== null && available !== null && available >= required ? format(available - required) : null,
    creditRemaining: creditRequired !== null && creditAvailable !== null && creditAvailable >= creditRequired ? format(creditAvailable - creditRequired) : null,
    termAmount: total !== null && required !== null && creditRequired !== null && total > required + creditRequired ? format(total - required - creditRequired) : null,
  };
}

function storeOrderStage(order) {
  if (order.receiptReviewState === 'PENDING') return 'review';
  if (order.receiptReviewState === 'RETURNED') return 'recheck';
  if (order.status === 'REJECTED') return 'rejected';
  if (order.status === 'CANCELED') return 'closed';
  if (order.deliveryState === 'COMPLETED' || order.status === 'COMPLETED' || (!order.deliveryState && order.fulfillmentStatus === 'COMPLETED')) return 'completed';
  if (order.returnedReceiptCount > 0) return 'recheck';
  if (order.pendingReceiptCount > 0) return 'receiving';
  if (order.openReceiptExceptionCount > 0) return 'exception';
  if (!order.deliveryState && order.receiptExceptionCount > 0) return 'exception';
  if (['DISPUTED', 'DECLINED', 'REPLENISHING'].includes(order.deliveryState)) return 'exception';
  if (order.deliveryState === 'FINISHED' && order.pendingReceiptCount === 0) return 'confirm';
  if (order.deliveryState === 'IN_PROGRESS') return 'shipping';
  if (!order.deliveryState && (order.status === 'PARTIAL_SHIPPED' || order.fulfillmentStatus === 'PARTIAL_SHIPPED')) return 'shipping';
  if (!order.deliveryState && order.fulfillmentStatus === 'CANCELED') return 'closed';
  return ['PUSHED', 'ACCEPTED', 'DRAFT'].includes(order.status) ? 'pending' : 'receiving';
}

module.exports = { dateText, decimalText, moneyText, orderStage, orderStageTone, statusTone, previewGroups, requestGroups, previewSignature, monthRange, statementPeriod, checkoutFunding, reportPreset, reportRangeError, reportSummary, storeOrderStage };
