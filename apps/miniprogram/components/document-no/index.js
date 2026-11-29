const { requestNoParts } = require('../../utils/document-no');

Component({
  properties: {
    value: { type: String, value: '' },
  },
  observers: {
    value(next) {
      if (this.data.parts.full !== next) this.setData({ parts: requestNoParts(next) });
    },
  },
  methods: { copy() { if(this.data.value)wx.setClipboardData({data:this.data.value}); } },
  data: { parts: { date: '', sequence: '', full: '', plain: true } },
});
