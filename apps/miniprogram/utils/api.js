const tokenKey = 'procurexToken';
const userKey = 'procurexUser';
let activeRequests = 0;
let readGeneration = 0;
const sharedReads = new Map();

function invalidateReads() { readGeneration++; sharedReads.clear(); }

function authHeaders(testControl = false, storeContext = true) {
  const token = wx.getStorageSync(tokenKey);
  const user = currentUser();
  const identity = user?.testIdentity;
  return { ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(!testControl && identity ? { 'x-test-user-id': identity.userId } : {}),
    ...(!testControl && storeContext && user?.roles?.some(role => ['REGION_CHEF', 'REGION_MANAGER'].includes(role)) && user.scope?.storeId ? { 'x-store-id': user.scope.storeId } : {}) };
}

function apiBase() {
  const app = getApp();
  return normalizeBase(app.globalData.apiBase);
}

function request(path, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  if (method !== 'GET') {
    invalidateReads();
    return sendRequest(path, options).finally(invalidateReads);
  }
  // Only explicitly shared reads are retained, in memory, for a short hand-off
  // between the purchaser task list and the order component.
  if (!options.share) return sendRequest(path, options);
  for (const [readKey, entry] of sharedReads) {
    if (!entry.pending && entry.expiresAt <= Date.now()) sharedReads.delete(readKey);
  }
  const user = currentUser();
  const key = JSON.stringify([apiBase(), path, authHeaders(), user?.id, user?.roles, user?.scope, options.data, options.header]);
  const existing = sharedReads.get(key);
  if (!options.fresh && existing && (existing.pending || existing.expiresAt > Date.now())) {
    return existing.promise.then(value => JSON.parse(JSON.stringify(value)));
  }
  const generation = readGeneration;
  const entry = { pending: true, expiresAt: 0 };
  entry.promise = sendRequest(path, options).then(value => {
    entry.pending = false;
    entry.expiresAt = Date.now() + 5000;
    if (generation !== readGeneration && sharedReads.get(key) === entry) sharedReads.delete(key);
    return value;
  }, error => {
    if (sharedReads.get(key) === entry) sharedReads.delete(key);
    throw error;
  });
  sharedReads.set(key, entry);
  return entry.promise.then(value => JSON.parse(JSON.stringify(value)));
}

function sendRequest(path, options = {}) {
  const url = `${apiBase()}${path}`;
  const startedAt = Date.now();
  activeRequests++;
  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method: options.method || 'GET',
      data: options.data,
      timeout: options.timeout || 10000,
      header: {
        ...(options.data ? { 'content-type': 'application/json' } : {}),
        ...authHeaders(options.testControl, !['/me', '/auth/store-options', '/auth/logout'].includes(path) && !path.startsWith('/reports/') && !path.startsWith('/notifications') && !path.startsWith('/files/')),
        ...(options.header || {})
      },
      success(response) {
        const body = response.data || {};
        if (response.statusCode >= 200 && response.statusCode < 300) {
          resolve(body.data || body);
          return;
        }
        const code = body.code || (body.error && body.error.code);
        const messages = {
          COMMAND_ROLLED_BACK: '原价格重算已回滚，请刷新任务核对后重新提交。',
          COMMAND_NOT_COMMITTED: '原价格重算未提交，请刷新任务核对后重新提交。',
          FREIGHT_NOT_ALLOWED: '该订单不允许收取运费，请使用零运费。',
          CLEARED_CREDIT_ADJUSTMENT_REQUIRED: '调整金额低于已清挂账金额，请联系财务处理独立结算调整；原清账记录保持不变。',
          CLEARED_CREDIT_REINCREASE_RECONCILIATION_REQUIRED: '该挂账仍有未确认的退回或抵扣差额，完成差额处置确认后才能涨价；有效已付金额以确认结果为准。'
        };
        const error = new Error(messages[code] || body.message || (body.error && body.error.message) || `请求失败(${response.statusCode})`);
        error.details = body.details;
        error.traceId = body.traceId;
        error.status = response.statusCode;
        error.code = code;
        error.path = path.split('?')[0];
        error.elapsedMs = Date.now() - startedAt;
        error.uncertain = response.statusCode >= 500 || [408, 429].includes(response.statusCode) || error.code === 'COMMAND_PROCESSING';
        reject(error);
      },
      fail(error) {
        const rawMessage = String(error?.errMsg || '');
        const timeout = /timeout/i.test(rawMessage);
        const failure = new Error(timeout ? '请求超时，请稍后重试' : '网络连接失败，请检查网络后重试');
        failure.code = timeout ? 'REQUEST_TIMEOUT' : 'NETWORK_ERROR';
        failure.path = path.split('?')[0];
        failure.elapsedMs = Date.now() - startedAt;
        failure.errMsg = rawMessage;
        failure.uncertain = true;
        reject(failure);
      }
    });
  }).finally(() => { activeRequests--; });
}

