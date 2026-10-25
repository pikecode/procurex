const api = require('../../utils/api');
function actor(){const u=api.currentUser();return u?JSON.stringify([u.id,u.roles,u.scope,u.testIdentity]):'';}
Component({
 properties:{context:{type:String,value:'',observer(){this.load();}}},
 data:{items:[],pending:0,total:0,loading:false,error:''},
 lifetimes:{attached(){this.alive=true;this.start();},detached(){this.alive=false;clearInterval(this.timer);this.sequence=(this.sequence||0)+1;}},
 pageLifetimes:{show(){this.start();},hide(){clearInterval(this.timer);this.sequence=(this.sequence||0)+1;}},
 methods:{
  start(){clearInterval(this.timer);this.load();this.timer=setInterval(()=>this.load(),60000);},
  async load(){if(!this.alive||!actor())return;const sequence=this.sequence=(this.sequence||0)+1,identity=actor();this.setData({loading:true,error:'',...(this.identity!==identity?{items:[],pending:0,total:0}:{})});this.identity=identity;try{const rows=await api.request('/announcements');if(!this.alive||sequence!==this.sequence||identity!==actor())return;const pending=rows.filter(r=>!r.signedAt);this.setData({items:pending.slice(0,3),pending:pending.length,total:rows.length});}catch(e){if(this.alive&&sequence===this.sequence&&identity===actor())this.setData({error:e.message});}finally{if(this.alive&&sequence===this.sequence)this.setData({loading:false});}},
  open(event){const id=event.currentTarget.dataset.id;wx.navigateTo({url:'/pages/announcements/index'+(id?'?id='+encodeURIComponent(id):'')});}
 }
});
