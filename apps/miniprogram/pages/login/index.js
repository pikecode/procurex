const api = require('../../utils/api');

Page({
  data: {
    accountHistory: [],
    accountOptions: [],
    rememberAccount: false,
    username: '',
    password: '',
    loading: false,
    loadingText: '',
    error: ''
  },

  onLoad() {
    this.setData({
      username: wx.getStorageSync('procurexLastUsername') || '',accountHistory:Array.isArray(wx.getStorageSync('procurexAccountHistory'))?wx.getStorageSync('procurexAccountHistory'):[]
    });
    this.refreshAccounts();
    this.restoreLogin();
  },

  async restoreLogin() {
    if (!wx.getStorageSync('procurexToken')) return;
    this.setData({ loading: true, loadingText: '恢复登录中...', error: '' });
    try {
      const user = await api.restoreSession();
      this.setData({ password: '' });
      if (user?.testWorkbenchEnabled && (user.roles || []).includes('ADMIN') && !user.testIdentity) {
        wx.reLaunch({ url: '/pages/test-workbench/index' });
        return;
      }
      if (user?.roles?.includes('GENERAL_MANAGER')) { wx.reLaunch({ url: '/pages/reports/index' }); return; }
      const workspace = api.workspaceNames(user)[0];
      if (workspace) {
        wx.switchTab({ url: `/pages/${workspace}/index` });
        return;
      }
      if (user) this.setData({ error: '当前账号没有小程序角色入口' });
    } catch {
      this.setData({ error: '登录态暂时无法验证，请检查网络后重试或重新登录' });
    } finally {
      this.setData({ loading: false, loadingText: '' });
    }
  },

  refreshAccounts() {
    const history = wx.getStorageSync('procurexAccountHistory');
    const names = Array.isArray(history) ? history.filter(value => typeof value === 'string') : [];
    this.setData({ accountHistory: names, accountOptions: names.map(username => ({ username, remembered: Boolean(api.rememberedAccount(username)) })) });
  },
  rememberChanged(event) { if (!this.data.loading) this.setData({ rememberAccount: event.detail.value.includes('remember') }); },
  enterWorkspace(user) {
    if (user?.testWorkbenchEnabled && (user.roles || []).includes('ADMIN') && !user.testIdentity) { wx.reLaunch({ url: '/pages/test-workbench/index' }); return; }
    if (user?.roles?.includes('GENERAL_MANAGER')) { wx.reLaunch({ url: '/pages/reports/index' }); return; }
    const workspace = api.workspaceNames(user)[0];
    if (workspace) wx.switchTab({ url: `/pages/${workspace}/index` });
    else this.setData({ error: '当前账号没有小程序角色入口' });
  },
  async chooseAccount(event) {
    if (this.data.loading) return;
    const username = event.currentTarget.dataset.username;
    const saved = api.rememberedAccount(username);
    this.setData({ username, password: '', error: '', rememberAccount: Boolean(saved) });
    if (!saved) return;
    this.setData({ loading: true, loadingText: '免密登录中...' });
    try { this.enterWorkspace(await api.loginRemembered(username)); }
    catch (error) { this.setData({ error: error.message }); this.refreshAccounts(); }
    finally { this.setData({ loading: false, loadingText: '' }); }
  },
  async forgetAccount(event) {
    if (this.data.loading) return;
    const username = event.currentTarget.dataset.username;
    const confirmed = await new Promise(resolve => wx.showModal({ title: '忘记此账号？', content: `将移除${username}在本机的快捷登录授权，下次需要输入密码。`, confirmText: '忘记账号', success: value => resolve(value.confirm), fail: () => resolve(false) }));
    if (!confirmed || this.data.loading) return;
    this.setData({ loading: true, loadingText: '移除授权中...', error: '' });
    try { await api.forgetAccount(username); this.refreshAccounts(); if (this.data.username === username) this.setData({ username: '', password: '', rememberAccount: false }); }
    catch (error) { this.setData({ error: `未能撤销授权，请联网后重试。${error.message}` }); }
    finally { this.setData({ loading: false, loadingText: '' }); }
  },
  retryRestore() {if(!this.data.loading)this.restoreLogin();},
  onInput(event) {
    this.setData({ [event.currentTarget.dataset.field]: event.detail.value });
  },

  async submit() {
    if (this.data.loading) return;
    if (!this.data.username.trim() || !this.data.password) {
      this.setData({ error: '请输入账号和密码' });
      return;
    }
    this.setData({ loading: true, loadingText: '连接中...', error: '' });
    try {
      wx.setStorageSync('procurexLastUsername', this.data.username);
      await api.checkHealth();
      this.setData({ loadingText: '登录中...' });
      const user = await api.login(this.data.username, this.data.password, this.data.rememberAccount);
      this.setData({ password: '' });
      this.refreshAccounts();
      if (user?.testWorkbenchEnabled && (user.roles || []).includes('ADMIN') && !user.testIdentity) {
        wx.reLaunch({ url: '/pages/test-workbench/index' });
        return;
      }
      if (user?.roles?.includes('GENERAL_MANAGER')) { wx.reLaunch({ url: '/pages/reports/index' }); return; }
      const workspace = api.workspaceNames(user)[0];
      if (workspace) {
        wx.switchTab({ url: `/pages/${workspace}/index` });
      } else {
        this.setData({ error: '当前账号没有小程序角色入口' });
      }
    } catch (error) {
      this.setData({ error: explainError(error.message) });
    } finally {
      this.setData({ loading: false, loadingText: '' });
    }
  }
});

function explainError(message) {
  if (message.includes('request:fail') || message.includes('timeout')) {
    return `${message}。本地测试请确认 API 已启动；真机不能使用 127.0.0.1，需要填写电脑局域网 IP 或 HTTPS 域名。`;
  }

  return message;
}
