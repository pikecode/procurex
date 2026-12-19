const api = require('../../utils/api');
Component({
  properties: { context: { type: String, value: '', observer: 'refresh' } },
  data: { count: 0, visible: false },
  pageLifetimes: { show() { this.suspended = false; this.start(); this.refresh(); }, hide() { this.stop(); } },
  lifetimes: { attached() { this.suspended = false; this.start(); this.refresh(); }, detached() { this.stop(); } },
  methods: {
    start() { if (this.timer === undefined) this.timer = setInterval(() => this.refresh(), 30000); },
    stop() { this.suspended = true; if (this.timer !== undefined) clearInterval(this.timer); this.timer = undefined; this.sequence = (this.sequence || 0) + 1; },
    async refresh() {
      if (this.suspended) return;
      const user = api.currentUser(), actor = JSON.stringify([user?.id, user?.roles, user?.scope]);
      const sequence = this.sequence = (this.sequence || 0) + 1;
      if (this.actor !== actor) this.setData({ count: 0, visible: false }); this.actor = actor;
      const visible = Boolean(user && user.roles?.some(role => ['SUPPLIER', 'ADMIN', 'PURCHASER', 'PURCHASE_FOLLOWER', 'STORE', 'REGION_CHEF', 'REGION_MANAGER', 'STORE_FINANCE', 'HQ_FINANCE', 'REGION_FINANCE', 'GENERAL_MANAGER'].includes(role)));
      this.setData({ visible });
      if (!visible) return;
      try { const rows = await api.request('/periodic-statements?todo=true'); const current = api.currentUser(); if (sequence === this.sequence && actor === JSON.stringify([current?.id, current?.roles, current?.scope])) this.setData({ count: rows.length }); } catch { if (sequence === this.sequence) this.setData({ count: 0 }); }
    },
    open() { wx.navigateTo({ url: '/pages/statement-confirmations/index' }); }
  }
});
