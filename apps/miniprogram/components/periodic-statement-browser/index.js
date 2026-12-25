const api = require('../../utils/api');
const view = require('../../utils/store-view');
const browser = require('../../utils/statement-browser');
const identity = () => { const user = api.currentUser(); return JSON.stringify([user?.id, user?.roles, user?.scope]); };
Component({
  properties: { context: { type: String, value: '', observer: 'refresh' } },
  data: { month: '', endMonth: '', suppliers: [{ id: '', name: '全部授权供应商' }], supplierIndex: 0, stores: [{ id: '', name: '全部授权门店' }], storeIndex: 0, stages: browser.stages, stageIndex: 0, search: '', rows: [], visibleRows: [], loading: false, error: '' },
  lifetimes: { attached() { this.suspended = false; this.refresh(); }, detached() { this.suspend(); } },
  pageLifetimes: { show() { this.suspended = false; this.refresh(); }, hide() { this.suspend(); } },
  methods: {
    suspend() { this.suspended = true; this.sequence = (this.sequence || 0) + 1; this.setData({ rows: [], visibleRows: [], loading: false }); },
    async refresh() {
      if (this.suspended || !api.currentUser()) return;
      const actor = identity(), sequence = this.sequence = (this.sequence || 0) + 1;
      if (this.actor !== actor) this.setData({ month: '', endMonth: '', suppliers: [{ id: '', name: '全部授权供应商' }], supplierIndex: 0, stores: [{ id: '', name: '全部授权门店' }], storeIndex: 0, stageIndex: 0, search: '', rows: [], visibleRows: [] });
      this.actor = actor; this.setData({ loading: true, error: '', rows: [], visibleRows: [] });
      try {
        const options = await api.request('/reports/options');
        if (!this.active(sequence, actor)) return;
        const storeId = this.data.stores[this.data.storeIndex]?.id;
        const supplierId = this.data.suppliers[this.data.supplierIndex]?.id;
        const suppliers = [{ id: '', name: '全部授权供应商' }, ...(options.suppliers || [])];
        const stores = [{ id: '', name: '全部授权门店' }, ...(options.stores || [])];
        const index = stores.findIndex(store => store.id === storeId);
        this.setData({ suppliers, supplierIndex: Math.max(0,suppliers.findIndex(row=>row.id===supplierId)), stores, storeIndex: Math.max(0, index) });
        const rows = await api.request(browser.query(this.data.month, stores[this.data.storeIndex].id, false, suppliers[this.data.supplierIndex].id, this.data.endMonth));
        if (!this.active(sequence, actor)) return;
        this.setData({ rows: rows.map(row => ({ ...row, periodText: view.statementPeriod(row) })) }); this.filter();
      } catch (error) { if (this.active(sequence, actor)) this.setData({ error: error.message }); }
      finally { if (this.active(sequence, actor)) this.setData({ loading: false }); }
    },
    active(sequence, actor) { return !this.suspended && sequence === this.sequence && actor === identity(); },
    filter() { this.setData({ visibleRows: browser.filter(this.data.rows, this.data.stages[this.data.stageIndex]?.id, this.data.search) }); },
    month(event) { this.setData({ month: event.detail.value }); this.refresh(); },
    endMonth(event) { this.setData({ endMonth: event.detail.value }); this.refresh(); },
    supplier(event) { this.setData({ supplierIndex: Number(event.detail.value) }); this.refresh(); },
    reset() { this.setData({month:'',endMonth:'',storeIndex:0,supplierIndex:0,stageIndex:0,search:''}); this.refresh(); },
    store(event) { this.setData({ storeIndex: Number(event.detail.value) }); this.refresh(); },
    stage(event) { this.setData({ stageIndex: Number(event.detail.value) }); this.filter(); },
    search(event) { this.setData({ search: event.detail.value }); this.filter(); },
    open(event) { const id = event.currentTarget.dataset.id; if (!this.data.visibleRows.some(row => row.id === id) || this.actor !== identity()) return; wx.navigateTo({ url: '/pages/statement-confirmations/index?id=' + encodeURIComponent(id) }); },
    estimates() { if (this.actor !== identity()) return; const store = this.data.stores[this.data.storeIndex]?.id || ''; wx.navigateTo({ url: '/pages/settlement-ledgers/index?month=' + encodeURIComponent(this.data.month || browser.currentMonth()) + (store ? '&storeId=' + encodeURIComponent(store) : '') }); }
  }
});
