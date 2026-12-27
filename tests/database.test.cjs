const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const C=require('../src/app.js');
const Cloud=require('../src/cloud.js');

test('cloud settings reject secret keys and unexpected destinations',()=>{
  const settings={url:'https://example-project.supabase.co',publishableKey:'sb_publishable_example'};
  assert.equal(Cloud.validateConfig(settings).url,settings.url);
  assert.throws(()=>Cloud.validateConfig({...settings,publishableKey:'sb_secret_private'}));
  const serviceKey='x.'+Buffer.from(JSON.stringify({role:'service_role'})).toString('base64url')+'.x';
  assert.throws(()=>Cloud.validateConfig({...settings,publishableKey:serviceKey}));
  assert.throws(()=>Cloud.validateConfig({...settings,url:'https://supabase.co.attacker.example'}));
  assert.throws(()=>Cloud.validateConfig({...settings,url:'http://example-project.supabase.co'}));
});
test('cloud serialization preserves leading account zeroes and exact amount values',()=>{
  const order={id:'local-1',isoDate:'2026-12-27',rows:[{...C.DEFAULTS,shgName:'Sample SHG',acNo:'000123456789',amount:'1,23,456.78/-'}]};
  const encoded=Cloud.encodeOrder(order,C);assert.equal(encoded.rows[0].amount,123456.78);assert.equal(encoded.rows[0].acNo,'000123456789');
  const decoded=Cloud.decodeOrder({id:order.id,order_date:order.isoDate,saved_at:'2026-12-27T12:00:00Z',deleted_at:null,cif_order_rows:[{position:1,shg_name:'Sample SHG',bank_name:'SBI',ifsc_code:'SBIN0006665',account_number:'000123456789',amount:'123456.78'}]},C);
  assert.equal(decoded.rows[0].acNo,'000123456789');assert.equal(C.parseAmount(decoded.rows[0].amount),123456.78);
});
test('failed cloud writes remain queued and retry in order',async()=>{
  const saved=new Map(),calls=[];let fail=true;
  const controller=new Cloud.Controller({core:C,storage:{getItem:key=>saved.get(key)||null,setItem:(key,value)=>saved.set(key,value)},createClient:()=>{},onStatus:()=>{}});
  controller.user={id:'user-one'};controller.queueKey='user-one-pending';
  controller.service={run:async operation=>{if(fail)throw new Error('Offline');calls.push(operation.type);return null;}};
  controller.enqueue({type:'save',record:{id:'one'}});
  await assert.rejects(controller.flush(),/Offline/);
  assert.equal(controller.pending.length,1);assert.equal(JSON.parse(saved.get('user-one-pending')).length,1);
  fail=false;controller.enqueue({type:'trash',id:'one'});await controller.flush();
  assert.deepEqual(calls,['save','trash']);assert.equal(controller.pending.length,0);
  assert.deepEqual(JSON.parse(saved.get('user-one-pending')),[]);
});
function deviceFixture() {
  const values = new Map();
  const storage = {
    getItem:key => values.get(key) ?? null,
    setItem:(key, value) => values.set(key, value)
  };
  const calls = [];
  const guest = {
    auth:{
      getSession:async () => ({data:{session:guest.session}}),
      signInAnonymously:async () => {
        calls.push('sign in');
        guest.session = {user:{id:'private-device', is_anonymous:true}};
        return {data:{session:guest.session}};
      }
    },
    rpc:async (name, params) => {
      calls.push([name, params.p_order?.id || params.p_id]);
      return {data:params.p_order?.id};
    },
    from() { return this; },
    select() { return this; },
    eq(column, owner) { assert.equal(owner, 'private-device'); return this; },
    is() { return this; },
    order() { return this; },
    range:async () => ({data:[]})
  };
  function open(records) {
    const controller = new Cloud.Controller({
      storage, core:C,
      createClient(url, key, options) {
        if (!options.auth.storageKey) return {auth:{onAuthStateChange:() => ({data:{}})}};
        assert.equal(options.auth.detectSessionInUrl, false);
        return guest;
      }
    });
    controller.configure({url:'https://project.supabase.co', publishableKey:'sb_publishable_test'}, () => records);
    return controller;
  }
  return {open, guest, calls};
}

const sample = {id:'order-local', isoDate:'2026-12-27', rows:[{...C.DEFAULTS, shgName:'Sample', acNo:'00001'}]};
test('an empty browser waits for a save before creating a guest, then syncs without email', async () => {
  const {open, calls} = deviceFixture();
  const controller = open({savedOrders:[], trashedOrders:[]});
  await controller.useSession(null, 'INITIAL_SESSION');
  assert.deepEqual(calls, []);
  controller.enqueue({type:'save', record:sample});
  controller.enqueue({type:'trash', id:sample.id});
  await controller.flush();
  assert.deepEqual(calls, ['sign in', ['cif_save_order', sample.id], ['cif_set_order_trash', sample.id]]);
});

test('guest migration survives offline startup, skips invalid records and runs only once', async () => {
  const {open, guest, calls} = deviceFixture();
  const invalid = {...sample, id:'broken', rows:[{...sample.rows[0], ifscCode:''}]};
  const records = {savedOrders:[invalid, sample], trashedOrders:[{...sample, id:'trash', deletedAt:Date.now()}]};
  const controller = open(records);
  const getSession = guest.auth.getSession;
  guest.auth.getSession = async () => ({error:new Error('offline')});
  await assert.rejects(controller.useSession(null, 'INITIAL_SESSION'), /offline/);
  assert.equal(controller.pending.length, 3);
  guest.auth.getSession = getSession;
  await open({savedOrders:[], trashedOrders:[]}).refresh();
  await open(records).refresh();
  assert.deepEqual(calls, ['sign in', ['cif_save_order', 'trash'], ['cif_set_order_trash', 'trash'], ['cif_save_order', sample.id]]);
});