function normalizeBase(value) {
  const base = String(value || '').trim();
  return base.endsWith('/') ? base.slice(0, -1) : base;
}

async function checkHealth() {
  return request('/health/live', { timeout: 5000 });
}

const rememberedKey = 'procurexRememberedDevices';
function rememberedAccounts() {
  const records = wx.getStorageSync(rememberedKey);
  return (Array.isArray(records) ? records : []).filter(item => item && item.base === apiBase() && typeof item.username === 'string' && typeof item.token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(item.token));
}
function rememberedAccount(username) { return rememberedAccounts().find(item => item.username === String(username).trim() && Date.parse(item.expiresAt) > Date.now()); }
function replaceRemembered(username, credential) {
  const all = wx.getStorageSync(rememberedKey);
  const others = (Array.isArray(all) ? all : []).filter(item => item && !(item.base === apiBase() && item.username === username));
  if (credential) others.unshift({ base: apiBase(), username, token: credential.token, expiresAt: credential.expiresAt });
  wx.setStorageSync(rememberedKey, others.slice(0, 24));
}
function acceptLogin(result, username) {
  const history = wx.getStorageSync('procurexAccountHistory');
  wx.setStorageSync('procurexAccountHistory', [username, ...(Array.isArray(history) ? history : [])].filter((value, index, rows) => typeof value === 'string' && value && rows.indexOf(value) === index).slice(0, 8));
  wx.setStorageSync('procurexLastUsername', username);
  wx.setStorageSync(tokenKey, result.accessToken);
  wx.setStorageSync(userKey, result.user);
  return result.user;
}
async function login(username, password, rememberAccount = false) {
  username = String(username).trim();
  const previous = rememberedAccounts().find(item => item.username === username);
  const result = await request('/auth/login', { method: 'POST', data: { username, password, client: 'MINIPROGRAM', rememberAccount, ...(previous ? { previousCredential: previous.token } : {}) } });
  replaceRemembered(username, result.rememberedCredential);
  return acceptLogin(result, username);
}
async function loginRemembered(username) {
  const saved = rememberedAccount(username);
  if (!saved) throw new Error('此账号免密授权已过期，请输入密码重新登录');
  try {
    const result = await request('/auth/remembered-login', { method: 'POST', data: { credential: saved.token } });
    return acceptLogin(result, result.user.username || saved.username);
  } catch (error) {
    if (error.status === 401) replaceRemembered(saved.username, null);
    throw error;
  }
}
async function forgetAccount(username) {
  username = String(username).trim();
  const saved = rememberedAccounts().find(item => item.username === username);
  if (saved) await request('/auth/remembered-forget', { method: 'POST', data: { credential: saved.token } });
  replaceRemembered(username, null);
  const history = wx.getStorageSync('procurexAccountHistory');
  wx.setStorageSync('procurexAccountHistory', (Array.isArray(history) ? history : []).filter(item => item !== username));
  if (wx.getStorageSync('procurexLastUsername') === username) wx.removeStorageSync('procurexLastUsername');
  if (currentUser()?.username === username) { wx.removeStorageSync(tokenKey); wx.removeStorageSync(userKey); }
}

async function restoreSession() {
  const token = wx.getStorageSync(tokenKey);
  if (!token) return null;
  try {
    const result = await request('/me');
    wx.setStorageSync(userKey, result.user);
    return result.user;
  } catch (error) {
    if (error.status === 401) {
      wx.removeStorageSync(tokenKey);
      wx.removeStorageSync(userKey);
      return null;
    }
    throw error;
  }
}

