/* Nirmaan Khata: login + cloud backup (Supabase).

   The phone stays the main copy: every entry saves on the device instantly and works with no
   internet. When the dealer is logged in and online, changes go up to the cloud and changes made
   on other devices come down.

   Setup: put the project URL and the anon / publishable key below (Supabase → Project Settings →
   API). That key is meant to be public; supabase/schema.sql turns on row-level security so each
   login can only read and write its own rows and photos. */
const CLOUD_URL = '';
const CLOUD_KEY = '';
const SB_LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/dist/umd/supabase.min.js';

/* ---------- the only code that talks to Supabase ---------- */
function sbApi(sb){ return {
  async session(){ const {data} = await sb.auth.getSession(); return data.session ? data.session.user : null; },
  async sendCode(email){ const {error} = await sb.auth.signInWithOtp({email, options:{shouldCreateUser:true}}); if(error) throw error; },
  async verify(email, token){ const {data, error} = await sb.auth.verifyOtp({email, token, type:'email'}); if(error) throw error; return data.user; },
  async signOut(){ await sb.auth.signOut(); },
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
  configured(){ return !!(CLOUD_URL && CLOUD_KEY) || !!window.CLOUD_MOCK; },
  freshMeta(uid){ return {uid:uid||'', lastPull:'', h:{}, up:{}}; },
  async saveMeta(){ await idb.set('kv', 'sync', this.meta); },

  init(){ return this.ready ||= (async () => {
    this.meta = (await idb.get('kv','sync').catch(()=>null)) || this.freshMeta();
    this.lastSync = this.meta.lastSync || 0;
    if(!this.configured()){ this.state = 'off'; return; }
    try{
      if(window.CLOUD_MOCK) this.api = window.CLOUD_MOCK;
      else {
        if(!window.supabase) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = SB_LIB; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
        this.api = sbApi(window.supabase.createClient(CLOUD_URL, CLOUD_KEY, {auth:{persistSession:true, autoRefreshToken:true, detectSessionInUrl:false}}));
      }
      this.user = await this.api.session();
      this.state = this.user ? 'idle' : 'out';
    }catch(e){ console.warn('cloud init', e); this.state = 'offline'; this.ready = null; }
    paintCloud();
    if(this.user) this.sync();
  })(); },

  schedule(){ if(!this.user) return; clearTimeout(this.timer); this.timer = setTimeout(() => this.sync(), 2500); },

  async sendCode(email){ await this.init(); if(!this.api) throw new Error(t('cloudOffline')); await this.api.sendCode(email); },
  async verify(email, code){
    await this.init(); const user = await this.api.verify(email, code); this.user = user; this.state = 'idle';
    await this.sync(true); paintCloud(); return user;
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
let LOGIN = {email:'', sent:false, busy:false, msg:''};
function account(){ Cloud.init(); return hdr('☁️ '+t('cloudTitle')) + `<div class="card" id="acctbox">${accountBody()}</div>`; }
function accountBody(){
  const hi = S.settings.lang==='hi';
  if(!Cloud.configured()) return `<h3>${t('cloudTitle')}</h3><div class="muted">${t('cloudNotSet')}</div>`;
  if(Cloud.user){
    const st = {idle:'✅ '+t('cloudOk'), syncing:'🔄 '+t('cloudSyncing'), error:'⚠️ '+t('cloudErr'), offline:'📴 '+t('cloudOffline')}[Cloud.state] || '';
    const when = Cloud.lastSync ? new Date(Cloud.lastSync).toLocaleString('en-IN',{day:'2-digit',month:'short',hour:'numeric',minute:'2-digit'}) : '—';
    return `<h3>${t('loggedInAs')}</h3><div class="big" style="font-size:18px;margin-bottom:6px"><b>${esc(Cloud.user.email||'')}</b></div>
      <div style="margin-bottom:4px">${st}</div><div class="muted" style="margin-bottom:4px">${t('lastSync')}: ${when}</div>
      ${Cloud.state==='error'?`<div class="hint warn">${esc(Cloud.err)}</div>`:''}
      <div class="hint" style="margin:10px 0">${t('cloudHow')}</div>
      <div class="row"><button class="btn acc" onclick="Cloud.sync()">🔄 ${t('syncNow')}</button><button class="btn ghost" onclick="doLogout()">${t('logout')}</button></div>`;
  }
  return `<h3>${t('loginTitle')}</h3><div class="muted" style="margin-bottom:12px">${t('loginWhy')}</div>
    <div class="fg">
      <div class="f full"><label>${t('email')}</label><input id="le" type="email" inputmode="email" autocomplete="email" value="${esc(LOGIN.email)}" placeholder="dukan@gmail.com" ${LOGIN.sent?'disabled':''}></div>
      ${LOGIN.sent?`<div class="f full"><label>${t('codeLabel')}</label><input id="lc" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="123456"></div>`:''}
    </div>
    ${LOGIN.msg?`<div class="hint ${LOGIN.err?'warn':''}" style="margin-top:8px">${esc(LOGIN.msg)}</div>`:''}
    <div class="row end" style="margin-top:12px">
      ${LOGIN.sent?`<button class="btn ghost" onclick="LOGIN={email:LOGIN.email,sent:false,msg:''};paintCloud()">${t('changeEmail')}</button><button class="btn acc" ${LOGIN.busy?'disabled':''} onclick="doVerify()">${t('login')}</button>`
                  :`<button class="btn acc" ${LOGIN.busy?'disabled':''} onclick="doSendCode()">${t('sendCode')}</button>`}
    </div>`;
}
async function doSendCode(){
  const email = v('le').trim().toLowerCase(); if(!/^\S+@\S+\.\S+$/.test(email)) return $('#le').focus();
  LOGIN = {email, sent:false, busy:true, msg:''}; paintCloud();
  try{ await Cloud.sendCode(email); LOGIN = {email, sent:true, busy:false, msg:t('codeSent')}; }
  catch(e){ LOGIN = {email, sent:false, busy:false, err:1, msg:e.message||String(e)}; }
  paintCloud(); setTimeout(()=>$('#lc')?.focus(), 50);
}
async function doVerify(){
  const code = v('lc').replace(/\D/g,''); if(code.length < 6) return $('#lc').focus();
  LOGIN.busy = true; LOGIN.msg = ''; paintCloud();
  try{ await Cloud.verify(LOGIN.email, code); LOGIN = {email:'', sent:false, busy:false, msg:''}; toast(t('loginDone')); render(); }
  catch(e){ LOGIN.busy = false; LOGIN.err = 1; LOGIN.msg = e.message||String(e); paintCloud(); }
}
async function doLogout(){
  const k = await askChoice(t('logout')+'?', t('logoutBody'), [['keep', t('logoutKeep'), 'acc'], ['wipe', t('logoutWipe'), 'ghost'], ['no', t('cancel'), 'ghost']]);
  if(k==='no') return; await Cloud.logout(k==='wipe'); toast(t('saved')); render();
}
