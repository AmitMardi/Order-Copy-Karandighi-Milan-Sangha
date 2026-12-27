'use strict';

const OrderCore = (() => {
  const DEFAULTS = {shgName:'', acNo:'', bankName:'SBI', ifscCode:'SBIN0006665', amount:'1,00,000/-'};
  const FIELDS = Object.keys(DEFAULTS);
  const LIMITS = {shgName:160,acNo:24,bankName:60,ifscCode:11,amount:24};
  const today = () => {const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
  function validDate(value) {
    if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||Number(value.slice(0,4))<1900||Number(value.slice(0,4))>9999)return false;
    const [y,m,d]=value.split('-').map(Number),date=new Date(y,m-1,d);
    return date.getFullYear()===y&&date.getMonth()===m-1&&date.getDate()===d;
  }
  function parseAmount(value) {
    const str=String(value).trim().replace(/\s*\/-$/,'');
    if(!/^(?:\d+|\d{1,3}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(str))return null;
    const amount=Number(str.replace(/,/g,''));
    return Number.isFinite(amount)&&amount>0&&amount<=999999999.99?amount:null;
  }
  const amountNumber=value=>parseAmount(value)??0;
  const formatMoney=value=>Number(value).toLocaleString('en-IN',{maximumFractionDigits:2});
  const displayDate=value=>validDate(value)?value.split('-').reverse().join('/'):'—';
  const memo=value=>`551/1(19)CIF/Karandighi-1/${validDate(value)?value.slice(0,4):today().slice(0,4)}`;
  const uid=()=>`ord_${Date.now()}_${Math.random().toString(36).slice(2,10)}`;
  const newRow=()=>({...DEFAULTS,id:uid()});
  const started=row=>Boolean(row.shgName.trim()||row.acNo.trim()||['bankName','ifscCode','amount'].some(k=>String(row[k])!==DEFAULTS[k]));
  function errors(row) {
    const result={};
    if(!row.shgName.trim())result.shgName='Enter the SHG name.';
    if(!/^\d{1,24}$/.test(row.acNo))result.acNo=row.acNo?'Use numbers only, with no spaces or symbols.':'Enter the account number.';
    if(!row.bankName.trim())result.bankName='Enter the bank name.';
    if(!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(row.ifscCode.trim().toUpperCase()))result.ifscCode='Enter a valid 11-character IFSC (e.g. SBIN0006665).';
    if(parseAmount(row.amount)===null)result.amount='Enter a positive amount, e.g. 1,00,000 or 100000.';
    for(const key of FIELDS)if(row[key].length>LIMITS[key])result[key]=`Use ${LIMITS[key]} characters or fewer.`;
    return result;
  }
  const cleanRow=row=>({shgName:row.shgName.trim(),acNo:row.acNo.trim(),bankName:row.bankName.trim(),ifscCode:row.ifscCode.trim().toUpperCase(),amount:parseAmount(row.amount)===null?row.amount.trim():formatMoney(parseAmount(row.amount))+'/-'});
  const fingerprint=order=>order.isoDate+'::'+JSON.stringify(order.rows.map(cleanRow));
  const total=rows=>rows.reduce((sum,row)=>sum+amountNumber(row.amount),0);
  const safeText=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  function normalizeRecord(value) {
    if(!value||typeof value!=='object'||!validDate(value.isoDate)||!Array.isArray(value.rows)||!value.rows.length||value.rows.length>3)return null;
    const rows=value.rows.map(row=>row&&typeof row==='object'?Object.fromEntries(FIELDS.map(key=>[key,String(row[key]??'').trim()])):null);
    if(rows.some(row=>!row||!row.shgName||!/^\d{1,24}$/.test(row.acNo)||FIELDS.some(key=>row[key].length>Math.max(LIMITS[key],500))))return null;
    const record={id:typeof value.id==='string'?value.id:uid(),isoDate:value.isoDate,rows,savedAt:Number(value.savedAt)||Date.now()};
    if(Number.isFinite(value.deletedAt))record.deletedAt=value.deletedAt;
    record.fingerprint=fingerprint(record);return record;
  }
  function upsert(records,order) {
    const fp=fingerprint(order),existing=records.find(record=>fingerprint(record)===fp);
    const record={...order,id:existing?.id||uid(),savedAt:Date.now(),fingerprint:fp};
    return {record,records:[record,...records.filter(item=>item.id!==record.id)]};
  }
  function normalizePayload(value) {
    if(!value||typeof value!=='object'||!Array.isArray(value.savedOrders)||!Array.isArray(value.trashedOrders))throw new Error('This is not an order backup.');
    if(value.savedOrders.length+value.trashedOrders.length>20000)throw new Error('This backup contains too many records.');
    let skipped=0;const normalize=list=>list.map(item=>{const record=normalizeRecord(item);if(!record)skipped++;return record;}).filter(Boolean);
    const savedOrders=normalize(value.savedOrders),trashedOrders=normalize(value.trashedOrders).filter(item=>item.deletedAt&&Date.now()-item.deletedAt<30*86400000);
    return {savedOrders,trashedOrders,draft:value.draft||null,skipped};
  }
  return {DEFAULTS,FIELDS,LIMITS,today,validDate,parseAmount,amountNumber,formatMoney,displayDate,memo,uid,newRow,started,errors,cleanRow,fingerprint,total,safeText,normalizeRecord,normalizePayload,upsert};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=OrderCore;

if(typeof document!=='undefined')(() => {
  const C=OrderCore,$=id=>document.getElementById(id),esc=C.safeText,KEY='karandighi.saved_orders';
  const state={view:'editor',isoDate:C.today(),autoDate:true,rows:[C.newRow()],savedOrders:[],trashedOrders:[],errors:{},preview:null,pages:[],previewKind:'order',returnTo:'editor',mode:window.matchMedia('(max-width:760px)').matches?'details':'pages',zoom:'fit',draftTimer:null,toastTimer:null,storageOK:true,recoveryOriginal:null,cloudCacheKey:null};
  let cloud=null;
  const activeStorageKey=()=>state.cloudCacheKey||KEY;
  const icon=name=>`<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  function toast(message){$('toastMessage').textContent=message;$('toast').hidden=false;clearTimeout(state.toastTimer);state.toastTimer=setTimeout(()=>$('toast').hidden=true,5500);}
  function warnStorage(message){state.storageOK=false;$('storageWarning').textContent=message;$('storageWarning').hidden=false;$('draftStatus').textContent='Draft is not saved';}
  function payload(){return {version:3,savedOrders:state.savedOrders,trashedOrders:state.trashedOrders,draft:{isoDate:state.isoDate,autoDate:state.autoDate,rows:state.rows},updatedAt:Date.now(),...(state.recoveryOriginal?{recoveryOriginal:state.recoveryOriginal}:{})};}
  function persist(){clearTimeout(state.draftTimer);try{localStorage.setItem(activeStorageKey(),JSON.stringify(payload()));state.storageOK=true;$('storageWarning').hidden=true;$('draftStatus').textContent='Draft saved on this device';return true;}catch(error){warnStorage('Device storage is unavailable or full. Keep this page open and export a backup from Saved orders. Your changes are currently in memory.');return false;}}
  function scheduleDraft(){clearTimeout(state.draftTimer);$('draftStatus').textContent='Saving draft…';state.draftTimer=setTimeout(persist,350);}
  function restoreDraft(draft){
    if(!draft||!Array.isArray(draft.rows)||!draft.rows.length)return;
    state.autoDate=draft.autoDate!==false;state.isoDate=state.autoDate?C.today():C.validDate(draft.isoDate)?draft.isoDate:C.today();
    state.rows=draft.rows.slice(0,3).map(value=>({...C.DEFAULTS,...Object.fromEntries(C.FIELDS.map(key=>[key,String(value?.[key]??C.DEFAULTS[key]).slice(0,C.LIMITS[key])])),id:C.uid()}));
  }
  function load(){let raw;try{raw=localStorage.getItem(activeStorageKey());if(raw){const source=JSON.parse(raw),parsed=C.normalizePayload(source);state.savedOrders=parsed.savedOrders;state.trashedOrders=parsed.trashedOrders;state.recoveryOriginal=parsed.skipped?raw:typeof source.recoveryOriginal==='string'?source.recoveryOriginal:null;restoreDraft(parsed.draft);if(parsed.skipped)toast(`${parsed.skipped} unreadable orders were kept in backup recovery data.`);}}catch(error){state.recoveryOriginal=raw||null;warnStorage('Saved data could not be read. It is preserved in backup recovery data. Export a backup from Saved orders.');}}
  const canSync = order => SupabaseOrders.canSync(order, C);
  function queueChange(type, order) {
    if (!cloud?.queueKey || !canSync(order)) return;
    cloud.enqueue(type === 'save' ? {type, record:order} : {type, id:order.id});
  }
  function purgeTrash(){const expired=state.trashedOrders.filter(item=>Date.now()-item.deletedAt>=30*86400000);state.trashedOrders=state.trashedOrders.filter(item=>Date.now()-item.deletedAt<30*86400000);if(expired.length){expired.forEach(item=>queueChange('purge',item));persist();}}
  function badges(){$('savedCount').textContent=state.savedOrders.length;$('trashCount').textContent=state.trashedOrders.length;}
  function makeField(row,key,label,{full=false,placeholder='',hint=''}={}){
    const id=`${row.id}-${key}`,error=state.errors[row.id]?.[key];
    const attrs=`id="${esc(id)}" name="${key}" data-row="${esc(row.id)}" data-field="${key}" maxlength="${C.LIMITS[key]}" value="${esc(row[key])}" placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false" aria-describedby="${esc(id)}-error${hint?' '+esc(id)+'-hint':''}" ${error?'aria-invalid="true"':''}`;
    const input=`<input ${attrs} ${key==='acNo'?'inputmode="numeric"':key==='amount'?'inputmode="decimal"':key==='ifscCode'?'autocapitalize="characters"':'autocapitalize="words"'} required>`;
    return `<div class="input-field ${key==='shgName'||full?'full':''} ${key==='acNo'?'account':''} ${key==='amount'?'amount':''}"><label for="${esc(id)}">${label}</label>${key==='amount'?`<div class="amount-wrap"><span aria-hidden="true">₹</span>${input}</div>`:input}${hint?`<p id="${esc(id)}-hint" class="field-hint">${hint}</p>`:''}<p id="${esc(id)}-error" class="field-error" ${error?'':'hidden'}>${esc(error||'')}</p></div>`;
  }
  function renderRows(){
    $('rowsContainer').innerHTML=state.rows.map((row,i)=>`<article class="panel row-card" data-card="${esc(row.id)}" aria-label="SHG ${i+1}"><div class="row-card-head"><h3>SHG ${String(i+1).padStart(2,'0')}</h3><span class="row-badge" id="${esc(row.id)}-badge">Details needed</span>${state.rows.length>1?`<button class="remove-row" type="button" data-remove="${esc(row.id)}" aria-label="Remove SHG ${i+1}">${icon('trash')}</button>`:''}</div><div class="row-fields">${makeField(row,'shgName','Name of SHG',{placeholder:'e.g. Pandepur Jaba ADMD'})}${makeField(row,'acNo','Account number',{placeholder:'Enter account number'})}${makeField(row,'bankName','Bank name',{placeholder:'e.g. SBI'})}${makeField(row,'ifscCode','IFSC code',{placeholder:'SBIN0006665'})}${makeField(row,'amount','CIF amount',{placeholder:'1,00,000'})}</div></article>`).join('');
    $('rowCount').textContent=`${state.rows.length} of 3`;$('addRowBtn').hidden=state.rows.length===3;$('remainingRows').textContent=`${3-state.rows.length} remaining`;sync();
  }
  function sync(){
    $('orderDate').value=state.isoDate;$('dateHint').textContent=state.autoDate?'Set to today. Choose another date if needed.':'Custom date · kept when you edit SHG details.';$('todayBtn').hidden=state.autoDate;
    $('memoPreview').textContent=C.memo(state.isoDate);$('summaryDate').textContent=C.displayDate(state.isoDate);
    const active=state.rows.filter(row=>C.started(row)&&!Object.keys(C.errors(row)).length),all=state.rows.filter(C.started),total=C.total(all);
    $('summaryRows').textContent=`${active.length} ${active.length===1?'group':'groups'}`;$('summaryAmount').textContent='₹'+C.formatMoney(total);
    $('mobileGroupCount').textContent=`${active.length} ${active.length===1?'SHG':'SHGs'} ready`;$('mobileTotal').textContent='₹'+C.formatMoney(total);
    $('summaryGroups').innerHTML=active.map(row=>`<div class="summary-group">${icon('check')}<span>${esc(row.shgName)}</span></div>`).join('');
    state.rows.forEach(row=>{const badge=$(row.id+'-badge');if(!badge)return;const ready=C.started(row)&&!Object.keys(C.errors(row)).length;badge.classList.toggle('ready',ready);badge.innerHTML=ready?icon('check')+'Ready for the order':'Details needed';});badges();
  }
  function showFieldError(row,key,message){const input=$(row.id+'-'+key),error=$(row.id+'-'+key+'-error');if(input)input.setAttribute('aria-invalid',message?'true':'false');if(error){error.textContent=message||'';error.hidden=!message;}}
  async function confirmAction(title,message,label='Continue',danger=false){
    const dlg=$('confirmDialog');if(dlg.open)return false;
    $('confirmTitle').textContent=title;$('confirmMessage').textContent=message;$('confirmAccept').textContent=label;$('confirmAccept').className='button '+(danger?'danger':'primary');
    dlg.returnValue='';dlg.showModal();
    return new Promise(resolve=>dlg.addEventListener('close',()=>resolve(dlg.returnValue==='confirm'),{once:true}));
  }
  function setView(view){
    state.view=view;const preview=view==='preview';$('appShell').hidden=preview;$('previewView').hidden=!preview;
    if(!preview){$('editorView').hidden=view!=='editor';$('historyView').hidden=view!=='history';$('newTab').classList.toggle('active',view==='editor');$('historyTab').classList.toggle('active',view==='history');$('newTab').setAttribute('aria-current',view==='editor'?'page':'false');$('historyTab').setAttribute('aria-current',view==='history'?'page':'false');document.title='CIF Orders · Karandighi Milan Sangha';}
    window.scrollTo({top:0,behavior:'instant'});
  }
  function renderHistory(){
    purgeTrash();badges();const query=$('historySearch').value.trim().toLowerCase();
    const orders=state.savedOrders.slice().sort((a,b)=>b.savedAt-a.savedAt).filter(order=>[C.displayDate(order.isoDate),order.isoDate,...order.rows.map(row=>row.shgName)].join(' ').toLowerCase().includes(query));
    $('historyList').innerHTML=orders.length?orders.map(order=>`<article class="panel history-card"><div class="history-card-top"><div><h2>Order · ${esc(C.displayDate(order.isoDate))}</h2>${cloud?.queueKey && !canSync(order) ? '<p class="field-error">Device only · edit a copy to correct this order.</p>' : ''}<p>${order.rows.length} ${order.rows.length===1?'SHG':'SHGs'} · Memo ${esc(C.memo(order.isoDate))}</p></div><span class="history-amount">₹${C.formatMoney(C.total(order.rows))}</span></div><div class="history-shgs">${order.rows.map(row=>esc(row.shgName)).join(' · ')}</div><div class="history-actions"><button class="button primary" type="button" data-view="${esc(order.id)}">${icon('document')}View order</button><button class="button secondary" type="button" data-edit="${esc(order.id)}">${icon('edit')}Edit a copy</button><button class="button text-button delete" type="button" data-delete="${esc(order.id)}" aria-label="Move order dated ${esc(C.displayDate(order.isoDate))} to trash">${icon('trash')}</button></div></article>`).join(''):`<div class="empty-state">${icon('document')}<h2>${query?'No matching orders':'Your orders will live here.'}</h2><p>${query?'Try another SHG name or order date.':'Preview an order to save it.'}</p>${query?'':'<button class="button primary" id="emptyCreateBtn" type="button">Create your first order</button>'}</div>`;
  }
  function saveSnapshot(order){const result=C.upsert(state.savedOrders,order);state.savedOrders=result.records;persist();queueChange('save',result.record);badges();}
  function readableOrder(order){return `<div class="preview-summary"><span class="eyebrow">READY TO PRINT OR SHARE</span><h2>Your order, at a glance.</h2><p>${esc(C.displayDate(order.isoDate))} · ${order.rows.length} SHGs · ${state.pages.length} A4 ${state.pages.length===1?'page':'pages'}</p></div>${order.rows.map((row,i)=>`<article class="panel readable-card"><span class="eyebrow">SHG ${String(i+1).padStart(2,'0')}</span><h2>${esc(row.shgName)}</h2><dl><div class="account-info"><dt>Account number</dt><dd class="account-value">${esc(row.acNo)}</dd></div><div><dt>Bank</dt><dd>${esc(row.bankName)}</dd></div><div><dt>IFSC code</dt><dd>${esc(row.ifscCode)}</dd></div><div><dt>CIF amount</dt><dd>₹${C.formatMoney(C.amountNumber(row.amount))}</dd></div></dl></article>`).join('')}<div class="readable-total"><span>Total CIF amount</span><strong>₹${C.formatMoney(C.total(order.rows))}</strong></div><p class="field-hint">The A4 pages include the original order wording and signature block.</p>`;}
  function renderPages(){
    $('documentPages').innerHTML=state.pages.map((p,i)=>`<div class="paper-stage"><div class="document-page" style="width:${p.width*4/3}px;height:${p.height*4/3}px" aria-label="Page ${i+1} of ${state.pages.length}">${DocumentEngine.toSvg(p)}</div></div>`).join('');
    document.body.classList.toggle('landscape',state.previewKind==='history');let style=$('printOrientation');if(!style){style=document.createElement('style');style.id='printOrientation';document.head.append(style);}style.textContent=`@media print{@page{size:A4 ${state.previewKind==='history'?'landscape':'portrait'};margin:0}}`;
  }
  function applyMode(){const pages=state.mode==='pages'||state.previewKind==='history';$('readablePreview').hidden=pages;$('pageViewport').hidden=!pages;$('zoomControls').hidden=!pages;$('detailsModeBtn').classList.toggle('selected',!pages);$('pageModeBtn').classList.toggle('selected',pages);$('detailsModeBtn').setAttribute('aria-pressed',String(!pages));$('pageModeBtn').setAttribute('aria-pressed',String(pages));requestAnimationFrame(scalePages);}
  function scalePages(){if(state.view!=='preview')return;const width=state.pages[0].width*4/3,viewport=$('pageViewport');const fit=Math.min(1,Math.max(200,viewport.clientWidth-32)/width),scale=state.zoom==='fit'?fit:state.zoom;
    $('documentPages').querySelectorAll('.paper-stage').forEach((stage,i)=>{stage.style.width=state.pages[i].width*4/3*scale+'px';stage.style.height=state.pages[i].height*4/3*scale+'px';stage.firstElementChild.style.transform=`scale(${scale})`;});$('zoomFit').textContent=(state.zoom==='fit'?'Fit · ':'')+Math.round(scale*100)+'%';}
  function openOrder(order,{source='editor',save=false}={}){
    state.preview=structuredClone(order);state.returnTo=source;state.previewKind='order';state.zoom='fit';state.pages=DocumentEngine.orderPages(state.preview);
    $('previewTitle').textContent='Order preview';$('previewMeta').textContent=C.displayDate(order.isoDate)+' · '+state.pages.length+' A4 '+(state.pages.length===1?'page':'pages');$('previewBackLabel').textContent=source==='history'?'Saved orders':'Edit order';$('previewSegments').hidden=false;
    if (save) saveSnapshot(order);
    showPreviewStatus();
    $('readablePreview').innerHTML=readableOrder(state.preview);renderPages();setView('preview');applyMode();document.title='Order Copy Karandighi Milan Sangha '+C.displayDate(order.isoDate);$('previewBackBtn').focus({preventScroll:true});
  }
  function openHistorySheet(){
    state.previewKind='history';state.returnTo='history';state.preview=null;state.zoom='fit';
    const rows=state.savedOrders.slice().sort((a,b)=>a.isoDate.localeCompare(b.isoDate)||a.savedAt-b.savedAt).flatMap(order=>order.rows.map(row=>({...row,isoDate:order.isoDate})));
    state.pages=DocumentEngine.historyPages(rows);$('previewTitle').textContent='History register';$('previewMeta').textContent=`${rows.length} SHG rows · ${state.pages.length} landscape pages`;$('previewBackLabel').textContent='Saved orders';$('previewSegments').hidden=true;$('previewSaveStatus').textContent='All saved orders · oldest first';renderPages();setView('preview');applyMode();
  }
  function validateForm(){
    let first=null;state.errors={};
    const dateError=C.validDate(state.isoDate)?'':'Choose a valid order date.';$('dateError').textContent=dateError;$('dateError').hidden=!dateError;$('orderDate').setAttribute('aria-invalid',String(Boolean(dateError)));if(dateError)first=$('orderDate');
    const started=state.rows.filter(C.started),rows=started.length?started:[state.rows[0]];
    for(const row of rows){state.errors[row.id]=C.errors(row);for(const [key,message] of Object.entries(state.errors[row.id])){showFieldError(row,key,message);first||=$(row.id+'-'+key);}}
    if(first){first.focus();first.scrollIntoView({block:'center',behavior:'smooth'});toast('Check the highlighted fields before previewing.');return false;}return true;
  }
  function download(blob,filename){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
  async function downloadPdf(){const button=$('pdfBtn');if(button.disabled)return;button.disabled=true;const original=button.innerHTML;button.textContent='Preparing PDF…';
    try{const bytes=await DocumentEngine.pdf(state.pages);const filename=state.previewKind==='history'?`Order History Karandighi Milan Sangha ${C.today()}.pdf`:`Order Copy Karandighi Milan Sangha ${state.preview.isoDate}.pdf`;download(new Blob([bytes],{type:'application/pdf'}),filename);toast('PDF prepared. Check your browser’s downloads.');}
    catch(error){toast('PDF could not be created. Use Print, then Save as PDF.');}finally{button.disabled=false;button.innerHTML=original;}}
  function exportBackup(){download(new Blob([JSON.stringify(payload(),null,2)],{type:'application/json'}),`Karandighi-orders-backup-${C.today()}.json`);toast('Backup prepared with your saved orders and current draft.');}
  function renderTrash(){purgeTrash();badges();$('trashList').innerHTML=state.trashedOrders.length?state.trashedOrders.map(order=>`<article class="trash-item"><h3>${esc(C.displayDate(order.isoDate))} · ${order.rows.map(row=>esc(row.shgName)).join(', ')}</h3><p>Deletes in ${Math.max(1,Math.ceil((30*86400000-(Date.now()-order.deletedAt))/86400000))} days</p><div class="history-actions"><button class="button secondary" type="button" data-restore="${esc(order.id)}">Restore</button><button class="button text-button delete" type="button" data-purge="${esc(order.id)}">Delete permanently</button></div></article>`).join(''):'<p>Your trash is empty.</p>';}

  $('orderForm').addEventListener('submit',event=>{event.preventDefault();if(!validateForm())return;const order={isoDate:state.isoDate,rows:state.rows.filter(C.started).map(C.cleanRow)};openOrder(order,{save:true});});
  $('rowsContainer').addEventListener('input',event=>{const input=event.target,row=state.rows.find(item=>item.id===input.dataset.row),key=input.dataset.field;if(!row||!C.FIELDS.includes(key))return;
    if(key==='ifscCode')input.value=input.value.toUpperCase();row[key]=input.value;
    if(state.errors[row.id]?.[key]){const message=C.errors(row)[key];state.errors[row.id][key]=message;showFieldError(row,key,message);}
    sync();scheduleDraft();
  });
  $('rowsContainer').addEventListener('focusout',event=>{const input=event.target,row=state.rows.find(item=>item.id===input.dataset.row),key=input.dataset.field;if(!row||!key||!input.value)return;const message=C.errors(row)[key];state.errors[row.id]??={};state.errors[row.id][key]=message;showFieldError(row,key,message);});
  $('rowsContainer').addEventListener('click',async event=>{const btn=event.target.closest('[data-remove]');if(!btn)return;const row=state.rows.find(item=>item.id===btn.dataset.remove);if(state.rows.length<=1)return;if(C.started(row)&&!await confirmAction('Remove this SHG?',`Remove ${row.shgName||'this SHG'} from the current order?`,'Remove SHG',true))return;state.rows=state.rows.filter(item=>item.id!==row.id);delete state.errors[row.id];renderRows();persist();$('addRowBtn').focus();});
  $('addRowBtn').addEventListener('click',()=>{if(state.rows.length>=3)return;const row=C.newRow();state.rows.push(row);renderRows();scheduleDraft();$(row.id+'-shgName').focus();});
  $('orderDate').addEventListener('change',event=>{state.isoDate=event.target.value;state.autoDate=state.isoDate===C.today();$('dateError').hidden=true;sync();scheduleDraft();});
  $('todayBtn').addEventListener('click',()=>{state.isoDate=C.today();state.autoDate=true;sync();scheduleDraft();});
  $('resetBtn').addEventListener('click',async()=>{if(state.rows.some(C.started)&&!await confirmAction('Start a fresh order?','This clears the current draft. Your saved orders stay in Saved orders.','Reset draft',true))return;state.rows=[C.newRow()];state.isoDate=C.today();state.autoDate=true;state.errors={};$('dateError').hidden=true;renderRows();persist();toast('New draft ready.');});
  $('sampleBtn').addEventListener('click',async()=>{if(state.rows.some(C.started)&&!await confirmAction('Load sample details?','This replaces the current draft with two fictional SHGs.','Load sample'))return;state.rows=[{...C.newRow(),shgName:'Example Uday SHG',acNo:'000123456789',amount:'1,00,000/-'},{...C.newRow(),shgName:'Example Pragati SHG',acNo:'000987654321',amount:'1,50,000/-'}];state.errors={};renderRows();persist();toast('Sample details loaded. Account numbers are fictional.');});
  $('newTab').addEventListener('click',()=>{setView('editor');sync();});$('historyTab').addEventListener('click',()=>{persist();setView('history');renderHistory();});
  document.querySelector('.brand').addEventListener('click',event=>{event.preventDefault();setView('editor');});
  $('historySearch').addEventListener('input',renderHistory);
  $('historyList').addEventListener('click',async event=>{
    const btn=event.target.closest('button');if(!btn)return;
    if(btn.id==='emptyCreateBtn'){setView('editor');return;}
    const id=btn.dataset.view||btn.dataset.edit||btn.dataset.delete,order=state.savedOrders.find(item=>item.id===id);if(!order)return;
    if(btn.dataset.view)openOrder(order,{source:'history'});
    else if(btn.dataset.edit){if(state.rows.some(C.started)&&C.fingerprint({isoDate:state.isoDate,rows:state.rows.filter(C.started)})!==C.fingerprint(order)&&!await confirmAction('Edit a saved copy?','This replaces your current draft. The saved order is kept.','Edit copy'))return;state.isoDate=order.isoDate;state.autoDate=false;state.rows=order.rows.map(row=>({...row,id:C.uid()}));state.errors={};renderRows();persist();setView('editor');toast('Loaded as a draft. Preview to save your changes.');}
    else if(btn.dataset.delete){if(!await confirmAction('Move order to trash?',`${C.displayDate(order.isoDate)} · ${order.rows.map(row=>row.shgName).join(', ')}. You can restore it for 30 days.`,'Move to trash',true))return;state.savedOrders=state.savedOrders.filter(item=>item.id!==id);state.trashedOrders.unshift({...order,deletedAt:Date.now()});persist();queueChange('trash',order);renderHistory();toast('Order moved to trash.');}
  });
  $('backupBtn').addEventListener('click',exportBackup);
  $('importBackup').addEventListener('change',async event=>{const file=event.target.files?.[0];if(!file)return;try{if(file.size>10*1024*1024)throw new Error('Choose a backup smaller than 10 MB.');const data=C.normalizePayload(JSON.parse(await file.text()));if(data.skipped)throw new Error('The backup has unreadable records. No orders were imported.');if(!await confirmAction('Import order backup?',`Add ${data.savedOrders.length} saved orders and ${data.trashedOrders.length} trash items? Existing orders and your draft are kept.`,'Import backup'))return;
      const fingerprints=new Set(state.savedOrders.map(C.fingerprint)),ids=new Set([...state.savedOrders,...state.trashedOrders].map(order=>order.id));let count=0;
      for(const order of data.savedOrders){if(fingerprints.has(C.fingerprint(order)))continue;if(ids.has(order.id))order.id=C.uid();ids.add(order.id);fingerprints.add(C.fingerprint(order));state.savedOrders.push(order);queueChange('save',order);count++;}
      for(const order of data.trashedOrders){if(ids.has(order.id)||fingerprints.has(C.fingerprint(order)))continue;ids.add(order.id);state.trashedOrders.push(order);queueChange('save',order);queueChange('trash',order);}
      const saved=persist();renderHistory();toast(saved?`Imported ${count} saved orders.`:'Imported into memory. Device storage is unavailable. Export a backup.');
    }catch(error){toast(error instanceof SyntaxError?'This file is not a valid JSON backup.':error.message);}finally{event.target.value='';}});
  $('trashBtn').addEventListener('click',()=>{renderTrash();$('trashDialog').showModal();});$('closeTrash').addEventListener('click',()=>$('trashDialog').close());
  $('trashList').addEventListener('click',async event=>{const btn=event.target.closest('button');if(!btn)return;const id=btn.dataset.restore||btn.dataset.purge,order=state.trashedOrders.find(item=>item.id===id);if(!order)return;
    if(btn.dataset.purge&&!await confirmAction('Permanently delete this order?','This cannot be undone. Export a backup first if you need a copy.','Delete permanently',true))return;
    if(btn.dataset.restore&&state.savedOrders.some(item=>C.fingerprint(item)===C.fingerprint(order))){toast('A matching order is already saved. This copy remains in trash.');return;}
    state.trashedOrders=state.trashedOrders.filter(item=>item.id!==id);if(btn.dataset.restore){delete order.deletedAt;state.savedOrders.unshift(order);}persist();queueChange(btn.dataset.restore?'restore':'purge',order);renderTrash();renderHistory();toast(btn.dataset.restore?'Order restored.':'Order permanently deleted.');
  });
  $('historySheetBtn').addEventListener('click',openHistorySheet);
  $('previewBackBtn').addEventListener('click',()=>{setView(state.returnTo);if(state.returnTo==='history')renderHistory();else sync();});
  $('detailsModeBtn').addEventListener('click',()=>{state.mode='details';applyMode();});$('pageModeBtn').addEventListener('click',()=>{state.mode='pages';state.zoom='fit';applyMode();});
  $('zoomFit').addEventListener('click',()=>{state.zoom='fit';scalePages();});
  function zoomBy(delta){const fit=Math.min(1,Math.max(200,$('pageViewport').clientWidth-32)/(state.pages[0].width*4/3));state.zoom=Math.max(.25,Math.min(1.5,(state.zoom==='fit'?fit:state.zoom)+delta));scalePages();}
  $('zoomIn').addEventListener('click',()=>zoomBy(.15));$('zoomOut').addEventListener('click',()=>zoomBy(-.15));
  $('pdfBtn').addEventListener('click',downloadPdf);$('printBtn').addEventListener('click',()=>{window.print();});$('closeToast').addEventListener('click',()=>$('toast').hidden=true);
  window.addEventListener('resize',scalePages);
  window.addEventListener('beforeprint',()=>{document.body.classList.remove('print-invalid');if(state.view==='preview')return;if(state.view==='history'){openHistorySheet();return;}if(!validateForm()){document.body.classList.add('print-invalid');return;}openOrder({isoDate:state.isoDate,rows:state.rows.filter(C.started).map(C.cleanRow)},{save:true});});
  window.addEventListener('afterprint',()=>document.body.classList.remove('print-invalid'));
  document.addEventListener('visibilitychange',()=>{if(document.hidden){persist();return;}if(state.autoDate&&state.view==='editor'&&state.isoDate!==C.today()){state.isoDate=C.today();sync();persist();}purgeTrash();badges();});
  window.addEventListener('pagehide',persist);
  window.addEventListener('storage',event=>{if(event.key!==activeStorageKey()||!event.newValue)return;try{const data=C.normalizePayload(JSON.parse(event.newValue));state.savedOrders=data.savedOrders;state.trashedOrders=data.trashedOrders;badges();if(state.view==='history')renderHistory();}catch(error){/* Keep active state when another tab writes invalid data. */}});
  if(window.visualViewport)window.visualViewport.addEventListener('resize',()=>{document.body.classList.toggle('keyboard-open',window.innerHeight-window.visualViewport.height>180);});
  function cloudError(error){$('cloudError').textContent=error.message||'The database connection could not be completed.';$('cloudError').hidden=false;}
  function showPreviewStatus() {
    if (state.previewKind !== 'order') return;
    const kind = $('cloudButton').dataset.state;
    let message = state.storageOK ? 'Saved on this device ✓' : 'Export a backup';
    if (cloud?.queueKey) {
      if (kind === 'synced') message = 'Saved to Supabase ✓';
      else if (kind === 'error') message = 'Sync failed · retry pending';
      else message = 'Waiting for Supabase…';
    }
    if (state.preview?.id && !canSync(state.preview)) message = 'Device only · check order details';
    $('previewSaveStatus').textContent = message;
  }

  function installCloud() {
    const autoGuest = location.origin === SUPABASE_CONFIG.autoSyncOrigin;
    let retryTimer;
    let retryDelay = 5000;
    function refreshCloud() {
      clearTimeout(retryTimer);
      $('cloudError').hidden = true;
      void cloud.refresh().catch(cloudError);
    }
    function showAccount(user) {
      const guest = autoGuest && !user;
      $('guestInfo').hidden = !guest;
      $('cloudAccount').hidden = !user && !guest;
      $('cloudUpload').hidden = !user;
      $('cloudSignOut').hidden = !user;
      $('cloudAccountEmail').textContent = user?.email || '';
      $('emailAccess').hidden = !!user;
      $('emailAccess').open = !autoGuest && !user;
      $('cloudConnectionDetails').hidden = autoGuest;
      $('cloudConnect').disabled = !!user || autoGuest;
      $('historyStorageHint').textContent = guest
        ? 'Saved orders sync to Supabase for this browser. Export a backup before clearing browser data.'
        : user ? 'Signed-in orders sync with Supabase. Drafts stay on this device.'
               : 'Stored on this device. Export a backup to keep a safe copy.';
    }
    cloud = new SupabaseOrders.Controller({
      core:C, storage:localStorage, createClient:SupabaseSDK.createClient,
      onStatus({message, kind, pending}) {
        const incomplete = [...state.savedOrders, ...state.trashedOrders].filter(order => !canSync(order)).length;
        const needsReview = incomplete && (kind === 'synced' || kind === 'ready');
        $('cloudStatus').textContent = needsReview
          ? 'Some orders need corrections before upload. Check Saved orders and Trash.'
          : message;
        $('cloudButton').dataset.state = kind;
        const labels = {ready:'Auto sync on', pending:'Syncing…', synced:'Cloud synced', error:'Sync failed'};
        $('cloudButtonLabel').textContent = needsReview ? 'Review orders' : labels[kind] || (cloud.client ? 'Cloud account' : 'Connect database');
        if (state.view === 'preview') showPreviewStatus();
        if (kind === 'error' && cloud.queueKey) {
          clearTimeout(retryTimer);
          retryTimer = setTimeout(refreshCloud, retryDelay);
          retryDelay = Math.min(120000, retryDelay * 2);
        } else if ((kind === 'synced' || kind === 'ready') && !pending) {
          clearTimeout(retryTimer);
          retryDelay = 5000;
          $('cloudError').hidden = true;
        }
      },
      onUser(user) {
        persist();
        state.cloudCacheKey = user?.cacheKey || null;
        state.savedOrders = [];
        state.trashedOrders = [];
        state.recoveryOriginal = null;
        state.rows = [C.newRow()];
        state.isoDate = C.today();
        state.autoDate = true;
        state.errors = {};
        load();
        renderRows();
        showAccount(user);
        if (state.view === 'preview') setView('editor');
        if (state.view === 'history') renderHistory();
      },
      onData(data) {
        state.savedOrders = data.savedOrders.concat(state.savedOrders.filter(order => !canSync(order)));
        state.trashedOrders = data.trashedOrders.concat(state.trashedOrders.filter(order => !canSync(order)));
        persist();
        purgeTrash();
        badges();
        if (state.view === 'history') renderHistory();
        if ($('trashDialog').open) renderTrash();
      },
      onSaved(oldId, newId) {
        for (const order of [...state.savedOrders, ...state.trashedOrders]) {
          if (order.id === oldId) order.id = newId;
        }
        persist();
      }
    });
    showAccount(null);
    let config = SUPABASE_CONFIG;
    try {
      const remembered = localStorage.getItem('karandighi.supabase.config');
      if (!config.url && remembered) config = JSON.parse(remembered);
      $('cloudUrl').value = config.url || '';
      $('cloudKey').value = config.publishableKey || '';
      if (config.url && config.publishableKey) {
        cloud.configure(config, autoGuest ? payload : null);
        $('cloudSignInBtn').disabled = false;
      }
    } catch (error) {
      cloudError(error);
      $('cloudButtonLabel').textContent = 'Sync failed';
      $('cloudButton').dataset.state = 'error';
    }
    $('cloudButton').addEventListener('click',()=>$('cloudDialog').showModal());$('closeCloud').addEventListener('click',()=>$('cloudDialog').close());
    $('cloudSettingsForm').addEventListener('submit',event=>{event.preventDefault();$('cloudError').hidden=true;try{cloud.configure({url:$('cloudUrl').value.trim(),publishableKey:$('cloudKey').value.trim()});$('cloudSignInBtn').disabled=false;$('cloudConnectionDetails').open=false;}catch(error){cloudError(error);}});
    $('cloudSignInForm').addEventListener('submit',async event=>{event.preventDefault();$('cloudError').hidden=true;$('cloudSignInBtn').disabled=true;try{await cloud.signIn($('cloudEmail').value.trim());}catch(error){cloudError(error);}finally{$('cloudSignInBtn').disabled=!cloud.client;}});
    $('cloudRefresh').addEventListener('click',refreshCloud);
    $('cloudSignOut').addEventListener('click',()=>{void cloud.signOut().catch(cloudError);});
    $('cloudUpload').addEventListener('click',async()=>{try{const raw=localStorage.getItem(KEY);if(!raw){toast('There are no device-only orders to upload.');return;}const local=C.normalizePayload(JSON.parse(raw));if(local.skipped)throw new Error('Some device orders need recovery. Export a backup first.');const records=[...local.savedOrders,...local.trashedOrders];if(!records.length){toast('There are no device-only orders to upload.');return;}if(!await confirmAction('Upload this device’s orders?',`Copy ${records.length} orders, including SHG bank details, to your signed-in account in Order Copy Karandighi Milan Sangha?`,'Upload orders'))return;
      const known=new Set([...state.savedOrders,...state.trashedOrders].map(C.fingerprint));for(const order of records){if(known.has(C.fingerprint(order))||!canSync(order))continue;cloud.enqueue({type:'save',record:order});if(order.deletedAt)cloud.enqueue({type:'trash',id:order.id});known.add(C.fingerprint(order));}await cloud.flush();if(cloud.pending.length)toast('Upload queued. Use Sync now after reconnecting.');else await cloud.refresh();
    }catch(error){cloudError(error);}});
    window.addEventListener('online',refreshCloud);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshCloud();});
    window.addEventListener('storage', event => {
      if (event.key === cloud.queueKey && event.newValue) {
        cloud.revision++;
        if (event.newValue === '[]') refreshCloud();
      }
    });
  }
  load();renderRows();badges();installCloud();setInterval(()=>{purgeTrash();badges();if($('trashDialog').open)renderTrash();},60000);
})();