function assertTestSwitchSafe() {
  if (activeRequests || roleFlights.size) throw new Error('请等待当前操作完成后再切换身份');
  if (typeof getCurrentPages === 'function' && getCurrentPages().some(page => {
    if (page.route === 'pages/test-workbench/index') return false;
    const data = page.data || {};
    return ['submitting', 'receiving', 'receiptUploading', 'uploading', 'confirming', 'shipping', 'rejecting', 'resolving', 'paying', 'freightRequesting', 'freightReviewing', 'reallocating', 'reviewing', 'recovering', 'saving'].some(key => Boolean(data[key]));
  })) throw new Error('请完成或取消当前操作后再切换身份');
  const user = currentUser();
  if (!user?.testWorkbenchEnabled) throw new Error('当前账号未开放测试身份');
  for (const name of ['purchaser', 'supplier', 'finance', 'store']) {
    if (roleCommandState(name).pending) throw new Error('请先确认原提交结果，再切换身份');
  }
  if (user.scope?.storeId) {
    for (const kind of ['order', 'receipt']) {
      if (wx.getStorageSync(`procurex-${kind}-${user.id}-${user.scope.storeId}`)) throw new Error('请先完成待确认的订货或收货，再切换身份');
    }
  }
}

async function switchTestIdentity(userId) {
  assertTestSwitchSafe();
  const result = userId ? await request('/auth/test-identity', { method: 'POST', data: { userId }, testControl: true })
    : await request('/me', { testControl: true });
  wx.setStorageSync(userKey, result.user);
  return result.user;
}

function currentUser() {
  const user = wx.getStorageSync(userKey);
  if (!user?.roles?.some(role => ['REGION_CHEF', 'REGION_MANAGER'].includes(role))) return user;
  const storedStoreId = wx.getStorageSync(`procurex-active-store-${user.id}`);
  const storeId = typeof storedStoreId === 'string' && user.scope?.storeIds?.includes(storedStoreId) ? storedStoreId : undefined;
  return { ...user, roles: [...new Set([...user.roles.filter(role => role !== 'STORE'), ...(storeId ? ['STORE'] : [])])],
    scope: { ...user.scope, type: 'MULTI_STORE', storeId: storeId || undefined } };
}

function selectStore(storeId, options) {
  const user = currentUser();
  if (!user?.roles.some(role => ['REGION_CHEF', 'REGION_MANAGER'].includes(role)) || (storeId && !options.some(store => store.id === storeId && store.status === 'ACTIVE'))) throw new Error('请选择授权范围内启用的门店');
  if (activeRequests || roleFlights.size) throw new Error('请等待当前操作完成后再切换门店');
  if (roleCommandState('store').pending) throw new Error('请先核对原提交结果，再切换门店');
  for (const kind of ['order', 'receipt']) if (user.scope?.storeId && wx.getStorageSync(`procurex-${kind}-${user.id}-${user.scope.storeId}`)) throw new Error('请先核对待确认的订货或收货，再切换门店');
  wx.setStorageSync(`procurex-active-store-${user.id}`, storeId || '');
}

