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
    section: 'overview', sections: [{ id: 'overview', label: '总览' }, { id: 'products', label: '商品统计' }, { id: 'statements', label: '账期结算' }],
    products: [], visibleProducts: [], categories: [{ id: '', name: '全部分类' }], categoryIndex: 0, productState: 'all', productSearch: '',
    statements: [], visibleStatements: [], statementState: 'ALL', statementSummary: null, selectedStatement: null, inTransitOrders: [],
    transitExpanded: false, detailOrder: null, detailLoading: false, detailError: '', traceProductId: '', traceProductName: '', traceProductState: 'all', traceProductUnitId: '', supplierBreakdown: [], profit: null,
    metric: 'generated', metricLabel: '下单金额', supplierRole: false,
    metrics: [{ id: 'generated', label: '下单金额', amount: 'generatedAmount', count: 'generatedCount' },
      { id: 'completed', label: '完成金额', amount: 'completedAmount', count: 'completedCount' },
      { id: 'inProgress', label: '在途金额', amount: 'inProgressAmount', count: 'inProgressCount' },
      { id: 'termForecast', label: '账期预计金额', amount: 'termForecastAmount' }], tiles: [] },
  onLoad(options = {}) {
    const today = view.dateText(new Date().toISOString(), false);
    const month = today.slice(0, 7), range = period.month(month);
    this.setData({ section: ['overview', 'products', 'statements', 'profit'].includes(options.section) ? options.section : 'overview', month, quarters: period.quarters(today), draft: range, range });
  },
  async onShow() {
    const user = api.currentUser();
    if (!user) { wx.redirectTo({ url: '/pages/login/index' }); return; }
    const sequence = this.sequence = (this.sequence || 0) + 1, identity = actor();
    this.setData({ director: user.roles?.includes('GENERAL_MANAGER'), directorName: user.displayName || user.username });
    const sections = [{ id: 'overview', label: '总览' }, { id: 'products', label: user.scope?.type === 'SUPPLIER' ? '售出统计' : '商品统计' }, { id: 'statements', label: '账期结算' }];
    if (user.roles?.some(role => ['ADMIN', 'PURCHASER', 'HQ_FINANCE', 'GENERAL_MANAGER'].includes(role))) sections.push({ id: 'profit', label: '利润' });
    this.setData({ sections, section: sections.some(item => item.id === this.data.section) ? this.data.section : 'overview', products: [], visibleProducts: [], statements: [], visibleStatements: [], selectedStatement: null, detailOrder: null, profit: null,
      supplierRole: user.scope?.type === 'SUPPLIER', optionsLoading: true, loading: false, moreLoading: false,
      detailLoading: false, detailError: '', overview: null, orders: [], cursor: null, tiles: [], error: '', stores: [], suppliers: [], storeIndex: 0, supplierIndex: 0, filters: {} });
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
  openLedgers() { wx.navigateTo({ url: '/pages/settlement-ledgers/index' }); },
  async onPullDownRefresh() { try { if (this.data.detailOrder) await this.openOrder({ currentTarget: { dataset: { id: this.data.detailOrder.id } } }); else if (this.data.selectedStatement) await this.openStatement({ currentTarget: { dataset: { id: this.data.selectedStatement.key } } }); else await this.query(); } finally { wx.stopPullDownRefresh(); } },
  active(sequence, identity) { return sequence === this.sequence && identity === actor(); },
  setMode(event) {
    const mode = event.currentTarget.dataset.mode;
    if (!['month', 'quarter', 'custom'].includes(mode)) return;
    const draft = mode === 'month' ? period.month(this.data.month) : mode === 'quarter' ? this.data.quarters[this.data.quarterIndex] : this.data.draft;
    this.setData({ mode, draft: { from: draft.from, to: draft.to } });
  },
  stepMonth(event) {
    const direction = Number(event.currentTarget.dataset.direction);
    if (![1, -1].includes(direction)) return;
    const date = new Date(this.data.month + '-01T00:00:00Z'); date.setUTCMonth(date.getUTCMonth() + direction);
    const month = date.toISOString().slice(0, 7);
    if (month < '2000-01' || month > '2099-12') return;
    this.setData({ month, draft: period.month(month) });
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
      traceProductId: '', traceProductName: '', metricLabel: this.data.metrics.find(row => row.id === this.data.metric)?.label || '下单金额', selectedStatement: null, detailOrder: null, products: [], visibleProducts: [], statements: [], visibleStatements: [], profit: null, inTransitOrders: [], statementSummary: null,
      range: { ...this.data.draft }, filters: { storeId: this.data.stores[this.data.storeIndex]?.id || '', supplierId: this.data.suppliers[this.data.supplierIndex]?.id || '' } });
    try {
      const query = this.filterQuery();
      if (this.data.section === 'products') {
        const result = await api.request(`/reports/product-activity?${query}`);
        if (this.active(sequence, identity)) {
          const categories = new Map();
          for (const row of result.products) {
            if (row.parentCategoryId) categories.set(row.parentCategoryId, { id: row.parentCategoryId, name: row.parentCategoryName });
            categories.set(row.categoryId, { id: row.categoryId, name: row.parentCategoryName ? row.parentCategoryName + ' / ' + row.categoryName : row.categoryName });
          }
          this.setData({ products: result.products, categoryIndex: 0, categories: [{ id: '', name: '全部分类' }, ...categories.values()] });
          this.filterProducts();
        }
        return;
      }
      if (this.data.section === 'statements') {
        const result = await api.request(`/reports/statements?${query}`);
        if (this.active(sequence, identity)) {
          const statements = result.statements.map(row => ({ ...row, key: row.kind + ':' + row.id, periodText: view.statementPeriod(row),
            supplierName: row.supplierName || '供应商', scopeText: row.wholeSupplierBill ? '公司结算 · 跨门店完整账单' : (row.storeName || '授权门店') + ' · ' + (row.kind === 'DIRECT' ? '门店直结' : '公司账期') }));
          this.setData({ statements, statementSummary: result, inTransitOrders: result.inTransitOrders || [] }); this.filterStatements();
        }
        return;
      }
      if (this.data.section === 'profit') {
        const profit = await api.request(`/reports/profit?${query}&dateBasis=firstShippedAt`);
        if (this.active(sequence, identity)) this.setData({ profit });
        return;
      }
      const [overview, activity] = await Promise.all([api.request(`/reports/overview?${query}`), api.request(`/reports/activity?${query}&metric=${this.data.metric}`)]);
      if (!this.active(sequence, identity)) return;
      this.setData({ overview, supplierRole: ['SUPPLY','SUPPLIER_RECEIVABLE'].includes(overview.amountBasis), tiles: this.data.metrics.map(item => ({ ...item, value: overview.totals[item.amount], orderCount: item.count ? overview.totals[item.count] : null })),
        supplierBreakdown: overview.suppliers || [], orders: this.decorate(activity.orders), cursor: activity.nextCursor });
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
      const result = await api.request(`/reports/activity?${this.filterQuery()}&metric=${this.data.metric}${this.data.traceProductId ? '&productId=' + encodeURIComponent(this.data.traceProductId) + '&productState=' + this.data.traceProductState + (this.data.traceProductUnitId ? '&productUnitId=' + encodeURIComponent(this.data.traceProductUnitId) : '') : ''}${cursor ? '&cursorDate=' + encodeURIComponent(cursor.date) + '&cursorId=' + encodeURIComponent(cursor.id) : ''}`);
      if (this.active(sequence, identity)) this.setData({ orders: [...(more ? this.data.orders : []), ...this.decorate(result.orders)], cursor: result.nextCursor });
    } catch (error) { if (this.active(sequence, identity)) this.setData({ error: error.message }); }
    finally { if (this.active(sequence, identity)) this.setData({ moreLoading: false }); }
  },
  openConfirmation(event) { wx.navigateTo({ url: '/pages/statement-confirmations/index?id=' + encodeURIComponent(event.currentTarget.dataset.id) }); },
  openConfirmations() { wx.navigateTo({ url: '/pages/statement-confirmations/index' }); },
  logoutDirector() { api.logout(); wx.reLaunch({ url: '/pages/login/index' }); },
  async changeSection(event) {
    const section = event.currentTarget.dataset.id;
    if (!this.data.sections.some(row => row.id === section) || section === this.data.section) return;
    this.setData({ section, detailOrder: null, selectedStatement: null }); await this.query();
  },
  filterProducts() {
    const category = this.data.categories[this.data.categoryIndex]?.id;
    const state = this.data.productState;
    const search = this.data.productSearch.trim().toLowerCase();
    this.setData({ visibleProducts: this.data.products.filter(row => (!category || row.categoryId === category || row.parentCategoryId === category) &&
      (!search || row.productName.toLowerCase().includes(search)) && (state === 'all' || Number(row[state === 'completed' ? 'completedQuantity' : 'inProgressQuantity']) > 0)) });
  },
  chooseCategory(event) { this.setData({ categoryIndex: Number(event.detail.value) }); this.filterProducts(); },
  chooseProductState(event) { this.setData({ productState: event.currentTarget.dataset.id }); this.filterProducts(); },
  searchProducts(event) { this.setData({ productSearch: event.detail.value }); this.filterProducts(); },
  async traceProduct(event) {
    const row = this.data.products.find(row => row.key === event.currentTarget.dataset.id);
    if (!row || this.data.loading) return;
    const metric = this.data.productState === 'completed' ? 'generated' : this.data.productState === 'inProgress' ? 'inProgress' : 'generated';
    // Product cohort is generated in the chosen period; never switch to completion-date cohort.
    this.setData({ section: 'overview', metric, metricLabel: '商品来源订单', traceProductId: row.productId, traceProductName: row.productName, traceProductState: this.data.productState, traceProductUnitId: row.unitId || '' });
    this.setData({ overview: this.data.overview || {} }); await this.loadOrders(false);
  },
  async clearTrace() { this.setData({ section: 'products', traceProductId: '', traceProductName: '', metric: 'generated', metricLabel: '下单金额' }); await this.query(); },
  async chooseSupplierBreakdown(event) {
    const index = this.data.suppliers.findIndex(row => row.id === event.currentTarget.dataset.id);
    if (index < 0) return;
    this.setData({ supplierIndex: index, metric: 'termForecast', metricLabel: '账期预计金额' }); await this.query();
  },
  toggleTransit() { this.setData({ transitExpanded: !this.data.transitExpanded }); },
  filterStatements() { this.setData({ visibleStatements: this.data.statements.filter(row => this.data.statementState === 'ALL' || row.settlementStatus === this.data.statementState) }); },
  chooseStatementState(event) { this.setData({ statementState: event.currentTarget.dataset.id }); this.filterStatements(); },
  async openStatement(event) {
    const row = this.data.statements.find(row => row.key === event.currentTarget.dataset.id);
    if (!row || this.data.detailLoading) return;
    const sequence = this.sequence, identity = actor(), detailSequence = this.detailSequence = (this.detailSequence || 0) + 1;
    const activeDetail = () => this.active(sequence, identity) && detailSequence === this.detailSequence;
    this.setData({ detailLoading: true, detailError: '', selectedStatement: { ...row, lines: [], products: [] } });
    try {
      const detail = await api.request(`/reports/statements/${row.kind}/${encodeURIComponent(row.id)}`);
      if (activeDetail() && this.data.selectedStatement?.key === row.key) this.setData({ selectedStatement: { ...row, ...detail } });
    } catch (error) { if (activeDetail()) this.setData({ detailError: error.message }); }
    finally { if (activeDetail()) this.setData({ detailLoading: false }); }
  },
  closeStatement() { this.detailSequence = (this.detailSequence || 0) + 1; this.setData({ selectedStatement: null, detailError: '', detailLoading: false }); },
  async openOrder(event) {
    const id = event.currentTarget.dataset.id;
    if (!id || this.data.detailLoading) return;
    const sequence = this.sequence, identity = actor(), detailSequence = this.detailSequence = (this.detailSequence || 0) + 1;
    const activeDetail = () => this.active(sequence, identity) && detailSequence === this.detailSequence;
    this.setData({ detailLoading: true, detailError: '', detailOrder: { id, items: [] } });
    try {
      const order = await api.request(`/supplier-orders/${encodeURIComponent(id)}`);
      if (activeDetail() && this.data.detailOrder?.id === id) {
        this.setData({ detailOrder: order });
        for (const item of order.items || []) {
          const file = item.imageFile || (item.imageFileId ? { id: item.imageFileId } : null);
          if (!file || !activeDetail()) continue;
          let imageUrl = '', imageFailed = false;
          try { imageUrl = await api.imagePath(file); } catch { imageFailed = true; }
          if (activeDetail() && this.data.detailOrder?.id === id) this.setData({ detailOrder: { ...this.data.detailOrder, items: this.data.detailOrder.items.map(row => row.id === item.id ? { ...row, imageUrl, imageFailed, imageLoading: false } : row) } });
        }
      }
    } catch (error) { if (activeDetail()) this.setData({ detailError: error.message }); }
    finally { if (activeDetail()) this.setData({ detailLoading: false }); }
  },
  closeOrder() { this.detailSequence = (this.detailSequence || 0) + 1; this.setData({ detailOrder: null, detailError: '', detailLoading: false }); },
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
