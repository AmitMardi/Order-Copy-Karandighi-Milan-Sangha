'use strict';

const SupabaseOrders = (() => {
  function validateConfig(value) {
    let url;try {url=new URL(value.url);}catch {throw new Error('Enter the Supabase project URL.');}
    if(url.protocol!=='https:'||!url.hostname.endsWith('.supabase.co')||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw new Error('Use your HTTPS Supabase project URL, ending in .supabase.co.');
    const key=String(value.publishableKey||'').trim();
    if(key.startsWith('sb_secret_'))throw new Error('Use a publishable key. Secret keys cannot be used in this app.');
    if(!key.startsWith('sb_publishable_')){
      try {const claims=JSON.parse(atob(key.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));if(claims.role!=='anon')throw new Error();}
      catch {throw new Error('Enter a publishable key (or a legacy anon key). Never use a service-role key.');}
    }
    return {url:url.origin,publishableKey:key};
  }
  const encodeOrder=(order,C)=>({id:order.id,isoDate:order.isoDate,rows:order.rows.map(row=>({...C.cleanRow(row),amount:C.parseAmount(row.amount)}))});
  function decodeOrder(record,C) {
    const result={id:record.id,isoDate:record.order_date,savedAt:Date.parse(record.saved_at),rows:(record.cif_order_rows||[]).slice().sort((a,b)=>a.position-b.position).map(row=>({shgName:row.shg_name,bankName:row.bank_name,ifscCode:row.ifsc_code,acNo:row.account_number,amount:C.formatMoney(Number(row.amount))+'/-'}))};
    if(record.deleted_at)result.deletedAt=Date.parse(record.deleted_at);
    return C.normalizeRecord(result);
  }
  class Service {
    constructor(client,core,userId){this.client=client;this.core=core;this.userId=userId;}
    async load(){
      const records=[];
      for(let offset=0;;offset+=250){
        const {data,error}=await this.client.from('cif_orders').select('id,order_date,saved_at,deleted_at,cif_order_rows(position,shg_name,bank_name,ifsc_code,account_number,amount)').eq('owner_id',this.userId).is('purged_at',null).order('id').range(offset,offset+249);
        if(error)throw error;
        for(const row of data||[]){const record=decodeOrder(row,this.core);if(!record)throw new Error('A cloud order could not be read. Your local copy has been kept.');records.push(record);}
        if(!data||data.length<250)break;
      }
      return {savedOrders:records.filter(record=>!record.deletedAt),trashedOrders:records.filter(record=>record.deletedAt)};
    }
    async run(operation){
      let response;
      if(operation.type==='save'){
        const encoded=encodeOrder(operation.record,this.core);
        if(encoded.rows.some(row=>row.amount===null))throw new Error('An older order has an invalid amount. Edit a copy before uploading it.');
        response=await this.client.rpc('cif_save_order',{p_order:encoded});
      }else if(operation.type==='trash'||operation.type==='restore')response=await this.client.rpc('cif_set_order_trash',{p_id:operation.id,p_deleted:operation.type==='trash'});
      else if(operation.type==='purge')response=await this.client.rpc('cif_purge_order',{p_id:operation.id});
      else throw new Error('Unknown cloud operation.');
      if(response.error)throw response.error;return response.data;
    }
  }
  class Controller {
    constructor({core,storage,createClient,onStatus,onUser,onData,onSaved}){
      Object.assign(this,{core,storage,createClient,onStatus,onUser,onData,onSaved});this.client=null;this.user=null;this.pending=[];this.busy=false;this.epoch=0;this.config=null;
    }
    status(message,kind='idle'){this.onStatus?.({message,kind,pending:this.pending.length});}
    configure(value){
      if(this.user)throw new Error('Sign out before changing the database connection.');
      const config=validateConfig(value);this.config=config;
      this.authSubscription?.unsubscribe();this.client?.auth.stopAutoRefresh();
      this.client=this.createClient(config.url,config.publishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true},global:{fetch:(url,options)=>fetch(url,{...options,signal:options?.signal||AbortSignal.timeout(15000)})}});
      this.storage.setItem('karandighi.supabase.config',JSON.stringify(config));
      const {data}=this.client.auth.onAuthStateChange((event,session)=>{setTimeout(()=>this.useSession(session).catch(error=>this.status(error.message,'error')),0);});this.authSubscription=data.subscription;
      this.status('Sign in to sync your orders');
    }
    async useSession(session){
      const user=session?.user||null;if(user?.id===this.user?.id)return;
      this.epoch++;this.user=user;this.pending=[];this.service=null;
      if(!user){this.onUser?.(null);this.status('Device only · sign in to sync');return;}
      this.cacheKey='karandighi.cloud.'+new URL(this.config.url).hostname+'.'+user.id;
      this.queueKey=this.cacheKey+'.pending';
      try{const pending=JSON.parse(this.storage.getItem(this.queueKey)||'[]');if(Array.isArray(pending))this.pending=pending;}catch{this.status('The pending sync queue could not be read. Export a backup before continuing.','error');return;}
      this.service=new Service(this.client,this.core,user.id);this.onUser?.({id:user.id,email:user.email,cacheKey:this.cacheKey});
      await this.refresh();
    }
    async signIn(email){if(!this.client)throw new Error('Connect the project first.');const options={shouldCreateUser:false};if(location.protocol==='http:'||location.protocol==='https:')options.emailRedirectTo=location.origin+location.pathname;
      const {error}=await this.client.auth.signInWithOtp({email,options});if(error)throw error;this.status('Check your email for the sign-in link.');}
    async signOut(){const {error}=await this.client.auth.signOut({scope:'local'});if(error)throw error;}
    enqueue(operation){
      if(!this.user||!this.service)return false;
      this.pending.push({...structuredClone(operation),queueId:this.core.uid()});
      try{this.storage.setItem(this.queueKey,JSON.stringify(this.pending));}catch{this.status('Cloud changes are in memory. Export a backup before closing this page.','error');}
      this.status(`${this.pending.length} changes waiting to sync`,'pending');void this.flush().catch(()=>{});return true;
    }
    async flush(){
      if(this.running)return this.running;
      const running=this.flushOperations();this.running=running;
      try{return await running;}finally{if(this.running===running)this.running=null;}
    }
    async flushOperations(){
      if(!this.service||this.busy)return;this.busy=true;const epoch=this.epoch;
      try{while(this.pending.length&&epoch===this.epoch){const operation=this.pending[0],id=await this.service.run(operation);if(epoch!==this.epoch)return;
        if(operation.type==='save'&&id&&id!==operation.record.id){const oldId=operation.record.id;this.pending.forEach(op=>{if(op.id===oldId)op.id=id;if(op.record?.id===oldId)op.record.id=id;});this.onSaved?.(oldId,id);}
        this.pending.shift();this.storage.setItem(this.queueKey,JSON.stringify(this.pending));
      }if(epoch===this.epoch)this.status('Orders synced to Supabase ✓','synced');}
      catch(error){this.status((error.message||'Cloud sync failed.')+' Your local copy is kept.','error');throw error;}
      finally{this.busy=false;}
    }
    async refresh(){
      if(!this.service)return;
      if(this.busy)return;
      const epoch=this.epoch;await this.flush();if(this.pending.length||epoch!==this.epoch)return;
      this.status('Refreshing cloud orders…','pending');
      try{const data=await this.service.load();if(epoch!==this.epoch)return;this.onData?.(data);this.status('Orders synced to Supabase ✓','synced');}
      catch(error){this.status((error.message||'Could not load cloud orders.')+' Your local copy is kept.','error');throw error;}
    }
  }
  return {validateConfig,encodeOrder,decodeOrder,Service,Controller};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=SupabaseOrders;
