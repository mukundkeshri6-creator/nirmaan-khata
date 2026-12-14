/* Nirmaan Khata — counter receipts on 58 mm / 80 mm thermal printers.
   Cheap printers have no Hindi font, so the receipt is drawn on a canvas (Hindi joins correctly)
   and sent as a black-and-white picture (ESC/POS "GS v 0" raster). Three ways to print:
   1. Bluetooth straight from the app (Chrome on Android, printers with Bluetooth LE);
   2. a printer app such as RawBT (works with every Bluetooth printer): the receipt picture is shared to it;
   3. the phone/PC print dialog (USB or Wi-Fi printers). */

const PAPER = {'58':384, '80':576};   /* printable dots per line */
const paperW = () => PAPER[S.settings.paper] || 384;

/* ---------- the receipt picture ---------- */
async function receiptCanvas(x){
  const FF = 'Mukta,"Nirmala UI","Noto Sans Devanagari",sans-serif';
  try{ await Promise.all(['400','600','700'].map(w => document.fonts.load(`${w} 20px Mukta`, 'अa₹'))); }catch(e){}
  const W = paperW(), k = W/384, M = 6, s = S.settings, p = PT(x.party), g0 = x.gst ? taxOf(x) : null;
  const c = document.createElement('canvas'); c.width = W; c.height = 6000; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, c.height); g.textBaseline = 'alphabetic';
  let y = 0;
  const font = (sz, w) => g.font = `${w||600} ${Math.round(sz*k)}px ${FF}`;
  const wrap = (str, w, sz, wt) => { font(sz, wt); const out = []; let line = '';
    for(const word of String(str).split(' ')){ const tl = line ? line + ' ' + word : word; if(g.measureText(tl).width > w && line){ out.push(line); line = word; } else line = tl; }
    if(line) out.push(line); return out; };
  const text = (str, o={}) => { const sz = o.s||22, lh = Math.round(sz*k*1.32);
    for(const l of wrap(str, W - 2*M, sz, o.w)){ y += lh; font(sz, o.w); g.fillStyle = '#000'; g.textAlign = o.a||'left';
      g.fillText(l, o.a==='center' ? W/2 : o.a==='right' ? W-M : M, y); } };
  const lr = (l, r, o={}) => { const sz = o.s||22; y += Math.round(sz*k*1.32); font(sz, o.w); g.fillStyle = '#000';
    g.textAlign = 'right'; g.fillText(r, W-M, y); const rw = g.measureText(r).width; g.textAlign = 'left';
    let lt = String(l); while(lt.length > 1 && g.measureText(lt).width > W - 2*M - rw - 10) lt = lt.slice(0, -1); g.fillText(lt, M, y); };
  const dash = () => { y += Math.round(12*k); g.fillStyle = '#000'; for(let xx = M; xx < W-M; xx += 10*k) g.fillRect(xx, y, 6*k, 2); y += Math.round(4*k); };
  const rule = () => { y += Math.round(10*k); g.fillStyle = '#000'; g.fillRect(M, y, W-2*M, 3); y += Math.round(4*k); };

  text(s.shopName || t('app'), {s:30, w:700, a:'center'});
  if(s.address) text(s.address, {s:19, w:400, a:'center'});
  if(s.phone) text('Mob: ' + s.phone, {s:19, w:400, a:'center'});
  if(x.gst && s.gstin) text('GSTIN ' + s.gstin, {s:19, w:600, a:'center'});
  if(x.gst){ y += 4; text('TAX INVOICE', {s:22, w:700, a:'center'}); }
  rule();
  lr(x.type==='sale' ? `${t('billNo')} ${x.bill||''}` : t('purchase'), `${fd(x.date)}${tmOf(x) ? ' ' + tmOf(x) : ''}`, {s:20, w:600});
  text(`${t('billTo')}: ${p ? p.name : (x.walk || t('walkin'))}`, {s:21, w:700});
  if(p?.phone) text(p.phone, {s:19, w:400});
  if(x.gst && p?.gstin) text('GSTIN ' + p.gstin, {s:19, w:400});
  if(x.vehicle) text(`${t('vehicle')}: ${x.vehicle}`, {s:19, w:400});
  dash();
  for(const i of x.items){ const l = itemLine(i);
    text(l.name, {s:22, w:700});
    lr(`${l.qtyTxt} × ${l.rateTxt}`, rs(l.amt), {s:20, w:500});
    if(x.gst) text(`HSN ${i.hsn ?? hsnOf(P(i.pid))} · GST ${q(i.gr ?? gstOf(P(i.pid)))}%`, {s:17, w:400});
    y += Math.round(4*k); }
  dash();
  if(x.discount) lr(t('discount'), '− ' + rs(x.discount), {s:20});
  if(g0){ lr(t('taxable'), rs(g0.taxable), {s:19, w:500});
    for(const r of g0.rows){ if(g0.inter) lr(`IGST ${q(r.r)}%`, rs(r.igst), {s:19, w:500}); else { lr(`CGST ${q(r.r/2)}%`, rs(r.cgst), {s:19, w:500}); lr(`SGST ${q(r.r/2)}%`, rs(r.sgst), {s:19, w:500}); } } }
  if(x.freight) lr(t('freight'), rs(x.freight), {s:20});
  rule();
  lr(t('total'), rs(x.total), {s:30, w:700});
  lr(`${x.type==='sale' ? t('paid') : t('paidOut')} (${t(x.mode)})`, rs(x.paid), {s:21});
  if(x.total - x.paid > 0.5) lr(t('balance'), rs(x.total - x.paid), {s:22, w:700});
  if(p && x.type==='sale'){ const b = balOf(p.id); if(Math.abs(b) > 0.5) lr(t('totalDue'), rs(b), {s:22, w:700}); }
  dash();
  if(s.upi && x.type==='sale') text(`UPI: ${s.upi}`, {s:21, w:700, a:'center'});
  if(x.note) text(x.note, {s:19, w:400});
  text(t('thanks'), {s:21, w:600, a:'center'});
  y += Math.round(28*k);
  const out = document.createElement('canvas'); out.width = W; out.height = Math.ceil(y/8)*8;
  const og = out.getContext('2d'); og.fillStyle = '#fff'; og.fillRect(0, 0, W, out.height); og.drawImage(c, 0, 0);
  return out;
}

