/* Nirmaan Khata: login + cloud backup.

   Login is by mobile number + OTP through Firebase Authentication (Google). The khata itself is
   backed up to Supabase, which accepts the Firebase login (Supabase → Third-Party Auth → Firebase).

   The phone stays the main copy: every entry saves on the device instantly and works with no
   internet. When the dealer is logged in and online, changes go up to the cloud and changes made
   on other devices come down.

   All keys below are public by design. supabase/schema.sql lets each login read and write only
   its own rows and photos. */
const CLOUD_URL = 'https://ptbapkaeohhamcwmdzab.supabase.co';
const CLOUD_KEY = 'sb_publishable_lJFKT_B1HA5WFfGU3JTfVw_SEnqFDVy';
const FB = {apiKey:'AIzaSyBmqVftsfKmhKhShob0COFc8ki7DrqM6ZE', authDomain:'nirmaan-khata-62aec.firebaseapp.com', projectId:'nirmaan-khata-62aec', appId:'1:129693343276:web:f7ea6bd47d110947acfb89'};
const SB_LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/dist/umd/supabase.min.js';
const FB_VER = '10.14.1';
const FB_LIBS = [`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-app-compat.js`, `https://www.gstatic.com/firebasejs/${FB_VER}/firebase-auth-compat.js`];

/* ---------- the only code that talks to Firebase and Supabase ---------- */
const loadJs = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('network')); document.head.appendChild(s); });
/* Login by mobile OTP needs Firebase's paid plan for SMS. Until billing is added, dealers log in
   with Google (free, one tap). Turn this on once billing is on in Firebase. */
const PHONE_OTP = false;
const fbUser = u => u ? {id:u.uid, phone:u.phoneNumber||'', email:u.email||'', name:u.displayName||''} : null;
function cloudApi(auth, sb){ let conf = null, verifier = null; return {
  session(){ return new Promise(res => { const off = auth.onAuthStateChanged(u => { off(); res(fbUser(u)); }); }); },
  async sendCode(phone){
    /* Google checks for robots with an invisible reCAPTCHA; it lives outside #main so a re-render cannot remove it */
    if(verifier){ try{ verifier.clear(); }catch(e){} }
    let box = document.getElementById('recap'); if(!box){ box = document.createElement('div'); box.id = 'recap'; document.body.appendChild(box); }
    box.innerHTML = '<div></div>';
    verifier = new firebase.auth.RecaptchaVerifier(box.firstChild, {size:'invisible'});
    conf = await auth.signInWithPhoneNumber(phone, verifier);
  },
  async verify(phone, token){ if(!conf) throw {code:'auth/code-expired'}; const r = await conf.confirm(token); conf = null; return fbUser(r.user); },
  async google(){
    const p = new firebase.auth.GoogleAuthProvider(); p.setCustomParameters({prompt:'select_account'});
    try{ return fbUser((await auth.signInWithPopup(p)).user); }
    catch(e){ if(/popup-blocked|operation-not-supported-in-this-environment/.test(e.code||'')){ await auth.signInWithRedirect(p); return null; } throw e; }
  },
  async redirectResult(){ const r = await auth.getRedirectResult().catch(() => null); return r && r.user ? fbUser(r.user) : null; },
  async signOut(){ await auth.signOut(); },
  async pull(since){                       /* every row changed after `since`, oldest first, 1000 at a time */
    let out = [], from = 0;
    for(;;){
      let q = sb.from('records').select('id,kind,data,del,updated_at');
      if(since) q = q.gt('updated_at', since);
      const {data, error} = await q.order('updated_at', {ascending:true}).range(from, from+999);
      if(error) throw error; out = out.concat(data); if(data.length < 1000) return out; from += 1000;
    }
  },
  async push(rows){ for(let i=0; i<rows.length; i+=500){ const {error} = await sb.from('records').upsert(rows.slice(i,i+500), {onConflict:'user_id,id'}); if(error) throw error; } },
  async putPhoto(path, blob){ const {error} = await sb.storage.from('photos').upload(path, blob, {upsert:true, contentType:'image/jpeg'}); if(error) throw error; },
  async getPhoto(path){ const {data, error} = await sb.storage.from('photos').download(path); return error ? null : data; },
}; }

