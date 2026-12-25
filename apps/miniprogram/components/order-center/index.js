const api = require('../../utils/api');
const view = require('../../utils/store-view');

function stage(order) {
  return order.prepaymentStage === 'PENDING_PURCHASE_PAYMENT' ? 'payment' : order.prepaymentStage === 'PENDING_SUPPLIER_CONFIRMATION' ? 'supplierConfirm' : view.storeOrderStage(order);
}

const tabs = [{ value: 'all', label: '全部' }, { value: 'recheck', label: '待门店核对' }, { value: 'payment', label: '待采购付款' }, { value: 'supplierConfirm', label: '待供应商确认' }, { value: 'receiving', label: '待收货' }, { value: 'confirm', label: '待整单确认' }, { value: 'review', label: '待采购审核' },
  { value: 'exception', label: '异常处理' }, { value: 'pending', label: '待发货' }, { value: 'shipping', label: '发货中' },
  { value: 'completed', label: '已完成' }, { value: 'rejected', label: '供应商拒单' }, { value: 'closed', label: '已关闭' }];
function orderView(order) {
  const current = stage(order);
  const exceptionLabel = order.deliveryState === 'DISPUTED' || order.pendingSupplierReceiptExceptionCount > 0 ? '待供应商处理'
    : order.deliveryState === 'REPLENISHING' || order.pendingReplenishmentCount > 0 ? '待供应商补发'
      : order.deliveryState === 'DECLINED' ? '按实收处理 · 跟进剩余事项'
        : order.openReceiptExceptionCount > 0 && order.pendingSupplierReceiptExceptionCount === 0 ? '待门店确认异常'
          : order.openReceiptExceptionCount > 0 || order.receiptExceptionCount > 0 ? '收货差异待处理' : '';
  const displayStatus = { review: '待采购审核收货', recheck: '待门店核对', payment: '待采购付款', supplierConfirm: '待供应商确认', pending: '待发货', receiving: '待核对收货', confirm: '待整单确认', shipping: '发货中', completed: '已完成',
    exception: exceptionLabel || '收货差异待处理',
    rejected: '供应商拒单', closed: '已关闭' }[current];
  return { ...order, stage: current, displayStatus, exceptionLabel: ['rejected', 'closed', 'completed'].includes(current) ? '' : exceptionLabel, createdText: view.dateText(order.createdAt) };
}
function sortOrders(orders) {
  return orders.map((order, index) => ({ order, index })).sort((a, b) => {
    const first = Date.parse(a.order.createdAt), second = Date.parse(b.order.createdAt);
    if (Number.isFinite(first) && Number.isFinite(second)) return second - first
      || String(b.order.id).localeCompare(String(a.order.id));
    if (!Number.isFinite(first) && Number.isFinite(second)) return 1;
    if (Number.isFinite(first) && !Number.isFinite(second)) return -1;
    return a.index - b.index;
  }).map(item => item.order);
}

