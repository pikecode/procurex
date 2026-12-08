const api = require('../../utils/api');
Component({
  properties: { orderId: { type: String, value: '', observer: 'load' } },
  data: { rows: [], loading: false, error: '', expanded: false },
  lifetimes: { detached() { this.sequence = (this.sequence || 0) + 1; } },
  methods: {
    toggle() { this.setData({ expanded: !this.data.expanded }); },
    async load() {
      const sequence = this.sequence = (this.sequence || 0) + 1, id = this.data.orderId;
      this.setData({ rows: [], error: '', expanded: false }); if (!id) return;
      this.setData({ loading: true });
      try {
        const records = await api.request(`/supplier-orders/${id}/price-adjustments`);
        if (sequence !== this.sequence) return;
        this.setData({ rows: records.map(record => ({ ...record, time: new Date(Date.parse(record.createdAt) + 8 * 3600000).toISOString().replace('T', ' ').slice(0, 16), changes: record.after?.changes || [] })) });
      } catch (error) { if (sequence === this.sequence) this.setData({ error: error.message }); }
      finally { if (sequence === this.sequence) this.setData({ loading: false }); }
    }
  }
});