/* ---------- helpers ---------- */
const stable = v => v===null || typeof v!=='object' ? JSON.stringify(v)
  : Array.isArray(v) ? '['+v.map(stable).join(',')+']'
  : '{'+Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}';
const fnv = s => { let h = 2166136261; for(let i=0;i<s.length;i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h>>>0).toString(36)+'.'+s.length.toString(36); };
const clone = o => JSON.parse(JSON.stringify(o));
function records(){   /* every syncable record, keyed by id */
  const m = new Map();
  m.set('settings', {kind:'settings', data:S.settings});
  for(const p of S.products) m.set(p.id, {kind:'product', data:p});
  for(const p of S.parties)  m.set(p.id, {kind:'party', data:p});
  for(const x of S.txns)     m.set(x.id, {kind:'txn', data:x});
  return m;
}
function putRecord(kind, id, data){
  if(kind==='settings'){ const lang = S.settings.lang; S.settings = data; if(!data.lang) S.settings.lang = lang; return; }
  const arr = kind==='product' ? S.products : kind==='party' ? S.parties : S.txns;
  const k = arr.findIndex(r => r.id===id); if(k>=0) arr[k] = data; else arr.push(data);
}
function dropRecord(id){
  S.products = S.products.filter(r=>r.id!==id); S.parties = S.parties.filter(r=>r.id!==id); S.txns = S.txns.filter(r=>r.id!==id);
}

