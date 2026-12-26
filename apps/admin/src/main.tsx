import { useTemplateConfiguration } from './lib/useTemplateConfiguration';
import { BillingInbox, useBillingInbox } from './components/BillingInbox';
import RegionalStoreOrders from './pages/RegionalStoreOrders';
import { lazy, StrictMode, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Alert, App as AntApp, Badge, Button, ConfigProvider, Drawer, Dropdown, Form, Input, Menu, Result, Spin, Tooltip, type MenuProps } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { BarChart3, Building2, ChevronDown, ChevronLeft, Folders, History, Landmark, Megaphone, Menu as MenuIcon, Package, Settings, ShoppingCart, SlidersHorizontal, Store as StoreIcon } from 'lucide-react';
import { clearSession, getSession, getLoginDiagnostic, hasRole, login, logout, onExpired, restore, type LoginDiagnostic, type User } from './lib/api';
import './styles.css';

import { Notifications } from './components/Notifications';
import { ChangePassword } from './components/ChangePassword';
import { allowedPages, canAccessPage } from './lib/access';
import { billingAccess } from './lib/billingAccess';
import { tokenCssVars, tokens } from './lib/theme';
import { avatarColor, identitySummary, initialOf } from './lib/identity';

const platformName = '蘑说采购协同平台';
const SettlementLedgers = lazy(() => import('./pages/SettlementLedgers'));
const PeriodicStatements = lazy(() => import('./pages/PeriodicStatements'));
const Announcements = lazy(() => import('./pages/Announcements'));
const Stores = lazy(() => import('./pages/Stores'));
const ChangeRequests = lazy(() => import('./pages/ChangeRequests'));
const Directories = lazy(() => import('./pages/Directories'));
const CatalogRegistries = lazy(() => import('./pages/CatalogRegistries'));
const Products = lazy(() => import('./pages/Products'));
const Suppliers = lazy(() => import('./pages/Suppliers'));
const OrderPrices = lazy(() => import('./pages/OrderPrices'));
const PriceManagement = lazy(() => import('./pages/PriceManagement'));
const Templates = lazy(() => import('./pages/Templates'));
const PurchaseWorkspace = lazy(() => import('./pages/PurchaseWorkspace'));
const CashOrders = lazy(() => import('./pages/CashOrders'));
const SupplierOrders = lazy(() => import('./pages/SupplierOrders'));
const SupplierWorkspace = lazy(() => import('./pages/SupplierWorkspace'));
const Discrepancies = lazy(() => import('./pages/Discrepancies'));
const StoreOrders = lazy(() => import('./pages/StoreOrders'));
const StoreFinance = lazy(() => import('./pages/StoreFinance'));
const Billing = lazy(() => import('./pages/Billing'));
const SettlementDifferences = lazy(() => import('./pages/SettlementDifferences'));
const Reports = lazy(() => import('./pages/Reports'));
const Commands = lazy(() => import('./pages/Commands'));
const Users = lazy(() => import('./pages/Users'));
const SystemUpdates = lazy(() => import('./pages/SystemUpdates'));