const roleFlights = new Set();
function roleStorage(workspace) {
  const user = currentUser();
  if (!user || !user.id || !['purchaser', 'supplier', 'finance', 'store', 'statements'].includes(workspace)) throw new Error('请重新登录');
  return `procurexRoleCommands:${encodeURIComponent(apiBase())}:${user.id}:${workspace}`;
}
function roleCommandState(workspace) {
  const state = wx.getStorageSync(roleStorage(workspace));
  return state && typeof state === 'object' ? state : { pending: null, history: [] };
}
async function sendRoleCommand(workspace, command) {
  const storage = roleStorage(workspace);
  if (roleFlights.has(storage)) throw new Error('正在确认提交结果');
  roleFlights.add(storage);
  try {
    let result;
    try { result = await request(command.path, { method: command.method || 'POST', data: command.body, header: { 'idempotency-key': command.key } }); }
    catch (error) {
      // Authentication loss does not resolve an earlier uncertain submission.
      if (!error.uncertain && ![401, 403].includes(error.status) && error.code !== 'IDEMPOTENCY_KEY_REUSED') finish('FAILED', error.message, undefined, error.code);
      throw error;
    }
    finish('SUCCEEDED', undefined, command.path === '/price-changes' || /^\/jobs\/[^/]+\/process$/.test(command.path) ? result : undefined);
    return result;
  } finally { roleFlights.delete(storage); }
  function finish(status, message, result, code) {
    const state = wx.getStorageSync(storage);
    wx.setStorageSync(storage, { pending: null, history: [{ title: command.title, path: command.path, key: command.key,
      status, finishedAt: new Date().toISOString(), ...(message ? { message } : {}), ...(code ? { code } : {}), ...(result ? { result } : {}) }, ...(state.history || [])].slice(0, 20) });
  }
}
function roleCommand(workspace, path, options) {
  const state = roleCommandState(workspace);
  if (state.pending) return Promise.reject(new Error('有待确认的提交，请先确认原提交结果'));
  const action = path.split('/').pop();
  const subject = path.startsWith('/purchase-requests/') ? '采购' : path.startsWith('/payment-records/') ? '收款'
    : path.startsWith('/freight-confirmations/') ? '运费' : path.startsWith('/supplier-orders/') ? '供货' : '';
  const operation = ({ confirm: '确认', reject: '驳回', withdraw: '撤回确认', reallocate: '改派', shipments: '发货', resolve: '差异处理', 'freight-confirmations': '申请运费' })[action] || '业务提交';
  const accountTitle = /^\/stores\/[^/]+\/(recharges|clearings|credit-limit)$/.test(path)
    ? ({ recharges: '门店充值', clearings: '门店销账', 'credit-limit': '挂账额度调整' })[action] : '';
  const title = accountTitle || (path === '/price-changes' ? '价格发布' : /^\/jobs\/[^/]+\/process$/.test(path) ? '价格重算' : `${subject}${operation}`);
  const command = { path, method: options.method || 'POST', body: JSON.parse(JSON.stringify(options.data || {})), key: `${options.header['idempotency-key']}-${Math.random().toString(36).slice(2, 10)}`, title, createdAt: new Date().toISOString() };
  wx.setStorageSync(roleStorage(workspace), { ...state, pending: command });
  return sendRoleCommand(workspace, command);
}
function retryRoleCommand(workspace) {
  const state = roleCommandState(workspace);
  if (!state.pending) return Promise.reject(new Error('没有待确认的提交'));
  return sendRoleCommand(workspace, state.pending);
}

function workspaceNames(user) {
  if (!user) return [];
  const roles = user.roles || [];
  // The administrator root identity is only an identity picker in the mini-program.
  // Business and master-data work must use an explicit target identity or the desktop admin.
  if (roles.includes('ADMIN') && !user.testIdentity) return [];
  const workspaces = [];
  if (roles.includes('STORE') || roles.includes('STORE_FINANCE') && user.scope?.type !== 'MULTI_STORE' || roles.includes('REGION_CHEF') || roles.includes('REGION_MANAGER') && user.scope?.type === 'MULTI_STORE' && (user.scope.storeIds?.length || user.scope.storeGroupIds?.length)) workspaces.push('store');
  if (roles.includes('SUPPLIER')) workspaces.push('supplier');
  if (roles.includes('PURCHASER') || roles.includes('ADMIN') || roles.includes('PURCHASE_FOLLOWER') && user.scope?.type === 'MULTI_STORE' && (user.scope.storeIds?.length || user.scope.storeGroupIds?.length)) workspaces.push('purchaser');
  if (roles.includes('HQ_FINANCE') || roles.includes('ADMIN')) workspaces.push('finance');
  if (user.scope?.type === 'MULTI_STORE' && (user.scope.storeIds?.length || user.scope.storeGroupIds?.length) && roles.some(role => ['REGION_MANAGER', 'REGION_FINANCE', 'PURCHASE_FOLLOWER', 'STORE_FINANCE'].includes(role))) workspaces.push('region');
  return workspaces;
}

function refreshWorkspaceNavigation() {
  if (typeof getCurrentPages !== 'function') return;
  const pages = getCurrentPages();
  const bar = pages[pages.length - 1]?.getTabBar?.();
  if (bar?.refresh) bar.refresh();
}

function openWorkspace(name) {
  const user = currentUser();
  refreshWorkspaceNavigation();
  if (!user) {
    wx.redirectTo({ url: '/pages/login/index' });
    return null;
  }
  if (user.testWorkbenchEnabled && (user.roles || []).includes('ADMIN') && !user.testIdentity) {
    wx.reLaunch({ url: '/pages/test-workbench/index' });
    return null;
  }
  const workspaces = workspaceNames(user);
  if (!workspaces.includes(name)) {
    if (workspaces.length) wx.switchTab({ url: `/pages/${workspaces[0]}/index` });
    else wx.redirectTo({ url: '/pages/login/index' });
    return null;
  }
  return user;
}

