const api = require('../../utils/api');
Component({
  data: { enabled: false, templateId: '', busy: false, message: '' },
  lifetimes: { async attached() { try { const config = await api.request('/notifications/wechat/config'); this.setData({ enabled: config.enabled, templateId: config.templateId || '' }); } catch { /* In-app tasks remain available. */ } } },
  methods: {
    async subscribe() {
      if (!this.data.enabled || this.data.busy) return;
      const id = this.data.templateId, actor = api.currentUser()?.id;
      this.setData({ busy: true, message: '' });
      try {
        const result = await new Promise((resolve, reject) => wx.requestSubscribeMessage({ tmplIds: [id], success: resolve, fail: reject }));
        if (result[id] !== 'accept') { this.setData({ message: '未订阅，仍可在待办中查看订单进度' }); return; }
        const login = await new Promise((resolve, reject) => wx.login({ success: resolve, fail: reject }));
        if (actor !== api.currentUser()?.id) return;
        await api.request('/notifications/wechat/authorize', { method: 'POST', data: { code: login.code, templateId: id } });
        this.setData({ message: '已订阅后续订单提醒，可再次点击补充订阅' });
      } catch (error) { this.setData({ message: error.message || '订阅未完成，请重试' }); }
      finally { this.setData({ busy: false }); }
    },
    async revoke() { if (this.data.busy) return; this.setData({ busy: true }); try { await api.request('/notifications/wechat/revoke', { method: 'POST' }); this.setData({ message: '已关闭后续微信提醒，站内待办保持可用' }); } catch (error) { this.setData({ message: error.message }); } finally { this.setData({ busy: false }); } }
  }
});
