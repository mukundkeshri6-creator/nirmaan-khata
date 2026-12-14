/* Nirmaan Khata — GST files.
   1. GSTR-1 JSON (B2B invoices, B2C summary, HSN summary split B2B/B2C) to upload on the GST portal
      (Returns → GSTR-1 → Prepare offline → Upload).
   2. An Excel file (.xlsx) of the same numbers for the CA, plus all GST bills and purchases (ITC).
   3. E-way bill JSON for one bill, for ewaybillgst.gov.in → Generate Bulk.
   Numbers come from taxOf(), the same function that prints the tax invoice, so files match bills.
   Customers without a valid GSTIN count as B2C inside the shop's state. Freight and discount are
   treated as on the bill. */

const pad2 = n => String(n).padStart(2, '0');
const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const okGstin = g => GSTIN_RE.test(String(g || '').trim().toUpperCase());
/* product unit → GST unit (UQC) and how many UQC in one stored unit */
const UQC = {bag:['BAG',1], kg:['KGS',1], qtl:['QTL',1], ton:['TON',1], cft:['CBM',0.0283168], ft:['CBM',0.0283168], brass:['CBM',2.83168], k:['NOS',1000], pc:['PCS',1], nos:['NOS',1]};
const uqcOf = p => UQC[p?.unit] || ['OTH', 1];
const dmy = (d, sep='-') => `${d.slice(8,10)}${sep}${d.slice(5,7)}${sep}${d.slice(0,4)}`;

/* per item: taxable value and tax, split exactly like taxOf() */
function itemTaxes(x){
  const g = taxOf(x); if(!g) return [];
  const items = x.items.filter(i => num(i.amt)), sub = items.reduce((a, i) => a + num(i.amt), 0), disc = num(x.discount);
  return items.map(i => {
    const p = P(i.pid), r = num(i.gr ?? gstOf(p)), a = num(i.amt) - (sub ? disc*num(i.amt)/sub : 0);
    const tx = g.incl ? a/(1 + r/100) : a, tax = g.incl ? a - tx : a*r/100, [uqc, k] = uqcOf(p);
    return {hsn:String(i.hsn ?? hsnOf(p) ?? '').trim(), r, txval:tx, tax, qty:num(i.qty)*k, uqc, desc:p?.name || ''};
  });
}
function billInfo(x){
  const g = taxOf(x), p = PT(x.party), ctin = String(p?.gstin || '').trim().toUpperCase(), shop = stateOf(S.settings.gstin);
  return {x, g, p, ctin:okGstin(ctin) ? ctin : '', badGstin:!!ctin && !okGstin(ctin), pos:(g.inter ? g.cust : shop) || shop, inter:g.inter};
}
const split = (tax, inter) => inter ? {iamt:r2(tax), camt:0, samt:0} : (c => ({iamt:0, camt:c, samt:r2(tax - c)}))(r2(tax/2));

