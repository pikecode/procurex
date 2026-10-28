const api = require('../../utils/api');
const view = require('../../utils/store-view');
const period = require('../../utils/report-period');

function actor() {
  const user = api.currentUser();
  return user ? JSON.stringify([user.id, user.scope, user.roles]) : '';
}

Page({
  data: { mode: 'month', month: '', quarters: [], quarterIndex: 0, draft: {}, range: {},
    stores: [], suppliers: [], storeIndex: 0, supplierIndex: 0, filters: {},
    loading: false, moreLoading: false, optionsLoading: false, error: '', overview: null, orders: [], cursor: null,
    metric: 'generated', metricLabel: '生成订单', supplierRole: false,
    metrics: [{ id: 'generated', label: '生成订单', amount: 'generatedAmount', count: 'generatedCount' },
      { id: 'completed', label: '已完成', amount: 'completedAmount', count: 'completedCount' },
      { id: 'inProgress', label: '在途订单', amount: 'inProgressAmount', count: 'inProgressCount' },
      { id: 'termForecast', label: '账期订单', amount: 'termForecastAmount' }], tiles: [] },
  onLoad() {
    const today = view.dateText(new Date().toISOString(), false);
    const month = today.slice(0, 7), range = period.month(month);
    this.setData({ month, quarters: period.quarters(today), draft: range, range });
  },
  async onShow() {
    const user = api.currentUser();
    if (!user) { wx.redirectTo({ url: '/pages/login/index' }); return; }
    const sequence = this.sequence = (this.sequence || 0) + 1, identity = actor();
    this.setData({ supplierRole: user.scope?.type === 'SUPPLIER', optionsLoading: true, loading: false, moreLoading: false,
      overview: null, orders: [], cursor: null, tiles: [], error: '', stores: [], suppliers: [], storeIndex: 0, supplierIndex: 0, filters: {} });
    try {
      const options = await api.request('/reports/options');
      if (!this.active(sequence, identity)) return;
      this.setData({ stores: [{ id: '', name: '全部授权门店' }, ...options.stores], suppliers: [{ id: '', name: '全部供应商' }, ...options.suppliers] });
    } catch (error) { if (this.active(sequence, identity)) this.setData({ error: error.message }); return; }
    finally { if (this.active(sequence, identity)) this.setData({ optionsLoading: false }); }
    if (this.active(sequence, identity)) await this.query();
  },
  onHide() { this.sequence = (this.sequence || 0) + 1; },
  onUnload() { this.sequence = (this.sequence || 0) + 1; },
  async onPullDownRefresh() { try { await this.query(); } finally { wx.stopPullDownRefresh(); } },
  active(sequence, identity) { return sequence === this.sequence && identity === actor(); },
  setMode(event) {
    const mode = event.currentTarget.dataset.mode;
    if (!['month', 'quarter', 'custom'].includes(mode)) return;
    const draft = mode === 'month' ? period.month(this.data.month) : mode === 'quarter' ? this.data.quarters[this.data.quarterIndex] : this.data.draft;
    this.setData({ mode, draft: { from: draft.from, to: draft.to } });
  },
  chooseMonth(event) { this.setData({ month: event.detail.value, draft: period.month(event.detail.value) }); },
  chooseQuarter(event) { const index = Number(event.detail.value), row = this.data.quarters[index]; if (row) this.setData({ quarterIndex: index, draft: { from: row.from, to: row.to } }); },
  chooseDate(event) {
    const field = event.currentTarget.dataset.field;
    if (['from', 'to'].includes(field)) this.setData({ draft: { ...this.data.draft, [field]: event.detail.value } });
  },
  chooseEntity(event) {
    const field = event.currentTarget.dataset.field;
    if (['storeIndex', 'supplierIndex'].includes(field)) this.setData({ [field]: Number(event.detail.value) });
  },
  filterQuery() {
    const { range, filters } = this.data;
    return `from=${range.from}&to=${range.to}${filters.storeId ? '&storeId=' + encodeURIComponent(filters.storeId) : ''}${filters.supplierId ? '&supplierId=' + encodeURIComponent(filters.supplierId) : ''}`;
  },
  async query() {
    const invalid = view.reportRangeError(this.data.draft);
    if (invalid) { this.setData({ error: invalid }); return; }
    const sequence = this.sequence = (this.sequence || 0) + 1, identity = actor();
    this.setData({ loading: true, moreLoading: false, error: '', overview: null, orders: [], cursor: null, tiles: [],
      range: { ...this.data.draft }, filters: { storeId: this.data.stores[this.data.storeIndex]?.id || '', supplierId: this.data.suppliers[this.data.supplierIndex]?.id || '' } });
    try {
      const query = this.filterQuery();
      const [overview, activity] = await Promise.all([api.request(`/reports/overview?${query}`), api.request(`/reports/activity?${query}&metric=${this.data.metric}`)]);
      if (!this.active(sequence, identity)) return;
      this.setData({ overview, supplierRole: ['SUPPLY','SUPPLIER_RECEIVABLE'].includes(overview.amountBasis), tiles: this.data.metrics.map(item => ({ ...item, value: overview.totals[item.amount], orderCount: item.count ? overview.totals[item.count] : null })),
        orders: this.decorate(activity.orders), cursor: activity.nextCursor });
    } catch (error) { if (this.active(sequence, identity)) this.setData({ error: error.message }); }
    finally { if (this.active(sequence, identity)) this.setData({ loading: false }); }
  },
  decorate(orders) { return orders.map(order => ({ ...order, open: false,
    settlementText: { STORED_VALUE: '储值', CREDIT: '挂账', COMPANY_TERM: '公司账期', SUPPLIER_TERM: '供应商账期' }[order.settlementMode] || '历史结算方式未记录',
    dateText: view.dateText(this.data.metric === 'completed' ? order.completedAt : order.createdAt),
    items: order.items.map(item => ({ ...item, quantityText: view.decimalText(item.quantity) })) })); },
  async chooseMetric(event) {
    const metric = this.data.metrics.find(item => item.id === event.currentTarget.dataset.id);
    if (!metric || this.data.loading || this.data.moreLoading || this.data.metric === metric.id) return;
    this.setData({ metric: metric.id, metricLabel: metric.label });
    await this.loadOrders(false);
  },
  async loadOrders(more) {
    if (this.data.loading || this.data.moreLoading || !this.data.overview || (more && !this.data.cursor)) return;
    const sequence = this.sequence = (this.sequence || 0) + 1, identity = actor();
    const cursor = more ? this.data.cursor : null;
    this.setData({ moreLoading: true, error: '', orders: more ? this.data.orders.map(order => ({ ...order, items: order.items.map(item => ({ ...item, imageLoading: false })) })) : [], ...(!more ? { cursor: null } : {}) });
    try {
      const result = await api.request(`/reports/activity?${this.filterQuery()}&metric=${this.data.metric}${cursor ? '&cursorDate=' + encodeURIComponent(cursor.date) + '&cursorId=' + encodeURIComponent(cursor.id) : ''}`);
      if (this.active(sequence, identity)) this.setData({ orders: [...(more ? this.data.orders : []), ...this.decorate(result.orders)], cursor: result.nextCursor });
    } catch (error) { if (this.active(sequence, identity)) this.setData({ error: error.message }); }
    finally { if (this.active(sequence, identity)) this.setData({ moreLoading: false }); }
  },
  nextOrders() { return this.loadOrders(true); },
  toggleOrder(event) {
    const id = event.currentTarget.dataset.id;
    const orders = this.data.orders.map(order => order.id === id ? { ...order, open: !order.open } : order);
    this.setData({ orders });
    if (orders.find(order => order.id === id)?.open) this.loadImages(id);
  },
  async loadImages(id) {
    const order = this.data.orders.find(row => row.id === id);
    if (!order) return;
    const sequence = this.sequence, identity = actor();
    const files = [...new Map(order.items.filter(item => item.imageFile && !item.imageUrl && !item.imageLoading).map(item => [item.imageFile.id, item.imageFile])).values()];
    for (const file of files) {
      if (!this.active(sequence, identity)) return;
      this.updateImage(file.id, { imageLoading: true });
      let imageUrl = '', imageFailed = false;
      try { imageUrl = await api.imagePath(file); } catch { imageFailed = true; }
      if (!this.active(sequence, identity)) return;
      this.updateImage(file.id, { imageUrl, imageFailed, imageLoading: false });
    }
  },
  updateImage(id, state) { this.setData({ orders: this.data.orders.map(order => ({ ...order, items: order.items.map(item => item.imageFile?.id === id ? { ...item, ...state } : item) })) }); },
  retryImage(event) {
    const order = this.data.orders.find(row => row.items.some(item => item.id === event.detail.productId));
    if (order) this.loadImages(order.id);
  }
});
