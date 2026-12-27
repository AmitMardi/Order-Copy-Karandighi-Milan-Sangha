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
  // Older backups allow incomplete bank details. Keep those records local
  // until corrected instead of blocking the entire queue on a SQL constraint.
  function canSync(order, core) {
    if (!order.id || order.id.length > 120 || !core.validDate(order.isoDate)) return false;
    return order.rows.length >= 1 && order.rows.length <= 3 && order.rows.every(row => {
      const clean = core.cleanRow(row);
      return clean.shgName.length > 0 && clean.shgName.length <= 500 &&
        clean.bankName.length > 0 && clean.bankName.length <= 500 &&
        /^[A-Z]{4}0[A-Z0-9]{6}$/.test(clean.ifscCode) &&
        /^\d{1,24}$/.test(clean.acNo) && core.parseAmount(clean.amount) !== null;
    });
  }

  // Save trash first so an active order with identical details stays active.
  function deviceOperations({savedOrders, trashedOrders}, core) {
    const operations = [];
    for (const record of trashedOrders) {
      if (!canSync(record, core)) continue;
      operations.push({type:'save', record}, {type:'trash', id:record.id});
    }
    for (const record of savedOrders) {
      if (canSync(record, core)) operations.push({type:'save', record});
    }
    return operations;
  }

  class Controller {
    constructor({core, storage, createClient, onStatus, onUser, onData, onSaved}) {
      Object.assign(this, {core, storage, createClient, onStatus, onUser, onData, onSaved});
      this.client = null;
      this.user = null;
      this.pending = [];
      this.epoch = 0;
      this.revision = 0;
    }

    status(message, kind = 'idle') {
      this.onStatus?.({message, kind, pending:this.pending.length});
    }

    configure(value, deviceOrders = null) {
      if (this.user) throw new Error('Sign out before changing the database connection.');
      const config = validateConfig(value);
      this.config = config;
      this.deviceOrders = deviceOrders;
      this.host = new URL(config.url).hostname;
      this.authSubscription?.unsubscribe();
      this.client?.auth.stopAutoRefresh();
      this.global = {
        fetch: (url, options) => fetch(url, {
          ...options, signal: options?.signal || globalThis.AbortSignal?.timeout?.(15000)
        })
      };
      this.client = this.createClient(config.url, config.publishableKey, {
        auth:{persistSession:true, autoRefreshToken:true, detectSessionInUrl:true},
        global:this.global
      });
      this.storage.setItem('karandighi.supabase.config', JSON.stringify(config));
      // Prepare the device queue synchronously so a save during auth startup is durable.
      if (deviceOrders) this.prepareDevice();
      this.status(deviceOrders ? 'Checking Supabase…' : 'Sign in to sync your orders', deviceOrders ? 'pending' : 'idle');
      const client = this.client;
      const {data} = client.auth.onAuthStateChange((event, session) => {
        setTimeout(() => {
          if (client !== this.client) return;
          this.useSession(session, event).catch(error => this.status(error.message, 'error'));
        }, 0);
      });
      this.authSubscription = data.subscription;
    }

    prepareDevice() {
      this.guestKey = 'karandighi.guest.' + this.host;
      this.queueKey = this.guestKey + '.pending';
      // An empty persisted queue is also the migration marker. Write the whole
      // first batch before requesting a session or accepting a cloud snapshot.
      if (this.storage.getItem(this.queueKey) === null) {
        this.pending = deviceOperations(this.deviceOrders(), this.core).map(op => ({...op, queueId:this.core.uid()}));
        this.storeQueue();
      } else {
        this.readQueue();
      }
    }

    readQueue() {
      if (this.memoryOnly) return;
      const pending = JSON.parse(this.storage.getItem(this.queueKey) || '[]');
      if (!Array.isArray(pending)) throw new Error('Cannot read the sync queue. Export a backup first.');
      this.pending = pending;
    }

    storeQueue() {
      try {
        this.storage.setItem(this.queueKey, JSON.stringify(this.pending));
        this.memoryOnly = false;
      } catch {
        this.memoryOnly = true;
        this.status('Keep this page open until upload finishes. Device storage is full.', 'error');
      }
    }

    async useSession(session, event) {
      const user = session?.user || null;
      if (user?.id === this.user?.id) {
        if (!user && this.deviceOrders && event === 'INITIAL_SESSION') await this.refresh();
        return;
      }
      this.epoch++;
      this.running = null;
      this.memoryOnly = false;
      this.service = null;
      this.user = user;
      this.pending = [];
      this.queueKey = null;
      if (user) {
        const cacheKey = 'karandighi.cloud.' + this.host + '.' + user.id;
        this.queueKey = cacheKey + '.pending';
        this.readQueue();
        this.service = new Service(this.client, this.core, user.id);
        this.onUser?.({id:user.id, email:user.email, cacheKey});
      } else {
        this.onUser?.(null);
        if (!this.deviceOrders) {
          this.status('Device only · sign in to sync');
          return;
        }
        this.prepareDevice();
      }
      await this.refresh();
    }

    async getGuestService() {
      // Keep the browser's private session separate from email links and sign-out.
      // A sign-in URL must never choose the recipient of an automatic device upload.
      this.guestClient ??= this.createClient(this.config.url, this.config.publishableKey, {
        auth:{storageKey:this.guestKey + '.auth', detectSessionInUrl:false, persistSession:true, autoRefreshToken:true},
        global:this.global
      });
      const auth = this.guestClient.auth;
      const current = await auth.getSession();
      if (current.error) throw current.error;
      let session = current.data.session;
      const ownerKey = this.guestKey + '.owner';
      const owner = this.storage.getItem(ownerKey);
      if (!session) {
        if (owner) throw new Error('Guest session expired. Export a backup before resetting browser data.');
        if (!this.pending.length) return null;
        this.status('Connecting this browser to Supabase…', 'pending');
        const result = await auth.signInAnonymously();
        if (result.error) throw result.error;
        session = result.data.session;
      }
      if (!session?.user?.is_anonymous || (owner && owner !== session.user.id)) {
        throw new Error('The private browser account could not be verified. Export a backup.');
      }
      if (!owner) this.storage.setItem(ownerKey, session.user.id);
      return new Service(this.guestClient, this.core, session.user.id);
    }

    async signIn(email) {
      if (!this.client) throw new Error('Connect the project first.');
      const options = {shouldCreateUser:false};
      if (location.protocol === 'http:' || location.protocol === 'https:') {
        options.emailRedirectTo = location.origin + location.pathname;
      }
      const {error} = await this.client.auth.signInWithOtp({email, options});
      if (error) throw error;
      this.status('Check your email for the sign-in link.');
    }

    async signOut() {
      const {error} = await this.client.auth.signOut({scope:'local'});
      if (error) throw error;
    }

    enqueue(operation) {
      if (!this.queueKey) return false;
      this.revision++;
      this.readQueue();
      this.pending.push({...structuredClone(operation), queueId:this.core.uid()});
      this.storeQueue();
      this.status('Uploading to Supabase…', 'pending');
      void this.flush().catch(() => {});
      return true;
    }

    async flush() {
      if (!this.queueKey) return;
      if (this.running) return this.running;
      const epoch = this.epoch;
      const run = () => this.flushOperations(epoch);
      // Tabs at the same origin share one guest login and a single ordered writer.
      const running = globalThis.navigator?.locks
        ? navigator.locks.request(this.queueKey, run)
        : run();
      this.running = running;
      try {
        await running;
      } catch (error) {
        if (epoch === this.epoch) this.status((error.message || 'Upload failed.') + ' Retrying automatically.', 'error');
        throw error;
      } finally {
        if (this.running === running) this.running = null;
      }
      if (epoch === this.epoch && this.pending.length) await this.flush();
    }

    async flushOperations(epoch) {
      if (epoch !== this.epoch) return;
      this.readQueue();
      if (!this.user && this.deviceOrders) {
        const service = await this.getGuestService();
        if (epoch !== this.epoch) return;
        this.service = service;
        if (!service) {
          this.status('Preview an order to save it to Supabase.', 'ready');
          return;
        }
      }
      if (!this.service) throw new Error('Waiting for sign-in.');
      while (this.pending.length) {
        const operation = this.pending[0];
        const id = await this.service.run(operation);
        if (epoch !== this.epoch) return;
        // Other tabs can append operations during a request.
        this.readQueue();
        if (operation.type === 'save' && id && id !== operation.record.id) {
          const oldId = operation.record.id;
          for (const op of this.pending) {
            if (op.id === oldId) op.id = id;
            if (op.record?.id === oldId) op.record.id = id;
          }
          this.onSaved?.(oldId, id);
        }
        this.pending = this.pending.filter(op => op.queueId !== operation.queueId);
        this.storeQueue();
      }
      this.status('Orders synced to Supabase ✓', 'synced');
    }

    async refresh() {
      if (!this.queueKey) return;
      const epoch = this.epoch;
      const revision = ++this.revision;
      await this.flush();
      if (!this.service || this.pending.length || epoch !== this.epoch || revision !== this.revision) return;
      this.status('Checking cloud orders…', 'pending');
      try {
        const data = await this.service.load();
        if (epoch !== this.epoch || revision !== this.revision || this.pending.length) return;
        this.onData?.(data);
        if (!this.pending.length) this.status('Orders synced to Supabase ✓', 'synced');
      } catch (error) {
        if (epoch === this.epoch && revision === this.revision) this.status(error.message || 'Could not load cloud orders.', 'error');
        throw error;
      }
    }
  }
  return {validateConfig,encodeOrder,decodeOrder,canSync,Service,Controller};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=SupabaseOrders;
