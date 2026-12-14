/* Nirmaan Khata — customer statement PDF (any period) and udhaar reminders on WhatsApp.
   The statement is drawn on a canvas (so Hindi letters join correctly) and each page is put
   into a small PDF written here, with no outside library. */
const LL = (h, e) => S.settings.lang === 'hi' ? h : e;
const daysAgo = d => Math.max(0, Math.round((new Date(ld()) - new Date(d)) / 864e5));

/* How old is the bakaya? Payments pay off the oldest bills first; the oldest bill not yet fully
   paid gives the date. Returns null when nothing is due, {date:null} for an old opening balance. */
function dueSince(id){
  const p = PT(id), queue = []; let credit = 0;
  const ob = num(p.opening); if(ob > 0) queue.push({d:null, a:ob}); else credit = -ob;
  for(const r of ledgerRows(id)){
    if(r.dr) queue.push({d:r.x.date, a:r.dr});
    credit += r.cr;
    while(credit > 0.5 && queue.length){ const k = Math.min(credit, queue[0].a); queue[0].a -= k; credit -= k; if(queue[0].a < 0.5) queue.shift(); }
  }
  if(!queue.length || balOf(id) <= 0.5) return null;
  return {date:queue[0].d, days:queue[0].d ? daysAgo(queue[0].d) : null};
}
const dueTxt = ds => !ds ? '' : ds.date ? LL(`${ds.days} दिन से`, `${ds.days} days`) : LL('पुराना बकाया', 'old balance');
function lastPayOf(id){ return S.txns.filter(x => x.party===id && (x.type==='payin'||x.type==='payout')).sort((a,c) => (c.date+c.ts).localeCompare(a.date+a.ts))[0]; }

/* ---------- WhatsApp reminder ---------- */
function remindText(id){
  const p = PT(id), b = balOf(id), s = S.settings, ds = dueSince(id), lp = lastPayOf(id), shop = s.shopName || t('app');
  const since = ds?.date ? LL(` (${fd(ds.date)} से, ${ds.days} दिन)`, ` (since ${fd(ds.date)}, ${ds.days} days)`) : '';
  return LL(
    `नमस्ते ${p.name} जी 🙏\n*${shop}* में आपका बकाया *${rs(b)}* है${since}।` + (lp ? `\nपिछला भुगतान: ${rs(lp.amount)} — ${fd(lp.date)}` : '') +
      `\nकृपया जल्द भुगतान करें।` + (s.upi ? `\n\nUPI से भुगतान: *${s.upi}*` : '') + `\n\nधन्यवाद\n${shop}${s.phone ? ' · ' + s.phone : ''}`,
    `Hello ${p.name} 🙏\nYour pending balance at *${shop}* is *${rs(b)}*${since}.` + (lp ? `\nLast payment: ${rs(lp.amount)} on ${fd(lp.date)}` : '') +
      `\nKindly clear it at the earliest.` + (s.upi ? `\n\nPay by UPI: *${s.upi}*` : '') + `\n\nThank you\n${shop}${s.phone ? ' · ' + s.phone : ''}`);
}
function remind(id){
  const p = PT(id); if(!p.phone && !confirm(LL('इस ग्राहक का मोबाइल नंबर नहीं है। फिर भी WhatsApp खोलें?', 'No mobile number for this customer. Open WhatsApp anyway?'))) return;
  wa(p.phone, remindText(id)); p.remindedAt = ld(); save();
  if($('#rlist')) drawRemind();
}

