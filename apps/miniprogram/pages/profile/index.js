const api = require('../../utils/api');

const settlements = { STORED_VALUE: '储值', CREDIT: '授信', COMPANY_TERM: '公司账期', SUPPLIER_TERM: '供应商直接账期' };
const cycles = { IMMEDIATE: '现结', MONTHLY: '月结', HALF_MONTHLY: '半月结', WEEKLY: '周结' };
const storeTypes = { DIRECT: '直营店', FRANCHISE: '加盟店', JOINT: '联营店' };
Page({
  data: { kind: '', profile: null, fields: [], edits: [], history: [], editing: false, canEdit: false, saving: false, loading: false, error: '' },
  onLoad(options) { this.setData({ kind: options.kind === 'supplier' ? 'supplier' : options.kind === 'store' ? 'store' : '' }); },
  onShow() { this.loadProfile(); },
  onHide() { this.sequence = (this.sequence || 0) + 1; },
  onUnload() { this.sequence = (this.sequence || 0) + 1; },
  editProfile() { if (!this.data.saving) this.setData({ editing: !this.data.editing }); },
  editField(event) { const key = event.currentTarget.dataset.key; this.setData({ edits: this.data.edits.map(row => row.key === key ? { ...row, value: event.detail.value } : row) }); },
  editRegion(event) {const key=event.currentTarget.dataset.key;this.setData({edits:this.data.edits.map(row=>row.key===key?{...row,region:event.detail.value,regionLabel:event.detail.value.join(' / ')}:row)});},
  async submitChanges() {
    if (this.data.saving) return;
    this.setData({saving:true,error:''});
    try {
      const changes = {};
      this.data.edits.forEach(row => { let value=row.value.trim()||null;if(row.isAddress){if(row.region?.length===3){if(!value)throw new Error('请填写详细地址');value=[...row.region,value].join(' / ');}else if(value!==(this.data.profile[row.key]||null)){throw new Error('请选择省市区并填写详细地址');}}if(value!==(this.data.profile[row.key]||null))changes[row.key]=value; });
      if (!Object.keys(changes).length) throw new Error('资料没有变化');
      await api.request('/change-requests',{method:'POST',data:{kind:this.data.kind==='supplier'?'SUPPLIER_PROFILE':'STORE_PROFILE',targetId:this.data.profile.id,changes}});
      wx.showToast({title:'已提交采购审核',icon:'none'}); await this.loadProfile();
    } catch(error) { this.setData({error:error.uncertain?'提交结果未确认，请刷新申请记录核对后再操作':error.message}); }
    finally { this.setData({saving:false}); }
  },
  async loadProfile() {
    const sequence = this.sequence = (this.sequence || 0) + 1;
    this.setData({ profile: null, fields: [], history: [], edits: [], canEdit: false, loading: true, error: '' });
    const user = api.currentUser();
    if (!user) { this.setData({ loading: false }); wx.redirectTo({ url: '/pages/login/index' }); return; }
    const supplier = this.data.kind === 'supplier';
    const id = user.scope && user.scope[supplier ? 'supplierId' : 'storeId'];
    const allowed = supplier ? user.roles.includes('SUPPLIER') : user.roles.some(role => ['STORE', 'STORE_FINANCE'].includes(role));
    if (!this.data.kind || !allowed || !id) { this.setData({ loading: false, error: '账号尚未配置所属门店或供应商' }); return; }
    const active = () => sequence === this.sequence && (api.currentUser() || {}).id === user.id;
    try {
      const profile = await api.request(`/${supplier ? 'suppliers' : 'stores'}/${id}`);
      if (!active()) return;
      const entries = [['名称', profile.name], [supplier?'业务联系人':'联系人', profile.contactName], [supplier?'业务联系号码':'联系电话', profile.contactPhone], ['地址', profile.address]];
      if (supplier) entries.push(['配送联系人',profile.deliveryContactName],['配送联系号码',profile.deliveryContactPhone],['开户行', profile.bankName], ['开户名', profile.bankAccountName], ['银行账户', profile.bankAccount], ['纳税人识别号', profile.taxpayerId], ['发票抬头', profile.invoiceTitle], ['配送方式', profile.deliveryMode === 'SELF' ? '自配送' : '物流'], ['运费', profile.requiresFreight == null ? '未设置' : profile.requiresFreight ? '需要运费' : '无运费'], ['结算方式', settlements[profile.defaultSettlementMode]], ['结算周期', cycles[profile.defaultSettlementCycle] || profile.defaultSettlementCycle], ['周期说明', profile.settlementCycleDescription], ['备注', profile.remark]);
      else entries.push(['分组', profile.groupName], ['门店类型', storeTypes[profile.storeType] || profile.storeType], ['收货地址', profile.receiptAddress || profile.address], ['收货人', profile.receiptContactName || profile.contactName], ['收货电话', profile.receiptContactPhone || profile.contactPhone]);
      const keys = supplier ? ['contactName','contactPhone','deliveryContactName','deliveryContactPhone','address','bankName','bankAccountName','bankAccount','taxpayerId','invoiceTitle'] : ['contactName','contactPhone','address','receiptAddress','receiptContactName','receiptContactPhone'];
      const names = {contactName:supplier?'业务联系人':'联系人',contactPhone:supplier?'业务联系号码':'联系电话',deliveryContactName:'配送联系人',deliveryContactPhone:'配送联系号码',address:'地址',receiptAddress:'收货地址',receiptContactName:'收货人',receiptContactPhone:'收货电话',bankName:'开户行',bankAccountName:'开户名',bankAccount:'银行账户',taxpayerId:'纳税人识别号',invoiceTitle:'发票抬头'};
      this.setData({edits:keys.map(key=>{const value=profile[key]||'',parts=value.split(' / '),isAddress=['address','receiptAddress'].includes(key),region=isAddress&&parts.length>=4?parts.slice(0,3):[];return {key,label:names[key],isAddress,region,regionLabel:region.join(' / '),value:region.length?parts.slice(3).join(' / '):value};}),editing:false});
      this.setData({canEdit:supplier||user.roles.includes('STORE')});
      this.setData({ profile, fields: entries.map(([label, value]) => ({ label, value: value == null || value === '' ? '未配置' : value })) });
      const history = supplier||user.roles.includes('STORE') ? await api.request('/change-requests') : [];
      if (!active()) return;
      this.setData({history:(Array.isArray(history)?history:[]).filter(row=>row.targetId===id).map(row=>({...row,statusLabel:({PENDING:'待审核',APPROVED:'已通过',REJECTED:'已驳回'})[row.status],kindLabel:row.kind==='SUPPLY_PRICE'?'供货价调整':'资料修改',changesText:row.kind==='SUPPLY_PRICE'?(row.proposed?.items||[]).map(item=>`${item.productName}：${item.previousSupplyPrice} → ${item.supplyPrice}`).join('；'):Object.keys(row.proposed||{}).map(key=>`${names[key]||key}：${row.before?.[key]||'未配置'} → ${row.proposed[key]||'清空'}`).join('；'),date:new Date(new Date(row.createdAt).getTime()+8*3600000).toISOString().slice(0,16).replace('T',' ')}))});
      this.setData({ profile, fields: entries.map(([label, value]) => ({ label, value: value == null || value === '' ? '未配置' : value })) });
    } catch (error) { if (active()) this.setData({ error: error.message }); }
    finally { if (active()) this.setData({ loading: false }); }
  }
});
