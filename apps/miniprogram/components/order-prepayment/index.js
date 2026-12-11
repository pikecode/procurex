const api = require('../../utils/api');
Component({
 properties: { orderId: { type: String, observer() { this.setData({view:null,quantityDrafts:[],files:[],error:'',freight:'',reason:'',controlReason:''}); this.load(); } } },
 data: { view: null, quantityDrafts: [], error: '', busy: false, freight: '', reason: '', controlReason:'', files: [], date: '', payer: false, manager: false, supplier: false, mine: false },
 lifetimes: { attached() { this.load(); } },
 methods: {
  async load() {
   if (!this.properties.orderId) return;
   const user=api.currentUser();const roles=user?.roles||[];
   if (!roles.some(r=>['ADMIN','PURCHASER','PURCHASE_FOLLOWER','HQ_FINANCE','REGION_FINANCE','SUPPLIER'].includes(r))) return;
   const id=this.properties.orderId;
   try { const view=await api.request(`/supplier-order-prepayments/${id}`);if(id!==this.properties.orderId)return;
    const date=new Date(); const localDate=`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
    this.setData({view,quantityDrafts:(view.items||[]).map(item=>({...item,quantity:item.confirmedQuantity})),error:'',date:this.data.date||localDate,payer:roles.some(r=>['ADMIN','PURCHASER','PURCHASE_FOLLOWER'].includes(r)),manager:roles.some(r=>['ADMIN','PURCHASER'].includes(r)),supplier:roles.some(r=>['ADMIN','SUPPLIER'].includes(r)),mine:view.claimedBy===user.id});
   }catch(e){this.setData({error:e.message});}
  },
  inputQuantity(e){if(this.data.busy)return;const id=e.currentTarget.dataset.id;this.setData({quantityDrafts:this.data.quantityDrafts.map(item=>item.orderItemId===id?{...item,quantity:e.detail.value}:item)});},
  async beginPayment() {
   if (this.data.busy || !this.data.view || this.data.view.claimedBy) return;
   await this.action({ currentTarget: { dataset: { action: 'claim' } } });
  },
  input(e){const key=e.currentTarget.dataset.field;if(['freight','reason','controlReason','date'].includes(key))this.setData({[key]:e.detail.value});},
  async action(e){if(this.data.busy||!this.data.view)return;const action=e.currentTarget.dataset.action;if(!['confirm','claim','release','takeover','register'].includes(action))return;
   if(action==='release'){const prompt=await new Promise(resolve=>wx.showModal({title:'确认尚未转账',content:'已实际转账时请登记付款，不可取消。',editable:true,placeholderText:'取消付款原因（必填）',success:resolve,fail:()=>resolve({confirm:false})}));if(!prompt.confirm)return;const controlReason=String(prompt.content||'').trim();if(!controlReason){this.setData({error:'请填写取消付款原因'});return;}this.setData({controlReason});}
   if(['takeover','register'].includes(action)){const confirmed=await new Promise(resolve=>wx.showModal({title:action==='register'?'确认已线下付款？':'请核实转账情况',content:action==='register'?`登记金额 ¥${this.data.view.amount}，登记后允许供应商发货。`:'接管或释放前必须确认实际转账情况，避免重复付款。',success:r=>resolve(r.confirm),fail:()=>resolve(false)}));if(!confirmed)return;}
   this.setData({busy:true,error:''});try{await api.request(`/supplier-order-prepayments/${this.properties.orderId}/${action}`,{method:'POST',data:{expectedVersion:this.data.view.version,freight:this.data.freight,...(action==='confirm'?{items:this.data.quantityDrafts.map(item=>({orderItemId:item.orderItemId,quantity:item.quantity}))}:{}),reason:['release','takeover'].includes(action)?this.data.controlReason:this.data.reason,remark:this.data.reason,businessDate:this.data.date,evidenceFileIds:this.data.files.map(f=>f.id)}});await this.load();this.triggerEvent('changed');}catch(e){await this.load();this.setData({error:e.message});}finally{this.setData({busy:false});}
  },
  async upload() {
   if (this.data.busy || this.data.files.length >= 9) return;
   const orderId = this.properties.orderId;
   this.setData({ busy: true, error: '' });
   try {
    const selected = await api.chooseEvidence(9 - this.data.files.length);
    for (const image of selected) {
     if (orderId !== this.properties.orderId || this.data.files.length >= 9) break;
     const file = await api.uploadEvidence(image.path, 'PURCHASE_PREPAYMENT');
     if (orderId !== this.properties.orderId) break;
     this.setData({ files: [...this.data.files, file] });
    }
   } catch (error) {
    if (orderId === this.properties.orderId) this.setData({ error: error.message });
   } finally { this.setData({ busy: false }); }
  },
  remove(e){if(!this.data.busy)this.setData({files:this.data.files.filter(f=>f.id!==e.currentTarget.dataset.id)});}
 }
});