/* ---------- remind everyone: one list, one tap each ---------- */
let REM_F = 0;   /* filter: 0 = all, 30 = 30+ days, 60 = 60+ days */
function remindAll(){ REM_F = 0; modal(`<div id="rbox"></div>`); drawRemind(); }
function remindRows(){
  return S.parties.filter(p => p.type==='customer').map(p => ({p, b:balOf(p.id)})).filter(r => r.b > 0.5)
    .map(r => ({...r, ds:dueSince(r.p.id)})).sort((a,c) => (c.ds?.days ?? 1e5) - (a.ds?.days ?? 1e5) || c.b - a.b);
}
function drawRemind(){
  const all = remindRows(), rows = all.filter(r => !REM_F || (r.ds?.days ?? 1e5) >= REM_F), today = ld();
  const sum = rows.reduce((a, r) => a + r.b, 0), sent = rows.filter(r => r.p.remindedAt === today).length;
  const chip = (n, l) => `<button class="tab ${REM_F===n?'on':''}" onclick="REM_F=${n};drawRemind()">${l}</button>`;
  $('#rbox').innerHTML = `<h2>${ic('bell')} ${LL('बकाया याद दिलाएँ', 'Payment reminders')}</h2>
    <div class="muted" style="margin:-6px 0 12px">${LL('हर ग्राहक को WhatsApp पर उसका बकाया, कितने दिन से, और आपका UPI भेजें।', 'Send each customer their balance, how old it is, and your UPI on WhatsApp.')}</div>
    <div class="tabs">${chip(0, LL('सभी', 'All'))}${chip(30, LL('30+ दिन', '30+ days'))}${chip(60, LL('60+ दिन', '60+ days'))}</div>
    <div class="row" style="justify-content:space-between;margin-bottom:6px"><span class="muted">${rows.length} ${LL('ग्राहक', 'customers')} · ${LL('आज भेजे', 'sent today')}: ${sent}</span><b class="tred">${rs(sum)}</b></div>
    ${!S.settings.upi ? `<div class="hint" style="margin-bottom:8px">${LL('टिप: सेटिंग में अपना UPI ID डालें, वह हर याद में जुड़ जाएगा।', 'Tip: add your UPI ID in Settings and it goes into every reminder.')}</div>` : ''}
    <div class="tl" id="rlist" style="box-shadow:none;border:1px solid var(--line);max-height:52vh;overflow:auto">${rows.length ? rows.map(({p, b, ds}) => {
      const done = p.remindedAt === today;
      return `<div class="it"><div class="av">${esc(ini(p.name))}</div><div class="grow"><div class="nm ellip">${esc(p.name)}</div>
        <div class="sb">${dueTxt(ds)}${p.remindedAt ? ` · ${done ? `<span class="tgreen">${LL('आज भेजा', 'sent today')} ✓</span>` : LL('पिछली याद ', 'last ') + fd(p.remindedAt)}` : ''}${!p.phone ? ` · <span class="tred">${t('noPhone')}</span>` : ''}</div></div>
        <div class="am tred">${rs(b)}</div><button class="btn ${done ? 'ghost' : 'green'} sm" onclick="remind('${p.id}')">${ic('message')} ${done ? LL('फिर', 'Again') : LL('भेजें', 'Send')}</button></div>`; }).join('')
      : `<div class="empty">${LL('किसी का बकाया नहीं', 'Nobody owes you')}</div>`}</div>
    <div class="row end" style="margin-top:14px"><button class="btn ghost" onclick="closeModal();render()">${t('close')}</button></div>`;
}