function logout() {
  invalidateReads();
  const revoke=wx.getStorageSync(tokenKey)?request('/auth/logout',{method:'POST'}).catch(()=>{}):Promise.resolve();
  wx.removeStorageSync(tokenKey);
  wx.removeStorageSync(userKey);
  refreshWorkspaceNavigation();
  return revoke;
}

function downloadEvidence(file) {
  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url: `${apiBase()}/files/${file.id}/download`,
      header: authHeaders(),
      timeout: 10000,
      success(response) {
        if (response.statusCode !== 200 || !response.tempFilePath) {
          reject(new Error('凭证下载失败，请刷新单据后重试'));
          return;
        }
        resolve(response.tempFilePath);
      },
      fail() { reject(new Error('凭证下载失败，请检查网络连接')); }
    });
  });
}

async function previewEvidence(file) {
  const path = await downloadEvidence(file);
  return new Promise((resolve, reject) => {
    const callbacks = { success: resolve, fail: () => reject(new Error('凭证无法打开，请稍后重试')) };
    if (file.mimeType === 'application/pdf') wx.openDocument({ filePath: path, fileType: 'pdf', showMenu: true, ...callbacks });
    else wx.previewImage({ urls: [path], ...callbacks });
  });
}

function chooseEvidence(count) {
  return new Promise((resolve, reject) => {
    wx.chooseImage({ count, sizeType: ['compressed'], sourceType: ['album', 'camera'],
      success: result => resolve(result.tempFiles.map(file => ({ path: file.path, size: file.size }))),
      fail: error => { if (String(error.errMsg || '').includes('cancel')) resolve([]); else reject(new Error('无法选择图片')); }
    });
  });
}

async function uploadEvidence(path, purpose) {
  const bytes = await new Promise((resolve, reject) => wx.getFileSystemManager().readFile({ filePath: path,
    success: result => resolve(result.data), fail: () => reject(new Error('图片读取失败，请重新选择')) }));
  const signature = new Uint8Array(bytes);
  const mimeType = signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff ? 'image/jpeg'
    : signature[0] === 137 && signature[1] === 80 && signature[2] === 78 && signature[3] === 71 ? 'image/png' : '';
  const maxBytes = (purpose === 'PRODUCT' ? 2 : 10) * 1024 * 1024;
  if (!mimeType || !bytes.byteLength || bytes.byteLength > maxBytes) throw new Error(purpose === 'PRODUCT' ? '商品图片需为2MB以内的JPEG或PNG' : '请选择10MB以内的JPEG或PNG图片');
  const prefix = purpose === 'STATEMENT_CONFIRMATION' ? 'statement-confirmation' : purpose === 'PRODUCT' ? 'product' : purpose === 'SHIPMENT_ADJUSTMENT' ? 'shipment-adjustment' : purpose === 'RECEIPT_EXCEPTION_REPLY' ? 'exception-reply' : 'receipt';
  const filename = `${prefix}-${Date.now()}.${mimeType === 'image/png' ? 'png' : 'jpg'}`;
  const session = await request('/files/upload-sessions', { method: 'POST', data: { purpose, filename, mimeType, sizeBytes: bytes.byteLength } });
  await request(`/files/${session.id}/content`, { method: 'POST', data: bytes,
    header: { 'content-type': 'application/octet-stream', 'x-upload-token': session.uploadToken }, timeout: 30000 });
  const completed = await request(`/files/${session.id}/complete`, { method: 'POST' });
  if (completed.status !== 'READY') throw new Error('图片尚未完成上传，请重试');
  return { id: session.id, filename, mimeType, sizeBytes: String(bytes.byteLength) };
}

function imagePath(file) {
  return new Promise((resolve, reject) => wx.downloadFile({ url: `${apiBase()}/files/${file.id}/download`,
    header: authHeaders(false, false), timeout: 10000,
    success: result => result.statusCode === 200 && result.tempFilePath ? resolve(result.tempFilePath) : reject(new Error('图片加载失败')),
    fail: () => reject(new Error('图片加载失败，请检查网络')) }));
}

module.exports = {
  apiBase,
  request,
  checkHealth,
  login,
  rememberedAccount,
  loginRemembered,
  forgetAccount,
  restoreSession,
  currentUser,
  selectStore,
  switchTestIdentity,
  authHeaders,
  roleCommand,
  roleCommandState,
  retryRoleCommand,
  openWorkspace,
  workspaceNames,
  previewEvidence,
  downloadEvidence,
  chooseEvidence,
  uploadEvidence,
  imagePath,
  logout
};
