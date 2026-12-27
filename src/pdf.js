'use strict';

const DocumentEngine = (() => {
  const PORTRAIT = [595.28, 841.89];
  const LANDSCAPE = [841.89, 595.28];
  const INTRO = 'It is hereby informed that the following Self Help Groups under Karandighi-I Milan Sangha of Karandighi - I Gram Panchayat have been found eligible to get Community Investment Fund (CIF) For the upliftment of their generation economic activities, These SHGs are';
  const TERMS = 'The fund, as mentioned above, is being released in favor of the above SHGs. Accordingly, from these ends. The amount of funds will be treated as a loan from Sangha to the respective SHG. Each and every SHG shall adhere to the repayment system of the entire CIF loan amount with interest within the stipulated tenure as mentioned in the MIP (Micro Investment Plan) approved by Sangha. The CIF-liable SHG shall be obedient to the financial bye-law of Sangha.';
  const regular = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
  const bold = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
  const xml = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[ch]));
  let context;
  function measure(text, size, weight = false) {
    if (/^[\x20-\x7e]*$/.test(text)) return [...text].reduce((sum, ch) => sum + (weight ? bold : regular)[ch.charCodeAt(0) - 32], 0) * size / 1000;
    context ||= document.createElement('canvas').getContext('2d');
    context.font = `${weight ? 'bold ' : ''}${size}px Arial, sans-serif`;
    return context.measureText(text).width;
  }
  function wrap(value, width, size, weight = false) {
    const words = String(value || '').trim().split(/\s+/).filter(Boolean);
    const lines = []; let current = '';
    const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, {granularity:'grapheme'}) : null;
    for (const word of words) {
      if (measure(word, size, weight) > width) {
        if (current) lines.push(current);
        current = '';
        const chars = segmenter ? [...segmenter.segment(word)].map(s => s.segment) : [...word];
        for (const ch of chars) {
          if (current && measure(current + ch, size, weight) > width) { lines.push(current); current = ''; }
          current += ch;
        }
      } else {
        const next = current ? current + ' ' + word : word;
        if (measure(next, size, weight) <= width) current = next;
        else { if (current) lines.push(current); current = word; }
      }
    }
    if (current) lines.push(current);
    return lines.length ? lines : [''];
  }
  const page = (size) => ({width:size[0], height:size[1], ops:[]});
  function text(p, value, x, y, size = 12, weight = false, align = 'left') {
    if (align === 'center') x -= measure(value, size, weight) / 2;
    if (align === 'right') x -= measure(value, size, weight);
    p.ops.push({type:'text', value, x, y, size, bold:weight});
  }
  function rect(p, x, y, width, height, fill) { p.ops.push({type:'rect',x,y,width,height,fill}); }
  function line(p,x,y,x2,y2) { p.ops.push({type:'line',x,y,x2,y2}); }
  function paragraph(p, value, x, y, width, size = 12, lineHeight = 16.56) {
    for (const row of wrap(value, width, size)) { text(p,row,x,y+size*.82,size); y += lineHeight; }
    return y;
  }
  function heading(p, order, continuation = false) {
    let y = 72;
    for (const name of ['Karandighi Milan Sangha','Karandighi - I G.P, Karandighi Block','Uttar Dinajpur']) {text(p,name,p.width/2,y+10.5,12,true,'center');y+=16.56;}
    line(p,72,y+8.5,p.width-72,y+8.5); y+=16.56;
    text(p,`Memo No - 551/1(19)CIF/Karandighi-1/${order.isoDate.slice(0,4)}`,63.64,y+10.5);
    text(p,`Date -${order.isoDate.split('-').reverse().join('/')}`,p.width-63.64,y+10.5,12,false,'right');y+=33.12;
    const title = continuation ? 'ORDER (continued)' : 'ORDER';
    text(p,title,p.width/2,y+10.5,12,true,'center');
    line(p,(p.width-measure(title,12,true))/2,y+13,(p.width+measure(title,12,true))/2,y+13);return y+16.56;
  }
  function tableRow(p,cells,widths,x,y,{header=false,size=12,lineHeight=14.4,padding=5.5}={}) {
    const wrapped = cells.map((value,i)=>wrap(value,widths[i]-10,size,header));
    const height = Math.max(...wrapped.map(v=>v.length))*lineHeight+padding*2;
    for(let i=0;i<cells.length;i++) {
      rect(p,x,y,widths[i],height);
      const start = y+(height-wrapped[i].length*lineHeight)/2+size*.82;
      wrapped[i].forEach((value,j)=>text(p,value,x+widths[i]/2,start+j*lineHeight,size,header,'center'));
      x+=widths[i];
    }
    return height;
  }
  function rowHeight(cells,widths,size=12,lineHeight=14.4,padding=5.5) {return Math.max(...cells.map((value,i)=>wrap(value,widths[i]-10,size).length))*lineHeight+padding*2;}
  function orderPages(order) {
    const pages = [];let p = page(PORTRAIT),y = heading(p,order);pages.push(p);
    y = paragraph(p,INTRO,63.64,y,468)+12;
    const widths=[33,120.75,65.75,87.75,97,71.25], x=(p.width-475.5)/2;
    const headers=['Sl No','Name of SHG','Bank Name','IFSC Code','A/c No','Amount of CIF (Rs)'];
    const addHeader=()=>{y+=tableRow(p,headers,widths,x,y,{header:true,size:11,lineHeight:13.2});};
    addHeader();
    order.rows.forEach((r,i)=>{
      const cells=[String(i+1),r.shgName,r.bankName,r.ifscCode,r.acNo,r.amount];
      if(y+rowHeight(cells,widths)>p.height-72) {p=page(PORTRAIT);pages.push(p);y=heading(p,order,true)+12;addHeader();}
      y+=tableRow(p,cells,widths,x,y);
    });
    const closingH=wrap(TERMS,468,12).length*16.56+14+16.56*5;
    if(y+closingH>p.height-58) {p=page(PORTRAIT);pages.push(p);y=heading(p,order,true)+14;}
    y=paragraph(p,TERMS,63.64,y+14,468)+16.56;
    text(p,'Thanking You.',63.64,y+10.5);y+=16.56;
    for(const signature of ['Sampadika','Karandighi Milan Sangha','Karandighi Block, Uttar Dinajpur']){text(p,signature,438.64,y+10.5,12,true,'center');y+=16.56;}
    pages.forEach((pg,i)=>{if(pages.length>1)text(pg,`${i+1} / ${pages.length}`,pg.width/2,pg.height-26,9,false,'center');});
    return pages;
  }
  function historyPages(rows) {
    const pages=[];let p,y;
    const widths=[46.58,65.80,206.60,106.31,101.25,162.05,102.30];
    function start(){p=page(LANDSCAPE);pages.push(p);y=35;
      for(const [label,size,weight] of [['Karandighi Milan Sangha',15,false],['Karandighi - I G.P, Karandighi Block',11.25,false],['Uttar Dinajpur',11.25,true]]){text(p,label,p.width/2,y+size,size,weight,'center');y+=size+7;}
      rect(p,25.5,y,790.89,7,'#4f71be');y+=7;
      y+=tableRow(p,['Sl No','Date','Name of SHG','Bank Name','IFSC Code','A/c No','Amount of CIF (Rs)'],widths,25.5,y,{header:true,size:9.25,lineHeight:11,padding:3});
    }
    start();
    for(let i=0;i<rows.length;i++){
      const r=rows[i],cells=[String(i+1),r.isoDate.split('-').reverse().join('/'),r.shgName,r.bankName,r.ifscCode,r.acNo,r.amount];
      if(y+rowHeight(cells,widths,9.5,12,4)>p.height-35)start();
      y+=tableRow(p,cells,widths,25.5,y,{size:9.5,lineHeight:12,padding:4});
    }
    if(!rows.length)for(let i=0;i<20;i++)y+=tableRow(p,['','','','','','',''],widths,25.5,y,{size:9.5,lineHeight:12,padding:4});
    pages.forEach((pg,i)=>text(pg,`Page ${i+1} of ${pages.length}`,pg.width/2,pg.height-17,8,false,'center'));
    return pages;
  }
  function toSvg(p) {
    const ops=p.ops.map(op=>{
      if(op.type==='text')return `<text x="${op.x}" y="${op.y}" font-size="${op.size}" font-weight="${op.bold?'700':'400'}">${xml(op.value)}</text>`;
      if(op.type==='rect')return `<rect x="${op.x}" y="${op.y}" width="${op.width}" height="${op.height}" fill="${op.fill||'none'}" stroke="black" stroke-width=".7"/>`;
      return `<line x1="${op.x}" y1="${op.y}" x2="${op.x2}" y2="${op.y2}" stroke="black" stroke-width=".55"/>`;
    }).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${p.width} ${p.height}" width="${p.width}" height="${p.height}" style="font-family:Arial,Helvetica,sans-serif" role="img" aria-label="Order document page"><rect width="100%" height="100%" fill="white"/>${ops}</svg>`;
  }
  const pdfEscape=value=>String(value).replace(/([\\()])/g,'\\$1');
  const n=value=>Number(value).toFixed(2);
  function vectorStream(p) {
    return p.ops.map(op=>{
      if(op.type==='text')return `BT /${op.bold?'F2':'F1'} ${op.size} Tf ${n(op.x)} ${n(p.height-op.y)} Td (${pdfEscape(op.value)}) Tj ET`;
      if(op.type==='rect')return `q ${op.fill?'0.31 0.443 0.745 rg ':''}0.7 w ${n(op.x)} ${n(p.height-op.y-op.height)} ${n(op.width)} ${n(op.height)} re ${op.fill?'B':'S'} Q`;
      return `0.55 w ${n(op.x)} ${n(p.height-op.y)} m ${n(op.x2)} ${n(p.height-op.y2)} l S`;
    }).join('\n');
  }
  function serialize(objects) {
    let raw='%PDF-1.4\n';const offsets=[0];
    objects.forEach((value,i)=>{offsets.push(raw.length);raw+=`${i+1} 0 obj\n${value}\nendobj\n`;});
    const xref=raw.length;raw+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
    offsets.slice(1).forEach(offset=>{raw+=String(offset).padStart(10,'0')+' 00000 n \n';});
    raw+=`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return Uint8Array.from(raw,ch=>ch.charCodeAt(0));
  }
  async function raster(p) {
    const canvas=document.createElement('canvas');canvas.width=Math.ceil(p.width*3);canvas.height=Math.ceil(p.height*3);
    const ctx=canvas.getContext('2d');ctx.scale(3,3);ctx.fillStyle='white';ctx.fillRect(0,0,p.width,p.height);
    for(const op of p.ops){ctx.fillStyle='black';ctx.strokeStyle='black';ctx.lineWidth=.7;
      if(op.type==='text'){ctx.font=`${op.bold?'bold ':''}${op.size}px Arial, sans-serif`;ctx.fillText(op.value,op.x,op.y);}
      else if(op.type==='rect'){if(op.fill){ctx.fillStyle=op.fill;ctx.fillRect(op.x,op.y,op.width,op.height);}ctx.strokeRect(op.x,op.y,op.width,op.height);}
      else {ctx.beginPath();ctx.moveTo(op.x,op.y);ctx.lineTo(op.x2,op.y2);ctx.stroke();}
    }
    const data=atob(canvas.toDataURL('image/jpeg',.94).split(',')[1]);const result={data,width:canvas.width,height:canvas.height};canvas.width=0;canvas.height=0;return result;
  }
  async function pdf(pages) {
    // Preserve selectable vector text for ASCII. Render other scripts with the browser's
    // shaping/font support, including Bengali and the rupee sign, instead of replacing glyphs.
    const unicode=pages.some(p=>p.ops.some(op=>op.type==='text'&&/[^\x20-\x7e]/.test(op.value)));
    const objects=['','', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'];
    const refs=[];
    for(const p of pages){
      const pageId=objects.length+1,contentId=pageId+1;refs.push(`${pageId} 0 R`);
      if(unicode){
        const img=await raster(p),imageId=pageId+2;
        const stream=`q ${n(p.width)} 0 0 ${n(p.height)} 0 0 cm /Im1 Do Q`;
        objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.width} ${p.height}] /Resources << /XObject << /Im1 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`);
        objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
        objects.push(`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.data.length} >>\nstream\n${img.data}\nendstream`);
      }else{
        const stream=vectorStream(p);
        objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.width} ${p.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`);
        objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
      }
    }
    objects[0]='<< /Type /Catalog /Pages 2 0 R >>';objects[1]=`<< /Type /Pages /Count ${pages.length} /Kids [${refs.join(' ')}] >>`;
    return serialize(objects);
  }
  return {orderPages,historyPages,toSvg,pdf,wrap,measure};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=DocumentEngine;
