const test=require('node:test');
const assert=require('node:assert/strict');
const C=require('../src/app.js');
const E=require('../src/pdf.js');
const sample=()=>({...C.newRow(),shgName:'Test SHG',acNo:'000123456789'});

test('date validation rejects impossible calendar dates',()=>{
  assert.equal(C.validDate('2025-02-29'),false);assert.equal(C.validDate('2024-02-29'),true);
  assert.equal(C.validDate('2026-13-01'),false);assert.equal(C.validDate(''),false);
  assert.equal(C.displayDate('2025-11-14'),'14/11/2025');assert.match(C.memo('2025-11-14'),/2025$/);
});
test('amount validation handles Indian grouping and rejects malformed financial values',()=>{
  for(const value of ['1,00,000/-','100000','100,000','1,00,000'])assert.equal(C.parseAmount(value),100000,value);
  assert.equal(C.parseAmount('12,34,567.89'),1234567.89);
  for(const value of ['-100','0','free','1,2,3','1e6','1.999','₹100','9999999999'])assert.equal(C.parseAmount(value),null,value);
});
test('accounts preserve leading zeroes and invalid inputs are explained inline',()=>{
  const row=sample();assert.equal(C.cleanRow(row).acNo,'000123456789');assert.deepEqual(C.errors(row),{});
  row.acNo='123 456';assert.ok(C.errors(row).acNo);row.acNo='123456';row.ifscCode='bad';assert.ok(C.errors(row).ifscCode);
});
test('partly filled extra rows cannot be silently omitted',()=>{
  const row=C.newRow();assert.equal(C.started(row),false);row.bankName='Another Bank';assert.equal(C.started(row),true);assert.ok(C.errors(row).shgName);assert.ok(C.errors(row).acNo);
});
test('repeated previews deduplicate across sessions with canonical field values',()=>{
  const order={isoDate:'2025-11-14',rows:[sample()]};
  const first=C.upsert([],order);const second=C.upsert(JSON.parse(JSON.stringify(first.records)),{...order,rows:[{...order.rows[0],amount:'100000',ifscCode:'sbin0006665'}]});
  assert.equal(second.records.length,1);assert.equal(first.record.id,second.record.id);
  assert.equal(C.upsert(second.records,{...order,isoDate:'2025-11-15'}).records.length,2);
});
test('legacy storage migration retains orders and prunes expired trash',()=>{
  const item={id:'old-order',isoDate:'2026-12-20',rows:[sample()],savedAt:100};
  const data=C.normalizePayload({savedOrders:[item],trashedOrders:[{...item,id:'old-trash',deletedAt:Date.now()-31*86400000},{...item,id:'recent-trash',deletedAt:Date.now()}]});
  assert.equal(data.savedOrders.length,1);assert.equal(data.savedOrders[0].id,'old-order');assert.equal(data.trashedOrders.length,1);
  assert.throws(()=>C.normalizePayload({hello:'world'}));
});
test('untrusted document values are escaped in preview markup',()=>{
  assert.equal(C.safeText('<img src=x onerror="alert(1)">'),'&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  const order={isoDate:'2026-12-20',rows:[{...sample(),shgName:'<script>alert(1)</script>'}]};
  const svg=E.toSvg(E.orderPages(order)[0]);assert.ok(!svg.includes('<script>'));assert.ok(svg.includes('&lt;script&gt;'));
});
test('long orders paginate without drawing outside A4',()=>{
  const long={...sample(),shgName:'Very long group name '.repeat(8).trim(),bankName:'Long bank name '.repeat(4).trim()};
  const pages=E.orderPages({isoDate:'2025-11-14',rows:[long,long,long]});assert.ok(pages.length>=2);
  for(const page of pages)for(const op of page.ops){
    assert.ok(op.x>=0,JSON.stringify(op));assert.ok(op.y>=0,JSON.stringify(op));
    if(op.type==='text')assert.ok(op.y<page.height,JSON.stringify(op));
    if(op.type==='rect')assert.ok(op.y+op.height<page.height,JSON.stringify(op));
  }
  const all=pages.flatMap(page=>page.ops.filter(op=>op.type==='text').map(op=>op.value)).join(' ');assert.ok(all.includes('Thanking You.'));assert.ok(all.includes('Sampadika'));
});
test('history pagination accounts for actual wrapped row heights',()=>{
  const rows=Array.from({length:80},()=>({...sample(),isoDate:'2026-12-20',shgName:'Long SHG name '.repeat(10)}));
  const pages=E.historyPages(rows);assert.ok(pages.length>3);
  for(const page of pages)for(const op of page.ops)if(op.type==='rect')assert.ok(op.y+op.height<page.height-20);
});
test('PDF output has valid cross-reference offsets and the expected page count',async()=>{
  const pages=E.orderPages({isoDate:'2026-12-20',rows:[sample()]});const bytes=await E.pdf(pages);const raw=Buffer.from(bytes).toString('latin1');
  assert.ok(raw.startsWith('%PDF-1.4'));assert.ok(raw.endsWith('%%EOF'));
  const offset=Number(raw.match(/startxref\n(\d+)/)[1]);assert.equal(raw.slice(offset,offset+4),'xref');
  const entries=[...raw.slice(offset).matchAll(/(\d{10}) 00000 n/g)];entries.forEach((entry,i)=>assert.ok(raw.slice(Number(entry[1])).startsWith(`${i+1} 0 obj`)));
  assert.match(raw,new RegExp('/Count '+pages.length+' '));assert.ok(raw.includes('000123456789'));
});