test('an older server read cannot overwrite a save that finished in the meantime', async () => {
  const {open, guest} = deviceFixture();
  const controller = open({savedOrders:[sample], trashedOrders:[]});
  const started = Promise.withResolvers();
  const response = Promise.withResolvers();
  guest.range = () => { started.resolve(); return response.promise; };
  controller.onData = () => assert.fail('Applied stale server response');
  const refreshing = controller.refresh();
  await started.promise;
  controller.enqueue({type:'save', record:{...sample, id:'newer'}});
  await controller.flush();
  response.resolve({data:[]});
  await refreshing;
});

test('a different guest cannot receive uploads queued for the original browser account', async () => {
  const {open, guest, calls} = deviceFixture();
  const controller = open({savedOrders:[sample], trashedOrders:[]});
  await controller.refresh();
  guest.session = {user:{id:'other-guest', is_anonymous:true}};
  controller.enqueue({type:'save', record:{...sample, id:'private'}});
  await assert.rejects(controller.flush(), /could not be verified/);
  assert.equal(controller.pending.length, 1);
  assert.equal(calls.length, 2);
});

test('Postgres schema supports atomic saves, RLS, deduplication, and trash',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(`create schema auth;create role anon;create role authenticated;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated,anon;
    insert into auth.users values('00000000-0000-4000-a000-000000000001'),('00000000-0000-4000-a000-000000000002');`);
  await db.exec(fs.readFileSync('supabase/schema.sql','utf8'));
  const user=async id=>{await db.exec('reset role; set role authenticated;');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);};
  const first='00000000-0000-4000-a000-000000000001',second='00000000-0000-4000-a000-000000000002';
  const order={id:'sample-order',isoDate:'2026-12-27',rows:[{shgName:'Sample SHG',bankName:'SBI',ifscCode:'SBIN0006665',acNo:'000123456789',amount:100000.25}]};
  const save=async value=>(await db.query('select public.cif_save_order($1::jsonb) as id',[JSON.stringify(value)])).rows[0].id;
  await user(first);
  await t.test('saves the header and exact decimal bank row',async()=>{
    assert.equal(await save(order),order.id);
    const result=(await db.query('select account_number,amount::text from public.cif_order_rows')).rows[0];
    assert.equal(result.account_number,'000123456789');assert.equal(result.amount,'100000.25');
  });
  await t.test('deduplicates identical data from another device',async()=>{
    assert.equal(await save({...order,id:'another-device-id'}),order.id);
    assert.equal((await db.query('select count(*)::int as count from public.cif_orders')).rows[0].count,1);
  });
  await t.test('invalid rows roll back the entire save',async()=>{
    await assert.rejects(save({...order,id:'invalid-order',rows:[{...order.rows[0],acNo:'invalid'}]}));
    assert.equal((await db.query("select count(*)::int as count from public.cif_orders where id='invalid-order'")).rows[0].count,0);
    await assert.rejects(save({...order,id:'too-many',rows:Array(4).fill(order.rows[0])}));
  });
  await t.test('other users cannot read or change these orders',async()=>{
    await user(second);
    assert.equal((await db.query('select * from public.cif_orders')).rows.length,0);
    assert.equal((await db.query('select * from public.cif_order_rows')).rows.length,0);
    await assert.rejects(db.query("insert into public.cif_orders(owner_id,id,order_date,fingerprint_hash) values($1,'forged','2026-12-27',repeat('a',64))",[first]));
    await assert.rejects(db.query('select public.cif_set_order_trash($1,true)',[order.id]));
    await user(first);
  });
  await t.test('trash and restore preserve rows; purge removes bank data',async()=>{
    await db.query('select public.cif_set_order_trash($1,true)',[order.id]);
    assert.ok((await db.query('select deleted_at from public.cif_orders')).rows[0].deleted_at);
    await assert.rejects(save(order));
    await db.query('select public.cif_set_order_trash($1,false)',[order.id]);
    assert.equal((await db.query('select deleted_at from public.cif_orders')).rows[0].deleted_at,null);
    await db.query('select public.cif_set_order_trash($1,true)',[order.id]);
    await db.query('select public.cif_purge_order($1)',[order.id]);
    assert.equal((await db.query('select * from public.cif_order_rows')).rows.length,0);
    assert.ok((await db.query('select purged_at from public.cif_orders')).rows[0].purged_at);
    await assert.rejects(save(order));
  });
  await t.test('unauthenticated callers have no table or function access',async()=>{
    await db.exec('reset role;set role anon;');
    await assert.rejects(db.query('select * from public.cif_orders'));
    await assert.rejects(save(order));
  });
  await db.exec('reset role;');
  const tables=(await db.query("select relname,relrowsecurity from pg_class where relnamespace='public'::regnamespace and relkind='r'")).rows;
  assert.ok(tables.length===2&&tables.every(row=>row.relrowsecurity));
  const functions=(await db.query("select prosecdef,proconfig from pg_proc where pronamespace='public'::regnamespace and proname like 'cif_%'")).rows;
  assert.ok(functions.length===3&&functions.every(row=>!row.prosecdef));
});
