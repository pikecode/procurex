type AccessUser = { roles: string[]; scope?: { type?: string; storeIds?: string[] } | null };

const companyPages = ['/stores', '/store-groups', '/suppliers', '/logistics-companies', '/products', '/categories', '/brands', '/units', '/purchase-requests', '/supplier-orders', '/cash-orders', '/reports', '/finance'];
const financePages = ['/finance-review', '/store-finance', '/finance', '/settlement-differences', '/collection-accounts'];
const storePages = ['/store-orders', '/store-finance', '/finance', '/settlement-differences', '/reports'];
const supplierPages = ['/supplier-orders', '/discrepancies', '/finance', '/settlement-differences', '/reports'];

function baseAllowedPages(user: AccessUser): string[] {
  if (user.scope?.type === 'MULTI_STORE') return user.scope.storeIds?.length && user.roles.some(role => ['REGION_MANAGER', 'REGION_FINANCE', 'PURCHASE_FOLLOWER', 'STORE_FINANCE', 'REGION_CHEF'].includes(role)) ? [...(user.roles.some(role => ['REGION_MANAGER', 'REGION_CHEF'].includes(role)) ? ['/store-orders'] : []), ...(user.roles.includes('PURCHASE_FOLLOWER') ? ['/receipt-reviews'] : []), ...(user.roles.some(role=>['PURCHASE_FOLLOWER','REGION_FINANCE'].includes(role)) ? ['/cash-orders'] : []), '/purchase-requests', '/supplier-orders', '/store-finance', '/finance', '/reports', ...(user.roles.includes('REGION_FINANCE') ? ['/finance-review'] : [])] : [];
  if (user.scope?.type === 'SUPPLIER') return user.roles.includes('SUPPLIER') ? supplierPages : [];
  if (['STORE', 'STORE_FINANCE'].includes(user.scope?.type || '')) return user.roles.some(role => ['STORE', 'STORE_FINANCE'].includes(role)) ? storePages : [];
  const pages = new Set<string>();
  if (user.roles.includes('ADMIN')) [...companyPages, ...financePages, '/templates', '/prices', '/change-requests', '/discrepancies', '/users', '/commands', '/system-updates'].forEach(page => pages.add(page));
  if (user.roles.includes('PURCHASER')) [...companyPages, '/receipt-reviews', '/templates', '/prices', '/order-prices', '/change-requests', '/system-updates'].forEach(page => pages.add(page));
  if (user.roles.includes('HQ_FINANCE')) [...companyPages, ...financePages, '/system-updates'].forEach(page => pages.add(page));
  return [...pages];
}

export function allowedPages(user: AccessUser): string[] { if (user.roles.includes('GENERAL_MANAGER') && !user.roles.some(role => ['ADMIN', 'PURCHASER', 'HQ_FINANCE'].includes(role))) return user.scope?.type === 'COMPANY' ? ['/reports', '/settlement-ledgers', '/periodic-statements', '/supplier-orders', '/system-updates'] : []; const pages = baseAllowedPages(user); return pages.length ? [...pages, '/settlement-ledgers', '/announcements', '/periodic-statements'] : []; }

export function canAccessPage(user: AccessUser, path: string): boolean {
  const pages = allowedPages(user);
  return path === '/' ? pages.length > 0 : pages.includes(path);
}