/* ---------- period ---------- */
let GX = null;
function gxInit(){ if(GX) return; const d = new Date(), pm = new Date(d.getFullYear(), d.getMonth() - 1, 1); GX = {m:`${pm.getFullYear()}-${pad2(pm.getMonth()+1)}`, q:false}; }
function gstPeriod(){
  gxInit(); let [y, m] = GX.m.split('-').map(Number);
  const last = (yy, mm) => `${yy}-${pad2(mm)}-${pad2(new Date(yy, mm, 0).getDate())}`;
  if(!GX.q) return {from:`${GX.m}-01`, to:last(y, m), fp:pad2(m) + y, label:GX.m};
  const qm = Math.ceil(m/3)*3;
  return {from:`${y}-${pad2(qm-2)}-01`, to:last(y, qm), fp:pad2(qm) + y, label:`Q ${pad2(qm-2)}–${pad2(qm)}/${y}`};
}
function gstData(){
  const per = gstPeriod();
  const bills = S.txns.filter(x => x.type==='sale' && x.gst && x.items && x.date >= per.from && x.date <= per.to)
    .sort((a, c) => a.date.localeCompare(c.date) || num(a.bill) - num(c.bill)).map(billInfo);
  const buys = S.txns.filter(x => x.type==='purchase' && x.gst && x.items && x.date >= per.from && x.date <= per.to).sort((a, c) => a.date.localeCompare(c.date));
  const b2b = bills.filter(b => b.ctin), b2c = bills.filter(b => !b.ctin);
  const warn = [];
  if(!okGstin(S.settings.gstin)) warn.push(LL('सेटिंग में दुकान का सही GSTIN डालें — इसके बिना फाइल नहीं बनेगी।', "Add your shop's correct GSTIN in Settings — the file can't be made without it."));
  const bad = [...new Set(bills.filter(b => b.badGstin).map(b => b.p.name))];
  if(bad.length) warn.push(LL(`इनका GSTIN गलत है, इसलिए B2C में गया: ${bad.join(', ')}`, `Wrong GSTIN, counted as B2C: ${bad.join(', ')}`));
  const noHsn = [...new Set(bills.flatMap(b => itemTaxes(b.x).filter(i => !/^\d{4,8}$/.test(i.hsn)).map(i => i.desc)))];
  if(noHsn.length) warn.push(LL(`इन सामान में HSN नहीं है: ${noHsn.join(', ')}`, `No HSN on: ${noHsn.join(', ')}`));
  const noNo = bills.filter(b => !b.x.bill).length;
  if(noNo) warn.push(LL(`${noNo} बिल पर बिल नंबर नहीं है`, `${noNo} bills have no bill number`));
  const tot = k => r2(bills.reduce((a, b) => a + b.g.rows.reduce((s, r) => s + num(r[k]), 0), 0));
  return {per, bills, buys, b2b, b2c, warn, taxable:tot('taxable'), cgst:tot('cgst'), sgst:tot('sgst'), igst:tot('igst')};
}

/* ---------- GSTR-1 JSON ---------- */
function hsnRows(bills){
  const by = {};
  for(const b of bills) for(const i of itemTaxes(b.x)){
    const k = `${i.hsn}|${i.r}|${i.uqc}`, o = (by[k] ||= {hsn:i.hsn, r:i.r, uqc:i.uqc, desc:i.desc, qty:0, txval:0, iamt:0, camt:0, samt:0});
    const s = split(i.tax, b.inter); o.qty += i.qty; o.txval += i.txval; o.iamt += s.iamt; o.camt += s.camt; o.samt += s.samt;
  }
  return Object.values(by).map((o, n) => ({num:n+1, hsn_sc:o.hsn, desc:o.desc.slice(0, 30), uqc:o.uqc, qty:r2(o.qty), rt:o.r,
    txval:r2(o.txval), iamt:r2(o.iamt), camt:r2(o.camt), samt:r2(o.samt), csamt:0}));
}
function gstr1Json(d){
  const byCtin = {};
  for(const b of d.b2b) (byCtin[b.ctin] ||= []).push({inum:String(b.x.bill || ''), idt:dmy(b.x.date), val:r2(b.x.total), pos:b.pos, rchrg:'N', inv_typ:'R',
    itms:b.g.rows.map(r => ({num:Math.round(r.r*100) + 1, itm_det:{txval:r2(r.taxable), rt:r.r, ...split(r.tax, b.inter), csamt:0}}))});
  const cs = {};
  for(const b of d.b2c) for(const r of b.g.rows){
    const k = `${b.inter ? 'INTER' : 'INTRA'}|${b.pos}|${r.r}`, o = (cs[k] ||= {sply_ty:b.inter ? 'INTER' : 'INTRA', pos:b.pos, typ:'OE', txval:0, rt:r.r, iamt:0, camt:0, samt:0, csamt:0});
    const s = split(r.tax, b.inter); o.txval += r.taxable; o.iamt += s.iamt; o.camt += s.camt; o.samt += s.samt;
  }
  const j = {gstin:S.settings.gstin.trim().toUpperCase(), fp:d.per.fp, version:'GST3.2.2', hash:'hash'};
  if(d.b2b.length) j.b2b = Object.entries(byCtin).map(([ctin, inv]) => ({ctin, inv}));
  const b2cs = Object.values(cs).map(o => ({...o, txval:r2(o.txval), iamt:r2(o.iamt), camt:r2(o.camt), samt:r2(o.samt)}));
  if(b2cs.length) j.b2cs = b2cs;
  const hb = hsnRows(d.b2b), hc = hsnRows(d.b2c);
  if(hb.length || hc.length){ j.hsn = {}; if(hb.length) j.hsn.hsn_b2b = hb; if(hc.length) j.hsn.hsn_b2c = hc; }
  return j;
}
function dlGstr1(){
  const d = gstData(); if(!okGstin(S.settings.gstin)) return alert(d.warn[0]);
  if(!d.bills.length) return alert(LL('इस समय में कोई GST बिल नहीं है।', 'No GST bills in this period.'));
  dl(new Blob([JSON.stringify(gstr1Json(d), null, 1)], {type:'application/json'}), `GSTR1_${S.settings.gstin.trim().toUpperCase()}_${d.per.fp}.json`);
  toast(LL('GSTR-1 फाइल डाउनलोड हुई', 'GSTR-1 file downloaded'));
}

