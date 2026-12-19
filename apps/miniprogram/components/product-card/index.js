Component({
  properties: {
    product: { type: Object, value: {} },
    variant: { type: String, value: '' },
    detailNavigation: { type: Boolean, value: false }
  },
  data: { detailOpen: false },
  methods: {
    openDetail() { if (this.data.detailNavigation) { this.triggerEvent('detail', { productId: this.data.product.id }); return; } if(!this.data.product.categoryId&&!this.data.product.categoryName){this.previewImage();return;} this.setData({detailOpen:true}); },
    closeDetail() { this.setData({detailOpen:false}); },
    stopTap() {},
    previewImage() {
      const url = this.data.product.imageUrl;
      if (url) wx.previewImage({ current: url, urls: [url] });
    },
    retryImage() {
      if (this.data.detailNavigation) { this.openDetail(); return; }
      this.triggerEvent('retryimage', { productId: this.data.product.id });
    }
  }
});