function Login({ authenticated }: { authenticated: (user: User) => void }) {
  const [loading, setLoading] = useState(false); const [error, setError] = useState('');
  const [diagnostic, setDiagnostic] = useState<LoginDiagnostic | null>(null); const submitting = useRef(false);
  return <main className="login-page"><section className="login-form">
    <div className="login-brand"><span className="login-mark"><Building2 size={20} /></span><div><h1>{platformName}</h1><span>后台管理</span></div></div>
    {error && <Alert type="error" showIcon title={error} />}
    {diagnostic && <details className="login-diagnostic"><summary>查看登录排查信息</summary><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12 }}>{JSON.stringify(diagnostic, null, 2)}</pre></details>}
    <Form layout="vertical" onFinish={async ({ username, password }) => {
      if (submitting.current) return; submitting.current = true; setLoading(true); setError(''); setDiagnostic(null);
      try { authenticated(await login(username.trim(), password)); } catch (failure) { setError((failure as Error).message); setDiagnostic(getLoginDiagnostic()); }
      finally { submitting.current = false; setLoading(false); }
    }} disabled={loading}>
      <Form.Item label="用户名" name="username" rules={[{ required: true, whitespace: true, message: '请输入用户名' }]}><Input autoComplete="username" /></Form.Item>
      <Form.Item label="密码" name="password" rules={[{ required: true, message: '请输入密码' }]}><Input.Password autoComplete="current-password" /></Form.Item>
      <Button type="primary" htmlType="submit" block loading={loading}>登录</Button>
    </Form>
  </section></main>;
}
const labels: Record<string, string> = { '/stores': '门店管理', '/store-groups': '门店分组', '/collection-accounts': '收款账户', '/categories': '商品分类', '/brands': '品牌管理', '/units': '单位管理', '/products': '商品管理', '/suppliers': '供应商管理', '/logistics-companies': '物流公司', '/templates': '订货模板', '/purchase-requests': '采购申请', '/supplier-orders': '供应商订单', '/receipt-reviews': '采购收货审核', '/cash-orders': '现结订单', '/discrepancies': '收货差异' };
labels['/order-prices'] = '已完成订单改价';
labels['/settlement-ledgers'] = '账期总览';
labels['/prices'] = '统一价格管理';
labels['/reports'] = '业务报表'; labels['/settlement-differences'] = '结算差异';
labels['/commands'] = '命令诊断';
labels['/users'] = '用户管理';
labels['/announcements'] = '公告';
labels['/system-updates'] = '系统更新记录';
function Shell({ user, signedOut }: { user: User; signedOut: () => void }) {
  const [collapsed, setCollapsed] = useState(false); const [mobileOpen, setMobileOpen] = useState(false); const [leaving, setLeaving] = useState(false); const [passwordOpen, setPasswordOpen] = useState(false);
  const { message } = AntApp.useApp(); const location = useLocation(); const navigate = useNavigate();
  const billingInbox = useBillingInbox(canAccessPage(user,'/periodic-statements'), JSON.stringify([user.id,user.roles,user.scope]));
  const templateConfiguration = useTemplateConfiguration(canAccessPage(user, '/templates'), JSON.stringify([user.id, user.roles, user.scope]), location.pathname);
  const central = hasRole(user, 'ADMIN', 'HQ_FINANCE'); const storeRole = ['STORE', 'STORE_FINANCE'].includes(user.scope?.type || '') || (!hasRole(user, 'ADMIN', 'HQ_FINANCE', 'PURCHASER') && hasRole(user, 'STORE', 'STORE_FINANCE'));
  const supplierRole = user.scope?.type === 'SUPPLIER' || (!storeRole && !hasRole(user, 'ADMIN', 'HQ_FINANCE', 'PURCHASER') && hasRole(user, 'SUPPLIER'));
  const multiStore = user.scope?.type === 'MULTI_STORE';
  const billingLabel = billingAccess(user).readonly ? '账单查询' : supplierRole ? '账单与收款' : '账单与付款';
  const home = hasRole(user, 'GENERAL_MANAGER') ? '/reports' : supplierRole ? '/supplier-orders' : storeRole ? '/store-orders' : multiStore ? hasRole(user, 'REGION_FINANCE') ? '/store-finance' : '/purchase-requests' : '/stores'; const supported = allowedPages(user).length > 0;
  const items: { key: string; label: ReactNode; icon: ReactNode; children?: { key: string; label: ReactNode; icon: ReactNode }[] }[] = storeRole ? [{ key: '/store-orders', label: '门店订单', icon: <StoreIcon size={16} /> }, { key: '/store-finance', label: '门店账户', icon: <Landmark size={16} /> }, { key: '/finance', label: billingLabel, icon: <Landmark size={16} /> }] : [
    { key: 'master', label: '基础资料', icon: <StoreIcon size={17} />, children: [
      { key: '/stores', label: '门店管理', icon: <StoreIcon size={16} /> },
      { key: '/store-groups', label: '门店分组', icon: <Folders size={16} /> },
      { key: '/suppliers', label: '供应商管理', icon: <Building2 size={16} /> },
      { key: '/logistics-companies', label: '物流公司', icon: <Building2 size={16} /> },
    ] },
    { key: 'catalog', label: '商品资料', icon: <Package size={17} />, children: ['products', 'categories', 'brands', 'units'].map(kind => ({ key: `/${kind}`, label: labels[`/${kind}`], icon: <Folders size={16} /> })) },
    ...(hasRole(user, 'ADMIN', 'PURCHASER') ? [{ key: 'ordering', label: '订货配置', icon: <SlidersHorizontal size={17} />, children: ['templates', 'prices'].map(kind => ({ key: `/${kind}`, label: labels[`/${kind}`], icon: <Folders size={16} /> })) }] : []),
    { key: 'procurement', label: '采购履约', icon: <ShoppingCart size={17} />, children: ['purchase-requests', 'supplier-orders', 'receipt-reviews', 'cash-orders', ...(hasRole(user, 'ADMIN') ? ['discrepancies'] : [])].map(kind => ({ key: `/${kind}`, label: labels[`/${kind}`], icon: <Folders size={16} /> })) },
    ...(central || multiStore || hasRole(user, 'PURCHASER') ? [{ key: 'finance', label: '财务结算', icon: <Landmark size={17} />, children: [{ key: '/store-finance', label: '门店财务', icon: <Landmark size={16} /> }, { key: '/finance', label: billingLabel, icon: <Landmark size={16} /> }, { key: '/settlement-differences', label: '结算差异', icon: <Landmark size={16} /> }, { key: '/collection-accounts', label: '收款账户', icon: <Landmark size={16} /> }] }] : []),
  ];
  if (multiStore && hasRole(user, 'REGION_MANAGER', 'REGION_CHEF')) items.push({ key: '/store-orders', label: '门店订单处理', icon: <StoreIcon size={16} /> });
  if (storeRole) items.push({ key: '/settlement-differences', label: '结算差异', icon: <Landmark size={16} /> });

  if (supplierRole) items.splice(0, items.length, { key: '/supplier-orders', label: '供应商工作台', icon: <Folders size={16} /> }, { key: '/discrepancies', label: '收货差异', icon: <Folders size={16} /> }, { key: 'finance', label: '财务管理', icon: <Landmark size={17} />, children: [{ key: '/finance', label: '账单与收款', icon: <Landmark size={16} /> }, { key: '/settlement-differences', label: '结算差异', icon: <Landmark size={16} /> }] }, { key: '/reports', label: '业务报表', icon: <Folders size={16} /> });
  else if (storeRole) items.push({ key: '/reports', label: '业务报表', icon: <BarChart3 size={16} /> });
  else items.push({ key: 'statistics', label: '统计报表', icon: <BarChart3 size={17} />, children: [{ key: '/reports', label: '业务报表', icon: <BarChart3 size={16} /> }] });
  if (!storeRole && !supplierRole && hasRole(user, 'ADMIN')) items.push({ key: 'system', label: '系统管理', icon: <Settings size={17} />, children: [{ key: '/users', label: '用户管理', icon: <Settings size={16} /> }, { key: '/commands', label: '命令诊断', icon: <Settings size={16} /> }] });
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!;
    if (item.children) item.children = item.children.filter(child => canAccessPage(user, child.key));
    if (item.children ? item.children.length === 0 : !canAccessPage(user, item.key)) items.splice(index, 1);
  }
  for (const group of items) for (const item of group.children || []) {
    if (item.key === '/templates' && (templateConfiguration.count || templateConfiguration.error)) {
      item.label = <span className="template-menu-label">订货模板 <span className="template-menu-pending" aria-label={templateConfiguration.error ? '配置提醒读取失败' : `${templateConfiguration.count} 个模板待处理`} title={templateConfiguration.error ? '配置提醒读取失败，请进入模板页面重试' : `${templateConfiguration.count} 个模板需要核对首选供应商`}>{templateConfiguration.error ? '待核对' : templateConfiguration.count}</span></span>;
    }
  }
  if (canAccessPage(user, '/periodic-statements')) { const item = { key: '/periodic-statements', label: <span className="template-menu-label">账期结算确认 <Badge size="small" count={billingInbox.count} /></span>, icon: <Landmark size={16} /> }; const group = items.find(entry => entry.key === 'finance' && entry.children); if (group?.children) group.children.push(item); else items.push(item); }
  if (canAccessPage(user, '/order-prices')) items.push({ key: '/order-prices', label: '已完成订单改价', icon: <SlidersHorizontal size={16} /> });
  if (canAccessPage(user, '/settlement-ledgers')) items.push({ key: '/settlement-ledgers', label: '账期总览', icon: <BarChart3 size={16} /> });
  if (canAccessPage(user, '/change-requests')) items.push({ key: '/change-requests', label: '资料与供货价审核', icon: <Folders size={16} /> });
  if (canAccessPage(user, '/announcements')) items.push({ key: '/announcements', label: '公告', icon: <Megaphone size={16} /> });
  const activeGroup = items.find(item => item.children?.some(child => child.key === location.pathname))?.key;
  const displayName = user.displayName || user.username || '管理员';
  const identity = identitySummary(user);
  // 账号相关操作收进一个菜单：修改密码是常规操作，退出登录是破坏性操作，
  // 原来并排成两个同权重图标按钮，误触退出的代价和改密码一样高。
  const userMenu: MenuProps['items'] = [
    { type: 'group', label: <div className="user-card"><strong>{displayName}</strong>{user.username ? <span>登录账号 {user.username}</span> : null}{identity ? <span>{identity}</span> : null}</div> },
    ...(canAccessPage(user, '/system-updates') ? [{ key: 'system-updates', label: '系统更新记录', icon: <History size={15} /> }] : []),
    { key: 'password', label: '修改密码' },
    { key: 'logout', label: leaving ? '正在退出…' : '退出登录', danger: true },
  ];
  const onUserMenu: MenuProps['onClick'] = ({ key }) => {
    if (key === 'logout') {
      setLeaving(true); logout().catch(failure => message.warning((failure as Error).message)).finally(() => { signedOut(); setLeaving(false); });
    } else if (key === 'password') setPasswordOpen(true);
    else if (key === 'system-updates') navigate('/system-updates');
  };
  const [openKeys, setOpenKeys] = useState<string[]>([]);
  useEffect(() => { setOpenKeys(activeGroup ? [activeGroup] : []); }, [activeGroup]);
  const navigation = <Menu mode="inline" selectedKeys={[location.pathname]} openKeys={collapsed ? undefined : openKeys} onOpenChange={setOpenKeys} items={items}
    onClick={({ key }) => { navigate(key); setMobileOpen(false); }} inlineCollapsed={collapsed} />;
  if (!supported) return <Result status="403" title="当前账号无可用权限或未绑定所属单位" extra={<Button onClick={async () => { try { await logout(); } finally { signedOut(); } }}>退出登录</Button>} />;
  const authorized = canAccessPage(user, location.pathname);
  return <><ChangePassword open={passwordOpen} onClose={() => setPasswordOpen(false)} signedOut={signedOut} />
  <div className={`admin-shell ${collapsed ? 'is-collapsed' : ''}`}>
    <aside className="sidebar"><Link className="brand" to={home}><Building2 size={24} /><span>{platformName}</span></Link>{navigation}</aside>
    <Drawer title={platformName} placement="left" open={mobileOpen} onClose={() => setMobileOpen(false)} width={modalWidth.form}><Menu mode="inline" selectedKeys={[location.pathname]} openKeys={openKeys} onOpenChange={setOpenKeys} items={items} onClick={({ key }) => { navigate(key); setMobileOpen(false); }} /></Drawer>
    <div className="main-column"><header className="topbar"><div className="actions">
      <Tooltip title={collapsed ? '展开菜单' : '收起菜单'}><Button className="desktop-menu" type="text" aria-label={collapsed ? '展开菜单' : '收起菜单'} icon={<ChevronLeft size={18} style={{ transform: collapsed ? 'rotate(180deg)' : undefined }} />} onClick={() => setCollapsed(!collapsed)} /></Tooltip>
      <Button className="mobile-menu" type="text" aria-label="打开菜单" icon={<MenuIcon size={18} />} onClick={() => setMobileOpen(true)} />
      <span className="breadcrumb">{location.pathname === '/finance' ? billingLabel : location.pathname === '/store-finance' ? (storeRole ? '门店账户' : '门店财务') : location.pathname === '/store-orders' ? '门店订单' : labels[location.pathname] || '后台管理'}</span></div>
      <div className="actions">{canAccessPage(user,'/periodic-statements')&&<BillingInbox inbox={billingInbox}/>}<Notifications key={user.id} userId={user.id} />
        <Dropdown menu={{ items: userMenu, onClick: onUserMenu }} placement="bottomRight" trigger={['click']}>
          <button className="user-trigger" aria-label="账号菜单" aria-haspopup="menu">
            <span className="user-avatar" style={{ background: avatarColor(user.id || user.username || '') }} aria-hidden="true">{initialOf(user.displayName || user.username || '')}</span>
            <span className="user-name">{displayName}</span>
            <ChevronDown size={15} aria-hidden="true" />
          </button>
        </Dropdown>
      </div>
    </header><main className="page-content">{authorized ? <Suspense fallback={<Spin />}><Routes>
      <Route path="/change-requests" element={<ChangeRequests />} />
      <Route path="/commands" element={hasRole(user, 'ADMIN') ? <Commands user={user} /> : <Result status="403" title="无权访问此页面" />} />
      <Route path="/announcements" element={<Announcements key={user.id} user={user} />} />
      <Route path="/system-updates" element={<SystemUpdates />} />
      <Route path="/users" element={hasRole(user, 'ADMIN') ? <Users /> : <Result status="403" title="无权访问此页面" />} />
      <Route path="/stores" element={<Stores user={user} />} />
      <Route path="/store-orders" element={multiStore && hasRole(user, 'REGION_MANAGER', 'REGION_CHEF') ? <RegionalStoreOrders user={user} /> : <StoreOrders user={user} />} />
      <Route path="/store-finance" element={<StoreFinance user={user} />} />
      <Route path="/finance" element={<Billing user={user} />} />
      <Route path="/finance-review" element={<Navigate to="/purchase-requests" replace />} />
      <Route path="/settlement-differences" element={<SettlementDifferences user={user} />} />
      <Route path="/periodic-statements" element={<PeriodicStatements user={user} inbox={billingInbox} />} />
      <Route path="/settlement-ledgers" element={<SettlementLedgers />} />
      <Route path="/reports" element={<Reports user={user} />} />
      <Route path="/products" element={<Products user={user} />} />
      <Route path="/suppliers" element={<Suppliers user={user} />} />
      <Route path="/logistics-companies" element={<CatalogRegistries key="logistics-companies" kind="logistics-companies" user={user} />} />
      <Route path="/templates" element={<Templates />} />
      <Route path="/order-prices" element={<OrderPrices user={user} />} />
      <Route path="/prices" element={<PriceManagement user={user} />} />
      <Route path="/purchase-requests" element={<PurchaseWorkspace user={user} />} />
      <Route path="/supplier-orders" element={supplierRole ? <SupplierWorkspace user={user} /> : <SupplierOrders user={user} />} />
      <Route path="/cash-orders" element={<CashOrders />} />
      <Route path="/receipt-reviews" element={<SupplierOrders key="receipt-reviews" user={user} receiptReview />} />
      <Route path="/discrepancies" element={<Discrepancies user={user} />} />
      <Route path="/store-groups" element={<Directories key="groups" user={user} kind="groups" />} />
      <Route path="/collection-accounts" element={<Directories key="accounts" user={user} kind="accounts" />} />
      {(['categories', 'brands', 'units'] as const).map(kind => <Route key={kind} path={`/${kind}`} element={<CatalogRegistries key={kind} kind={kind} user={user} />} />)}
      <Route path="/" element={<Navigate to={home} replace />} />
      <Route path="*" element={<Result status="404" title="页面不存在" extra={<Link to="/stores"><Button>返回门店管理</Button></Link>} />} />
    </Routes></Suspense> : <Result status="403" title="无权访问此页面" extra={<Link to={home}><Button>返回首页</Button></Link>} />}</main></div>
  </div></>;
}
function Application() {
  const [user, setUser] = useState<User | null>(null); const [checking, setChecking] = useState(Boolean(getSession()));
  const [restoreError, setRestoreError] = useState(''); const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true; onExpired(() => { setUser(null); setChecking(false); });
    if (!getSession()) { setChecking(false); return; }
    setChecking(true); setRestoreError('');
    restore().then(value => { if (alive) setUser(value); }).catch(failure => { if (alive && getSession()) setRestoreError(failure.message); })
      .finally(() => { if (alive) setChecking(false); });
    return () => { alive = false; };
  }, [attempt]);
  const signedOut = () => { clearSession(); setUser(null); setRestoreError(''); };
  if (checking) return <div className="startup"><Spin size="large" /></div>;
  if (restoreError) return <Result status="warning" title={restoreError} extra={<div className="actions"><Button onClick={() => setAttempt(value => value + 1)}>重试</Button><Button onClick={signedOut}>重新登录</Button></div>} />;
  return user ? <Shell user={user} signedOut={signedOut} /> : <Login authenticated={setUser} />;
}
createRoot(document.getElementById('root')!).render(<StrictMode>
  {/* 令牌由 theme.ts 单点定义，同时驱动 antd 主题和 :root 自定义属性 */}
  <style>{tokenCssVars}</style>
  <ConfigProvider locale={zhCN} select={{ showSearch: { optionFilterProp: 'label' } }} button={{ autoInsertSpace: false }} theme={{ token: {
  colorPrimary: tokens.brand, colorInfo: tokens.brand, colorText: tokens.ink1, colorTextSecondary: tokens.ink3,
  colorTextTertiary: tokens.ink4, colorBgLayout: tokens.canvas, colorBgContainer: tokens.surface,
  colorBorder: tokens.line, colorBorderSecondary: tokens.lineSoft, colorError: tokens.danger,
  borderRadius: tokens.radius, fontSize: tokens.fontSize, controlHeight: tokens.controlHeight,
}, components: { Table: { cellPaddingBlockSM: 10, cellPaddingInlineSM: 12, headerBg: tokens.sunken },
  Menu: { itemHeight: 38, itemBorderRadius: tokens.radius } } }}>
  <AntApp><BrowserRouter><Application /></BrowserRouter></AntApp>
</ConfigProvider></StrictMode>);
import { modalWidth } from './lib/theme';
