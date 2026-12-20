const api = require('../../utils/api');
const view = require('../../utils/store-view');
const period = require('../../utils/report-period');
const identity = () => { const user = api.currentUser(); return user ? JSON.stringify([user.id, user.roles, user.scope]) : ''; };
Page({
  data: { billingCategory: 'TERM', detailTab: 'products', paymentFilter: 'all', from: '', to: '', rows: [], visible: [], detailOrder: null, selected: null, loading: false, optionsReady: false, error: '',
    stores: [{ id: '', name: '全部门店' }], suppliers: [{ id: '', name: '全部供应商' }], storeIndex: 0, supplierIndex: 0,
    cycles: ['全部账期', '周结', '半月结', '月结'], cycleIndex: 0, viewModes: ['按账期', '按门店', '按供应商'], viewIndex: 0, orderFilter: 'all', productSearch: '', category: '', categories: ['全部分类'], categoryIndex: 0 },
  onLoad(options = {}) {
    if (options.category === 'OTHER') this.setData({ billingCategory: 'OTHER' });
    this.initialStoreId = options.storeId || '';
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(options.month || '') ? options.month : new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 7);
    const range = period.month(month); this.setData({ from: range.from, to: range.to });
  },
  async onShow() {
    if (!api.currentUser()) { wx.redirectTo({ url: '/pages/login/index' }); return; }
    const sequence = this.sequence = (this.sequence || 0) + 1, actor = identity();
    this.setData({ rows: [], visible: [], detailOrder: null, selected: null, products: [], orders: [], loading: false, optionsReady: false, error: '', storeIndex: 0, supplierIndex: 0, stores: [{ id: '', name: '全部授权门店' }], suppliers: [{ id: '', name: '全部供应商' }] });
    try {
      const options = await api.request('/reports/options');
      if (sequence !== this.sequence || actor !== identity()) return;
      const stores = [{ id: '', name: '全部授权门店' }, ...(options.stores || [])];
      const storeIndex = this.initialStoreId ? stores.findIndex(store => store.id === this.initialStoreId) : 0;
      if (storeIndex < 0) throw new Error('所选门店不在当前授权范围内，请返回重新选择');
      this.setData({ stores, storeIndex, suppliers: [{ id: '', name: '全部供应商' }, ...(options.suppliers || [])], optionsReady: true });
    } catch (error) { if (sequence === this.sequence && actor === identity()) this.setData({ error: error.message }); return; }
    await this.query();
  },
  onHide() { this.sequence = (this.sequence || 0) + 1; this.setData({ loading: false, optionsReady: false, rows: [], visible: [], detailOrder: null, selected: null, products: [], orders: [] }); },
  onUnload() { this.sequence = (this.sequence || 0) + 1; },
  async onPullDownRefresh() { try { await this.query(); } finally { wx.stopPullDownRefresh(); } },
  async query() {
    if (this.data.loading || !this.data.optionsReady) return;
    const rangeError = view.reportRangeError({ from: this.data.from, to: this.data.to });
    if (rangeError) { this.setData({ error: rangeError }); return; }
    const sequence = this.sequence = (this.sequence || 0) + 1, actor = identity();
    this.setData({ loading: true, error: '', detailOrder: null, selected: null });
    const store = this.data.stores[this.data.storeIndex]?.id, supplier = this.data.suppliers[this.data.supplierIndex]?.id;
    try {
      const rows = await api.request(`/reports/settlement-ledgers?category=${this.data.billingCategory}&from=${this.data.from}&to=${this.data.to}${store ? '&storeId=' + encodeURIComponent(store) : ''}${supplier ? '&supplierId=' + encodeURIComponent(supplier) : ''}`);
      if (sequence !== this.sequence || actor !== identity()) return;
      this.setData({ rows: rows.map(row => ({ ...row, orders: row.orders.map(order => ({ ...order, createdText: view.dateText(order.createdAt), shippedText: order.firstShippedAt ? view.dateText(order.firstShippedAt) : '未记录' })) })) }); this.filter();
    } catch (error) { if (sequence === this.sequence && actor === identity()) this.setData({ error: error.message, rows: [], visible: [] }); }
    finally { if (sequence === this.sequence && actor === identity()) this.setData({ loading: false }); }
  },
  async chooseBillingCategory(event) {
    const category = event.currentTarget.dataset.category;
    if (!['TERM', 'OTHER'].includes(category) || category === this.data.billingCategory || this.data.loading) return;
    this.setData({ billingCategory: category, cycleIndex: 0, paymentFilter: 'all', rows: [], visible: [], detailOrder: null, selected: null });
    await this.query();
  },
  choosePayment(event) { this.setData({ paymentFilter: event.currentTarget.dataset.status }); this.filter(); },
  chooseDetailTab(event) { const tab = event.currentTarget.dataset.tab; if (['products', 'quantities', 'orders'].includes(tab)) this.setData({ detailTab: tab }); },
  openProcessing(event) { const id=event?.currentTarget?.dataset?.id;wx.navigateTo({ url: '/pages/statement-confirmations/index'+(id?'?id='+encodeURIComponent(id):'') }); },
  date(event) { if (['from', 'to'].includes(event.currentTarget.dataset.field)) this.setData({ [event.currentTarget.dataset.field]: event.detail.value }); },
  choose(event) { const field = event.currentTarget.dataset.field; if (!['storeIndex', 'supplierIndex', 'cycleIndex', 'viewIndex', 'categoryIndex'].includes(field)) return; this.setData({ [field]: Number(event.detail.value) }); if (field === 'storeIndex') this.initialStoreId = this.data.stores[this.data.storeIndex]?.id || ''; if (field === 'cycleIndex' || field === 'viewIndex') this.filter(); else if (field === 'categoryIndex') this.filterDetail(); },
  filter() {
    const cycle = ['', 'WEEKLY', 'HALF_MONTHLY', 'MONTHLY'][this.data.cycleIndex];
    const rows = this.data.rows.filter(row => (!cycle || row.cycle === cycle) && (this.data.paymentFilter === 'all' || row.paymentStatus === this.data.paymentFilter)).slice();
    if (this.data.viewIndex === 1) rows.sort((a, b) => a.storeName.localeCompare(b.storeName) || b.periodStart.localeCompare(a.periodStart));
    if (this.data.viewIndex === 2) rows.sort((a, b) => a.supplierName.localeCompare(b.supplierName) || b.periodStart.localeCompare(a.periodStart));
    this.setData({ visible: rows });
  },
  open(event) { const selected = this.data.rows.find(row => row.id === event.currentTarget.dataset.id); if (!selected) return; this.setData({ selected, detailTab: 'products', orderFilter: 'all', productSearch: '', categories: ['全部分类', ...new Set(selected.products.map(row => row.categoryName))], categoryIndex: 0 }); this.filterDetail(); },
  openOrder(event) {
    const order = this.data.orders.find(row => row.id === event.currentTarget.dataset.id);
    if (!order || !this.data.selected) return;
    this.setData({ detailOrder: order });
    if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 });
  },
  closeOrder() { this.setData({ detailOrder: null }); },
  back() { this.setData({ detailOrder: null, selected: null }); },
  search(event) { this.setData({ productSearch: event.detail.value }); this.filterDetail(); },
  orderFilter(event) { this.setData({ orderFilter: event.currentTarget.dataset.filter }); this.filterDetail(); },
  filterDetail() {
    const row = this.data.selected; if (!row) return;
    const filter = this.data.orderFilter, category = this.data.categoryIndex ? this.data.categories[this.data.categoryIndex] : '';
    this.setData({ products: row.products.filter(product => product.productName.includes(this.data.productSearch) && (!category || product.categoryName === category)), orders: row.orders.filter(order => filter === 'all' || filter === 'transit' && order.provisional || filter === 'exception' && order.hasException || filter === 'completed' && !order.provisional) });
  }
});
