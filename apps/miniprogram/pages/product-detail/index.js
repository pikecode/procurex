const api = require('../../utils/api');
const detail = require('../../utils/product-detail');
Page({
  data: { product: null, visible: false, error: '', imageLoading: false, imageFailed: false },
  onLoad() {
    this.sequence = 0;
    this.channel = this.getOpenerEventChannel?.();
    this.receiveProduct = payload => {
      if (!payload?.context || payload.context !== detail.contextKey(api.currentUser())) return this.expire();
      this.context = payload.context;
      this.setData({ product: detail.detailProduct(payload.product), visible: true, error: '' });
      if (!this.data.product.imageUrl && this.data.product.imageFile) this.loadImage();
    };
    this.channel?.on('productDetail', this.receiveProduct);
  },
  onShow() {
    if (this.context && this.context !== detail.contextKey(api.currentUser())) return this.expire();
    this.setData({ visible: Boolean(this.data.product) });
    if (this.data.product?.imageFile && !this.data.product.imageUrl && !this.data.imageLoading) this.loadImage();
    if (!this.context && !this.data.product) this.setData({ error: '请从商品列表打开详情' });
  },
  onHide() { this.sequence += 1; this.setData({ visible: false, imageLoading: false }); },
  onUnload() { this.sequence += 1; this.channel?.off?.('productDetail', this.receiveProduct); this.context = ''; this.setData({ product: null, visible: false }); },
  expire() { this.sequence += 1; this.context = ''; this.setData({ product: null, visible: false, imageLoading: false, error: '登录账号或门店已变化，请返回商品列表重新查看' }); },
  async loadImage() {
    const product = this.data.product;
    if (!product?.imageFile || this.data.imageLoading) return;
    if (this.context !== detail.contextKey(api.currentUser())) return this.expire();
    const sequence = ++this.sequence;
    this.setData({ imageLoading: true, imageFailed: false });
    try {
      const imageUrl = await api.imagePath(product.imageFile);
      if (sequence !== this.sequence) return;
      if (this.context !== detail.contextKey(api.currentUser())) return this.expire();
      this.setData({ product: { ...this.data.product, imageUrl } });
    } catch { if (sequence === this.sequence) this.setData({ imageFailed: true }); }
    finally { if (sequence === this.sequence) this.setData({ imageLoading: false }); }
  },
  imageError() { this.setData({ product: { ...this.data.product, imageUrl: '' }, imageFailed: true }); },
  previewImage() {
    if (this.context !== detail.contextKey(api.currentUser())) return this.expire();
    const url = this.data.product?.imageUrl;
    if (url) wx.previewImage({ current: url, urls: [url], fail: () => wx.showToast({ title: '图片预览失败，请重试', icon: 'none' }) });
  },
  back() { wx.navigateBack({ fail: () => wx.reLaunch({ url: '/pages/login/index' }) }); }
});