/* ---------- picture → ESC/POS bytes ---------- */
function rasterBytes(cv){
  const W = cv.width, H = cv.height, bw = Math.ceil(W/8), d = cv.getContext('2d').getImageData(0, 0, W, H).data, parts = [];
  parts.push(Uint8Array.of(0x1B, 0x40));                       /* ESC @  reset */
  parts.push(Uint8Array.of(0x1B, 0x61, 0x00));                 /* left align */
  const BAND = 64;                                             /* small bands: cheap printers have small buffers */
  for(let y0 = 0; y0 < H; y0 += BAND){
    const h = Math.min(BAND, H - y0), band = new Uint8Array(8 + bw*h);
    band.set([0x1D, 0x76, 0x30, 0x00, bw & 255, bw >> 8, h & 255, h >> 8]);
    for(let yy = 0; yy < h; yy++) for(let xx = 0; xx < W; xx++){
      const o = ((y0 + yy)*W + xx)*4, lum = 0.299*d[o] + 0.587*d[o+1] + 0.114*d[o+2];
      if(lum < 150) band[8 + yy*bw + (xx >> 3)] |= 0x80 >> (xx & 7);
    }
    parts.push(band);
  }
  parts.push(Uint8Array.of(0x1B, 0x64, 0x04));                 /* feed 4 lines */
  if(S.settings.paper === '80') parts.push(Uint8Array.of(0x1D, 0x56, 0x42, 0x00));   /* cut, where the printer has a cutter */
  const all = new Uint8Array(parts.reduce((a, b) => a + b.length, 0)); let o = 0; for(const b of parts){ all.set(b, o); o += b.length; }
  return all;
}

