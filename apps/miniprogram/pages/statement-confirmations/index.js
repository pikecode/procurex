const api = require('../../utils/api');
const view = require('../../utils/store-view');
const browser = require('../../utils/statement-browser');
function identity() { const user = api.currentUser(); return JSON.stringify([user?.id, user?.roles, user?.scope]); }
Page({
  data: { month: '', endMonth: '', suppliers: [{id:'',name:'全部授权供应商'}], supplierIndex:0, stores: [{ id: '', name: '全部授权门店' }], storeIndex: 0, stages: browser.stages, stageIndex: 0, rows: [], visibleRows: [], selected: null, filter: 'todo', search: '', loading: false, saving: false, uploading: false, error: '', note: '', businessDate: '', evidence: [], canGenerate: false, pending: null, states: [{ id: 'todo', label: '待我确认' }, { id: 'all', label: '全部' }, { id: 'PAID', label: '已结清' }, { id: 'APPROVED', label: '旧单已确认' }, { id: 'RETURNED', label: '已退回' }] },
  onLoad(options = {}) { this.initialId = options.id || ''; },
  async onShow() {
    const user = api.currentUser();
    if (!user) { wx.redirectTo({ url: '/pages/login/index' }); return; }
    const current = identity();
    if (this.actor !== current) { this.initialId = this.actor ? '' : this.initialId; this.setData({ selected: null, month: '', endMonth:'', suppliers:[{id:'',name:'全部授权供应商'}], supplierIndex:0, storeIndex: 0, stageIndex: 0, search: '', stores: [{ id: '', name: '全部授权门店' }], rows: [], visibleRows: [], note: '', evidence: [], uploading: false, saving: false, filter: 'all' }); }
    this.actor = current;
    this.setData({ canGenerate: user.roles?.some(role => ['ADMIN', 'PURCHASER', 'PURCHASE_FOLLOWER'].includes(role)) });
    this.syncPending();
    if (this.data.saving || this.data.uploading) return;
    const id = this.initialId || this.data.selected?.id; this.initialId = '';
    if (id) await this.open({ currentTarget: { dataset: { id } } }); else await this.load();
  },
  onHide() { if (!this.data.saving && !this.data.uploading) this.sequence = (this.sequence || 0) + 1; },
  onUnload() { this.sequence = (this.sequence || 0) + 1; },
  async onPullDownRefresh() { try { if (this.data.selected) await this.open({ currentTarget: { dataset: { id: this.data.selected.id } } }); else await this.load(); } finally { wx.stopPullDownRefresh(); } },
  active(sequence, actor) { return sequence === this.sequence && actor === identity(); },
  syncPending() { this.setData({ pending: api.roleCommandState('statements').pending }); },
  async load() {
    const sequence = this.sequence = (this.sequence || 0) + 1, actor = identity();
    this.setData({ loading: true, error: '', rows: [], visibleRows: [] });
    try { const options = await api.request('/reports/options');
      if (!this.active(sequence, actor)) return;
      const storeId = this.data.stores[this.data.storeIndex]?.id || '';
      const supplierId = this.data.suppliers[this.data.supplierIndex]?.id || '';
      const suppliers = [{id:'',name:'全部授权供应商'},...(options.suppliers||[])];
      const stores = [{ id: '', name: '全部授权门店' }, ...(options.stores || [])];
      this.setData({ suppliers,supplierIndex:Math.max(0,suppliers.findIndex(row=>row.id===supplierId)), stores, storeIndex: Math.max(0, stores.findIndex(store => store.id === storeId)) });
      const rows = await api.request(browser.query(this.data.month, stores[this.data.storeIndex].id, this.data.filter === 'todo', suppliers[this.data.supplierIndex].id, this.data.endMonth)); if (this.active(sequence, actor)) { this.setData({ rows: rows.map(row => ({ ...row, periodText: view.statementPeriod(row), createdText: view.dateText(row.createdAt) })) }); this.filterRows(); } }
    catch (error) { if (this.active(sequence, actor)) this.setData({ error: error.message }); }
    finally { if (this.active(sequence, actor)) this.setData({ loading: false }); }
  },
  filterRows() { const stage = this.data.stages[this.data.stageIndex]?.id || (['todo', 'all'].includes(this.data.filter) ? '' : this.data.filter); this.setData({ visibleRows: browser.filter(this.data.rows, stage, this.data.search) }); },
  async changeMonth(event) { if (this.data.saving) return; this.setData({ month: event.detail.value }); await this.load(); },
  async changeEndMonth(event) { if(this.data.saving)return;this.setData({endMonth:event.detail.value});await this.load(); },
  async changeSupplier(event) { if(this.data.saving)return;this.setData({supplierIndex:Number(event.detail.value)});await this.load(); },
  async resetFilters() { if(this.data.saving)return;this.setData({month:'',endMonth:'',storeIndex:0,supplierIndex:0,stageIndex:0,search:'',filter:'all'});await this.load(); },
  top() { wx.pageScrollTo({scrollTop:0,duration:200}); },
  async changeStore(event) { if (this.data.saving) return; this.setData({ storeIndex: Number(event.detail.value) }); await this.load(); },
  async changeStage(event) { if (this.data.saving) return; this.setData({ stageIndex: Number(event.detail.value), filter: 'all' }); await this.load(); },
  async changeFilter(event) { if (this.data.saving) return; this.setData({ filter: event.currentTarget.dataset.id, stageIndex: 0 }); await this.load(); },
  onSearch(event) { this.setData({ search: event.detail.value }); this.filterRows(); },
  onBusinessDate(event) { if(!this.data.saving)this.setData({businessDate:event.detail.value}); },
  onNote(event) { if (!this.data.saving) this.setData({ note: event.detail.value }); },
  async open(event) {
    if (this.data.saving || this.data.uploading) return;
    const id = event.currentTarget.dataset.id;
    const sequence = this.sequence = (this.sequence || 0) + 1, actor = identity();
    this.setData({ selected: { id }, loading: true, error: '', note: '', evidence: [] });
    try {
      const doc = await api.request('/periodic-statements/' + encodeURIComponent(id));
      if (!this.active(sequence, actor)) return;
      doc.content.lines = doc.content.lines.map(order => ({ ...order,
        shippedText: order.firstShippedAt ? view.dateText(order.firstShippedAt) : '历史未记录',
        lastShippedText: order.lastShippedAt ? view.dateText(order.lastShippedAt) : '',
        receiptLabel: order.receiptReviewState === 'PENDING' ? '待采购收货审核' : order.receiptReviewState === 'RETURNED' ? '退回待更正' : ({COMPLETED:'已完成收货',SHIPPED:'待收货',PARTIAL_SHIPPED:'分批发货中',PENDING:'未发货',CANCELED:'已关闭'}[order.fulfillmentStatus] || '历史未记录')
      }));
      const products = new Map();
      for (const order of doc.content.lines) for (const item of order.items) {
        const key = item.productId + ':' + (item.unitId || item.id);
        const row = products.get(key) || { key, productName: item.productName, unitName: item.unitName, quantities: [] };
        row.quantities.push(item.quantity); products.set(key, row);
      }
      // Fixed-precision quantities are added by the shared quantity helper, never by money rounding.
      const quantity = require('../../utils/quantity');
      this.setData({ businessDate:this.data.businessDate||new Date(Date.now()+8*3600000).toISOString().slice(0,10), selected: { ...doc, missingStagesText: (doc.missingStages || []).join('、'), periodText: view.statementPeriod(doc), products: [...products.values()].map(row => ({ ...row, quantity: quantity.sum(row.quantities) })), confirmations: doc.confirmations.map(row => ({ ...row, createdText: view.dateText(row.createdAt) })) } });
    } catch (error) { if (this.active(sequence, actor)) this.setData({ error: error.message }); }
    finally { if (this.active(sequence, actor)) this.setData({ loading: false }); }
  },
  async back() { if (this.data.saving || this.data.uploading) return; this.sequence = (this.sequence || 0) + 1; this.setData({ selected: null, note: '', evidence: [], error: '' }); await this.load(); },
  async generate() {
    if (this.data.saving) return;
    this.setData({ saving: true, error: '' });
    try { const result = await api.request('/periodic-statements/generate', { method: 'POST', data: {} }); wx.showToast({ title: result.busy ? '正在生成，请稍后刷新' : `生成${result.createdCount}张结算单`, icon: 'none' }); await this.load(); }
    catch (error) { this.setData({ error: error.message }); } finally { this.setData({ saving: false }); }
  },
  async addEvidence() {
    if (this.data.uploading || this.data.saving || this.data.evidence.length >= 6) return;
    const sequence = this.sequence, actor = identity(); this.setData({ uploading: true, error: '' });
    try { const chosen = await api.chooseEvidence(6 - this.data.evidence.length); for (const file of chosen) { if (!this.active(sequence, actor)) return; const uploaded = await api.uploadEvidence(file.path, this.data.selected?.workflowVersion===2&&this.data.selected.stage==='PAYMENT_READY'?'PAYMENT':'STATEMENT_CONFIRMATION'); if (this.active(sequence, actor)) this.setData({ evidence: [...this.data.evidence, { ...uploaded, path: file.path }] }); } }
    catch (error) { if (this.active(sequence, actor)) this.setData({ error: error.message }); } finally { if (this.active(sequence, actor)) this.setData({ uploading: false }); }
  },
  removeEvidence(event) { if (!this.data.saving && !this.data.uploading) this.setData({ evidence: this.data.evidence.filter(row => row.id !== event.currentTarget.dataset.id) }); },
  async decide(event) {
    const doc = this.data.selected, action = event.currentTarget.dataset.action;
    if (!doc || this.data.saving || this.data.uploading || !['CONFIRM', 'RETURN', 'WITHDRAW'].includes(action)) return;
    if (!this.data.note.trim()) { this.setData({ error: '请填写确认或退回意见后提交' }); return; }
    if(action==='CONFIRM'&&doc.workflowVersion===2&&doc.stage==='PAYMENT_READY'&&(!this.data.businessDate||!this.data.evidence.length)){this.setData({error:'请填写实际付款日期并上传付款凭证'});return;}
    const sequence = this.sequence, actor = identity(); this.setData({ saving: true, error: '' });
    try { await api.roleCommand('statements', '/periodic-statements/' + doc.id + '/decide', { method: 'POST', data: { expectedVersion: doc.version, action, note: this.data.note.trim(), evidenceFileIds: this.data.evidence.map(file => file.id), ...(doc.workflowVersion===2&&doc.stage==='PAYMENT_READY'&&action==='CONFIRM'?{businessDate:this.data.businessDate}:{}) }, header: { 'idempotency-key': 'statement-' + doc.id + '-' + doc.version } }); if (this.active(sequence, actor)) { this.setData({ saving: false }); await this.open({ currentTarget: { dataset: { id: doc.id } } }); wx.showToast({ title: action === 'CONFIRM' ? '账单确认已提交' : doc.workflowVersion===2?'已退回上一步':'已退回采购', icon: 'none' }); } }
    catch (error) { if (this.active(sequence, actor)) this.setData({ error: error.message }); } finally { if (actor === identity()) { this.setData({ saving: false }); this.syncPending(); } }
  },
  async retryPending() {
    if (this.data.saving) return;
    const actor = identity(), docId = this.data.selected?.id; this.setData({ saving: true, error: '' });
    try { await api.retryRoleCommand('statements'); if (actor === identity()) { this.setData({ saving: false }); if (docId) await this.open({ currentTarget: { dataset: { id: docId } } }); else await this.load(); } }
    catch (error) { if (actor === identity()) this.setData({ error: error.message }); } finally { if (actor === identity()) { this.setData({ saving: false }); this.syncPending(); } }
  }
});