/* ---------- statement: choose period ---------- */
let ST = null;
function periodRange(per){
  const d = ld(), y = +d.slice(0,4), m = +d.slice(5,7), pad = n => String(n).padStart(2,'0');
  const first = (yy, mm) => { while(mm < 1){ mm += 12; yy--; } return `${yy}-${pad(mm)}-01`; };
  if(per==='month') return [first(y, m), d];
  if(per==='last'){ const f = first(y, m-1), last = new Date(y, m-1, 0); return [f, `${last.getFullYear()}-${pad(last.getMonth()+1)}-${pad(last.getDate())}`]; }
  if(per==='3m') return [first(y, m-2), d];
  if(per==='custom') return [ST.from, ST.to];
  return ['', d];
}
function stmtData(id, from, to){
  const p = PT(id), rows = ledgerRows(id);
  const before = from ? rows.filter(r => r.x.date < from) : [], upto = rows.filter(r => r.x.date <= to);
  const opening = before.length ? before.at(-1).run : num(p.opening);
  const inRows = rows.filter(r => (!from || r.x.date >= from) && r.x.date <= to && (r.dr || r.cr));
  const closing = upto.length ? upto.at(-1).run : num(p.opening);
  return {p, opening, rows:inRows, dr:inRows.reduce((a, r) => a + r.dr, 0), cr:inRows.reduce((a, r) => a + r.cr, 0), closing, from, to};
}
const drcr = n => n > 0.5 ? ' Dr' : n < -0.5 ? ' Cr' : '';
function stmtSheet(id){ ST = {id, per:'month', from:ld().slice(0,8)+'01', to:ld()}; modal(`<div id="sbox"></div>`); drawStmt(); }
function drawStmt(){
  const [from, to] = periodRange(ST.per), d = stmtData(ST.id, from, to);
  const chip = (k, l) => `<button class="tab ${ST.per===k?'on':''}" onclick="ST.per='${k}';drawStmt()">${l}</button>`;
  $('#sbox').innerHTML = `<h2>${ic('receipt')} ${LL('हिसाब / स्टेटमेंट', 'Statement')} · ${esc(d.p.name)}</h2>
    <div class="tabs">${chip('month', LL('इस महीने', 'This month'))}${chip('last', LL('पिछला महीना', 'Last month'))}${chip('3m', LL('3 महीने', '3 months'))}${chip('all', LL('पूरा', 'All'))}${chip('custom', LL('तारीख चुनें', 'Pick dates'))}</div>
    ${ST.per==='custom' ? `<div class="fg" style="margin-bottom:12px"><div class="f"><label>${LL('से', 'From')}</label><input type="date" value="${ST.from}" onchange="ST.from=this.value;drawStmt()"></div><div class="f"><label>${LL('तक', 'To')}</label><input type="date" value="${ST.to}" onchange="ST.to=this.value;drawStmt()"></div></div>` : ''}
    <div class="sgrid">
      <div><span>${LL('पिछला बाकी', 'Opening')}</span><b>${rs(Math.abs(d.opening))}${drcr(d.opening)}</b></div>
      <div><span>${t('debit')}</span><b class="tred">${rs(d.dr)}</b></div>
      <div><span>${t('credit')}</span><b class="tgreen">${rs(d.cr)}</b></div>
      <div class="hl"><span>${LL('अभी बाकी', 'Closing')}</span><b>${rs(Math.abs(d.closing))}${drcr(d.closing)}</b></div>
    </div>
    <div class="muted" style="margin:10px 0 14px">${d.rows.length} ${LL('एंट्री', 'entries')} · ${from ? fd(from) : LL('शुरू से', 'from start')} – ${fd(to)}</div>
    <button class="btn acc wide" style="padding:14px" onclick="shareStmt()">${ic('download')} ${LL('PDF बनाकर WhatsApp पर भेजें', 'Make PDF & send on WhatsApp')}</button>
    <div class="pmain" style="margin:10px 0 0"><button class="btn ghost" onclick="sendHisab('${ST.id}')">${ic('message')} ${LL('टेक्स्ट में भेजें', 'Send as text')}</button><button class="btn ghost" onclick="printLedger('${ST.id}')">${ic('printer')} ${t('print')}</button></div>
    <div class="row end" style="margin-top:12px"><button class="btn ghost" onclick="closeModal()">${t('close')}</button></div>`;
}
async function shareStmt(){
  const [from, to] = periodRange(ST.per); if(from && to && from > to) return alert(LL('"से" तारीख "तक" से पहले होनी चाहिए', '"From" must be before "To"'));
  const d = stmtData(ST.id, from, to), btn = $('#sbox .btn.acc'); if(btn){ btn.disabled = true; btn.textContent = LL('PDF बन रहा है…', 'Making PDF…'); }
  try{
    const blob = await stmtPdf(d), s = S.settings;
    const nm = `Hisaab-${d.p.name.replace(/[^\wऀ-ॿ]+/g, '-')}-${(from || 'start')}-to-${to}.pdf`;
    const msg = LL(`${s.shopName || ''}: ${d.p.name} जी का हिसाब (${from ? fd(from) : 'शुरू से'} – ${fd(to)})। बाकी: ${rs(Math.abs(d.closing))}`,
                   `${s.shopName || ''}: statement for ${d.p.name} (${from ? fd(from) : 'start'} – ${fd(to)}). Balance: ${rs(Math.abs(d.closing))}`);
    await shareBlob(blob, nm, msg, d.p.phone);
  } catch(e){ alert(LL('PDF नहीं बन पाया: ', 'Could not make the PDF: ') + e.message); }
  if($('#sbox')) drawStmt();
}