/* ---------- sync engine ---------- */
const Cloud = {
  api:null, user:null, state:'off', err:'', busy:false, timer:null, meta:null, lastSync:0, ready:null,
  configured(){ return !!(CLOUD_URL && CLOUD_KEY && FB.apiKey) || !!window.CLOUD_MOCK; },
  freshMeta(uid){ return {uid:uid||'', lastPull:'', h:{}, up:{}}; },
  async saveMeta(){ await idb.set('kv', 'sync', this.meta); },
  async loadMeta(){ if(!this.meta){ this.meta = (await idb.get('kv','sync').catch(()=>null)) || this.freshMeta(); this.lastSync = this.meta.lastSync || 0; } },
  /* Which login page to show before the app, if any. Decided from this phone's own record, so a
     dealer who logged in once is never locked out when there is no internet. */
  gate(){
    if(!this.configured() || !this.meta) return null;
    if(LOGIN.step==='shop') return 'shop';
    if(this.meta.uid || localStorage.getItem('nk_gate_skip')) return null;   /* skip: only offered while SMS sending is down */
    return 'login';
  },

  init(){ return this.ready ||= (async () => {
    await this.loadMeta();
    if(!this.configured()){ this.state = 'off'; return; }
    try{
      if(window.CLOUD_MOCK) this.api = window.CLOUD_MOCK;
      else {
        if(!window.supabase) await loadJs(SB_LIB);
        if(!window.firebase) for(const src of FB_LIBS) await loadJs(src);
        const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(FB), auth = app.auth();
        auth.languageCode = 'hi';
        const sb = window.supabase.createClient(CLOUD_URL, CLOUD_KEY, {accessToken: async () => auth.currentUser ? await auth.currentUser.getIdToken() : null});
        this.api = cloudApi(auth, sb);
      }
      if(this.api.redirectResult){ const ru = await this.api.redirectResult(); if(ru){ await this.afterLogin(ru); paintCloud(); return; } }
      this.user = await this.api.session();
      this.state = this.user ? 'idle' : 'out';
    }catch(e){ console.warn('cloud init', e); this.state = 'offline'; this.ready = null; }
    paintCloud();
    if(this.user) this.sync();
  })(); },

  schedule(){ if(!this.user) return; clearTimeout(this.timer); this.timer = setTimeout(() => this.sync(), 2500); },

  async sendCode(phone){ await this.init(); if(!this.api) throw new Error(t('needNet')); await this.api.sendCode(phone); },
  async verify(phone, code){
    await this.init(); if(!this.api) throw new Error(t('needNet'));
    return this.afterLogin(await this.api.verify(phone, code));
  },
  async google(){ await this.init(); if(!this.api) throw new Error(t('needNet')); const u = await this.api.google(); return u ? this.afterLogin(u) : null; },
  async afterLogin(user){
    this.user = user; this.state = 'idle'; localStorage.removeItem('nk_gate_skip');
    if(this.meta.uid !== user.id){ this.meta = this.freshMeta(user.id); await this.saveMeta(); }
    await this.sync(true);
    LOGIN = {step: S.settings.shopName ? 'phone' : 'shop', phone:'', busy:false, msg:'', err:0, until:0};
    toast(t('loginDone')); render(); return user;
  },
  async logout(wipe){
    if(this.user) await this.sync().catch(()=>{});
    await this.api?.signOut().catch(()=>{});
    this.user = null; this.state = 'out'; this.meta = this.freshMeta(); this.lastSync = 0; await this.saveMeta();
    if(wipe){ const lang = S.settings.lang; S = blank(); S.settings.lang = lang; saveLocal(); await idb.clear('photos'); }
    paintCloud();
  },

  /* pull what changed elsewhere, then push what changed here */
  async sync(firstLogin){
    if(!this.user || this.busy) return;
    if(!navigator.onLine){ this.state = 'offline'; paintCloud(); return; }
    this.busy = true; this.state = 'syncing'; paintCloud();
    let changed = false;
    try{
      if(this.meta.uid !== this.user.id) this.meta = this.freshMeta(this.user.id);   /* new login on this device */
      const neverSynced = !this.meta.lastPull && !Object.keys(this.meta.h).length;
      const since = this.meta.lastPull ? new Date(new Date(this.meta.lastPull).getTime() - 120000).toISOString() : null;
      const rows = await this.api.pull(since);
      const localHasData = S.products.length || S.txns.length || S.parties.length;
      if(neverSynced && rows.some(r=>!r.del) && localHasData){
        const pick = await askChoice(t('cloudBothTitle'), t('cloudBothBody'), [['cloud', t('cloudTakeCloud'), 'acc'], ['merge', t('cloudMerge'), 'ghost']]);
        if(pick==='cloud'){ const lang = S.settings.lang; S = blank(); S.settings.lang = lang; }
      }
      changed = this.apply(rows) || changed;
      if(rows.length) this.meta.lastPull = rows.reduce((m,r)=> r.updated_at > m ? r.updated_at : m, this.meta.lastPull || '');
      await this.push();
      await this.photos();
      this.state = 'idle'; this.err = ''; this.lastSync = this.meta.lastSync = Date.now();
      await this.saveMeta();
    }catch(e){ console.warn('sync', e); this.state = navigator.onLine ? 'error' : 'offline'; this.err = e.message || String(e); }
    finally{
      this.busy = false;
      if(changed){ saveLocal(); const r = (location.hash.split('/')[1]||'home'); if(!$('#modal').innerHTML && !['sale','purchase','pay'].includes(r)) render(); }
      paintCloud();
    }
  },

  apply(rows){
    let changed = false; const cur = records();
    for(const r of rows){
      const local = cur.get(r.id), known = this.meta.h[r.id];
      const dirty = local ? fnv(stable(local.data)) !== known : known !== undefined;   /* changed here since last sync: ours wins */
      if(r.kind==='settings' && local && !r.del){
        /* A new phone's empty settings must not beat the shop's real ones. Bill numbers always
           move forward to the highest seen, and language stays a choice of each phone. */
        const rem = r.data || {}, loc = local.data, nb = Math.max(num(rem.nextBill), num(loc.nextBill), 1);
        const take = known !== undefined ? !dirty : !!(rem.shopName || !loc.shopName);
        if(take){ S.settings = {...rem, lang: loc.lang || rem.lang, nextBill: nb}; this.meta.h[r.id] = fnv(stable(rem)); changed = true; }
        else if(num(loc.nextBill) < nb){ loc.nextBill = nb; changed = true; }
        continue;
      }
      if(dirty) continue;
      if(r.del){ if(local){ dropRecord(r.id); changed = true; } delete this.meta.h[r.id]; continue; }
      const h = fnv(stable(r.data));
      if(!local || h !== known){ putRecord(r.kind, r.id, r.data); changed = true; }
      this.meta.h[r.id] = h;
    }
    if(changed) CC = null;
    return changed;
  },

  async push(){
    const cur = records(), rows = [], h = {};
    for(const [id, r] of cur){ const data = clone(r.data), hh = fnv(stable(data)); h[id] = hh;
      if(this.meta.h[id] !== hh) rows.push({user_id:this.user.id, id, kind:r.kind, data, del:false}); }
    for(const id in this.meta.h) if(!cur.has(id)) rows.push({user_id:this.user.id, id, kind:'gone', data:null, del:true});
    if(rows.length) await this.api.push(rows);
    this.meta.h = h;
    return rows.length;
  },

  async photos(){   /* upload photos not yet in the cloud */
    for(const x of S.txns) for(const id of x.photos||[]){
      if(this.meta.up[id]) continue;
      const b = await idb.get('photos', id); if(!b) continue;
      await this.api.putPhoto(`${this.user.id}/${id}.jpg`, b); this.meta.up[id] = 1;
    }
  },
  async fetchPhoto(id){   /* a photo taken on another device */
    if(!this.user || !this.api || !navigator.onLine) return null;
    const b = await this.api.getPhoto(`${this.user.id}/${id}.jpg`).catch(()=>null);
    if(b){ await idb.set('photos', id, b); this.meta.up[id] = 1; }
    return b;
  },
};

