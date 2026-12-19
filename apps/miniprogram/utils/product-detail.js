const api = require('./api');

function contextKey(user) {
  if (!user?.id) return '';
  return JSON.stringify([user.id, (user.roles || []).slice().sort(), user.scope || null, user.testIdentity || null]);
}
function detailProduct(product) {
  const text = value => typeof value === 'string' && value.trim() ? value.trim() : '未设置';
  const storage = { AMBIENT: '常温', CHILLED: '冷藏', FROZEN: '冷冻', WARM: '保温' };
  return { id: product.id, name: text(product.name || product.productName),
    categoryName: product.categoryParentName && product.categoryName ? `${product.categoryParentName} / ${product.categoryName}` : text(product.categoryName),
    unitName: text(product.unitName || product.salesUnitName), specification: text(product.specification),
    storageCondition: storage[product.storageCondition] || text(product.storageCondition),
    imageFile: product.imageFile?.id ? { id: product.imageFile.id } : product.imageFileId ? { id: product.imageFileId } : null,
    imageUrl: typeof product.imageUrl === 'string' ? product.imageUrl : '' };
}
function open(page, product) {
  const context = contextKey(api.currentUser());
  if (!product || !context || page.openingProductDetail) return;
  page.openingProductDetail = true;
  page.productDetailReturnContext = context;
  wx.navigateTo({ url: '/pages/product-detail/index',
    success(result) { result.eventChannel.emit('productDetail', { context, product: detailProduct(product) }); },
    fail() { delete page.productDetailReturnContext; wx.showToast({ title: '商品详情打开失败，请重试', icon: 'none' }); },
    complete() { page.openingProductDetail = false; }
  });
}
function resume(page, user) {
  const previous = page.productDetailReturnContext;
  delete page.productDetailReturnContext;
  return Boolean(previous && previous === contextKey(user));
}
module.exports = { contextKey, detailProduct, open, resume };