/* ---------- statement: draw pages ---------- */
async function stmtPdf(d){
  const FF = 'Mukta,"Nirmala UI","Noto Sans Devanagari","Segoe UI",sans-serif';
  try{ await Promise.all(['400','600','700'].map(w => document.fonts.load(`${w} 20px Mukta`, 'अa₹'))); }catch(e){}
  const W = 1240, H = 1754, M = 70, s = S.settings, p = d.p, pages = [];
  const col = {date:M, det:M+150, detW:470, dr:880, cr:1020, bal:W-M};
  let c, g, y;
  const font = (sz, w=400) => { g.font = `${w} ${sz}px ${FF}`; };
  const txt = (str, x, yy, o={}) => { font(o.s||22, o.w||400); g.fillStyle = o.c||'#16171b'; g.textAlign = o.a||'left'; g.fillText(String(str ?? ''), x, yy); };
  const wrap = (str, w, sz, wt=400) => { font(sz, wt); const out = []; let line = '';
    for(const word of String(str).split(' ')){ const tryL = line ? line + ' ' + word : word; if(g.measureText(tryL).width > w && line){ out.push(line); line = word; } else line = tryL; }
    if(line) out.push(line); return out; };
  const range = `${d.from ? fd(d.from) : LL('शुरू से', 'From start')} – ${fd(d.to)}`;
  const tableHead = () => {
    g.fillStyle = '#f3f2ef'; g.fillRect(M-14, y, W-2*M+28, 50); y += 33;
    const o = {s:19, w:700, c:'#6c6f76'};
    txt(t('date'), col.date, y, o); txt(LL('विवरण', 'Details'), col.det, y, o);
    txt(t('debit'), col.dr, y, {...o, a:'right'}); txt(t('credit'), col.cr, y, {...o, a:'right'}); txt(LL('बाकी', 'Balance'), col.bal, y, {...o, a:'right'});
    y += 30; };
  const newPage = () => {
    c = document.createElement('canvas'); c.width = W; c.height = H; g = c.getContext('2d'); pages.push(c);
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    if(pages.length === 1){
      const hh = s.gstin ? 200 : 172;
      g.fillStyle = '#16171b'; g.fillRect(0, 0, W, hh); g.fillStyle = '#e4570f'; g.fillRect(0, hh, W, 8);
      txt(s.shopName || t('app'), M, 78, {s:46, w:700, c:'#fff'});
      txt([s.address, s.phone].filter(Boolean).join('  ·  '), M, 122, {s:24, c:'#c4c6cc'});
      if(s.gstin) txt('GSTIN ' + s.gstin, M, 158, {s:22, c:'#c4c6cc'});
      y = hh + 74;
      txt(LL('खाता विवरण', 'Account statement'), M, y, {s:36, w:700});
      txt(range, W-M, y, {s:24, w:600, a:'right', c:'#6c6f76'});
      y += 52; txt(p.name, M, y, {s:30, w:700});
      txt(LL('बना: ', 'Made: ') + fd(ld()), W-M, y, {s:20, a:'right', c:'#6c6f76'});
      const sub = [p.phone, p.address, p.gstin && 'GSTIN ' + p.gstin].filter(Boolean).join('  ·  ');
      if(sub){ y += 34; txt(sub, M, y, {s:21, c:'#6c6f76'}); }
      y += 36;
      const bw = (W - 2*M - 3*16) / 4, boxes = [[LL('पिछला बाकी', 'Opening'), rs(Math.abs(d.opening)) + drcr(d.opening)], [t('debit'), rs(d.dr)], [t('credit'), rs(d.cr)], [LL('अभी बाकी', 'Closing'), rs(Math.abs(d.closing)) + drcr(d.closing)]];
      boxes.forEach(([k, val], i) => { const x = M + i*(bw+16), last = i === 3;
        g.fillStyle = last ? '#fff0e6' : '#f7f6f3'; g.beginPath(); g.roundRect ? g.roundRect(x, y, bw, 112, 16) : g.rect(x, y, bw, 112); g.fill();
        txt(k, x+20, y+40, {s:19, c:'#6c6f76', w:600}); txt(val, x+20, y+86, {s:last ? 30 : 28, w:700, c:last ? '#c2410c' : i===1 ? '#d92d20' : i===2 ? '#0f8a4a' : '#16171b'}); });
      y += 146;
    } else {
      y = 70; txt(s.shopName || t('app'), M, y, {s:26, w:700}); txt(`${p.name}  ·  ${range}`, W-M, y, {s:20, a:'right', c:'#6c6f76'});
      y += 22; g.fillStyle = '#e9e7e2'; g.fillRect(M, y, W-2*M, 2); y += 24;
    }
    tableHead();
  };
  const sep = () => { g.fillStyle = '#ecebe7'; g.fillRect(M, y, W-2*M, 1); };
  newPage();
  /* opening line */
  y += 14; txt(d.from ? LL(`पिछला बाकी (${fd(d.from)} से पहले)`, `Opening balance (before ${fd(d.from)})`) : t('opening'), col.det, y + 16, {s:21, w:600});
  txt(rs(Math.abs(d.opening)) + drcr(d.opening), col.bal, y + 16, {s:22, w:700, a:'right'}); y += 36; sep();
  if(!d.rows.length){ y += 60; txt(LL('इस समय में कोई एंट्री नहीं', 'No entries in this period'), W/2, y, {s:22, a:'center', c:'#6c6f76'}); y += 30; }
  for(const r of d.rows){
    const x = r.x, title = x.items ? (x.type==='sale' ? `${t('billNo')} ${x.bill||''}` : t('purchase') + (x.bill ? ' #' + x.bill : '')) : txName(x) + (x.mode ? ` · ${t(x.mode)}` : '');
    const lines = [];
    if(x.items){
      for(const i of x.items){ const l = itemLine(i); lines.push(...wrap(`${l.name}  ${l.qtyTxt} × ${l.rateTxt} = ${rs(l.amt)}`, col.detW, 19)); }
      if(x.freight) lines.push(`${t('freight')} ${rs(x.freight)}`); if(x.discount) lines.push(`${t('discount')} −${rs(x.discount)}`);
      if(x.paid) lines.push(`${x.type==='sale' ? t('paid') : t('paidOut')} ${rs(x.paid)} (${t(x.mode)})`);
      if(x.vehicle) lines.push(`${t('vehicle')}: ${x.vehicle}`);
    }
    if(x.note) lines.push(...wrap(x.note, col.detW, 19));
    const rh = 46 + lines.length * 28 + 10;
    if(y + rh > H - 120){ newPage(); }
    y += 36;
    txt(fd(x.date), col.date, y, {s:21, w:600}); if(tmOf(x)) txt(tmOf(x), col.date, y + 26, {s:17, c:'#8a8d94'});
    txt(title, col.det, y, {s:21, w:700});
    if(r.dr) txt(rs(r.dr), col.dr, y, {s:21, w:600, a:'right', c:'#d92d20'});
    if(r.cr) txt(rs(r.cr), col.cr, y, {s:21, w:600, a:'right', c:'#0f8a4a'});
    txt(rs(Math.abs(r.run)) + drcr(r.run), col.bal, y, {s:21, w:700, a:'right'});
    lines.forEach((l, k) => txt(l, col.det, y + 30 + k*28, {s:19, c:'#5b5e65'}));
    y += rh - 36; sep();
  }
  /* totals and closing */
  if(y + 260 > H - 100) newPage();
  y += 46;
  txt(LL('कुल', 'Total'), col.det, y, {s:22, w:700}); txt(rs(d.dr), col.dr, y, {s:22, w:700, a:'right', c:'#d92d20'}); txt(rs(d.cr), col.cr, y, {s:22, w:700, a:'right', c:'#0f8a4a'});
  y += 26; g.fillStyle = '#16171b'; g.fillRect(M, y, W-2*M, 2);
  y += 62; const cl = d.closing;
  txt(cl > 0.5 ? LL('आपका बकाया', 'Amount due') : cl < -0.5 ? LL('हमें देना है', 'We owe you') : LL('हिसाब बराबर', 'All settled'), M, y, {s:30, w:700});
  txt(rs(Math.abs(cl)), W-M, y, {s:42, w:700, a:'right', c:cl > 0.5 ? '#d92d20' : '#0f8a4a'});
  const ds = p.type==='customer' && d.to === ld() ? dueSince(p.id) : null;
  if(ds){ y += 38; txt(ds.date ? LL(`बकाया ${fd(ds.date)} से (${ds.days} दिन)`, `Due since ${fd(ds.date)} (${ds.days} days)`) : LL('पुराना बकाया', 'Old balance'), W-M, y, {s:20, a:'right', c:'#6c6f76'}); }
  if(s.upi && cl > 0.5){ y += 56; g.fillStyle = '#f3f2ef'; g.beginPath(); g.roundRect ? g.roundRect(M, y-38, W-2*M, 60, 14) : g.rect(M, y-38, W-2*M, 60); g.fill();
    txt(LL('UPI से भुगतान करें:', 'Pay by UPI:'), M+22, y, {s:22, c:'#6c6f76'}); txt(s.upi, M+250, y, {s:24, w:700}); }
  y += 60; txt(t('thanks'), W/2, y, {s:22, a:'center', c:'#6c6f76'});
  /* page footers */
  pages.forEach((pc, i) => { g = pc.getContext('2d'); txt(`${s.shopName || ''}  ·  ${LL('पेज', 'Page')} ${i+1}/${pages.length}  ·  Nirmaan Khata`, W/2, H-44, {s:17, a:'center', c:'#a5a8ae'}); });
  const imgs = [];
  for(const pc of pages){ const b = await new Promise(res => pc.toBlob(res, 'image/jpeg', 0.9)); imgs.push({bytes:new Uint8Array(await b.arrayBuffer()), w:W, h:H}); }
  return jpegPdf(imgs);
}

/* A4 PDF with one JPEG picture per page */
function jpegPdf(imgs){
  const enc = new TextEncoder(), parts = [], offs = []; let len = 0;
  const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const PW = 595.28, PH = 841.89, n = imgs.length, total = 2 + 3*n;
  put('%PDF-1.4\n'); put(new Uint8Array([37, 226, 227, 207, 211, 10]));
  const obj = (id, f) => { offs[id] = len; put(`${id} 0 obj\n`); f(); put('\nendobj\n'); };
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => put(`<< /Type /Pages /Kids [${imgs.map((_, i) => `${3+3*i} 0 R`).join(' ')}] /Count ${n} >>`));
  imgs.forEach((im, i) => {
    const pg = 3+3*i, img = pg+1, ct = pg+2, cs = `q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`;
    obj(pg, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${img} 0 R >> >> /Contents ${ct} 0 R >>`));
    obj(img, () => { put(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`); put(im.bytes); put('\nendstream'); });
    obj(ct, () => put(`<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`));
  });
  const xref = len;
  put(`xref\n0 ${total+1}\n0000000000 65535 f \n` + offs.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join(''));
  put(`trailer\n<< /Size ${total+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, {type:'application/pdf'});
}