/* ---------- Bluetooth (Web Bluetooth, BLE printers) ---------- */
const BT_SERVICES = ['000018f0-0000-1000-8000-00805f9b34fb', 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb', '49535343-fe7d-4ae5-8fa9-9fafd205e455', '0000fee7-0000-1000-8000-00805f9b34fb', '0000ae30-0000-1000-8000-00805f9b34fb'];
const PRN = {dev:null, ch:null};
const btOk = () => !!navigator.bluetooth;
async function btFindChar(dev){
  const srv = await dev.gatt.connect();
  for(const sv of await srv.getPrimaryServices()){
    for(const ch of await sv.getCharacteristics()) if(ch.properties.writeWithoutResponse || ch.properties.write) return ch;
  }
  throw new Error(LL('इस प्रिंटर में लिखने की जगह नहीं मिली', 'No writable channel found on this printer'));
}
async function btConnect(){
  if(!btOk()) throw new Error(LL('इस ब्राउज़र में ब्लूटूथ नहीं है — Android पर Chrome में खोलें', 'Bluetooth is not available here — open the app in Chrome on Android'));
  const dev = await navigator.bluetooth.requestDevice({acceptAllDevices:true, optionalServices:BT_SERVICES});
  PRN.dev = dev; PRN.ch = await btFindChar(dev);
  dev.addEventListener('gattserverdisconnected', () => { PRN.ch = null; });
  S.settings.printerName = dev.name || 'Bluetooth printer'; save();
  return dev;
}
async function btSend(bytes){
  if(PRN.dev && !PRN.ch) PRN.ch = await btFindChar(PRN.dev);   /* reconnect to the printer chosen earlier */
  const ch = PRN.ch, CH = 180, fast = ch.properties.writeWithoutResponse;
  for(let i = 0; i < bytes.length; i += CH){
    const part = bytes.slice(i, i + CH);
    if(fast) await ch.writeValueWithoutResponse(part); else await ch.writeValue(part);
    if(fast && i % (CH*10) === 0) await new Promise(r => setTimeout(r, 25));
  }
}

/* ---------- what the buttons do ---------- */
async function printReceipt(id, auto){
  const x = S.txns.find(y => y.id===id); if(!x?.items) return;
  if(PRN.dev){
    try{ toast(LL('प्रिंट हो रहा है…', 'Printing…')); await btSend(rasterBytes(await receiptCanvas(x))); toast(LL('रसीद प्रिंट हुई', 'Receipt printed')); return; }
    catch(e){ PRN.ch = null; if(auto) return toast(LL('प्रिंटर से जुड़ नहीं पाया', 'Could not reach the printer')); }
  }
  if(auto) return;
  printSheet(id);
}
function printSheet(id){
  const s = S.settings;
  modal(`<h2>${ic('printer')} ${LL('रसीद प्रिंट', 'Print receipt')}</h2>
    <div class="muted" style="margin:-6px 0 12px">${LL('काग़ज़', 'Paper')}: <b>${s.paper==='80' ? '80 mm' : '58 mm'}</b> · <a href="#/settings" onclick="closeModal()">${LL('बदलें', 'change')}</a></div>
    <div class="tl" style="box-shadow:none;border:1px solid var(--line)">
      ${btOk() ? `<div class="it go" onclick="prnBt('${id}')"><div class="ti purchase">${ic('printer')}</div><div class="grow"><div class="nm">${LL('ब्लूटूथ प्रिंटर से', 'Bluetooth printer')}</div><div class="sb">${PRN.dev ? LL('जुड़ा: ', 'Connected: ') + esc(PRN.dev.name || '') : LL('प्रिंटर चुनें — Bluetooth LE वाले प्रिंटर', 'Pick your printer — Bluetooth LE printers')}</div></div><span class="chev">${ic('chev')}</span></div>` : ''}
      <div class="it go" onclick="prnApp('${id}')"><div class="ti sale">${ic('image')}</div><div class="grow"><div class="nm">${LL('प्रिंटर ऐप से (RawBT आदि)', 'Printer app (RawBT etc.)')}</div><div class="sb">${LL('हर ब्लूटूथ प्रिंटर के साथ चलता है — रसीद की फोटो ऐप में जाएगी', 'Works with any Bluetooth printer — the receipt picture goes to the app')}</div></div><span class="chev">${ic('chev')}</span></div>
      <div class="it go" onclick="prnSys('${id}')"><div class="ti payin">${ic('printer')}</div><div class="grow"><div class="nm">${LL('फोन / PC का प्रिंट', 'Phone / PC print')}</div><div class="sb">${LL('USB या Wi-Fi प्रिंटर', 'USB or Wi-Fi printer')}</div></div><span class="chev">${ic('chev')}</span></div>
    </div>
    <div class="row end" style="margin-top:14px"><button class="btn ghost" onclick="closeModal()">${t('close')}</button></div>`);
}
async function prnBt(id){
  try{ if(!PRN.dev) await btConnect(); closeModal(); await printReceipt(id); }
  catch(e){ if(e.name !== 'NotFoundError') alert(LL('ब्लूटूथ प्रिंट नहीं हुआ: ', 'Bluetooth print failed: ') + e.message + '\n\n' + LL('अगर प्रिंटर पुराना (Classic Bluetooth) है तो "प्रिंटर ऐप से" चुनें।', 'If your printer is older (Classic Bluetooth), use "Printer app".')); }
}
async function prnApp(id){
  const x = S.txns.find(y => y.id===id), cv = await receiptCanvas(x);
  const blob = await new Promise(r => cv.toBlob(r, 'image/png')), file = new File([blob], `Receipt-${x.bill || x.date}.png`, {type:'image/png'});
  closeModal();
  if(navigator.canShare && navigator.canShare({files:[file]})){ try{ await navigator.share({files:[file]}); }catch(e){} }
  else dl(blob, file.name);
}
async function prnSys(id){ const x = S.txns.find(y => y.id===id); closeModal(); sysPrintCanvas(await receiptCanvas(x)); }
function sysPrintCanvas(cv){
  const mm = S.settings.paper==='80' ? 80 : 58;
  let st = document.getElementById('rcptcss'); if(!st){ st = document.createElement('style'); st.id = 'rcptcss'; document.head.appendChild(st); }
  st.textContent = `@media print{@page{size:${mm}mm auto;margin:0}#print{padding:0!important}#print img{width:${mm-4}mm;display:block;margin:0 auto}}`;
  $('#print').innerHTML = `<img src="${cv.toDataURL('image/png')}">`;
  setTimeout(() => { window.print(); setTimeout(() => st.textContent = '', 1000); }, 150);
}
async function testPrint(){
  const fake = {id:'test', type:'sale', date:ld(), ts:ts(), bill:'TEST', walk:LL('टेस्ट ग्राहक', 'Test customer'), mode:'cash', items:[], total:0, paid:0, discount:0, freight:0};
  const pr = S.products[0]; if(pr) fake.items = [{pid:pr.id, qty:1, rate:100, amt:100}]; fake.total = fake.paid = fake.items.length ? 100 : 0;
  /* the test bill is never added to the shop's data */
  try{ if(PRN.dev || (btOk() && confirm(LL('ब्लूटूथ प्रिंटर चुनें?', 'Pick a Bluetooth printer?')))){ if(!PRN.dev) await btConnect(); await btSend(rasterBytes(await receiptCanvas(fake))); toast(LL('टेस्ट प्रिंट भेजा', 'Test print sent')); }
    else sysPrintCanvas(await receiptCanvas(fake)); }
  catch(e){ if(e.name !== 'NotFoundError') alert(e.message); }
  if(location.hash.includes('settings')) render();
}
/* called after a sale is saved */
function autoPrint(id){ if(S.settings.autoPrint && PRN.dev) setTimeout(() => printReceipt(id, true), 300); }

/* settings card */
function printerCard(){
  const s = S.settings;
  return `<div class="card"><h3>${ic('printer')} ${LL('थर्मल प्रिंटर (रसीद)', 'Thermal printer (receipts)')}</h3>
    <div class="fg">
      <div class="f"><label>${LL('काग़ज़ की चौड़ाई', 'Paper width')}</label><select onchange="S.settings.paper=this.value;save()"><option value="58" ${s.paper!=='80'?'selected':''}>58 mm (2 inch)</option><option value="80" ${s.paper==='80'?'selected':''}>80 mm (3 inch)</option></select></div>
      <div class="f"><label>${LL('बिल सेव होते ही प्रिंट', 'Print as soon as a bill is saved')}</label><select onchange="S.settings.autoPrint=this.value==='1';save()"><option value="0" ${!s.autoPrint?'selected':''}>${LL('नहीं', 'No')}</option><option value="1" ${s.autoPrint?'selected':''}>${LL('हाँ (ब्लूटूथ प्रिंटर जुड़ा हो तो)', 'Yes (when the Bluetooth printer is connected)')}</option></select></div>
    </div>
    <div class="muted" style="margin:10px 0">${PRN.dev ? `${ic('checkc')} ${LL('जुड़ा', 'Connected')}: <b>${esc(PRN.dev.name || '')}</b>` : s.printerName ? `${LL('पिछला प्रिंटर', 'Last printer')}: ${esc(s.printerName)} · ${LL('ऐप खोलने के बाद एक बार जोड़ें', 'connect once after opening the app')}` : LL('अभी कोई प्रिंटर नहीं जुड़ा', 'No printer connected yet')}</div>
    <div class="row">${btOk() ? `<button class="btn acc" onclick="btConnect().then(()=>{toast('${LL('प्रिंटर जुड़ गया', 'Printer connected')}');render()}).catch(e=>{if(e.name!=='NotFoundError')alert(e.message)})">${ic('printer')} ${LL('ब्लूटूथ प्रिंटर जोड़ें', 'Connect Bluetooth printer')}</button>` : ''}<button class="btn ghost" onclick="testPrint()">${LL('टेस्ट प्रिंट', 'Test print')}</button></div>
    <div class="hint" style="margin-top:10px">${LL('हिंदी भी सही छपती है (रसीद फोटो की तरह छपती है)। पुराने Classic Bluetooth प्रिंटर के लिए Play Store से "RawBT" ऐप लें और "प्रिंटर ऐप से" चुनें।', 'Hindi prints correctly (the receipt prints as a picture). For older Classic Bluetooth printers, install "RawBT" from the Play Store and choose "Printer app".')}</div>
  </div>`;
}