Component({
  properties: {
    active: { type: Boolean, value: false },
    revision: { type: Number, value: 0 },
    mode: { type: String, value: 'store' },
    returnLabel: { type: String, value: '' },
    canReceive: { type: Boolean, value: false },
    canReallocate: { type: Boolean, value: false },
    receiptNotice: { type: Object, value: null }
  },
  data: { orders: [], visible: [], selected: null, selectedId: '', loading: false, detailing: false,
    tabs: tabs.map(tab => ({ ...tab, count: 0 })), statusExpanded: false, statusScrollTarget: 'store-status-all',
    error: '', detailError: '', search: '', filter: 'all', supplierOptions: [{ id: '', name: '全部供应商' }], supplierId: '', supplierIndex: 0, supplierName: '全部供应商',
    storeOptions: [{ id: '', name: '全部门店' }], storeId: '', storeIndex: 0,
    from: '', to: '', dateError: '', limit: 10, total: 0, more: false, showPrices: false,
    deliveryBusy: false, pendingDelivery: false, objectionOpen: false, objectionReason: '', objectionItems: [], paidOverdeliveryItemIds: [], deliveryError: '', detailTab: 'products', orderInfoOpen: false },
  observers: {
    'active, revision': function(active) {
      if (!active) { const hadDetail = Boolean(this.data.selectedId); this.sequence = (this.sequence || 0) + 1; this.detailSequence = (this.detailSequence || 0) + 1; this.setData({ selected: null, selectedId: '', detailing: false }); if (hadDetail) this.triggerEvent('detailchange', { open: false }); return; }
      this.load();
    }
  },
  lifetimes: {
    detached() { this.sequence = (this.sequence || 0) + 1; this.detailSequence = (this.detailSequence || 0) + 1; }
  },
  pageLifetimes: {
    show() {
      if (this.data.active) {
        this.load();
        if (this.data.selectedId) this.open({ currentTarget: { dataset: { id: this.data.selectedId } } });
      }
    },
    hide() { this.sequence = (this.sequence || 0) + 1; this.detailSequence = (this.detailSequence || 0) + 1; }
  },
  methods: {
    async prepaymentChanged() { const id=this.data.selectedId; await this.load(); if(id) await this.open({currentTarget:{dataset:{id}}}); this.triggerEvent("paymentchanged"); },
    refresh() { return this.load(true); },
    async load(fresh = false) {
      this.syncDeliveryCommand();
      const sequence = this.sequence = (this.sequence || 0) + 1;
      const actor = (api.currentUser() || {}).id;
      if (actor !== this.actor) {
        this.actor = actor;
        this.lastReceiptPrompt = '';
        this.setData({ storeOptions: [{ id: '', name: '全部门店' }], storeId: '', storeIndex: 0 });
        this.detailSequence = (this.detailSequence || 0) + 1;
        this.setData({ orders: [], visible: [], selected: null, selectedId: '', search: '', filter: 'all', supplierOptions: [{ id: '', name: '全部供应商' }], supplierId: '', supplierIndex: 0, supplierName: '全部供应商', statusExpanded: false, statusScrollTarget: 'store-status-all', from: '', to: '', dateError: '', detailError: '', detailing: false, showPrices: false });
      }
      this.setData({ loading: true, error: '' });
      try {
        const orders = await api.request('/supplier-orders?includeEvidence=false', { share: true, fresh: fresh === true });
        if (sequence !== this.sequence || actor !== (api.currentUser() || {}).id || !this.data.active) return;
        const sorted = sortOrders(orders.map(orderView));
        const storeOptions = [{ id: '', name: '全部门店' }, ...new Map(sorted.filter(order => order.storeId && order.storeName).map(order => [order.storeId, { id: order.storeId, name: order.storeName }])).values()];
        const storeIndex = Math.max(0, storeOptions.findIndex(store => store.id === this.data.storeId));
        this.setData({ storeOptions, storeIndex, storeId: storeOptions[storeIndex].id });
        const suppliers = [...new Map(sorted
          .filter(order => order.supplierId && order.supplierName)
          .map(order => [order.supplierId, { id: order.supplierId, name: order.supplierName }])).values()]
          .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
        const supplierOptions = [{ id: '', name: '全部供应商' }, ...suppliers];
        const supplierIndex = Math.max(0, supplierOptions.findIndex(option => option.id === this.data.supplierId));
        this.setData({ orders: sorted, supplierOptions, supplierId: supplierOptions[supplierIndex].id, supplierIndex, supplierName: supplierOptions[supplierIndex].name });
        this.filterRows();
      } catch (error) { if (sequence === this.sequence) this.setData({ error: error.message, orders: [], visible: [], total: 0, more: false }); }
      finally { if (sequence === this.sequence) this.setData({ loading: false }); }
    },
    filterRows(limit = 10) {
      const search = this.data.search.trim().toLowerCase();
      const searched = this.data.orders.filter(order => (!this.data.from || order.createdText.slice(0, 10) >= this.data.from) && (!this.data.to || order.createdText.slice(0, 10) <= this.data.to)
        && (!this.data.supplierId || order.supplierId === this.data.supplierId)
        && (!this.data.storeId || order.storeId === this.data.storeId)
        && [order.supplierOrderNo, order.sourceOrderNumbers, order.requestNo, order.storeName, order.supplierName, order.productSummary].some(value => String(value || '').toLowerCase().includes(search)));
      const rows = searched.filter(order => this.data.filter === 'all' || order.stage === this.data.filter);
      this.setData({ visible: rows.slice(0, limit), total: rows.length, limit, more: rows.length > limit,
        tabs: tabs.map(tab => ({ ...tab, count: searched.filter(order => tab.value === 'all' || order.stage === tab.value).length })) });
    },
    onSearch(event) { this.setData({ search: event.detail.value }); this.filterRows(); },
    chooseStore(event) {
      const storeIndex = Number(event.detail.value) || 0;
      const store = this.data.storeOptions[storeIndex] || this.data.storeOptions[0];
      this.setData({ storeIndex, storeId: store.id });
      this.filterRows();
    },
    chooseSupplier(event) {
      const supplierIndex = Number(event.detail.value) || 0;
      const selected = this.data.supplierOptions[supplierIndex] || this.data.supplierOptions[0];
      this.setData({ supplierIndex, supplierId: selected.id, supplierName: selected.name });
      this.filterRows();
    },
    chooseDate(event) {
      const key = event.currentTarget.dataset.field;
      if (!['from', 'to'].includes(key)) return;
      const from = key === 'from' ? event.detail.value : this.data.from;
      const to = key === 'to' ? event.detail.value : this.data.to;
      if (from && to && from > to) { this.setData({ dateError: '开始日期不能晚于结束日期' }); return; }
      this.setData({ [key]: event.detail.value, dateError: '' }); this.filterRows();
    },
    clearDates() { this.setData({ from: '', to: '', dateError: '' }); this.filterRows(); },
    chooseFilter(event) {
      const filter = event.currentTarget.dataset.filter;
      this.setData({ filter, statusExpanded: false, statusScrollTarget: `store-status-${filter}` });
      this.filterRows();
    },
    toggleStatusExpanded() { this.setData({ statusExpanded: !this.data.statusExpanded, statusScrollTarget: `store-status-${this.data.filter}` }); },
    more() { this.filterRows(this.data.limit + 10); },
    async open(event) {
      const id = event.currentTarget.dataset.id || this.data.selectedId;
      const sequence = this.detailSequence = (this.detailSequence || 0) + 1;
      const actor = (api.currentUser() || {}).id;
      this.setData({ selectedId: id, selected: null, detailing: true, detailError: '', showPrices: false, paidOverdeliveryItemIds: [], objectionOpen: false, objectionReason: '', deliveryError: '', detailTab: 'products', orderInfoOpen: false });
      this.triggerEvent('detailchange', { open: true });
      this.top();
      try {
        const order = await api.request(`/supplier-orders/${encodeURIComponent(id)}`);
        if (sequence !== this.detailSequence || actor !== (api.currentUser() || {}).id || !this.data.active) return;
        const exceptionIds=new Set((order.shipments||[]).flatMap(batch=>(batch.receiptDifferences||[]).map(row=>row.orderItemId)).filter(Boolean));
        order.items=[...order.items].sort((a,b)=>Number(exceptionIds.has(b.id))-Number(exceptionIds.has(a.id)));
        const pendingReceiptCount = order.pendingReceiptCount ?? order.shipments?.filter(batch => !batch.currentReceiptRevision).length;
        const ready = !['PENDING','RETURNED'].includes(order.receiptReviewState) && !['COMPLETED', 'CANCELED', 'REJECTED'].includes(order.status) && ['FINISHED', 'DECLINED'].includes(order.deliveryState) && order.shipments?.length > 0 && pendingReceiptCount === 0 && !order.openReceiptExceptionCount;
        const shortageAgreementRequired = order.shortageAgreementRequired ?? order.items.some(item => Number(item.quantity) > Number(item.receivedQuantity));
        const canFinalize = ready && !shortageAgreementRequired;
        const unagreed = order.unagreedShortageItems ? new Map(order.unagreedShortageItems.map(item => [item.orderItemId, item.quantity])) : null;
        const objectionItems = order.items.filter(item => unagreed ? unagreed.has(item.id) : Number(item.quantity) > Number(item.receivedQuantity)).map(item => ({ ...item, checked: true,
          objectionQuantity: unagreed?.get(item.id) || String(Number(item.quantity) - Number(item.receivedQuantity)) }));
        const canRaiseObjection = ready && shortageAgreementRequired;
        const shipments = (order.shipments || []).map((shipment, index) => ({ ...shipment, batchNumber: index + 1, shippedText: view.dateText(shipment.shippedAt),
          receiptExceptionReplies: (shipment.receiptExceptionReplies || []).map(reply => ({ ...reply, createdText: view.dateText(reply.createdAt) })),
          receiptHasException: Boolean(shipment.receiptHasException || shipment.receiptExceptionStatus || shipment.receiptDifferences?.length),
          receiptExceptionLabel: shipment.receiptExceptionDecision === 'REPLENISH' && shipment.canConfirmReceiptException === false ? '补发处理中' : ({ RETURNED:'已退回 · 请重新核对收货', REGISTERED: '已登记 · 未提交', SUBMITTED: '待供应商处理', RESPONDED: '待门店确认', RESOLVED: '已解决' })[shipment.receiptExceptionStatus] || (shipment.receiptDifferences?.length ? '数量差异已登记' : '异常已登记') }));
        const receiptExceptions = shipments.filter(shipment => shipment.receiptHasException);
        this.setData({ selectedId: order.id, detailTab: receiptExceptions.some(item => item.receiptExceptionStatus !== 'RESOLVED') && order.status !== 'COMPLETED' ? 'exceptions' : pendingReceiptCount > 0 ? 'shipments' : 'products',
          selected: { ...orderView({ ...order, pendingReceiptCount }),hasFreeOverdelivery:order.items.some(item=>Number(item.freeOverdeliveryQuantity)>0),
          canReview: this.data.mode === 'purchaser' && order.receiptReviewState === 'PENDING' &&
            (api.currentUser()?.roles || []).some(role => ['PURCHASER','PURCHASE_FOLLOWER'].includes(role)),
          canFinalize, canRaiseObjection, shortageAgreementRequired,
          items: order.items.map(item => ({ ...item, paidOverdeliverySelected: false, canChoosePaidOverdelivery: Number(item.freeOverdeliveryQuantity) > 0 && Number(item.receivedQuantity) > Number(item.quantity), imageLoading: !!item.imageFile })),
          shipments,
          receiptExceptions } });
        this.setData({ objectionItems, objectionOpen: Boolean(this.data.canReceive && canRaiseObjection && shortageAgreementRequired && objectionItems.length) });
        for (const item of order.items) if (item.imageFile) this.loadImage(item, sequence);
      } catch (error) { if (sequence === this.detailSequence) this.setData({ detailError: error.message }); }
      finally { if (sequence === this.detailSequence) {
        this.setData({ detailing: false });
        const top = () => { if (sequence === this.detailSequence && this.data.active) this.top(); };
        if (wx.nextTick) wx.nextTick(top); else top();
      } }
      const notice = this.data.receiptNotice;
      const promptFinalize = event.currentTarget.dataset.promptFinalize || (notice?.supplierOrderId === id && notice.status === 'RECEIVED' && !notice.finalizePromptConsumed);
      const promptKey = `${id}:${notice?.title || this.data.selected?.version}`;
      if (promptFinalize && this.lastReceiptPrompt !== promptKey && sequence === this.detailSequence && this.data.selected?.canFinalize && this.data.canReceive) {
        this.lastReceiptPrompt = promptKey;
        await this.finalize({ currentTarget: { dataset: {} } });
      }
    },
    async loadImage(item, sequence = this.detailSequence) {
      let imageUrl = '', imageFailed = false;
      try { imageUrl = await api.imagePath(item.imageFile); } catch { imageFailed = true; }
      if (sequence !== this.detailSequence || !this.data.selected) return;
      this.setData({ 'selected.items': this.data.selected.items.map(row => row.id === item.id ? { ...row, imageUrl, imageFailed, imageLoading: false } : row) });
    },
    retryImage(event) { const item = this.data.selected?.items.find(row => row.id === event.detail.productId); if (item?.imageFile) this.loadImage(item); },
    top() { if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 }); },
    close() { if (this.data.deliveryBusy) return; this.detailSequence = (this.detailSequence || 0) + 1; this.setData({ selectedId: '', selected: null, detailing: false, detailError: '' }); this.triggerEvent('detailchange', { open: false }); this.top(); },
    source() { if (this.data.selected) this.triggerEvent('source', { id: this.data.selected.requestId, orderId: this.data.selected.id }); },
    receipt(event) { if (this.data.canReceive && !this.data.deliveryBusy) this.triggerEvent('receipt', { id: event.currentTarget.dataset.id, orderId: this.data.selected?.id }); },
    differences() { if (this.data.canReceive && this.data.selected) this.triggerEvent('differences', { orderId: this.data.selected.id }); },
    showReceiptExceptions(event) {
      this.setData({ detailTab: 'exceptions' });
      const id = event?.currentTarget?.dataset?.id;
      const batch = this.data.selected?.receiptExceptions?.find(item => item.id === id);
      const selector = batch ? `#receipt-exception-${batch.id}` : '.receipt-exception';
      if (!this.createSelectorQuery) { this.top(); return; }
      const locate = () => this.createSelectorQuery().select(selector).boundingClientRect().selectViewport().scrollOffset().select('.detail-tabs').boundingClientRect().exec(result => {
        if (result[0] && wx.pageScrollTo) wx.pageScrollTo({ scrollTop: Math.max(0, result[0].top + (result[1]?.scrollTop || 0) - (result[2]?.height || 0) - 12), duration: 200 });
      });
      if (wx.nextTick) wx.nextTick(locate); else locate();
    },
    reallocate() { if (this.data.mode === 'purchaser' && this.data.canReallocate && this.data.selected) this.triggerEvent('reallocate', { requestId: this.data.selected.requestId, supplierOrderId: this.data.selected.id }); },
    prices(event) { this.setData({ showPrices: event.detail.value }); },
    chooseDetailTab(event) { const tab = event.currentTarget.dataset.tab; if (['products', 'shipments', 'exceptions'].includes(tab) && !this.data.deliveryBusy) this.setData({ detailTab: tab }); },
    toggleOrderInfo() { this.setData({ orderInfoOpen: !this.data.orderInfoOpen }); },
    async reviewReceipt(event) {
      const order = this.data.selected;
      if (!order?.canReview || this.data.deliveryBusy) return;
      const actor = api.currentUser()?.id;
      const receiptId = event.currentTarget.dataset.receipt;
      this.setData({ deliveryBusy: true, deliveryError: '' });
      try {
        const choice = await new Promise(resolve => wx.showModal({
          title: receiptId ? '退回该批收货' : '审核通过并完成订单',
          editable: !!receiptId, placeholderText: '请填写退回原因',
          content: receiptId ? '' : '已核对所有批次的收货数量和凭证，确认完成订单？',
          success: resolve, fail: () => resolve({ confirm: false })
        }));
        if (!choice.confirm || !this.data.active || actor !== api.currentUser()?.id ||
            this.data.selected?.id !== order.id || this.data.selected.version !== order.version) return;
        const reason = (choice.content || '').trim();
        if (receiptId && !reason) throw new Error('请填写退回原因');
        await api.roleCommand('purchaser', '/supplier-orders/' + order.id + '/receipt-review', {
          method: 'POST', data: { expectedVersion: order.version, ...(receiptId ? { receiptId, reason, decision: 'RETURNED' } : { decision: 'APPROVED' }) },
          header: { 'idempotency-key': 'mini-receipt-review-' + Date.now() }
        });
        if (actor !== api.currentUser()?.id) return;
        await this.prepaymentChanged();
      } catch (error) { this.setData({ deliveryError: error.message }); this.top(); }
      finally { this.setData({ deliveryBusy: false }); this.syncDeliveryCommand(); }
    },
    syncDeliveryCommand() {
      this.setData({ pendingDelivery: Boolean(api.roleCommandState && (this.data.canReceive ? api.roleCommandState('store').pending : this.data.mode === 'purchaser' && api.roleCommandState('purchaser').pending?.path?.endsWith('/receipt-review'))) });
    },
    async recoverDelivery() {
      if (!this.data.pendingDelivery || this.data.deliveryBusy) return;
      this.setData({ deliveryBusy: true });
      try {
        await api.retryRoleCommand(this.data.canReceive ? 'store' : 'purchaser');
        await this.load();
        if (this.data.selectedId) await this.open({ currentTarget: { dataset: { id: this.data.selectedId } } });
      } catch (error) { this.setData({ error: error.message, deliveryError: error.message }); }
      finally { this.setData({ deliveryBusy: false }); this.syncDeliveryCommand(); }
    },
    toggleObjection() { if (!this.data.deliveryBusy) this.setData({ objectionOpen: !this.data.objectionOpen }); },
    async receiptExceptionAction(event) {
      if (!this.data.canReceive || this.data.deliveryBusy || !this.data.selected) return;
      const { receiptId, action } = event.currentTarget.dataset;
      if (!['submit-receipt-exception', 'confirm-receipt-exception'].includes(action)) return;
      const batch = this.data.selected.shipments.find(item => item.receiptId === receiptId);
      if (!batch || !['REGISTERED', 'RESPONDED'].includes(batch.receiptExceptionStatus)) return;
      const submitting = action === 'submit-receipt-exception';
      if (!submitting && (batch.receiptExceptionStatus !== 'RESPONDED' || batch.canConfirmReceiptException === false)) return;
      if (submitting && batch.receiptExceptionDecision === 'REPLENISH') return;
      const prompt = await new Promise(resolve => wx.showModal({ title: submitting ? '提交供应商处理' : '确认异常已解决', editable: true,
        content: submitting ? batch.receiptNote : batch.receiptDifferences?.length && ['ACCEPT_SHORTAGE', 'DECLINED'].includes(batch.receiptExceptionDecision) ? '接受供应商不再补发，按实际收货数量结算。' : '', placeholderText: submitting ? '填写处理要求（必填）' : '填写解决情况（必填）', success: resolve, fail: () => resolve({ confirm: false }) }));
      if (!prompt.confirm) return;
      const reason = (prompt.content || '').trim();
      if (!reason) { this.setData({ deliveryError: '请填写处理说明' }); return; }
      const order = this.data.selected;
      this.setData({ deliveryBusy: true, deliveryError: '' });
      try {
        await api.roleCommand('store', `/supplier-orders/${order.id}/${action}`, { method: 'POST', data: { expectedVersion: order.version, receiptId, reason }, header: { 'idempotency-key': `mini-receipt-exception-${Date.now()}` } });
        await this.open({ currentTarget: { dataset: { id: order.id } } });
        await this.load();
      } catch (error) { this.setData({ deliveryError: error.message }); }
      finally { this.setData({ deliveryBusy: false }); this.syncDeliveryCommand(); }
    },
    objectionReason(event) { if (!this.data.deliveryBusy) this.setData({ objectionReason: event.detail.value }); },
    selectObjection(event) {
      if (!this.data.deliveryBusy) this.setData({ objectionItems: this.data.objectionItems.map(item => item.id === event.currentTarget.dataset.id ? { ...item, checked: !item.checked } : item) });
    },
    choosePaidOverdelivery(event) {
      if (!this.data.canReceive || !this.data.selected?.canFinalize || this.data.deliveryBusy || this.finalizeModalOpen) return;
      const ids = event.detail.value;
      this.setData({ paidOverdeliveryItemIds: ids, 'selected.items': this.data.selected.items.map(item => ({ ...item, paidOverdeliverySelected: ids.includes(item.id) })) });
    },
    async finalize(event) {
      const objection = event.currentTarget.dataset.action === 'raise-objection';
      if (!this.data.canReceive || this.data.deliveryBusy || this.data.pendingDelivery || this.finalizeModalOpen || !(objection ? this.data.selected?.canRaiseObjection : this.data.selected?.canFinalize)) return;
      const items = this.data.objectionItems.filter(item => item.checked).map(item => ({ orderItemId: item.id, quantity: item.objectionQuantity }));
      const reason = this.data.objectionReason.trim();
      if (objection && (!reason || !items.length)) { this.setData({ deliveryError: '请选择异议商品并填写原因' }); return; }
      const order = this.data.selected;
      const paidOverdeliveryItemIds = [...this.data.paidOverdeliveryItemIds];
      const paidNames = (order.items || []).filter(item => paidOverdeliveryItemIds.includes(item.id)).map(item => item.productName).join("、");
      const actor = api.currentUser()?.id;
      this.finalizeModalOpen = true;
      let confirmed = false;
      try {
        confirmed = await new Promise(resolve => wx.showModal({ title: objection ? '提交订单异议' : order.receiptReviewState ? '提交采购审核' : '请确认整单完成', confirmText: objection ? '提交异议' : order.receiptReviewState ? '提交审核' : '完成整单', cancelText: '稍后处理',
          content: objection ? '将通知供应商处理所选商品的缺量；供应商接受按实收结算后，本项异议直接解决。' : `${order.supplierName || '供应商订单'}\n订单号：${order.supplierOrderNo || order.id}\n${order.shipments?.length || 0} 批收货均已核对，整单尚未完成。\n请核对实际收货及其他异常处理结果。\n${order.receiptReviewState ? '采购审核通过后完成整单。' : '确认后完成整单。'}\n${paidNames ? `付费超发：${paidNames}，按确认数量收费。` : "超发部分免费，结算数量不超过原订购量。"}`, success: value => resolve(value.confirm), fail: () => resolve(false) }));
      } finally { this.finalizeModalOpen = false; }
      if (!confirmed || !this.data.active || !this.data.canReceive || actor !== api.currentUser()?.id || this.data.selected?.id !== order.id || this.data.selected?.version !== order.version
        || this.data.deliveryBusy || this.data.pendingDelivery || !(objection ? this.data.selected?.canRaiseObjection : this.data.selected?.canFinalize)) return;
      this.setData({ deliveryBusy: true, deliveryError: '' });
      try {
        await api.roleCommand('store', `/supplier-orders/${order.id}/${objection ? 'raise-objection' : 'confirm-receipt'}`, {
          method: 'POST', data: { expectedVersion: order.version, ...(objection ? { reason, items } : { paidOverdeliveryItemIds }) },
          header: { 'idempotency-key': `mini-order-receipt-${Date.now()}` }
        });
        if (actor !== api.currentUser()?.id || this.data.selectedId !== order.id) return;
        if (!objection && wx.showToast) wx.showToast({ title: order.receiptReviewState ? '已提交采购审核' : '整单已完成', icon: 'success' });
        await this.open({ currentTarget: { dataset: { id: order.id } } });
        await this.load();
      } catch (error) { if (actor === api.currentUser()?.id && this.data.selected?.id === order.id) { this.setData({ deliveryError: error.message }); this.top(); } }
      finally { this.setData({ deliveryBusy: false }); this.syncDeliveryCommand(); }
    },
    callContact(event) {
      const phoneNumber = String(event.currentTarget.dataset.phone || '').trim();
      if (phoneNumber) wx.makePhoneCall({ phoneNumber });
    }
  }
});