/* ---------- Excel (.xlsx) for the CA ---------- */
function dlGstExcel(){
  const d = gstData(); if(!d.bills.length && !d.buys.length) return alert(LL('इस समय में कोई GST बिल नहीं है।', 'No GST bills in this period.'));
  const shopSt = stateOf(S.settings.gstin), H = a => ({h:1, v:a});
  const b2b = [H(['GSTIN of Recipient', 'Receiver Name', 'Invoice No', 'Invoice Date', 'Invoice Value', 'Place of Supply', 'Rate %', 'Taxable Value', 'IGST', 'CGST', 'SGST'])];
  for(const b of d.b2b) for(const r of b.g.rows){ const s = split(r.tax, b.inter); b2b.push([b.ctin, b.p.name, String(b.x.bill||''), dmy(b.x.date), r2(b.x.total), stateName(b.pos), r.r, r2(r.taxable), s.iamt, s.camt, s.samt]); }
  const b2c = [H(['Type', 'Place of Supply', 'Rate %', 'Taxable Value', 'IGST', 'CGST', 'SGST'])];
  for(const o of (gstr1Json(d).b2cs || [])) b2c.push([o.sply_ty==='INTER' ? 'Inter-state' : 'Intra-state', stateName(o.pos), o.rt, o.txval, o.iamt, o.camt, o.samt]);
  const hsnS = (rows, tag) => rows.map(h => [tag, h.hsn_sc, h.desc, h.uqc, h.qty, h.rt, h.txval, h.iamt, h.camt, h.samt, r2(h.txval + h.iamt + h.camt + h.samt)]);
  const hsn = [H(['For', 'HSN', 'Description', 'UQC', 'Quantity', 'Rate %', 'Taxable Value', 'IGST', 'CGST', 'SGST', 'Total Value'])].concat(hsnS(hsnRows(d.b2b), 'B2B'), hsnS(hsnRows(d.b2c), 'B2C'));
  const all = [H(['Bill No', 'Date', 'Customer', 'GSTIN', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Freight', 'Discount', 'Bill Total'])];
  for(const b of d.bills){ const sm = k => r2(b.g.rows.reduce((a, r) => a + num(r[k]), 0));
    all.push([String(b.x.bill||''), dmy(b.x.date), b.p?.name || b.x.walk || 'Cash', b.ctin || (b.badGstin ? b.p.gstin + ' (invalid)' : ''), b.g.taxable, sm('cgst'), sm('sgst'), sm('igst'), num(b.x.freight), num(b.x.discount), r2(b.x.total)]); }
  const itc = [H(['Supplier', 'GSTIN', 'Bill No', 'Date', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Bill Total'])];
  for(const x of d.buys){ const g = taxOf(x), p = PT(x.party), sm = k => r2(g.rows.reduce((a, r) => a + num(r[k]), 0));
    itc.push([p?.name || '', p?.gstin || '', String(x.bill||''), dmy(x.date), g.taxable, sm('cgst'), sm('sgst'), sm('igst'), r2(x.total)]); }
  const sumRow = [H(['', 'Value'])].concat([[ 'Shop GSTIN', S.settings.gstin || '' ], ['Period', `${dmy(d.per.from)} to ${dmy(d.per.to)}`], ['GST bills', d.bills.length], ['B2B bills', d.b2b.length], ['B2C bills', d.b2c.length],
    ['Taxable value', d.taxable], ['CGST', d.cgst], ['SGST', d.sgst], ['IGST', d.igst], ['Total tax', r2(d.cgst + d.sgst + d.igst)], ['Purchase bills (ITC)', d.buys.length], ['Shop state', stateName(shopSt)]]);
  const blob = xlsx([['Summary', sumRow], ['B2B', b2b], ['B2C', b2c], ['HSN', hsn], ['GST Bills', all], ['Purchases ITC', itc]]);
  dl(blob, `GST_${(S.settings.shopName || 'shop').replace(/[^\w]+/g, '_')}_${d.per.fp}.xlsx`);
  toast(LL('Excel फाइल डाउनलोड हुई', 'Excel file downloaded'));
}

/* minimal .xlsx writer: sheets = [[name, rows]], a row is an array or {h:1, v:array} for a bold header */
function xlsx(sheets){
  const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[c]));
  const col = n => { let s = ''; n++; while(n){ const m = (n-1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n-1)/26); } return s; };
  const sheetXml = rows => {
    const width = Math.max(1, ...rows.map(r => (r.v || r).length));
    const widths = Array.from({length:width}, (_, c) => Math.min(42, Math.max(9, ...rows.map(r => String((r.v || r)[c] ?? '').length + 2))));
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, c) => `<col min="${c+1}" max="${c+1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>` +
      rows.map((r, ri) => { const cells = r.v || r, st = r.h ? ' s="1"' : '';
        return `<row r="${ri+1}">` + cells.map((v, ci) => { const ref = col(ci) + (ri+1);
          return typeof v === 'number' && isFinite(v) ? `<c r="${ref}"${st}><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"${st}><is><t xml:space="preserve">${esc(v ?? '')}</t></is></c>`; }).join('') + '</row>'; }).join('') +
      '</sheetData></worksheet>';
  };
  const files = {
    '[Content_Types].xml':`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels':`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml':`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map(([n], i) => `<sheet name="${esc(n)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml':`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF0E6"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  };
  sheets.forEach(([, rows], i) => files[`xl/worksheets/sheet${i+1}.xml`] = sheetXml(rows));
  return zipStore(files, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
/* zip without compression (enough for small spreadsheets) */
function zipStore(files, type){
  const enc = new TextEncoder(), crcT = new Uint32Array(256).map((_, n) => { let c = n; for(let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = 0xFFFFFFFF; for(const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const parts = [], central = []; let off = 0;
  const hdr = (sig, fields) => { const b = new DataView(new ArrayBuffer(fields.reduce((a, [s]) => a + s, 4))); b.setUint32(0, sig, true); let p = 4; for(const [s, v] of fields){ s === 2 ? b.setUint16(p, v, true) : b.setUint32(p, v, true); p += s; } return new Uint8Array(b.buffer); };
  for(const [name, text] of Object.entries(files)){
    const nb = enc.encode(name), data = enc.encode(text), c = crc(data);
    const local = hdr(0x04034b50, [[2,20],[2,0x0800],[2,0],[2,0],[2,0x21],[4,c],[4,data.length],[4,data.length],[2,nb.length],[2,0]]);
    parts.push(local, nb, data);
    central.push(hdr(0x02014b50, [[2,20],[2,20],[2,0x0800],[2,0],[2,0],[2,0x21],[4,c],[4,data.length],[4,data.length],[2,nb.length],[2,0],[2,0],[2,0],[2,0],[4,0],[4,off]]), nb);
    off += local.length + nb.length + data.length;
  }
  const cs = central.reduce((a, b) => a + b.length, 0), n = Object.keys(files).length;
  return new Blob([...parts, ...central, hdr(0x06054b50, [[2,0],[2,0],[2,n],[2,n],[4,cs],[4,off],[2,0]])], {type});
}

/* ---------- screen: GST files card (in Reports) ---------- */
function gstFilesCard(){
  gxInit(); const d = gstData();
  return `<div class="card" id="gstfiles"><h3>${ic('upload')} ${LL('GST रिटर्न फाइलें', 'GST return files')}</h3>
    <div class="muted" style="margin:-4px 0 12px">${LL('GSTR-1 के लिए पोर्टल पर अपलोड करने वाली फाइल और CA के लिए Excel। (कच्चा बिल इसमें नहीं आता)', 'File to upload for GSTR-1 on the GST portal, and Excel for your CA. (Plain bills are not included.)')}</div>
    <div class="fg" style="margin-bottom:10px"><div class="f"><label>${LL('महीना', 'Month')}</label><input type="month" value="${GX.m}" onchange="GX.m=this.value||GX.m;render()"></div>
      <div class="f"><label>${LL('रिटर्न', 'Return')}</label><select onchange="GX.q=this.value==='q';render()"><option value="m" ${!GX.q?'selected':''}>${LL('महीने का', 'Monthly')}</option><option value="q" ${GX.q?'selected':''}>${LL('तिमाही (QRMP)', 'Quarterly (QRMP)')}</option></select></div></div>
    <div class="sgrid" style="margin-bottom:10px">
      <div><span>${LL('GST बिल', 'GST bills')}</span><b>${d.bills.length} <small class="muted" style="font-weight:500">(B2B ${d.b2b.length} · B2C ${d.b2c.length})</small></b></div>
      <div><span>${t('taxable')}</span><b>${rs(d.taxable)}</b></div>
      <div><span>CGST + SGST</span><b>${rs(d.cgst + d.sgst)}</b></div>
      <div class="hl"><span>IGST</span><b>${rs(d.igst)}</b></div>
    </div>
    <div class="muted" style="font-size:12.5px;margin-bottom:10px">${dmy(d.per.from, '/')} – ${dmy(d.per.to, '/')}</div>
    ${d.warn.map(w => `<div class="hint warn" style="margin-bottom:6px">${ic('alert')} ${esc(w)}</div>`).join('')}
    <div class="pmain" style="margin:12px 0 0"><button class="btn acc" onclick="dlGstr1()">${ic('download')} GSTR-1 JSON</button><button class="btn green" onclick="dlGstExcel()">${ic('download')} Excel (CA)</button></div>
    <div class="hint" style="margin-top:10px">${LL('पोर्टल पर: Returns → GSTR-1 → Prepare Offline → Upload. पहली बार अपने CA से एक बार मिलान करवा लें।', 'On the portal: Returns → GSTR-1 → Prepare Offline → Upload. Check the first one with your CA.')}</div>
  </div>`;
}

/* ---------- e-way bill JSON for one bill ---------- */
const EWB_MIN = 50000;
const needsEwb = x => x && x.type==='sale' && x.gst && x.items && num(x.total) >= EWB_MIN;
function ewbForm(id){
  const x = S.txns.find(y => y.id===id), p = PT(x.party), s = S.settings;
  modal(`<h2>${ic('truck')} ${LL('ई-वे बिल फाइल', 'E-way bill file')} · ${t('billNo')} ${esc(String(x.bill||''))}</h2>
    <div class="muted" style="margin:-6px 0 12px">${LL('₹50,000 से ऊपर के माल पर ई-वे बिल चाहिए। यह फाइल ewaybillgst.gov.in → Generate Bulk में अपलोड करें।', 'Goods above ₹50,000 need an e-way bill. Upload this file at ewaybillgst.gov.in → Generate Bulk.')}</div>
    <div class="fg">
      <div class="f"><label>${LL('दुकान का पिनकोड', 'Shop pincode')} *</label><input id="ew_sp" inputmode="numeric" maxlength="6" value="${esc(s.pin||'')}"></div>
      <div class="f"><label>${LL('माल कहाँ जाएगा — पिनकोड', 'Delivery pincode')} *</label><input id="ew_cp" inputmode="numeric" maxlength="6" value="${esc(p?.pin||s.pin||'')}"></div>
      <div class="f full"><label>${LL('जगह / पता', 'Place / address')}</label><input id="ew_pl" value="${esc(p?.address||'')}"></div>
      <div class="f"><label>${t('vehicle')} *</label><input id="ew_vn" style="text-transform:uppercase" value="${esc(x.vehicle||'')}" placeholder="BR01AB1234"></div>
      <div class="f"><label>${LL('दूरी (km) — 0 = पोर्टल खुद निकाले', 'Distance km — 0 = portal works it out')}</label><input id="ew_km" type="number" inputmode="numeric" value="0"></div>
    </div>
    <div class="row end" style="margin-top:16px"><button class="btn ghost" onclick="closeModal()">${t('cancel')}</button><button class="btn acc" onclick="dlEwb('${id}')">${ic('download')} ${LL('JSON डाउनलोड', 'Download JSON')}</button></div>`);
}
function dlEwb(id){
  const x = S.txns.find(y => y.id===id), b = billInfo(x), s = S.settings, p = b.p;
  const sp = v('ew_sp').trim(), cp = v('ew_cp').trim(), vn = v('ew_vn').trim().toUpperCase().replace(/[^A-Z0-9]/g, ''), km = Math.max(0, Math.round(num(v('ew_km'))));
  if(!okGstin(s.gstin)) return alert(LL('सेटिंग में दुकान का सही GSTIN डालें', "Add your shop's correct GSTIN in Settings"));
  if(!/^\d{6}$/.test(sp) || !/^\d{6}$/.test(cp)) return alert(LL('6 अंक का पिनकोड डालें', 'Enter a 6-digit pincode'));
  if(!/^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}$/.test(vn)) return alert(LL('गाड़ी नंबर ठीक से डालें, जैसे BR01AB1234', 'Enter the vehicle number like BR01AB1234'));
  s.pin = sp; if(p) p.pin = cp; x.vehicle = x.vehicle || vn; save();
  const shopSt = +stateOf(s.gstin), toSt = +(b.ctin ? stateOf(b.ctin) : b.pos) || shopSt, its = itemTaxes(x);
  const sm = k => r2(b.g.rows.reduce((a, r) => a + num(r[k]), 0));
  const main = its.slice().sort((a, c) => c.txval - a.txval)[0];
  const bill = {userGstin:s.gstin.trim().toUpperCase(), supplyType:'O', subSupplyType:1, subSupplyDesc:'', docType:'INV', docNo:String(x.bill || ''), docDate:dmy(x.date, '/'),
    fromGstin:s.gstin.trim().toUpperCase(), fromTrdName:s.shopName || '', fromAddr1:(s.address || '').slice(0, 120), fromAddr2:'', fromPlace:(s.address || '').slice(0, 50), fromPincode:+sp, actFromStateCode:shopSt, fromStateCode:shopSt,
    toGstin:b.ctin || 'URP', toTrdName:p?.name || x.walk || '', toAddr1:(v('ew_pl') || p?.address || '').slice(0, 120), toAddr2:'', toPlace:(v('ew_pl') || p?.address || '').slice(0, 50), toPincode:+cp, actToStateCode:toSt, toStateCode:toSt,
    transactionType:1, otherValue:r2(num(x.freight) - num(x.discount) * 0), totalValue:b.g.taxable, cgstValue:sm('cgst'), sgstValue:sm('sgst'), igstValue:sm('igst'), cessValue:0, cessNonAdvolValue:0, totInvValue:r2(x.total),
    transporterId:'', transporterName:'', transDocNo:'', transMode:'1', transDistance:String(km), transDocDate:'', vehicleNo:vn, vehicleType:'R', mainHsnCode:+(main?.hsn || 0),
    itemList:its.map((i, n) => ({itemNo:n+1, productName:i.desc, productDesc:i.desc, hsnCode:+i.hsn || 0, quantity:r2(i.qty), qtyUnit:i.uqc, taxableAmount:r2(i.txval),
      cgstRate:b.inter ? 0 : i.r/2, sgstRate:b.inter ? 0 : i.r/2, igstRate:b.inter ? i.r : 0, cessRate:0, cessNonAdvol:0}))};
  bill.otherValue = r2(bill.totInvValue - bill.totalValue - bill.cgstValue - bill.sgstValue - bill.igstValue);   /* freight etc., so the totals add up */
  dl(new Blob([JSON.stringify({version:'1.0.0621', billLists:[bill]}, null, 1)], {type:'application/json'}), `EWB_${x.bill || x.date}.json`);
  closeModal(); toast(LL('ई-वे बिल फाइल डाउनलोड हुई', 'E-way bill file downloaded'));
}