window.addEventListener('online', () => Cloud.sync());
document.addEventListener('visibilitychange', () => { if(document.visibilityState==='visible') Cloud.sync(); });
setInterval(() => { if(document.visibilityState==='visible') Cloud.sync(); }, 5*60*1000);

/* ---------- screens ---------- */
function askChoice(title, body, btns){
  return new Promise(res => {
    window.__choice = k => { closeModal(); res(k); };
    modal(`<h2>${title}</h2><div style="margin-bottom:14px">${body}</div><div class="row end">${btns.map(([k,l,c])=>`<button class="btn ${c}" onclick="__choice('${k}')">${l}</button>`).join('')}</div>`);
  });
}
function cloudPill(){
  if(!Cloud.configured()) return '';
  const st = Cloud.state, m = {off:['☁️',''], out:['☁️',t('login')], idle:['☁️','✓'], syncing:['☁️','…'], error:['☁️','!'], offline:['☁️','✕']}[st] || ['☁️',''];
  return `<button class="cloudpill ${st}" onclick="go('account')" title="${t('cloudTitle')}">${m[0]} ${m[1]}</button>`;
}
function paintCloud(){ document.querySelectorAll('.cloudpill').forEach(el => el.outerHTML = cloudPill()); const a = $('#acctbox'); if(a) a.innerHTML = accountBody(); }
window.addEventListener('online', () => { if(document.body.classList.contains('gate')) render(); });
/* ---------- login by mobile number + OTP ---------- */
let LOGIN = {step:'phone', phone:'', busy:false, msg:'', err:0, until:0};
const phone10 = s => { let d = String(s||'').replace(/\D/g,''); if(d.length>10) d = d.slice(-10); return d; };
function acctName(u){ return u ? (u.phone ? fmtPhone(u) : u.email || u.name || '') : ''; }
function fmtPhone(u){ const d = phone10(u && (u.phone || u.email)); return d.length===10 ? '+91 '+d.slice(0,5)+' '+d.slice(5) : (u && (u.phone||u.email)) || ''; }
function authMsg(e){
  const c = (e && e.code) || '', m = (e && (e.message||e.msg)) || String(e);
  if(/invalid-verification-code|code-expired|missing-verification-code|session-expired/.test(c) || /expired|invalid.*code/i.test(m)) return t('badCode');
  if(/invalid-phone-number|missing-phone-number/.test(c)) return t('badPhone');
  if(/too-many-requests|quota-exceeded/.test(c) || /rate|too many/i.test(m)) return t('tooFast');
  if(/popup-closed-by-user|cancelled-popup-request|user-cancelled/.test(c)) return '';
  if(/operation-not-allowed|unauthorized-domain|billing|app-not-authorized|invalid-api-key|captcha|sms/.test(c)) return t('smsNotReady')+' ('+c.replace('auth/','')+')';
  if(/network/.test(c) || /network|fetch|load failed/i.test(m) || !navigator.onLine) return t('needNet');
  return m;
}
function account(){ Cloud.init(); return hdr('☁️ '+t('cloudTitle')) + `<div class="card" id="acctbox">${accountBody()}</div>`; }
function accountBody(){
  if(!Cloud.configured()) return `<h3>${t('cloudTitle')}</h3><div class="muted">${t('cloudNotSet')}</div>`;
  if(Cloud.user){
    const st = {idle:'✅ '+t('cloudOk'), syncing:'🔄 '+t('cloudSyncing'), error:'⚠️ '+t('cloudErr'), offline:'📴 '+t('cloudOffline')}[Cloud.state] || '';
    const when = Cloud.lastSync ? new Date(Cloud.lastSync).toLocaleString('en-IN',{day:'2-digit',month:'short',hour:'numeric',minute:'2-digit'}) : '—';
    return `<h3>${t('loggedInAs')}</h3><div class="big" style="font-size:18px;margin-bottom:6px"><b>${Cloud.user.phone?'📱':'👤'} ${esc(acctName(Cloud.user))}</b></div>
      <div style="margin-bottom:4px">${st}</div><div class="muted" style="margin-bottom:4px">${t('lastSync')}: ${when}</div>
      ${Cloud.state==='error'?`<div class="hint warn">${esc(Cloud.err)}</div>`:''}
      <div class="hint" style="margin:10px 0">${t('cloudHow')}</div>
      <div class="row"><button class="btn acc" onclick="Cloud.sync()">🔄 ${t('syncNow')}</button><button class="btn ghost" onclick="doLogout()">${t('logout')}</button></div>`;
  }
  return `<h3>${t('loginTitle')}</h3><div class="muted" style="margin-bottom:12px">${t('loginWhy')}</div>${loginForm()}`;
}
/* the same form on the first-time page and in Account */
function loginForm(){
  if(!PHONE_OTP) return `${LOGIN.msg?`<div class="hint ${LOGIN.err?'warn':''}" style="margin-bottom:8px">${esc(LOGIN.msg)}</div>`:''}
    ${LOGIN.down && document.body.classList.contains('gate')?`<div class="hint" style="margin-bottom:8px">${t('skipNote')}<br><button class="linkbtn" onclick="skipGate()"><b>${t('skipNow')} →</b></button></div>`:''}
    <button class="btn wide gbtn" ${LOGIN.busy?'disabled':''} onclick="doGoogle()"><svg width="22" height="22" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
      <span>${LOGIN.busy ? t('verifying') : t('googleBtn')}</span></button>`;
  const sent = LOGIN.step==='code', left = Math.max(0, Math.ceil((LOGIN.until - Date.now())/1000));
  return `<div class="fg">
      <div class="f full"><label>${t('mobile')}</label><div class="phonebox"><span>+91</span><input id="lp" type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="17" value="${esc(LOGIN.phone)}" placeholder="98765 43210" ${sent?'disabled':''} onkeydown="if(event.key==='Enter')doSendCode()"></div></div>
      ${sent?`<div class="f full"><label>${t('codeLabel')}</label><input id="lc" class="otpin" type="tel" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••" oninput="if(this.value.replace(/\\D/g,'').length===6)doVerify()" onkeydown="if(event.key==='Enter')doVerify()"></div>`:''}
    </div>
    ${LOGIN.msg?`<div class="hint ${LOGIN.err?'warn':''}" style="margin-top:8px">${esc(LOGIN.msg)}</div>`:''}
    ${LOGIN.down && document.body.classList.contains('gate')?`<div class="hint" style="margin-top:8px">${t('skipNote')}<br><button class="linkbtn" onclick="skipGate()"><b>${t('skipNow')} →</b></button></div>`:''}
    <div style="margin-top:14px">${sent
      ? `<button class="btn acc wide" ${LOGIN.busy?'disabled':''} onclick="doVerify()">${LOGIN.busy?t('verifying'):t('login')}</button>
         <div class="row" style="justify-content:space-between;margin-top:6px"><button class="linkbtn" onclick="LOGIN={...LOGIN,step:'phone',msg:'',err:0};paintLogin()">${t('changeNum')}</button>
         ${left?`<span class="muted" id="rsnd">${t('resendIn')} ${left}s</span>`:`<button class="linkbtn" onclick="doSendCode(true)">${t('resend')}</button>`}</div>`
      : `<button class="btn acc wide" ${LOGIN.busy?'disabled':''} onclick="doSendCode()">${LOGIN.busy?t('sending'):t('sendCode')}</button>`}</div>`;
}
function gatePage(g){
  const lang = `<div style="text-align:right"><button class="langbtn" onclick="toggleLang()">${S.settings.lang==='hi'?'English':'हिंदी'}</button></div>`;
  const head = `<div class="gatehead"><img src="icon.svg" alt=""><h1>${t('app')}</h1><div class="muted">${t('gateSub')}</div></div>`;
  if(g==='shop'){ const s = S.settings;
    return lang + head + `<div class="card"><h3>🏪 ${t('setupTitle')}</h3><div class="muted" style="margin-bottom:12px">${t('setupSub')}</div><div class="fg">
      <div class="f full"><label>${t('shopName')}</label><input id="gsn" value="${esc(s.shopName)}" placeholder="Shree Ram Building Material"></div>
      <div class="f full"><label>${t('ownerName')}</label><input id="gso" value="${esc(s.owner || (Cloud.user && Cloud.user.name) || '')}"></div>
      <div class="f full"><label>${t('phone')}</label><input id="gsp" type="tel" value="${esc(s.phone || (Cloud.user && Cloud.user.phone ? fmtPhone(Cloud.user).replace('+91 ','') : ''))}"></div>
      <div class="f full"><label>${t('address')}</label><input id="gsa" value="${esc(s.address)}"></div>
      <div class="f full"><label>${t('gstin')}</label><input id="gsg" value="${esc(s.gstin)}" maxlength="15" style="text-transform:uppercase" placeholder="10ABCDE1234F1Z5"></div>
      </div><div style="margin-top:14px"><button class="btn acc wide" onclick="finishSetup()">${t('startApp')} →</button></div></div>`;
  }
  return lang + head + `<div class="card" id="loginbox"><div class="muted" style="margin-bottom:12px">${t(PHONE_OTP?'gateNote':'gateNoteG')}</div>${loginForm()}</div>
    ${navigator.onLine?'':`<div class="hint warn">📴 ${t('needNet')}</div>`}`;
}
function paintLogin(){ const g = $('#loginbox'); if(g) g.innerHTML = `<div class="muted" style="margin-bottom:12px">${t(PHONE_OTP?'gateNote':'gateNoteG')}</div>${loginForm()}`; paintCloud(); }
let rsTimer = null;
function tickResend(){ clearInterval(rsTimer); rsTimer = setInterval(() => {
  if(LOGIN.step!=='code'){ clearInterval(rsTimer); return; }
  const el = $('#rsnd'), left = Math.ceil((LOGIN.until - Date.now())/1000);
  if(left <= 0){ clearInterval(rsTimer); const c = v('lc'); paintLogin(); const i = $('#lc'); if(i) i.value = c; }
  else if(el) el.textContent = `${t('resendIn')} ${left}s`;
}, 1000); }
async function doSendCode(again){
  const d = phone10(again ? LOGIN.phone : v('lp'));
  if(!/^[6-9]\d{9}$/.test(d)){ LOGIN = {...LOGIN, phone:v('lp'), msg:t('badPhone'), err:1}; paintLogin(); return $('#lp')?.focus(); }
  LOGIN = {...LOGIN, phone:d, busy:true, msg:'', err:0}; paintLogin();
  try{ await Cloud.sendCode('+91'+d); LOGIN = {...LOGIN, step:'code', busy:false, err:0, msg:`${t('codeSent')} +91 ${d.slice(0,5)} ${d.slice(5)}`, until:Date.now()+60000}; tickResend(); }
  catch(e){ LOGIN = {...LOGIN, busy:false, err:1, msg:authMsg(e), down:/operation-not-allowed|billing|app-not-authorized|invalid-api-key|internal-error/.test(e && e.code || '')}; }
  paintLogin(); setTimeout(()=>$('#lc')?.focus(), 50);
}
async function doGoogle(){
  if(LOGIN.busy) return; LOGIN = {...LOGIN, busy:true, msg:'', err:0}; paintLogin();
  try{ await Cloud.google(); LOGIN.busy = false; }
  catch(e){ const m = authMsg(e); LOGIN = {...LOGIN, busy:false, err:m?1:0, msg:m, down:!!m && !/needNet/.test(m)}; paintLogin(); }
}
async function doVerify(){
  const code = v('lc').replace(/\D/g,''); if(code.length < 6 || LOGIN.busy) return $('#lc')?.focus();
  LOGIN.busy = true; LOGIN.msg = ''; paintLogin(); const i = $('#lc'); if(i) i.value = code;
  try{
    await Cloud.verify('+91'+LOGIN.phone, code);
  }catch(e){ LOGIN.busy = false; LOGIN.err = 1; LOGIN.msg = authMsg(e); paintLogin(); const j = $('#lc'); if(j){ j.value=''; j.focus(); } }
}
function skipGate(){ localStorage.setItem('nk_gate_skip', '1'); LOGIN = {step:'phone', phone:'', busy:false, msg:'', err:0, until:0}; render(); }
function finishSetup(){
  const name = v('gsn').trim(); if(!name) return $('#gsn').focus();
  Object.assign(S.settings, {shopName:name, owner:v('gso').trim(), phone:v('gsp').trim(), address:v('gsa').trim(), gstin:v('gsg').trim().toUpperCase()});
  LOGIN.step = 'phone'; save(); location.hash = '#/home'; render();
}
async function doLogout(){
  const k = await askChoice(t('logout')+'?', t('logoutBody'), [['keep', t('logoutKeep'), 'acc'], ['wipe', t('logoutWipe'), 'ghost'], ['no', t('cancel'), 'ghost']]);
  if(k==='no') return; await Cloud.logout(k==='wipe'); LOGIN = {step:'phone', phone:'', busy:false, msg:'', err:0, until:0}; toast(t('saved')); render();
}
