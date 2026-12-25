const api = require('../../utils/api');
const productDetail = require('../../utils/product-detail');
const quantity = require('../../utils/quantity');
function orderError(error) {
  const messages = { VERSION_CONFLICT: '商品资料已更新，请返回商品目录刷新并重新选择数量。',
    STORE_TEMPLATE_NOT_FOUND: '当前门店未配置有效订货模板，请联系采购配置后再订货。',
    PRODUCT_NOT_IN_CATALOG: '该商品不在当前门店的订货模板中，请刷新商品目录后重新选择。',
    UNIT_CONVERSION_INVALID: '采购单位或数量换算无效，请刷新商品目录后重试。',
    INVALID_ITEM_QUANTITY: '换算后的销售数量不满足起订量或订货倍数。' };
  return messages[error.code] || error.message;
}
const storeView = require('../../utils/store-view');
const today = new Date();
const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
const storeTaskGroups = [{ filter: 'receiving', title: '待收货' }, { filter: 'confirm', title: '待整单确认' }, { filter: 'exception', title: '异常订单' }];
const emptyTaskGroups = () => storeTaskGroups.map(group => ({ ...group, count: 0, items: [] }));

Page({
  toggleLegacyBills() { this.setData({ legacyBills: !this.data.legacyBills }); },
  refreshTasks() { return Promise.all([this.loadOrderTasks(), this.loadNotifications()]); },
  async loadOrderTasks() {
    const sequence = this.taskSequence = (this.taskSequence || 0) + 1;
    const actor = this.data.user.id, storeId = this.data.storeId;
    this.setData({ tasksLoading: true, tasksError: '' });
    try {
      const rows = await api.request('/supplier-orders?includeEvidence=false');
      if (sequence !== this.taskSequence || actor !== this.data.user.id || storeId !== this.data.storeId) return;
      const orders = (Array.isArray(rows) ? rows : []).map(order => ({ ...order, taskStage: storeView.storeOrderStage(order), createdText: storeView.dateText(order.createdAt) }))
        .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0) || String(b.id).localeCompare(String(a.id)));
      const groups = (orders.some(order => order.taskStage === 'recheck')
        ? [{ filter: 'recheck', title: '退回待核对' }, ...storeTaskGroups] : storeTaskGroups)
        .map(group => { const items = orders.filter(order => order.taskStage === group.filter); return { ...group, count: items.length, items: items.slice(0, 5) }; });
      this.setData({ taskOrders: orders, taskOrderGroups: groups, taskPendingCount: groups.reduce((total, group) => total + group.count, 0) });
    } catch (error) {
      if (sequence === this.taskSequence && actor === this.data.user.id && storeId === this.data.storeId) this.setData({ tasksError: error.message });
    } finally { if (sequence === this.taskSequence) this.setData({ tasksLoading: false }); }
  },
  async loadNotifications() {
    const sequence = this.notificationSequence = (this.notificationSequence || 0) + 1;
    const actor = this.data.user.id, storeId = this.data.storeId;
    this.setData({ notificationsLoading: true, notificationsError: '' });
    try {
      const result = await api.request('/notifications');
      if (sequence !== this.notificationSequence || actor !== this.data.user.id || storeId !== this.data.storeId) return;
      this.setData({ notifications: (result.notifications || []).map(item => ({ ...item, createdText: storeView.dateText(item.createdAt) })) });
    } catch (error) {
      if (sequence === this.notificationSequence && actor === this.data.user.id && storeId === this.data.storeId) this.setData({ notificationsError: error.message });
    } finally { if (sequence === this.notificationSequence) this.setData({ notificationsLoading: false }); }
  },
  toggleNotifications() { this.setData({ notificationsExpanded: !this.data.notificationsExpanded }); },
  async openNotification(event) {
    if (this.data.submitting || this.data.receiving || this.data.receiptUploading) return;
    const row = this.data.notifications.find(item => item.id === event.currentTarget.dataset.id);
    if (!row) return;
    const actor = this.data.user.id, storeId = this.data.storeId;
    if (row.status === 'UNREAD') {
      try {
        await api.request(`/notifications/${encodeURIComponent(row.id)}/read`, { method: 'POST' });
        if (actor !== this.data.user.id || storeId !== this.data.storeId) return;
        this.setData({ notifications: this.data.notifications.map(item => item.id === row.id ? { ...item, status: 'READ' } : item) });
      } catch (error) { if (actor === this.data.user.id && storeId === this.data.storeId) this.setData({ notificationsError: error.message }); return; }
    }
    if (this.data.activeView !== 'tasks') return;
    if (row.payload?.type === 'PERIODIC_STATEMENT' && row.payload.statementId) { wx.navigateTo({ url: '/pages/statement-confirmations/index?id=' + encodeURIComponent(row.payload.statementId) }); return; }
    if (row.payload?.supplierOrderId) this.openTaskOrderDetail(row.payload.supplierOrderId);
    else wx.showModal({ title: row.title || '通知', content: row.body || '暂无详细内容', showCancel: false });
  },
  openTaskOrder(event) {
    const id = event.currentTarget.dataset.id;
    if (this.data.taskOrders.some(order => order.id === id)) this.openTaskOrderDetail(id);
  },
  openTaskOrderDetail(id) {
    if (this.data.submitting || this.data.receiving || this.data.receiptUploading) return;
    const storeId = this.data.storeId;
    this.setData({ activeView: 'orders', recordType: 'orders', taskOrderReturn: true, reconciliationOrderReturn: false, selectedRequest: null, selectedRequestId: '', error: '' });
    const open = () => { if (storeId === this.data.storeId && this.data.taskOrderReturn && this.data.activeView === 'orders') this.selectComponent?.('#formal-orders')?.open({ currentTarget: { dataset: { id } } }); };
    if (wx.nextTick) wx.nextTick(open); else open();
  },
  openTaskList(event) {
    if (this.data.submitting || this.data.receiving || this.data.receiptUploading) return;
    const filter = event.currentTarget.dataset.filter;
    if (!['receiving', 'confirm', 'exception', 'recheck'].includes(filter)) return;
    if (!this.data.taskOrderGroups.some(group => group.filter === filter && group.count > 0)) return;
    this.changeView({ currentTarget: { dataset: { view: 'orders' } } });
    const open = () => { if (this.data.activeView === 'orders') this.selectComponent?.('#formal-orders')?.chooseFilter({ currentTarget: { dataset: { filter } } }); };
    if (wx.nextTick) wx.nextTick(open); else open();
  },
  openSettlementLedgers() { if (!this.data.submitting && !this.data.receiving) wx.navigateTo({ url: '/pages/settlement-ledgers/index' }); },
  openReports() { if (!this.data.submitting && !this.data.receiving) wx.navigateTo({ url: '/pages/reports/index' }); },
  callDeliveryContact(event) {
    const phoneNumber = String(event.currentTarget.dataset.phone || '').trim();
    if (phoneNumber) wx.makePhoneCall({ phoneNumber });
  },
  togglePreviewGroup(event) {
    const supplierId = String(event.currentTarget.dataset.supplierId || '');
    const expanded = this.data.expandedSupplierId === supplierId ? '' : supplierId;
    this.setData({ expandedSupplierId: expanded, previewGroups: storeView.previewGroups(this.data.preview, this.data.products, expanded) });
  },
  toggleRequestGroup(event) {
    if (!this.data.selectedRequest) return;
    const supplierId = event.currentTarget.dataset.supplierId;
    const supplierOrders = this.data.selectedRequest.supplierOrders.map(order => order.supplierId === supplierId ? { ...order, open: !order.open } : order);
    this.setData({ selectedRequest: { ...this.data.selectedRequest, supplierOrders } });
  },
  data: {
    activeView: 'tasks',
    taskOrders: [], taskOrderGroups: emptyTaskGroups(), taskPendingCount: null, tasksLoading: false, tasksError: '', taskOrderReturn: false,
    notifications: [], notificationsExpanded: false, notificationsLoading: false, notificationsError: '',
    recordType: 'orders',
    sourceOrderReturn: false,
    formalOrderOpen: false,
    receiptOrigin: null,
    receiptBackText: '‹ 返回待收货批次',
    receiptNormalLoss: false,
    receiptException: false,
    receiptNote: '',
    orderRevision: 0,
    orderStep: 'catalog',
    store: {},
    orderDate: '',
    search: '',
    categoryId: '',
    primaryCategoryId: '',
    catalogScrollTop: 0,
    subcategories: [],
    categories: [],
    visibleProducts: [],
    searchHitNames: [],
    estimatedAmount: '0.00',
    cartCount: 0,
    cartOpen: false,
    previewGroups: [],
    expandedSupplierId: '',
    orderFilter: 'all',
    fundingFilter: 'all',
    filteredRequests: [],
    requestLoading: false,
    pendingOrder: null,
    pendingReceipt: null,
    receiptTodoOrderCount: 0,
    exceptionTodoOrderCount: 0,
    reconciliationMonth: currentMonth,
    reconciliationFilter: 'OPEN',
    reconciliationOrigin: 'reports',
    reconciliationStatements: [],
    visibleReconciliationStatements: [],
    reconciliationTotal: '0.00',
    selectedReconciliationStatement: null,
    reconciliationLoading: false,
    reconciliationDetailLoading: false,
    reconciliationOrderReturn: false,
    canWrite: false,
    multiStore: false, storeOptions: [], storeIndex: 0, switchingStore: false,
    catalogLoaded: false,
    catalogRefreshing: false,
    templateMissing: false,
    catalogError: '',
    user: {},
    roleText: '未登录',
    storeId: '',
    productId: '',
    products: [],
    productIndex: -1,
    quantity: '10',
    cart: [],
    selectedRequest: null,
    selectedShipment: null,
    receiptItems: [],
    receiptEvidence: [],
    receiptEvidenceReady: false,
    receiptUploading: false,
    receiptHasDifference: false,
    receiptCanSubmit: false,
    shipmentLoading: false,
    requests: [],
    account: null,
    ledgers: [],
    shipmentId: '',
    shortReceivedQuantity: '0',
    shipmentTodos: [],
    discrepancies: [],
    visibleReceiptDifferences: [],
    receiptDifferencesOnly: false,
    resolvingDiscrepancy: false,
    reportRange: {
      from: '2026-09-01',
      to: '2026-09-30'
    },
    reports: {
      orderAmount: null,
      productQuantity: null
    },
    preview: null,
    checkoutFunding: {},
    created: null,
    receiptResult: null,
    previewing: false,
    submitting: false,
    loading: false,
    accounting: false,
    receiving: false,
    error: ''
  },

  async onShow() {
    const user = api.openWorkspace('store');
    if (!user) return;
    if (productDetail.resume(this, user)) return;
    if (user.roles.some(role => ['REGION_CHEF', 'REGION_MANAGER'].includes(role))) {
      this.setData({ switchingStore: true, error: '' });
      try {
        const stores = await api.request('/auth/store-options');
        if (api.currentUser()?.id !== user.id) return;
        const storeOptions = stores.filter(store => store.status === 'ACTIVE');
        const current = storeOptions.find(store => store.id === user.scope?.storeId) || storeOptions[0];
        if (current?.id !== user.scope?.storeId) api.selectStore(current?.id || '', storeOptions);
        this.setData({ multiStore: true, storeOptions, storeIndex: Math.max(0, storeOptions.findIndex(store => store.id === current?.id)) });
        return this.showStore(api.currentUser());
      } catch (error) { this.setData({ error: error.message }); }
      finally { this.setData({ switchingStore: false }); }
      return;
    }
    this.setData({ multiStore: false, storeOptions: [], storeIndex: 0 });
    return this.showStore(user);
  },

  async chooseStore(event) {
    if (this.data.switchingStore || this.data.loading || this.data.submitting || this.data.receiving || this.data.receiptUploading || this.data.previewing) return;
    const index = Number(event.detail.value), store = this.data.storeOptions[index];
    if (!store || store.id === this.data.storeId) return;
    if (this.data.cart.length) {
      const decision = await new Promise(resolve => wx.showModal({ title: '切换门店', content: '当前订货清单将清空，是否切换？', success: resolve, fail: () => resolve({ confirm: false }) }));
      if (!decision.confirm) return;
    }
    try {
      api.selectStore(store.id, this.data.storeOptions);
      this.setData({ storeIndex: index });
      return this.showStore(api.currentUser());
    } catch (error) { this.setData({ error: error.message }); }
  },

  showStore(user) {
    const scopedStoreId = user.scope && user.scope.storeId;
    const changedStore = this.data.user.id !== user.id || this.data.storeId !== scopedStoreId;
    if (changedStore) {
      this.sourceOrderId = '';
      this.setData({ formalOrderOpen: false, receiptOrigin: null, receiptException: false, discrepancies: [], visibleReceiptDifferences: [], receiptDifferencesOnly: false });
      this.setData({ recordType: 'orders', sourceOrderReturn: false, reconciliationOrderReturn: false, taskOrderReturn: false,
        taskOrders: [], taskOrderGroups: emptyTaskGroups(), taskPendingCount: null, tasksError: '', notifications: [], notificationsError: '', notificationsExpanded: false });
      this.taskSequence = (this.taskSequence || 0) + 1;
      this.notificationSequence = (this.notificationSequence || 0) + 1;
      this.catalogRequestSequence = (this.catalogRequestSequence || 0) + 1;
      this.receiptUploadSequence = (this.receiptUploadSequence || 0) + 1;
      this.setData({ cart: [], cartOpen: false, requests: [], account: null, ledgers: [], products: [], visibleProducts: [], productId: '', productIndex: -1, primaryCategoryId: '', categoryId: '', categories: [], subcategories: [],
        created: null, preview: null, selectedRequest: null, selectedShipment: null, shipmentId: '', receiptItems: [], receiptEvidence: [], receiptEvidenceReady: false, receiptUploading: false, shipmentTodos: [], receiptTodoOrderCount: 0, exceptionTodoOrderCount: 0, discrepancies: [], receiptResult: null,
        reports: { orderAmount: null, productQuantity: null }, reconciliationStatements: [], visibleReconciliationStatements: [], selectedReconciliationStatement: null, reconciliationTotal: '0.00', orderStep: 'catalog', pendingOrder: null, pendingReceipt: null, store: {}, catalogLoaded: false, templateMissing: false });
      this.reconciliationSequence = (this.reconciliationSequence || 0) + 1;
    }
    const canWrite = (user.roles || []).includes('STORE');
    this.setData({
      user,
      roleText: user.roles.some(role => ['REGION_CHEF', 'REGION_MANAGER'].includes(role)) ? (user.roles.includes('REGION_MANAGER') ? '区域经理' : '区域厨政经理') : canWrite ? '厨政经理' : '门店财务',
      activeView: changedStore || (!canWrite && ['order', 'receive'].includes(this.data.activeView)) ? 'tasks' : this.data.activeView,
      storeId: scopedStoreId || '', canWrite,
      orderDate: storeView.dateText(new Date().toISOString(), false), reportRange: storeView.monthRange()
    });
    const saved = wx.getStorageSync && wx.getStorageSync(`procurex-order-${user.id}-${scopedStoreId}`);
    if (saved && saved.key && saved.body && saved.body.storeId === scopedStoreId) this.setData({ pendingOrder: saved, orderStep: 'confirm' });
    const receipt = wx.getStorageSync && wx.getStorageSync(`procurex-receipt-${user.id}-${scopedStoreId}`);
    if (receipt && receipt.key && receipt.shipmentId && receipt.body) this.setData({ pendingReceipt: receipt, activeView: 'receive',
      receiptOrigin: receipt.origin || null, receiptBackText: receipt.origin?.kind === 'order' ? '‹ 返回订单详情' : receipt.origin?.kind === 'request' ? '‹ 返回下货单详情' : '‹ 返回待收货批次' });
    this.refreshCatalogView();
    if (!scopedStoreId && user.roles.some(role => ['REGION_CHEF', 'REGION_MANAGER'].includes(role))) { this.setData({ loading: false, error: '暂无启用的授权门店，请联系管理员' }); return; }
    const loading = this.loadWork();
    if (this.requestToRefresh) {
      const id = this.requestToRefresh; this.requestToRefresh = '';
      this.selectRequest({ currentTarget: { dataset: { id } } });
    }
    return loading;
  },

  changeView(event) {
    if (this.data.submitting || this.data.receiving || this.data.receiptUploading) return;
    const view = event.currentTarget.dataset.view;
    if (!this.data.canWrite && ['order', 'receive'].includes(view)) return;
    if (!['tasks', 'orders', 'reports', 'mine', 'order', 'receive', 'account', 'reconciliation'].includes(view)) return;
    this.setData({ reconciliationOrderReturn: false, taskOrderReturn: false });
    const reconciliationOrigin = view === 'reconciliation' && this.data.activeView !== 'reconciliation' ? this.data.activeView : this.data.reconciliationOrigin;
    // 与采购/供应商一致：切换工作区视图时先退出下钻详情，
    // 否则「订单 → 详情 → 我的 → 订单」会把用户弹回刚才那张详情。
    if (view !== this.data.activeView) {
      this.sourceOrderId = '';
      this.setData({ selectedRequest: null, selectedRequestId: '', selectedShipment: null, shipmentId: '',
        receiptItems: [], receiptEvidence: [], receiptEvidenceReady: false, receiptOrigin: null, receiptResult: null, receiptDifferencesOnly: false, visibleReceiptDifferences: this.data.discrepancies });
    }
    const returningToOrder = view === 'order' && this.data.activeView !== 'order';
    this.setData({ activeView: view, error: '', sourceOrderReturn: false, reconciliationOrigin });
    if (returningToOrder && this.data.storeId) this.loadCatalog();
    if (['mine', 'account'].includes(view) && this.data.storeId) this.loadAccount();
    if (view === 'reports' && this.data.storeId) { this.loadAccount(); this.loadReports(false); }
    if (view === 'tasks') { this.loadOrderTasks(); this.loadNotifications(); }
    if (view === 'reconciliation') this.loadReconciliationStatements();
  },

  async loadReconciliationStatements() {
    if (!this.data.storeId || this.data.reconciliationLoading) return;
    const storeId = this.data.storeId;
    const sequence = this.reconciliationSequence = (this.reconciliationSequence || 0) + 1;
    this.setData({ reconciliationLoading: true, error: '' });
    try {
      const [supplierBills, companyBills] = await Promise.all([
        api.request(`/direct-statements?storeId=${encodeURIComponent(storeId)}`),
        api.request(`/store-statements?storeId=${encodeURIComponent(storeId)}`)
      ]);
      if (sequence !== this.reconciliationSequence || this.data.storeId !== storeId) return;
      const statements = [...supplierBills.map(item => ({ ...item, statementType: 'DIRECT', settlementTarget: '供应商账期' })),
        ...companyBills.map(item => ({ ...item, statementType: 'STORE', settlementTarget: '公司账期' }))]
        .map(item => ({ ...item, periodText: storeView.statementPeriod(item) }))
        .sort((a, b) => b.periodStart.localeCompare(a.periodStart) || String(a.supplierName || '').localeCompare(String(b.supplierName || '')));
      this.setData({ reconciliationStatements: statements });
      this.filterReconciliationStatements();
    } catch (error) {
      if (sequence === this.reconciliationSequence && this.data.storeId === storeId) this.setData({ error: error.message });
    } finally {
      if (sequence === this.reconciliationSequence) this.setData({ reconciliationLoading: false });
    }
  },
  filterReconciliationStatements() {
    const month = this.data.reconciliationMonth;
    const filter = this.data.reconciliationFilter;
    const statements = this.data.reconciliationStatements.filter(item => item.periodStart.startsWith(month) &&
      (filter === 'ALL' || item.settlementStatus === filter));
    const total = statements.reduce((sum, item) => sum + Math.round(Number(item.payableAmount || 0) * 100), 0);
    this.setData({ visibleReconciliationStatements: statements, reconciliationTotal: (total / 100).toFixed(2) });
  },
  changeReconciliationMonth(event) {
    const month = String(event.detail.value || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) return;
    this.setData({ reconciliationMonth: month, selectedReconciliationStatement: null });
    this.filterReconciliationStatements();
  },
  changeReconciliationFilter(event) {
    this.setData({ reconciliationFilter: event.currentTarget.dataset.filter, selectedReconciliationStatement: null });
    this.filterReconciliationStatements();
  },
  async selectReconciliationStatement(event) {
    const { id, type } = event.currentTarget.dataset;
    const sequence = this.reconciliationSequence = (this.reconciliationSequence || 0) + 1;
    this.setData({ selectedReconciliationStatement: null, reconciliationDetailLoading: true, error: '' });
    try {
      const detail = await api.request(`/${type === 'DIRECT' ? 'direct-statements' : 'store-statements'}/${encodeURIComponent(id)}`);
      if (sequence !== this.reconciliationSequence) return;
      this.setData({ selectedReconciliationStatement: { ...detail, lines: (detail.lines || []).map(line => ({ ...line, shippedDate: storeView.dateText(line.firstShippedAt) })), statementType: type, settlementTarget: type === 'DIRECT' ? '供应商账期' : '公司账期', periodText: storeView.statementPeriod(detail) } });
    } catch (error) {
      if (sequence === this.reconciliationSequence) this.setData({ error: error.message });
    } finally {
      if (sequence === this.reconciliationSequence) this.setData({ reconciliationDetailLoading: false });
    }
  },
  closeReconciliationStatement() {
    this.reconciliationSequence = (this.reconciliationSequence || 0) + 1;
    this.setData({ selectedReconciliationStatement: null, reconciliationDetailLoading: false, reconciliationOrderReturn: false });
  },
  openReconciliationOrder(event) {
    if (this.data.submitting || this.data.receiving || this.data.receiptUploading || this.data.reconciliationDetailLoading) return;
    const id = event.currentTarget.dataset.id;
    if (!id || !this.data.selectedReconciliationStatement?.lines?.some(line => line.supplierOrderId === id)) return;
    const storeId = this.data.storeId;
    this.setData({ activeView: 'orders', recordType: 'orders', reconciliationOrderReturn: true,
      selectedRequest: null, selectedRequestId: '', sourceOrderReturn: false, taskOrderReturn: false, error: '' });
    const open = () => {
      if (this.data.storeId !== storeId || !this.data.reconciliationOrderReturn || this.data.activeView !== 'orders' || this.data.recordType !== 'orders') return;
      this.selectComponent?.('#formal-orders')?.open({ currentTarget: { dataset: { id } } });
    };
    if (wx.nextTick) wx.nextTick(open); else open();
  },
  closeReconciliation() {
    this.closeReconciliationStatement();
    this.setData({ activeView: this.data.reconciliationOrigin || 'reports' });
  },

  async refreshOrderCatalog() {
    if (this.data.catalogRefreshing || !this.data.storeId || this.data.submitting || this.data.previewing) return;
    this.setData({ catalogRefreshing: true });
    try {
      await this.loadCatalog();
    } finally {
      this.setData({ catalogRefreshing: false });
    }
  },

  changeRecordType(event) {
    this.sourceOrderId = '';
    this.closeRequest();
    this.setData({ recordType: event.currentTarget.dataset.type });
  },
  openOrderSource(event) {
    this.sourceOrderId = event.detail.orderId;
    this.setData({ recordType: 'requests', sourceOrderReturn: true });
    this.selectRequest({ currentTarget: { dataset: { id: event.detail.id } } });
  },
  orderDetailChanged(event) {
    const open = Boolean(event.detail.open);
    if (open !== this.data.formalOrderOpen) this.setData({ formalOrderOpen: open, ...(!open ? { receiptResult: null } : {}) });
    if (!open && this.data.reconciliationOrderReturn && this.data.activeView === 'orders' && this.data.recordType === 'orders') {
      this.setData({ activeView: 'reconciliation', reconciliationOrderReturn: false, error: '' });
    }
    if (!open && this.data.taskOrderReturn && this.data.activeView === 'orders' && this.data.recordType === 'orders') {
      this.setData({ activeView: 'tasks', taskOrderReturn: false, error: '' });
      this.loadOrderTasks();
    }
  },
  openOrderDifferences(event) {
    if (!this.data.canWrite) return;
    const orderId = event.detail.orderId;
    this.setData({ activeView: 'receive', receiptOrigin: { kind: 'order', orderId }, receiptBackText: '‹ 返回订单详情',
      receiptDifferencesOnly: true, visibleReceiptDifferences: this.data.discrepancies.filter(item => item.supplierOrderId === orderId), selectedShipment: null, receiptResult: null, error: '' });
    if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 });
  },
  openOrderReceipt(event) { return this.selectShipment({ currentTarget: { dataset: { id: event.detail.id, orderId: event.detail.orderId, origin: 'order' } } }); },
  openReceiptOrder() {
    if (this.data.receiving || this.data.receiptUploading || this.data.pendingReceipt) return;
    const id = this.data.selectedShipment?.supplierOrderId || this.data.receiptResult?.supplierOrderId || this.data.receiptOrigin?.orderId;
    if (!id) return;
    const promptFinalize = this.data.receiptResult?.status === 'RECEIVED' && !this.data.receiptResult?.finalizePromptConsumed;
    this.setData({ activeView: 'orders', recordType: 'orders', selectedRequest: null, selectedRequestId: '', sourceOrderReturn: false,
      selectedShipment: null, shipmentId: '', receiptItems: [], receiptEvidence: [], receiptEvidenceReady: false, receiptOrigin: null, receiptDifferencesOnly: false, error: '' });
    const open = () => {
      const component = this.selectComponent?.('#formal-orders');
      if (!component) return;
      if (promptFinalize) this.setData({ receiptResult: { ...this.data.receiptResult, finalizePromptConsumed: true } });
      return component.open({ currentTarget: { dataset: { id, promptFinalize } } });
    };
    if (wx.nextTick) wx.nextTick(open); else open();
  },
  async loadStoreProfile() {
    const storeId = this.data.storeId;
    if (!storeId) return;
    try {
      const store = await api.request(`/stores/${encodeURIComponent(storeId)}`);
      if (this.data.storeId === storeId) this.setData({ store });
    } catch (error) { if (this.data.storeId === storeId) this.setData({ error: error.message }); }
  },

  refreshCatalogView() {
    const search = this.data.search.trim().toLowerCase();
    const products = this.data.products.map(product => ({ ...product,
      displayPrice: product.unitIndex === 1 ? product.purchaseSalesPrice || '' : product.salesPrice,
      displayUnitName: product.unitIndex === 1 ? product.purchaseUnitName : product.unitName,
      cartQuantity: (this.data.cart.find(line => line.productId === product.id) || {}).quantity || '0' }));
    const categories = [{ id: '', name: '全部商品' }];
    for (const product of products) {
      const id = product.categoryParentId || product.categoryId;
      if (id && !categories.some(item => item.id === id)) categories.push({ id, name: product.categoryParentName || product.categoryName || '未分类' });
    }
    const primaryCategoryId = categories.some(item => item.id === this.data.primaryCategoryId) ? this.data.primaryCategoryId : '';
    const subcategories = [];
    for (const product of products) if (primaryCategoryId && product.categoryParentId === primaryCategoryId && !subcategories.some(item => item.id === product.categoryId)) subcategories.push({ id: product.categoryId, name: product.categoryName || '未分类' });
    const categoryId = subcategories.some(item => item.id === this.data.categoryId) ? this.data.categoryId : '';
    const visibleProducts = products.filter(product => (!primaryCategoryId || (product.categoryParentId || product.categoryId) === primaryCategoryId) && (!categoryId || product.categoryId === categoryId) && (!search || `${product.name} ${product.sku || ''}`.toLowerCase().includes(search)));
    const estimated = this.data.cart.reduce((total, line) => {
      const product = products.find(product => product.id === line.productId);
      const ratio = product?.purchaseUnitConversion && line.unitId === product.purchaseUnitConversion.purchaseUnitId ? Number(product.purchaseUnitConversion.salesUnitsPerPurchaseUnit) : 1;
      return total + Number(line.quantity) * ratio * Number(product && product.salesPrice || 0);
    }, 0);
    // While searching, name the categories the results actually span so the sidebar highlight stays meaningful.
    const searchHit = search.trim().toLowerCase();
    const hitNames = searchHit ? [...new Set(products.filter(product => `${product.name} ${product.sku || ''}`.toLowerCase().includes(searchHit)).map(product => product.categoryName).filter(Boolean))] : [];
    this.setData({ categories, primaryCategoryId, categoryId, subcategories: subcategories.length ? [{ id: '', name: '全部' }, ...subcategories] : [], visibleProducts, searchHitNames: hitNames, cartCount: this.data.cart.length, estimatedAmount: estimated.toFixed(2) });
  },

  onCatalogScroll(event) { this.data.catalogScrollTop = event.detail.scrollTop; },
  openCatalogDetail(event) { productDetail.open(this, this.data.products.find(row => row.id === event.currentTarget.dataset.id)); },
  onSearch(event) { this.setData({ search: event.detail.value, primaryCategoryId: '', categoryId: '', catalogScrollTop: 0 }); this.refreshCatalogView(); },
  chooseCategory(event) { this.setData({ categoryId: event.currentTarget.dataset.id, search: '', catalogScrollTop: 0 }); this.refreshCatalogView(); },
  choosePrimaryCategory(event) { this.setData({ primaryCategoryId: event.currentTarget.dataset.id, categoryId: '', search: '', catalogScrollTop: 0 }); this.refreshCatalogView(); },
  clearCatalogFilter() { this.setData({ search: '', primaryCategoryId: '', categoryId: '', catalogScrollTop: 0 }); this.refreshCatalogView(); },
  toggleCart() { this.setData({ cartOpen: !this.data.cartOpen }); },
  keepSheetOpen() {},
  chooseProductUnit(event) {
    if (this.data.submitting || this.data.previewing || this.data.pendingOrder) return;
    const product = this.data.products.find(item => item.id === event.currentTarget.dataset.id);
    if (!product || !product.purchaseUnitConversion) return;
    const unitIndex = Number(event.detail.value);
    if (![0, 1].includes(unitIndex) || unitIndex === product.unitIndex) return;
    this.setData({ products: this.data.products.map(item => item.id === product.id ? { ...item, unitIndex } : item),
      cart: this.data.cart.filter(item => item.productId !== product.id), preview: null, error: '' });
    this.refreshCatalogView();
  },
  openPendingOrder() { this.setData({ activeView: 'order', orderStep: 'confirm', error: '' }); },
  openProfile() { if (!this.data.submitting && !this.data.receiving) wx.navigateTo({ url: '/pages/profile/index?kind=store' }); },
  backToCatalog() { if (!this.data.submitting && !this.data.pendingOrder) this.setData({ orderStep: 'catalog', error: '' }); },
  closeRequest() {
    this.requestImageSequence = (this.requestImageSequence || 0) + 1;
    const orderId = this.sourceOrderId;
    this.sourceOrderId = '';
    this.setData({ selectedRequest: null, selectedRequestId: '', requestLoading: false, sourceOrderReturn: false, ...(orderId ? { recordType: 'orders' } : {}) });
    if (orderId) {
      const open = () => { const center = this.selectComponent('#formal-orders'); if (center?.data.active) center.open({ currentTarget: { dataset: { id: orderId } } }); };
      if (wx.nextTick) wx.nextTick(open); else open();
    }
  },
  closeShipment() {
    if (this.data.receiving || this.data.pendingReceipt || this.data.receiptUploading) return;
    const origin = this.data.receiptOrigin;
    if (origin?.kind === 'order') { this.openReceiptOrder(); return; }
    const refreshRequest = origin?.kind === 'request' && this.data.receiptResult;
    const hadDetail = Boolean(this.data.selectedShipment || this.data.shipmentLoading || this.data.receiptResult);
    this.setData({ selectedShipment: null, shipmentId: '', shipmentLoading: false, receiptItems: [], receiptEvidence: [], receiptEvidenceReady: false, receiptResult: null, receiptException: false, receiptOrigin: null, error: '' });
    if (origin?.kind === 'request') this.setData({ activeView: 'orders', recordType: 'requests' });
    else if (!hadDetail) this.changeView({ currentTarget: { dataset: { view: 'orders' } } });
    if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 });
    if (refreshRequest && origin.requestId) return this.selectRequest({ currentTarget: { dataset: { id: origin.requestId } } });
  },

  updateCart(product, value) {
    if (!this.data.canWrite || this.data.templateMissing || this.data.submitting || this.data.previewing || this.data.pendingOrder) return;
    try {
      if (product.canOrder === false) throw new Error('该商品暂不可订货');
      const normalized = String(value).trim();
      const purchase = product.unitIndex === 1 && product.purchaseUnitConversion;
      const amount = quantity.canonical(normalized, { allowZero: true, min: purchase || Number(normalized) === 0 ? undefined : product.minOrderQty, multiple: purchase ? undefined : product.orderMultiple });
      const cart = this.data.cart.filter(line => line.productId !== product.id);
      if (Number(amount) > 0) cart.push({ productId: product.id, name: product.name, unitName: purchase ? product.purchaseUnitName : product.unitName || '', quantity: amount,
        ...(product.purchaseUnitConversion ? { unitId: purchase ? product.purchaseUnitConversion.purchaseUnitId : product.baseUnitId, expectedProductVersion: product.version } : {}) });
      this.setData({ cart, preview: null, error: '' });
      this.refreshCatalogView();
    } catch (error) { this.setData({ error: error.message }); }
  },

  stepProduct(event) {
    const product = this.data.products.find(product => product.id === event.currentTarget.dataset.id);
    if (!product) return;
    const line = this.data.cart.find(line => line.productId === product.id);
    const purchase = product.unitIndex === 1 && product.purchaseUnitConversion;
    try { this.updateCart(product, quantity.step(line && line.quantity || '0', purchase ? '1' : product.orderMultiple, purchase ? '1' : product.minOrderQty, Number(event.currentTarget.dataset.direction))); }
    catch (error) { this.setData({ error: error.message }); }
  },

  setProductQuantity(event) {
    const product = this.data.products.find(product => product.id === event.currentTarget.dataset.id);
    if (product) this.updateCart(product, event.detail.value);
  },

  filterOrders(event) { this.setData({ orderFilter: event.currentTarget.dataset.filter }); this.refreshOrders(); if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 }); },
  filterFunding(event) { this.setData({ fundingFilter: event.detail.value ? 'unpaid' : 'all' }); this.refreshOrders(); },
  nextOrders() { this.refreshOrders((this.data.orderLimit || 10) + 10); },
  onOrderSearch(event) { this.setData({ orderSearch: event.detail.value }); this.refreshOrders(); },
  clearOrderFilter() { this.setData({ orderSearch: '', orderFilter: 'all', fundingFilter: 'all' }); this.refreshOrders(); },
  refreshOrders(limit = 10) {
    const search = String(this.data.orderSearch || '').trim().toLowerCase();
    const filtered = this.data.requests.filter(order => (this.data.orderFilter === 'all' || storeView.orderStage(order) === this.data.orderFilter) &&
      (this.data.fundingFilter === 'all' || order.paymentStatus !== 'PAID') &&
      (!search || String(order.requestNo || '').toLowerCase().includes(search)));
    this.setData({ filteredRequests: filtered.slice(0, limit), orderLimit: limit, orderTotal: filtered.length, moreOrders: filtered.length > limit });
  },

  savePending(kind, value) {
    const key = `procurex-${kind}-${this.data.user.id}-${this.data.storeId}`;
    if (value && wx.setStorageSync) wx.setStorageSync(key, value);
    else if (!value && wx.removeStorageSync) wx.removeStorageSync(key);
  },

  logout() {
    if (this.data.receiving || this.data.receiptUploading || this.data.pendingReceipt) return;
    api.logout();
    wx.redirectTo({ url: '/pages/login/index' });
  },

  onInput(event) {
    this.setData({ [event.currentTarget.dataset.field]: event.detail.value, preview: null });
  },

  async selectShipment(event) {
    if (this.data.receiving || this.data.pendingReceipt || this.data.receiptUploading) return;
    const shipmentId = event.currentTarget.dataset.id;
    const source = event.currentTarget.dataset;
    const origin = source.origin === 'order' ? { kind: 'order', orderId: source.orderId }
      : this.data.activeView === 'orders' && this.data.selectedRequest ? { kind: 'request', requestId: this.data.selectedRequest.id }
        : { kind: 'reminders' };
    this.receiptUploadSequence = (this.receiptUploadSequence || 0) + 1;
    this.setData({ activeView: 'receive', shipmentId, selectedShipment: null, receiptItems: [], receiptEvidence: [], receiptEvidenceReady: false,
      receiptOrigin: origin, receiptBackText: origin.kind === 'order' ? '‹ 返回订单详情' : origin.kind === 'request' ? '‹ 返回下货单详情' : '‹ 返回待收货批次',
      receiptResult: null, receiptNormalLoss: false, receiptException: false, receiptNote: '', receiptDifferencesOnly: false, shipmentLoading: true, error: '' });
    try {
      const selectedShipment = await api.request(`/shipments/${this.data.shipmentId}`);
      if (this.data.shipmentId !== shipmentId) return;
      this.setData({ activeView: 'receive', receiptNormalLoss: selectedShipment.receiptNormalLossOrder === true, receiptException: selectedShipment.receiptHasException === true && !selectedShipment.receiptNormalLossOrder, selectedShipment: { ...selectedShipment, shippedDate: storeView.dateText(selectedShipment.shippedAt), canReceive: (!selectedShipment.receiptExceptionStatus || selectedShipment.receiptExceptionStatus === 'RETURNED') && selectedShipment.items.some(item => !item.receiptLocked) },
        receiptItems: selectedShipment.items.map(item => ({ ...item, receivedQuantity: item.currentReceivedQuantity == null ? item.shippedQuantity : item.currentReceivedQuantity })) });
      if (origin.kind === 'order') this.setData({ receiptOrigin: { ...origin, orderId: selectedShipment.supplierOrderId || origin.orderId } });
      this.refreshReceiptSummary();
      if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 });
    } catch (error) {
      if (this.data.shipmentId === shipmentId) this.setData({ error: error.message });
    } finally {
      if (this.data.shipmentId === shipmentId) this.setData({ shipmentLoading: false });
    }
  },

  chooseShipment(event) {
    const shipment = this.data.shipmentTodos[Number(event.detail.value)];
    if (shipment) this.selectShipment({ currentTarget: { dataset: { id: shipment.id } } });
  },

  toggleReceiptItemException(event) {
    if (!this.data.canWrite || this.data.receiving || this.data.pendingReceipt || this.data.receiptUploading) return;
    const id = event.currentTarget.dataset.id;
    this.setData({ receiptItems: this.data.receiptItems.map(item => item.id === id && !item.receiptLocked ? { ...item, hasException: !item.hasException } : item) });
    this.refreshReceiptSummary();
  },

  async chooseReceiptEvidence() {
    if (!this.data.canWrite || this.data.receiving || this.data.pendingReceipt || this.data.receiptUploading || !this.data.selectedShipment?.canReceive || !this.data.receiptCanSubmit) return;
    const count = 6 - this.data.receiptEvidence.length;
    if (count < 1) return;
    const sequence = this.receiptUploadSequence;
    this.setData({ receiptUploading: true, error: '' });
    try {
      const files = await api.chooseEvidence(count);
      for (const file of files.slice(0, count)) {
        if (sequence !== this.receiptUploadSequence) return;
        if (this.data.receiptEvidence.some(item => item.path === file.path)) continue;
        this.setReceiptEvidence([...this.data.receiptEvidence, { path: file.path, status: 'UPLOADING' }]);
        await this.uploadReceiptEvidence(file.path);
      }
    } catch (error) { if (sequence === this.receiptUploadSequence) this.setData({ error: error.message }); }
    finally { if (sequence === this.receiptUploadSequence) this.setData({ receiptUploading: false }); }
  },

  setReceiptEvidence(files) {
    this.setData({ receiptEvidence: files, receiptEvidenceReady: files.length > 0 && files.every(file => file.status === 'READY' && file.id) });
  },

  async uploadReceiptEvidence(path) {
    const sequence = this.receiptUploadSequence;
    try {
      const file = await api.uploadEvidence(path, 'RECEIPT');
      if (sequence === this.receiptUploadSequence) this.setReceiptEvidence(this.data.receiptEvidence.map(item => item.path === path ? { ...item, ...file, status: 'READY', error: '' } : item));
    } catch (error) {
      if (sequence === this.receiptUploadSequence) this.setReceiptEvidence(this.data.receiptEvidence.map(item => item.path === path ? { ...item, status: 'FAILED', error: error.message } : item));
    }
  },

  async retryReceiptEvidence(event) {
    if (this.data.receiptUploading || this.data.receiving || this.data.pendingReceipt || !this.data.canWrite) return;
    const file = this.data.receiptEvidence[Number(event.currentTarget.dataset.index)];
    if (!file || file.status !== 'FAILED') return;
    const sequence = this.receiptUploadSequence;
    this.setData({ receiptUploading: true });
    try { await this.uploadReceiptEvidence(file.path); } finally { if (sequence === this.receiptUploadSequence) this.setData({ receiptUploading: false }); }
  },

  removeReceiptEvidence(event) {
    if (this.data.receiptUploading || this.data.receiving || this.data.pendingReceipt || !this.data.canWrite) return;
    const index = Number(event.currentTarget.dataset.index);
    this.setReceiptEvidence(this.data.receiptEvidence.filter((_, position) => position !== index));
  },

  async previewReceiptEvidence(event) {
    const file = this.data.selectedShipment?.evidenceFiles?.find(item => item.id === event.currentTarget.dataset.id);
    if (!file) return;
    try { await api.previewEvidence(file); } catch (error) { this.setData({ error: error.message }); }
  },

  onReceiptQuantity(event) {
    if (this.data.receiving || this.data.pendingReceipt) return;
    const receiptItems = this.data.receiptItems.map(item => !item.receiptLocked && item.id === event.currentTarget.dataset.id
      ? { ...item, receivedQuantity: event.detail.value } : item);
    this.setData({ receiptItems });
    this.refreshReceiptSummary();
  },

  refreshReceiptSummary() {
    const shipment = this.data.selectedShipment;
    const receiptItems = this.data.receiptItems.map(item => {
      let quantityError = '';
      try { quantity.validate(item.receivedQuantity, { allowZero: true, max: item.shippedQuantity }); }
      catch (error) { quantityError = error.message.includes('超过') ? `实收不能超过本批发货 ${item.shippedQuantity} ${item.unitName || ''}` : error.message; }
      return { ...item, quantityError, missingQuantity: quantityError ? '0' : quantity.remaining(item.shippedQuantity, item.receivedQuantity), lossRate: !quantityError && Number(item.shippedQuantity) > 0 ? (Number(quantity.remaining(item.shippedQuantity, item.receivedQuantity)) / Number(item.shippedQuantity) * 100).toFixed(2) : '0.00' };
    });
    const invalid = receiptItems.some(item => !item.receiptLocked && item.quantityError);
    this.setData({ receiptItems,
      receiptTrueExceptionCount:receiptItems.filter(item=>item.hasException&&!item.receiptLocked).length,
      receiptException: this.data.receiptException || !this.data.receiptNormalLoss && receiptItems.some(item => !item.receiptLocked && Number(item.missingQuantity) > 0),
      receiptDifferenceCount: receiptItems.filter(item => !item.receiptLocked && !item.quantityError && Number(item.missingQuantity) > 0).length,
      receiptQuantityInvalid: invalid,
      receiptHasDifference: receiptItems.some(item => !item.receiptLocked && Number(item.receivedQuantity) !== Number(item.shippedQuantity)),
      receiptCanSubmit: !!shipment && !invalid && (!shipment.currentReceiptRevision || shipment.receiptExceptionStatus === 'RETURNED' || receiptItems.some(item => !item.receiptLocked && Number(item.receivedQuantity) !== Number(item.currentReceivedQuantity))) });
  },

  fillReceipt() {
    if (this.data.receiving || this.data.pendingReceipt) return;
    this.setData({ receiptNormalLoss: false, receiptException: false, receiptItems: this.data.receiptItems.map(item => item.receiptLocked ? item : { ...item, receivedQuantity: item.shippedQuantity, hasException: false }) });
    this.refreshReceiptSummary();
  },

  markReceiptNormalLoss() {
    if (!this.data.canWrite || this.data.receiving || this.data.pendingReceipt || !this.data.selectedShipment?.canReceive) return;
    this.setData({ receiptNormalLoss: true, receiptException: false, error: '' });
    this.refreshReceiptSummary();
  },

  markReceiptException() {
    if (!this.data.canWrite || this.data.receiving || this.data.pendingReceipt || !this.data.selectedShipment?.canReceive) return;
    this.setData({ receiptNormalLoss: false, receiptException: true, error: '' });
  },

  addToCart() {
    if (this.data.submitting || this.data.previewing || this.data.pendingOrder) return;
    try {
      const product = this.data.products[this.data.productIndex];
      if (!product) throw new Error('请选择商品');
      this.updateCart(product, this.data.quantity);
    } catch (error) {
      this.setData({ error: error.message });
    }
  },

  removeCartItem(event) {
    if (this.data.submitting || this.data.previewing || this.data.pendingOrder) return;
    this.setData({ cart: this.data.cart.filter(item => item.productId !== event.currentTarget.dataset.id), preview: null });
    this.refreshCatalogView();
  },

  selectProduct(event) {
    if (this.data.submitting || this.data.previewing) return;
    const productIndex = Number(event.detail.value);
    const product = this.data.products[productIndex];
    this.setData({ productIndex, productId: product.id, quantity: product.minOrderQty, preview: null });
  },

  async loadCatalog() {
    const sequence = this.catalogRequestSequence = (this.catalogRequestSequence || 0) + 1;
    this.setData({ catalogError: '' });
    try {
      const catalog = await api.request(`/stores/${this.data.storeId}/catalog`);
      if (sequence !== this.catalogRequestSequence) return;
      const products = catalog.items.filter(item => item.product.isActive).map(item => {
        const supplier = item.suppliers[0] || {};
        const cartLine = this.data.cart.find(line => line.productId === item.product.id);
        const optionalText = value => value == null || ['null', 'undefined'].includes(String(value).trim().toLowerCase()) ? '' : String(value).trim();
        return { ...item.product, brand: optionalText(item.product.brand), specification: optionalText(item.product.specification), storageCondition: optionalText(item.product.storageCondition), unitIndex: cartLine?.unitId === item.product.purchaseUnitConversion?.purchaseUnitId && item.product.purchaseUnitConversion ? 1 : 0,
          unitChoices: [item.product.unitName, item.product.purchaseUnitName].filter(Boolean),
          salesPrice: supplier.salesPrice == null ? '' : supplier.salesPrice,
          purchaseSalesPrice: supplier.purchaseSalesPrice == null ? '' : supplier.purchaseSalesPrice,
          supplierName: supplier.supplierName || '配送供应商', supplierId: supplier.supplierId || '',
          deliveryContactPhone: supplier.deliveryContactPhone || '',
          canOrder: item.product.canOrderNow !== false && supplier.salesPrice != null && !!supplier.priceVersionId,
          imageUrl: '', imageFailed: false };
      });
      this.setData({ products, store: catalog.store || {}, catalogLoaded: true, templateMissing: false });
      if (!this.data.pendingOrder) {
        const available = new Set(products.filter(product => product.canOrder).map(product => product.id));
        const cart = this.data.cart.filter(line => available.has(line.productId));
        if (cart.length !== this.data.cart.length && wx.showToast) wx.showToast({ title: '已移除不可订商品', icon: 'none' });
        this.setData({ cart, preview: null, previewGroups: [] });
      }
      this.refreshCatalogView();
      this.loadCatalogImages(products, sequence);
    } catch (error) {
      if (sequence !== this.catalogRequestSequence) return;
      const templateMissing = error.code === 'STORE_TEMPLATE_NOT_FOUND';
      this.setData({ catalogError: templateMissing ? orderError(error) : '商品目录加载失败，请重试', catalogLoaded: false,
        ...(templateMissing ? { templateMissing: true, products: [], cart: [], preview: null, previewGroups: [], productId: '', productIndex: -1,
          cartOpen: false, orderStep: this.data.pendingOrder ? 'confirm' : 'catalog' } : {}) });
      if (templateMissing) this.refreshCatalogView();
    }
  },

  async loadCatalogImages(products, sequence) {
    const images = products.filter(product => product.imageFile);
    for (let index = 0; index < images.length && sequence === this.catalogRequestSequence; index += 4) {
      await Promise.all(images.slice(index, index + 4).map(product => this.loadProductImage(product, sequence)));
    }
  },

  async loadProductImage(product, sequence = this.catalogRequestSequence) {
    if (!product.imageFile) return;
    let imageUrl = '', imageFailed = false;
    try { imageUrl = await api.imagePath(product.imageFile); } catch { imageFailed = true; }
    if (sequence !== this.catalogRequestSequence) return;
    this.setData({ products: this.data.products.map(item => item.id === product.id && item.imageFileId === product.imageFileId ? { ...item, imageUrl, imageFailed } : item) });
    this.refreshCatalogView();
  },

  retryProductImage(event) {
    const product = this.data.products.find(item => item.id === event.currentTarget.dataset.id);
    if (product) this.loadProductImage(product);
  },

  async selectRequest(event) {
    const id = event.currentTarget.dataset.id;
    const imageSequence = this.requestImageSequence = (this.requestImageSequence || 0) + 1;
    this.setData({ recordType: 'requests', selectedRequest: null, selectedRequestId: id, requestLoading: true, error: '' });
    try {
      const detail = await api.request(`/purchase-requests/${id}`);
      if (this.data.selectedRequestId !== id) return;
      const names = new Map(this.data.products.map(product => [product.id, product.name]));
      const items = detail.items.map(item => {
        const productName = item.productName || names.get(item.productId) || '商品';
        const cardProduct = { ...item, id: item.productId, name: productName, imageFileId: item.imageFile?.id || '', imageUrl: '', imageLoading: Boolean(item.imageFile?.id), imageFailed: false };
        return { ...item, productName, imageFileId: cardProduct.imageFileId, imageUrl: '', imageLoading: cardProduct.imageLoading, imageFailed: false, cardProduct };
      });
      const supplierOrders = detail.supplierOrders || [];
      const pendingItems = items.filter(item => !supplierOrders.some(order => order.supplierId === item.supplierId));
      const itemGroups = storeView.requestGroups(items, supplierOrders);
      this.setData({ selectedRequest: { ...detail, originalItemsOpen: false, stage: storeView.orderStage(detail), stageTone: storeView.orderStageTone(detail), submittedDate: storeView.dateText(detail.submittedAt),
        items, pendingItems, supplierOrders: supplierOrders.map(order => {
          const group = itemGroups.find(itemGroup => itemGroup.supplierId === order.supplierId);
          return { ...order, open: group ? group.open : true, items: group ? group.items : [], itemCount: group ? group.itemCount : 0,
            groupAmount: order.salesTotalAmount ?? (group ? group.groupAmount : '0.00'), contactName: group?.contactName || '', contactPhone: group?.contactPhone || '',
            deliveryContactPhone: group?.deliveryContactPhone || order.deliveryContactPhone || '', address: group?.address || '',
            fulfillmentTone: order.rejectionHandled ? 'done' : storeView.statusTone(order.fulfillmentStatus),
            shipments: (order.shipments || []).map(shipment => ({ ...shipment,
              shippedDate: storeView.dateText(shipment.shippedAt), receivedDate: storeView.dateText(shipment.receivedAt) })) };
        }) } });
      this.loadRequestImages(id, items, imageSequence);
    } catch (error) {
      if (this.data.selectedRequestId === id) this.setData({ error: error.message });
    } finally {
      if (this.data.selectedRequestId === id) this.setData({ requestLoading: false });
    }
  },

  editRequest() {
    const detail = this.data.selectedRequest;
    if (!this.data.canWrite || !detail || detail.procurementConfirmedAt || (!detail.returnedToStore && !['PENDING_PROCUREMENT', 'PENDING_FUNDS'].includes(detail.status)) || detail.supplierOrders.length) return;
    this.requestToRefresh = detail.id;
    wx.navigateTo({ url: `/pages/store-request-edit/index?id=${detail.id}` });
  },

  async loadRequestImages(requestId, items, sequence = this.requestImageSequence) {
    const images = items.filter(item => item.imageFile);
    for (let index = 0; index < images.length && sequence === this.requestImageSequence && this.data.selectedRequestId === requestId; index += 4) {
      await Promise.all(images.slice(index, index + 4).map(item => this.loadRequestImage(requestId, item, sequence)));
    }
  },

  async loadRequestImage(requestId, item, sequence = this.requestImageSequence) {
    if (!item.imageFile) return;
    let imageUrl = '', imageFailed = false;
    try { imageUrl = await api.imagePath(item.imageFile); } catch { imageFailed = true; }
    if (sequence !== this.requestImageSequence || this.data.selectedRequestId !== requestId || !this.data.selectedRequest) return;
    const updateItems = rows => rows.map(row => row.productId === item.productId ? { ...row, imageUrl, imageLoading: false, imageFailed,
      cardProduct: { ...row.cardProduct, imageUrl, imageLoading: false, imageFailed } } : row);
    const selectedRequest = this.data.selectedRequest;
    this.setData({ selectedRequest: { ...selectedRequest, items: updateItems(selectedRequest.items), pendingItems: updateItems(selectedRequest.pendingItems || []),
      supplierOrders: selectedRequest.supplierOrders.map(order => ({ ...order, items: updateItems(order.items) })) } });
  },

  retryRequestImage(event) {
    const productId = event.detail.productId;
    const item = this.data.selectedRequest?.items.find(row => row.productId === productId);
    if (item) return this.loadRequestImage(this.data.selectedRequestId, item);
  },

  toggleOriginalRequestItems() {
    const selectedRequest = this.data.selectedRequest;
    if (selectedRequest) this.setData({ selectedRequest: { ...selectedRequest, originalItemsOpen: !selectedRequest.originalItemsOpen } });
  },

  async loadWork() {
    this.setData({ loading: true, error: '' });
    try {
      const tasks = [this.loadRequests(false), this.loadShipments(false), this.loadDiscrepancies(false), this.loadReports(false), this.loadStoreProfile(), this.loadOrderTasks(), this.loadNotifications()];
      if (this.data.storeId) {
        tasks.push(this.loadAccount(false));
        if (this.data.canWrite && this.data.activeView === 'order') tasks.push(this.loadCatalog());
      }
      await Promise.all(tasks);
    } finally {
      this.setData({ loading: false, orderRevision: this.data.orderRevision + 1 });
    }
  },

  async loadRequests(toggleLoading = true) {
    if (toggleLoading) this.setData({ loading: true, error: '' });
    try {
      const requests = await api.request('/purchase-requests?includeEvidence=false');
      this.setData({ requests: Array.isArray(requests) ? requests.map(order => ({ ...order, submittedDate: storeView.dateText(order.submittedAt),
        stage: storeView.orderStage(order), stageTone: storeView.orderStageTone(order), progressText: order.returnedToStore ? '采购已退回 · 请修改后重新提交' : order.status === 'PENDING_FUNDS' ? '等待补足资金 · 采购尚未确认' :
          order.status === 'PENDING_FINANCE' ? '等待采购确认 · 尚未生成供应商订单' : order.rejectedSupplierCount ? '供应商异常处理中 · 等待采购调整' : order.supplierCount ? `已拆分 ${order.supplierCount} 家供应商履约 · ${order.completedSupplierCount || 0} 家完成` : '等待采购确认' })) : [] });
      this.refreshOrders();
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      if (toggleLoading) this.setData({ loading: false });
    }
  },

  async loadShipments(toggleLoading = true) {
    if (toggleLoading) this.setData({ loading: true, error: '' });
    try {
      const actor = this.data.user.id, storeId = this.data.storeId;
      const rows = await api.request('/shipments/pending-receipts');
      if (actor !== this.data.user.id || storeId !== this.data.storeId) return;
      this.setData({ shipmentTodos: (Array.isArray(rows) ? rows : []).map(item => ({ ...item,
        title: `${item.supplierName || '配送供应商'} · ${item.returned ? '重新核对收货' : '待核对收货'}`,
        createdDate: storeView.dateText(item.shippedAt) })) });
      this.refreshStoreTodoCounts();
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      if (toggleLoading) this.setData({ loading: false });
    }
  },

  async loadDiscrepancies(toggleLoading = true) {
    if (!this.data.canWrite) return;
    const actor = this.data.user.id, storeId = this.data.storeId;
    if (toggleLoading) this.setData({ loading: true, error: '' });
    try {
      const rows = await api.request('/discrepancies');
      if (actor !== this.data.user.id || storeId !== this.data.storeId) return;
      const discrepancies = Array.isArray(rows) ? rows : [];
      this.setData({ discrepancies, visibleReceiptDifferences: this.data.receiptDifferencesOnly
        ? discrepancies.filter(item => item.supplierOrderId === this.data.receiptOrigin?.orderId) : discrepancies });
      this.refreshStoreTodoCounts();
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      if (toggleLoading) this.setData({ loading: false });
    }
  },

  refreshStoreTodoCounts() {
    const receiptOrders = new Set(this.data.shipmentTodos.map(item => item.supplierOrderId || item.supplierOrderNo || item.id));
    const exceptionOrders = new Set(this.data.discrepancies.map(item => item.supplierOrderId || item.supplierOrderNo || item.id));
    this.setData({ receiptTodoOrderCount: receiptOrders.size, exceptionTodoOrderCount: exceptionOrders.size });
  },

  async resolveReceiptDiscrepancy(event) {
    if (this.data.resolvingDiscrepancy || !this.data.canWrite) return;
    const row = this.data.discrepancies.find(item => item.id === event.currentTarget.dataset.id);
    const action = event.currentTarget.dataset.action;
    if (!row || row.status !== 'OPEN' || !['REPLENISH', 'ACCEPT'].includes(action)) return;
    const labels = { REPLENISH: '要求供应商补发', ACCEPT: '按实收数量结算' };
    wx.showModal({ title: labels[action], content: `${row.productName} 少收 ${row.missingQuantity}，确认${labels[action]}？`, success: async result => {
      if (!result.confirm) return;
      this.setData({ resolvingDiscrepancy: true, error: '' });
      try {
        await api.request(`/discrepancies/${row.id}/resolve`, { method: 'POST', data: { expectedVersion: row.version, action }, header: { 'idempotency-key': `mini-store-discrepancy-${action}-${Date.now()}` } });
        await this.loadWork();
      } catch (error) { this.setData({ error: error.message }); }
      finally { this.setData({ resolvingDiscrepancy: false }); }
    } });
  },

  async loadAccount(toggleLoading = true) {
    if (!this.data.storeId) {
      this.setData({ error: '请先填写门店 ID' });
      return;
    }
    const actor = this.data.user.id, storeId = this.data.storeId;
    if (toggleLoading) this.setData({ accounting: true, error: '' });
    try {
      const [account, ledgers] = await Promise.all([
        api.request(`/stores/${storeId}/account`),
        api.request(`/stores/${storeId}/ledgers`)
      ]);
      if (actor !== this.data.user.id || storeId !== this.data.storeId) return;
      this.setData({
        account,
        ledgers: Array.isArray(ledgers) ? ledgers.slice(0, 20).map(ledger => ({ ...ledger, occurredDate: storeView.dateText(ledger.occurredAt) })) : []
      });
    } catch (error) {
      if (actor === this.data.user.id && storeId === this.data.storeId) this.setData({ error: error.message });
    } finally {
      if (toggleLoading && actor === this.data.user.id && storeId === this.data.storeId) this.setData({ accounting: false });
    }
  },

  async loadReports(toggleLoading = true) {
    if (toggleLoading) this.setData({ loading: true, error: '' });
    try {
      const range = `from=${this.data.reportRange.from}&to=${this.data.reportRange.to}`;
      const [orderAmount, productQuantity] = await Promise.all([
        api.request(`/reports/order-amounts?${range}`),
        api.request(`/reports/product-quantities?${range}`)
      ]);
      this.setData({ reports: { orderAmount, productQuantity } });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      if (toggleLoading) this.setData({ loading: false });
    }
  },

  orderInput() {
    if (!this.data.storeId) throw new Error('账号尚未绑定门店');
    if (this.data.templateMissing) throw new Error(orderError({ code: 'STORE_TEMPLATE_NOT_FOUND' }));
    if (!this.data.cart.length) throw new Error('请先添加订货商品');
    return {
      storeId: this.data.storeId,
      items: this.data.cart.map(item => ({ productId: item.productId, quantity: quantity.canonical(item.quantity), ...(item.unitId ? { unitId: item.unitId, expectedProductVersion: item.expectedProductVersion } : {}) }))
    };
  },

  async previewOrder() {
    if (!this.data.canWrite || this.data.previewing || this.data.submitting || this.data.pendingOrder) return;
    this.setData({ previewing: true, error: '' });
    try {
      const preview = await api.request('/purchase-requests/preview', {
        method: 'POST',
        data: this.orderInput()
      });
      this.setData({ preview, checkoutFunding: storeView.checkoutFunding(preview), previewGroups: storeView.previewGroups(preview, this.data.products, this.data.expandedSupplierId), orderStep: 'confirm', cartOpen: false });
    } catch (error) {
      this.setData({ error: orderError(error) });
    } finally {
      this.setData({ previewing: false });
    }
  },

  async submitOrder() {
    if (!this.data.canWrite || this.data.submitting) return;
    if (!this.data.pendingOrder && !this.data.preview) { await this.previewOrder(); return; }
    this.setData({ submitting: true, error: '' });
    try {
      if (!this.data.pendingOrder) {
        const latest = await api.request('/purchase-requests/preview', { method: 'POST', data: this.orderInput() });
        if (storeView.previewSignature(latest) !== storeView.previewSignature(this.data.preview)) {
          this.setData({ preview: latest, checkoutFunding: storeView.checkoutFunding(latest), previewGroups: storeView.previewGroups(latest, this.data.products, this.data.expandedSupplierId), error: '报价或资金状态已变化，请重新核对后提交' });
          return;
        }
        const storedShortfall = latest.funding?.stored?.shortfall;
        const creditShortfall = latest.funding?.credit?.shortfall;
        const shortages = [];
        if (Number(storedShortfall) > 0) shortages.push(`储值余额不足，需补充 ¥${Number(storedShortfall).toFixed(2)}`);
        if (Number(creditShortfall) > 0) shortages.push(`挂账额度不足，需补充 ¥${Number(creditShortfall).toFixed(2)}`);
        if (shortages.length) {
          const confirmed = await new Promise((resolve, reject) => wx.showModal({
            title: '资金不足提醒',
            content: `${shortages.join('\n')}\n\n可先提交下货单；资金补足前，采购不能生成订单。`,
            confirmText: '确认提交', cancelText: '返回核对',
            success: result => resolve(result.confirm), fail: () => reject(new Error('无法打开资金提醒，请重试')),
          }));
          if (!confirmed) return;
        }
        const pendingOrder = { key: `mini-store-order-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, body: this.orderInput() };
        this.setData({ pendingOrder }); this.savePending('order', pendingOrder);
      }
      const pending = this.data.pendingOrder;
      const created = await api.request('/purchase-requests', {
        method: 'POST',
        data: pending.body,
        header: { 'idempotency-key': pending.key }
      });
      if (!created.id) { const error = new Error('提交结果尚未确认'); error.uncertain = true; throw error; }
      this.savePending('order', null);
      this.setData({ created, cart: [], preview: null, previewGroups: [], activeView: 'orders', orderStep: 'catalog', pendingOrder: null });
      this.refreshCatalogView();
      await this.loadRequests(false);
      await this.selectRequest({ currentTarget: { dataset: { id: created.id } } });
    } catch (error) {
      if (!error.uncertain) { this.savePending('order', null); this.setData({ pendingOrder: null }); }
      this.setData({ error: error.uncertain ? '提交结果尚未确认，请核对提交结果，勿重复创建订货单' : orderError(error) });
    } finally {
      this.setData({ submitting: false });
    }
  },

  async receiveShipment(event) {
    if (!this.data.canWrite || this.data.receiving || this.data.shipmentLoading || this.data.receiptUploading) return;
    const mode = this.data.pendingReceipt ? this.data.pendingReceipt.mode : event.currentTarget.dataset.mode;
    if (!this.data.selectedShipment && !this.data.pendingReceipt) {
      this.setData({ error: '请先选择待收货单据' });
      return;
    }

    let openCompletedOrder = false;
    this.setData({ receiving: true, error: '', receiptResult: null });
    try {
      const shipment = this.data.selectedShipment;
      const items = this.data.pendingReceipt ? null : this.data.receiptItems.map(item => ({
        shipmentItemId: item.id,
        ...(mode === 'LOSS' ? { hasException: item.hasException === true } : {}),
        receivedQuantity: mode === 'FULL' && !item.receiptLocked ? item.shippedQuantity : quantity.validate(item.receivedQuantity, { allowZero: true, max: item.shippedQuantity })
      }));
      if (!this.data.pendingReceipt && (mode === 'SHORT' || mode === 'LOSS') && !this.data.receiptNote.trim()) throw new Error(mode === 'LOSS' ? '请填写正常损耗说明' : '请填写异常收货备注');
      if (!this.data.pendingReceipt && shipment.currentReceiptRevision > 0 && shipment.receiptExceptionStatus !== 'RETURNED' && this.data.receiptItems.every(item => {
        const next = items.find(line => line.shipmentItemId === item.id);
        return item.currentReceivedQuantity != null && Number(next.receivedQuantity) === Number(item.currentReceivedQuantity);
      })) throw new Error('收货数量未变化，无需重复提交');
      if (!this.data.pendingReceipt) {
        if (!this.data.receiptEvidence.length) throw new Error('请上传收货凭证');
        if (this.data.receiptEvidence.some(file => file.status !== 'READY' || !file.id)) throw new Error('请先完成收货凭证上传');
        const pendingReceipt = { key: `mini-store-receipt-${mode}-${Date.now()}`, mode, shipmentId: this.data.shipmentId, shipmentNo: shipment.shipmentNo,
          supplierOrderId: shipment.supplierOrderId, deliveryState: shipment.deliveryState, origin: this.data.receiptOrigin,
          body: { expectedOrderVersion: shipment.supplierOrderVersion, expectedReceiptRevision: shipment.currentReceiptRevision, items, ...(mode === 'LOSS' ? { normalLossOrder: true, note: this.data.receiptNote.trim() } : mode === 'SHORT' ? { hasException: true, note: this.data.receiptNote.trim() } : {}), ...(this.data.receiptEvidence.length ? { evidenceFileIds: this.data.receiptEvidence.map(file => file.id) } : {}) } };
        this.setData({ pendingReceipt }); this.savePending('receipt', pendingReceipt);
      }
      const pending = this.data.pendingReceipt;
      const receipt = await api.request(`/shipments/${pending.shipmentId}/receipts`, {
        method: 'POST',
        data: pending.body,
        header: { 'idempotency-key': pending.key }
      });
      if (!receipt.id && !receipt.revision) { const error = new Error('收货结果尚未确认'); error.uncertain = true; throw error; }
      this.savePending('receipt', null);
      this.setData({
        shipmentId: '', selectedShipment: null, receiptItems: [], receiptEvidence: [], receiptEvidenceReady: false, pendingReceipt: null,
        receiptResult: {
          supplierOrderId: pending.supplierOrderId, deliveryState: pending.deliveryState,
          title: receipt.receiptNo || receipt.id,
          status: mode === 'SHORT' ? 'SHORT_RECEIVED' : 'RECEIVED',
          detail: pending.deliveryState
            ? mode === 'SHORT' ? '异常收货已提交，等待供应商处理。' : mode === 'LOSS' ? '正常损耗已登记，按本批发货数量结算，请核对整单收货进度。' : '本批实收已登记，请核对整单收货进度。'
            : `发货单 ${pending.shipmentNo} 已提交第 ${receipt.revision} 版收货`
        }
      });
      await this.loadWork();
      openCompletedOrder = Boolean(pending.supplierOrderId);
    } catch (error) {
      if (!error.uncertain) { this.savePending('receipt', null); this.setData({ pendingReceipt: null }); }
      this.setData({ error: error.uncertain ? '收货结果尚未确认，请核对提交结果，勿重复提交' : error.message });
    } finally {
      this.setData({ receiving: false });
    }
    if (openCompletedOrder) this.openReceiptOrder();
  }
});
