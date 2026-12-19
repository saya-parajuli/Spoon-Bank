/* Spoon Bank app logic.
   Sections: helpers, state & storage, cloud sync (only inside Claude), forecasting,
   planning, graphics, views, actions, voice, sample data, settings, boot.
   Forecast numbers live in js/config.js; daily spending rules live in js/spending.js. */
(function(){
'use strict';

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
function h(tag, attrs, ...kids){
  const el = document.createElement(tag);
  if (attrs) for (const k in attrs){
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v; // static markup only
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()){ if (c == null || c === false) continue; el.append(c.nodeType ? c : document.createTextNode(String(c))); }
  return el;
}
const LV = ['low','medium','high'];
const LVL_NAME = {low:'Low',medium:'Medium',high:'High'};
const Spending = window.Spending;
const GentleSuggestions = window.GentleSuggestions;
const clamp = (x,a,b) => Math.max(a, Math.min(b, x));
const mean = a => a.length ? a.reduce((s,x)=>s+x,0)/a.length : 0;
const sd = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s,x)=>s+(x-m)*(x-m),0)/(a.length-1)); };
const r100 = x => Math.round(x/100)*100;
const npr = n => 'NPR ' + Math.round(n).toLocaleString('en-IN');
const pad = n => String(n).padStart(2,'0');
const keyOf = d => d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const parseKey = k => { const [y,m,d] = k.split('-').map(Number); return new Date(y, m-1, d); };
const todayKey = () => keyOf(new Date());
let observedDay = todayKey();
const addDays = (k, n) => { const d = parseKey(k); d.setDate(d.getDate()+n); return keyOf(d); };
const dayDiff = (a, b) => Math.round((parseKey(b) - parseKey(a)) / 86400000);
const WD = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const WD_LONG = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const wdOf = k => parseKey(k).getDay();
const levelOfSpoons = s => s >= CONFIG.highAt ? 'high' : s >= CONFIG.mediumAt ? 'medium' : 'low';
function spoonsOf(c){
  const e = c.energy, p = c.pain, f = c.focus; // 1..3
  const W = CONFIG.spoonWeights;
  const score = W.energy*e + W.pain*(4-p) + W.focus*f; // 1..3 when weights add up to 1
  return clamp(Math.round(1 + (score-1)*4.5), 1, 10);
}
function toast(msg){ const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(()=>t.classList.remove('show'), 2600); }

/* ---------- state ---------- */
const LKEY = 'spoonbank:v1';
const defaultSettings = () => ({name:'', dailyEarn:CONFIG.defaults.dailyEarn, billsGoal:CONFIG.defaults.billsGoal, dailyEarnLow:0, medication:0, therapy:0, transport:0, buffer:0, dailyBudget:0, paidLeaveDays:0, leaveUsed:0, leaveMonth:'', leaveDates:[], overtimeRate:0, overtimeTotal:0, overtimeMonth:'', overtimeDay:'', overtimeDayHours:0, overtimeOff:false, spent:{}, items:{}, overrides:{}, showGentleSuggestions:GentleSuggestions.DEFAULT_ENABLED, gentleSuggestionsDismissed:'', trackSleep:true, trackMeds:false, sample:false, updatedAt:0});
let state = { checkins:{}, daylogs:{}, settings: defaultSettings() };
const undoStack = [];
let undoBusy = false;
function stateSnapshot(){ return JSON.parse(JSON.stringify(state)); }
function rememberUndo(snapshot, label){
  if (DEMO) return;
  undoStack.push({ snapshot, label });
  if (undoStack.length > 10) undoStack.shift();
}
function cleanCheckin(o){
  if (!o || typeof o !== 'object') return null;
  const n = v => clamp(Math.round(Number(v)||2),1,3);
  const c = { date:String(o.date||''), energy:n(o.energy), pain:n(o.pain), focus:n(o.focus), source: o.source === 'voice' ? 'voice' : 'tap', at:Number(o.at)||0 };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.date)) return null;
  return c;
}
function cleanDayLog(o){
  if (!o || typeof o !== 'object' || !/^\d{4}-\d{2}-\d{2}$/.test(String(o.date||'')) || o.date > todayKey()) return null;
  const rawHours = o.sleep_hours == null || typeof o.sleep_hours === 'boolean' ? null : Number(o.sleep_hours);
  const sleepHours = rawHours != null && Number.isFinite(rawHours) && rawHours >= 0 && rawHours <= 14
    ? Math.round(rawHours * 100) / 100 : null;
  const rawQuality = o.sleep_quality == null || typeof o.sleep_quality === 'boolean' ? null : Number(o.sleep_quality);
  const sleepQuality = Number.isInteger(rawQuality) && rawQuality >= 1 && rawQuality <= 3 ? rawQuality : null;
  const meds = ['all','some','none','na'].includes(o.meds) ? o.meds : null;
  if (sleepHours == null && sleepQuality == null && meds == null) return null;
  return { date:o.date, sleep_hours:sleepHours, sleep_quality:sleepQuality, meds };
}
function cleanDayLogs(raw){
  const logs = {};
  if (Array.isArray(raw)) raw.forEach(o => { const log = cleanDayLog(o); if (log) logs[log.date] = log; });
  else if (raw && typeof raw === 'object') for (const key in raw){
    const log = cleanDayLog({ date:key, ...raw[key] });
    if (log) logs[log.date] = log;
  }
  return logs;
}
function hasSleepEntry(log){ return !!log && (log.sleep_hours != null || log.sleep_quality != null); }
// Paid leave and overtime: counts and amounts, plus the 'YYYY-MM' month the used counts belong to.
function cleanPay(o){
  const num = v => { const x = Number(v); return Number.isFinite(x) && x >= 0 ? x : 0; };
  const month = v => /^\d{4}-\d{2}$/.test(String(v || '')) ? String(v) : '';
  return { paidLeaveDays: Math.min(31, Math.floor(num(o && o.paidLeaveDays))), leaveUsed: Math.min(31, Math.floor(num(o && o.leaveUsed))), leaveMonth: month(o && o.leaveMonth),
    leaveDates: (Array.isArray(o && o.leaveDates) ? o.leaveDates : []).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(String(d)) && String(d).slice(0, 7) === month(o.leaveMonth)).slice(0, 31),
    overtimeRate: num(o && o.overtimeRate), overtimeTotal: num(o && o.overtimeTotal), overtimeMonth: month(o && o.overtimeMonth),
    overtimeDay: /^\d{4}-\d{2}-\d{2}$/.test(String(o && o.overtimeDay || '')) ? String(o.overtimeDay) : '', overtimeDayHours: Math.min(24, num(o && o.overtimeDayHours)), overtimeOff: !!(o && o.overtimeOff) };
}
function cleanSettings(o){
  const d = defaultSettings();
  if (!o || typeof o !== 'object') return d;
  const num = (v, def) => { const x = Number(v); return Number.isFinite(x) && x >= 0 ? x : def; };
  const ov = {};
  if (o.overrides && typeof o.overrides === 'object') for (const k in o.overrides){ if (/^\d{4}-\d{2}-\d{2}$/.test(k) && ['work','light','rest'].includes(o.overrides[k])) ov[k] = o.overrides[k]; }
  const dismissed = typeof o.gentleSuggestionsDismissed === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.gentleSuggestionsDismissed)
    ? o.gentleSuggestionsDismissed : '';
  return { name: String(o.name||'').slice(0,40), email: String(o.email||'').slice(0,254), dailyEarn: num(o.dailyEarn, d.dailyEarn), billsGoal: num(o.billsGoal, d.billsGoal), dailyEarnLow: num(o.dailyEarnLow, 0), medication: num(o.medication, 0), therapy: num(o.therapy, 0), transport: num(o.transport, 0), buffer: num(o.buffer, 0), dailyBudget: num(o.dailyBudget, 0), ...cleanPay(o), spent: cleanSpent(o.spent), items: cleanItems(o.items), overrides: ov, showGentleSuggestions: o.showGentleSuggestions === true, gentleSuggestionsDismissed: dismissed, trackSleep: typeof o.trackSleep === 'boolean' ? o.trackSleep : d.trackSleep, trackMeds: false, sample: !!o.sample, feedbackGiven: Number(o.feedbackGiven)||0, updatedAt: Number(o.updatedAt)||0 };
}
function loadLocal(){
  try{
    const raw = localStorage.getItem(LKEY);
    if (!raw) return;
    const o = JSON.parse(raw);
    const cs = {};
    if (o && o.checkins) for (const k in o.checkins){ const c = cleanCheckin(o.checkins[k]); if (c) cs[c.date] = c; }
    state = { checkins: cs, daylogs: cleanDayLogs(o && o.daylogs), settings: cleanSettings(o && o.settings) };
  }catch(e){ /* start fresh */ }
}
function saveLocal(){ if (DEMO) return; try{ localStorage.setItem(LKEY, JSON.stringify(state)); }catch(e){} }
function pruneOverrides(){
  const t = todayKey(); const ov = state.settings.overrides;
  for (const k in ov) if (k < t) delete ov[k];
}

/* ---------- cloud sync (private to this person) ---------- */
let cloud = null;
function setSync(s){
  const el = $('#sync');
  el.textContent = s === 'server' ? 'Saved to your account' : s === 'synced' ? 'Synced to your account' : s === 'syncing' ? 'Syncing…' : s === 'error' ? 'Saved on this device (sync paused)' : 'Saved on this device';
}
const withTimeout = (p, ms) => Promise.race([p, new Promise((_,rej)=>setTimeout(()=>rej(new Error('timeout')), ms))]);
async function connectCloud(){
  try{
    if (!window.claude || !claude.use) return;
    const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
    if (!db || !user) return;
    const id = await user.id();
    if (!id) return;
    const col = db.collection('data/users/'+id+'/lists/checkins');
    const daylogCol = db.collection('data/users/'+id+'/lists/daylogs');
    const sdoc = db.collection('data/users/'+id).doc('settings');
    setSync('syncing');
    const [cs, ds, ss] = await withTimeout(Promise.all([col.get(), daylogCol.get(), sdoc.get()]), 10000);
    const authoritative = !cs.metadata.fromCache && !ds.metadata.fromCache;
    const remoteDates = new Set();
    for (const d of cs.docs){
      const c = cleanCheckin(d.data()); if (!c) continue;
      remoteDates.add(c.date);
      const local = state.checkins[c.date];
      if (!local || c.at > local.at) state.checkins[c.date] = c;
    }
    const remoteDaylogDates = new Set();
    for (const d of ds.docs){
      const log = cleanDayLog({ ...d.data(), date:d.id });
      if (!log) continue;
      remoteDaylogDates.add(log.date);
      state.daylogs[log.date] = log;
    }
    let localSettingsNewer = state.settings.updatedAt > 0;
    if (ss.exists){
      const rs = cleanSettings(ss.data());
      if (rs.updatedAt >= state.settings.updatedAt){ state.settings = rs; localSettingsNewer = false; }
    }
    cloud = { col, daylogCol, sdoc };
    pruneOverrides(); saveLocal(); render();
    if (authoritative){
      for (const k of Object.keys(state.checkins)){
        if (!remoteDates.has(k)) await col.doc(k).set({...state.checkins[k]});
      }
      for (const k of Object.keys(state.daylogs)){
        if (!remoteDaylogDates.has(k)) await daylogCol.doc(k).set({...state.daylogs[k]});
      }
      if (localSettingsNewer && !ss.metadata.fromCache) await sdoc.set({...state.settings, overrides:{...state.settings.overrides}});
    }
    setSync('synced');
  }catch(e){ setSync(cloud ? 'error' : 'device'); }
}
function cloudSetCheckin(c){
  if (!cloud || DEMO) return;
  setSync('syncing');
  cloud.col.doc(c.date).set({...c}).then(()=>setSync('synced'), ()=>setSync('error'));
}
function cloudSetDayLog(day, log){
  if (!cloud || DEMO) return Promise.resolve();
  setSync('syncing');
  const task = log ? cloud.daylogCol.doc(day).set({...log}) : cloud.daylogCol.doc(day).delete();
  return task.then(()=>setSync('synced'), ()=>setSync('error'));
}
let settingsTimer = null;
function saveSettings(){
  state.settings.updatedAt = Date.now();
  if (DEMO) return false; // demo changes stay on screen only
  if (API.on && API.user) return apiPutSettings();
  saveLocal();
  if (!cloud) return true;
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(()=>{
    setSync('syncing');
    cloud.sdoc.set({...state.settings, overrides:{...state.settings.overrides}}).then(()=>setSync('synced'), ()=>setSync('error'));
  }, 600);
  return true;
}
async function saveUndoableSettings(snapshot, label){
  if (DEMO) return true;
  if (!await saveSettings()){
    state = snapshot;
    render();
    return false;
  }
  rememberUndo(snapshot, label);
  return true;
}
async function cloudReplaceAll(){
  if (!cloud) return true;
  setSync('syncing');
  try{
    const snap = await cloud.col.get();
    for (const d of snap.docs){ if (!state.checkins[d.id]) await cloud.col.doc(d.id).delete(); }
    for (const k of Object.keys(state.checkins)) await cloud.col.doc(k).set({...state.checkins[k]});
    const daylogSnap = await cloud.daylogCol.get();
    for (const d of daylogSnap.docs){ if (!state.daylogs[d.id]) await cloud.daylogCol.doc(d.id).delete(); }
    for (const k of Object.keys(state.daylogs)) await cloud.daylogCol.doc(k).set({...state.daylogs[k]});
    await cloud.sdoc.set({...state.settings, overrides:{...state.settings.overrides}});
    setSync('synced');
    return true;
  }catch(e){ setSync('error'); return false; }
}

/* ---------- server API (when the Django backend serves this page) ---------- */
const API = { on:false, user:null };
let derived = { forecast:null, plan:null, info:null };
function cookie(name){ const m = document.cookie.match('(?:^|; )' + name + '=([^;]*)'); return m ? decodeURIComponent(m[1]) : ''; }
async function api(path, opts = {}){
  const res = await fetch((CONFIG.apiBase || '') + path, {
    method: opts.method || 'GET', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-CSRFToken': cookie('csrftoken') },
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  let data = null;
  try { data = await res.json(); } catch(e){}
  if (!res.ok){
    const err = new Error((data && (data.error || data.detail)) || ('Something went wrong (' + res.status + ').'));
    err.status = res.status; throw err;
  }
  return data;
}
const tq = () => 'today=' + todayKey();
function applyServerConfig(cfg){ if (cfg && typeof cfg === 'object') Object.assign(CONFIG, cfg); }
function fromServerCheckins(list){ const cs = {}; (list || []).forEach(o => { const c = cleanCheckin(o); if (c) cs[c.date] = c; }); return cs; }
function fromServerDayLogs(list){ return cleanDayLogs(list); }
async function loadAccountData(){
  const [st, cs, ds] = await Promise.all([api('/api/settings/?' + tq()), api('/api/checkins/'), api('/api/daylogs/')]);
  state = { checkins: fromServerCheckins(cs.checkins), daylogs: fromServerDayLogs(ds.daylogs), settings: cleanSettings(st) };
  dayLogDraft = null; dayLogDraftDate = '';
  MONEY.box = st.moneyBox || ''; MONEY.legacy = st.legacyMoney || null;
  MONEY.salt = st.moneySalt || (API.user && API.user.moneySalt) || '';
  if (!MONEY.key && API.user) MONEY.key = await keyGet(API.user.username);
  await unlockMoney();
  if (rollExpenseData(todayKey())) await saveSettings();
  observedDay = todayKey();
  if (MONEY.err){ toast(MONEY.err); MONEY.err = ''; }
}
async function apiPutSettings(){
  if (!MONEY.key){ MONEY.locked = true; render(); return false; }
  const { dailyEarn, billsGoal, dailyEarnLow, medication, therapy, transport, buffer, dailyBudget, paidLeaveDays, leaveUsed, leaveMonth, leaveDates, overtimeRate, overtimeTotal, overtimeMonth, overtimeDay, overtimeDayHours, overtimeOff, spent, items, ...rest } = state.settings;
  try{
    const body = { ...rest, moneyBox: await sealMoney(MONEY.key, { dailyEarn, billsGoal, dailyEarnLow, medication, therapy, transport, buffer, dailyBudget, paidLeaveDays, leaveUsed, leaveMonth, leaveDates, overtimeRate, overtimeTotal, overtimeMonth, overtimeDay, overtimeDayHours, overtimeOff, spent, items }) };
    const s = await api('/api/settings/?' + tq(), { method:'PUT', body });
    state.settings = { ...cleanSettings(s), dailyEarn, billsGoal, dailyEarnLow, medication, therapy, transport, buffer, dailyBudget, paidLeaveDays, leaveUsed, leaveMonth, leaveDates, overtimeRate, overtimeTotal, overtimeMonth, overtimeDay, overtimeDayHours, overtimeOff, spent, items };
    MONEY.box = s.moneyBox || ''; setSync('server'); return true;
  }catch(e){ toast(e.message); setSync('error'); return false; }
}
// Recompute the forecast and plan: from the server's ML model when signed in, on this device otherwise.
async function refresh(){
  if (DEMO && API.on){ await refreshDemo(); render(); return; }
  if (API.on && API.user && !DEMO){
    try{
      const [f, p] = await Promise.all([api('/api/forecast/?days=3&trackMeds=false&' + tq()), api('/api/plan/?trackMeds=false&' + tq())]);
      derived = { forecast: f.days, plan: applyMoney(p.plan, state.settings),
        info: { n: f.n, crashCount: f.crashCount || 0, method: f.method, metrics: f.metrics, planMethod: p.plan && p.plan.method } };
      setSync('server');
    }catch(e){
      if (e.status === 401 || e.status === 403){ API.user = null; } else { setSync('error'); toast(e.message); }
    }
  } else if (!API.on || DEMO){
    const M = model();
    derived = { forecast: predict(3), plan: plan(), info: M ? { n: M.n, crashCount: M.crashCount, method: 'local' } : null };
  }
  render();
}
function updateWho(){
  const who = $('#who'), out = $('#signOut');
  $('#openFeedback').hidden = !(API.on && API.user);
  if (API.on && API.user){ who.textContent = 'Signed in as ' + (API.user.name || API.user.username); who.hidden = false; out.hidden = false; }
  else { who.hidden = true; out.hidden = true; }
}
let resetParams = null; // {uid, token} when the page was opened from a password reset email
function renderAuth(){
  const mode = resetParams ? 'reset' : (renderAuth._mode || 'signin');
  const switchTo = m => { renderAuth._mode = m; renderAuth._err = ''; renderAuth._msg = ''; render(); };
  const field = (id, label, attrs, hint) => h('div',{class:'field'}, h('label',{for:id}, label), h('input',{id, ...attrs}), hint ? h('small',null,hint) : null);
  const TEXT = {
    signin: ['Sign in', 'Your check-ins, patterns and plan are saved to your account.', 'Sign in'],
    signup: ['Create your account', 'Pick a username, add your email, and choose a password of at least 8 characters.', 'Create account'],
    forgot: ['Forgot your password?', 'Enter your username or email, and we’ll email you a link to choose a new password.', 'Send reset link'],
    reset:  ['Choose a new password', 'At least 8 characters. You’ll be signed in straight after.', 'Save new password']
  }[mode];
  const fields = {
    signin: [field('aUser','Username or email',{autocomplete:'username', required:true, maxlength:'254'}),
             field('aPass','Password',{type:'password', autocomplete:'current-password', required:true})],
    signup: [field('aName','Your first name (optional)',{autocomplete:'given-name', maxlength:'40'}),
             field('aUser','Username',{autocomplete:'username', required:true, maxlength:'30'}),
             field('aEmail','Email',{type:'email', autocomplete:'email', required:true, maxlength:'254'}, 'Only used to send you a link if you forget your password.'),
             field('aPass','Password',{type:'password', autocomplete:'new-password', required:true})],
    forgot: [field('aId','Username or email',{autocomplete:'username', required:true, maxlength:'254'})],
    reset:  [field('aPass','New password',{type:'password', autocomplete:'new-password', required:true}),
             field('aPass2','New password again',{type:'password', autocomplete:'new-password', required:true})]
  }[mode];
  const links = {
    signin: [h('button',{class:'linkbtn', type:'button', onclick:() => switchTo('forgot')}, 'Forgot password?'),
             h('button',{class:'linkbtn', type:'button', onclick:() => switchTo('signup')}, 'New here? Create an account'),
             h('button',{class:'linkbtn', type:'button', onclick: () => enterDemo()}, 'Just looking? Try Maya’s demo')],
    signup: [h('button',{class:'linkbtn', type:'button', onclick:() => switchTo('signin')}, 'Have an account? Sign in')],
    forgot: [h('button',{class:'linkbtn', type:'button', onclick:() => switchTo('signin')}, 'Back to sign in')],
    reset:  [h('button',{class:'linkbtn', type:'button', onclick:() => { resetParams = null; history.replaceState(null, '', location.pathname); switchTo('signin'); }}, 'Cancel')]
  }[mode];
  const msg = renderAuth._msg ? h('p',{class:'banner', role:'status', style:'margin:0 0 12px'}, renderAuth._msg) : null;
  const err = h('p',{class:'parsenote', role:'alert', style:'color:var(--danger)'}, renderAuth._err || '');
  const submit = h('button',{class:'btn primary', type:'submit'}, TEXT[2]);
  const val = id => { const el = document.getElementById(id); return el ? el.value : ''; };
  const form = h('form',{class:'card', style:'max-width:440px;margin:0 auto', onsubmit: async (e) => {
    e.preventDefault();
    submit.disabled = true; submit.textContent = 'Please wait…'; err.textContent = '';
    try{
      await api('/api/auth/csrf/');
      if (mode === 'forgot'){
        const r = await api('/api/auth/password-reset/', { method:'POST', body:{ identifier: val('aId').trim() } });
        renderAuth._mode = 'signin'; renderAuth._err = ''; renderAuth._msg = r.message; render(); return;
      }
      let me;
      if (mode === 'reset'){
        if (val('aPass') !== val('aPass2')) throw new Error('The two passwords don’t match.');
        me = await api('/api/auth/password-reset/confirm/', { method:'POST', body:{ uid: resetParams.uid, token: resetParams.token, password: val('aPass') } });
        resetParams = null; history.replaceState(null, '', location.pathname + '#checkin');
      } else {
        const body = { username: val('aUser').trim(), password: val('aPass') };
        if (mode === 'signup'){ body.name = val('aName').trim(); body.email = val('aEmail').trim(); }
        me = await api(mode === 'signin' ? '/api/auth/login/' : '/api/auth/register/', { method:'POST', body });
      }
      undoStack.length = 0;
      API.user = me.user; applyServerConfig(me.config);
      await rememberKey(val('aPass'), me.user); // the key that encrypts this person's money details
      renderAuth._err = ''; renderAuth._msg = ''; renderAuth._mode = 'signin';
      await loadAccountData(); syncDraftFromToday();
      if (mode === 'signup'){ await refresh(); startTour(); return; }
      toast(mode === 'reset' ? 'Password changed. You’re signed in.' : 'Welcome back');
      await refresh();
    }catch(ex){
      err.textContent = ex.message; submit.disabled = false; submit.textContent = TEXT[2];
    }
  }},
    h('h2',{style:'margin:0 0 4px'}, TEXT[0]),
    h('p',{style:'margin:0 0 16px;color:var(--ink-soft)'}, TEXT[1]),
    msg, ...fields, err,
    h('div',{class:'row', style:'margin-top:8px;gap:14px'}, submit, ...links));
  return [h('div',{class:'headrow'}, h('div',null, h('h1',null,'Welcome to Spoon Bank'), h('p',{class:'lede'}, 'Plan your work and money around your energy, one ten-second check-in a day.'))), form];
}
async function signOut(){
  closeSettings(); DEMO = null;
  undoStack.length = 0;
  if (API.user) await keyDel(API.user.username);
  Object.assign(MONEY, { key:null, locked:false, box:'', legacy:null, salt:'', err:'' });
  try{ await api('/api/auth/logout/', { method:'POST' }); }catch(e){}
  API.user = null; state = { checkins:{}, daylogs:{}, settings: defaultSettings() }; dayLogDraft = null; dayLogDraftDate = ''; derived = { forecast:null, plan:null, info:null };
  renderCheckin._text = ''; renderCheckin._note = ''; renderAuth._mode = 'signin'; renderAuth._err = '';
  render();
}

/* ---------- private money details ----------
   Daily earnings, the bills goal and the buffer are encrypted in this browser (AES-GCM) with a key
   made from the user's password (PBKDF2, 310,000 rounds). The server only stores the encrypted text,
   so nobody else can read the numbers: not the admin, not the database console. The key is kept in
   this browser (IndexedDB) and can't be exported; signing out deletes it. */
const MONEY = { key:null, locked:false, box:'', legacy:null, salt:'', err:'' };
const te = new TextEncoder(), td = new TextDecoder();
const toB64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function deriveMoneyKey(password, salt){
  const base = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name:'PBKDF2', salt: te.encode('spoonbank-money:' + salt), iterations: 310000, hash:'SHA-256' },
    base, { name:'AES-GCM', length:256 }, false, ['encrypt','decrypt']);
}
async function sealMoney(key, obj){
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name:'AES-GCM', iv }, key, te.encode(JSON.stringify(obj)));
  return 'v1.' + toB64(iv) + '.' + toB64(ct);
}
async function openMoneyBox(key, box){
  const [v, iv, ct] = String(box).split('.');
  if (v !== 'v1' || !iv || !ct) throw new Error('Unknown format');
  return JSON.parse(td.decode(await crypto.subtle.decrypt({ name:'AES-GCM', iv: fromB64(iv) }, key, fromB64(ct))));
}
function keyStore(mode, fn){
  return new Promise((resolve) => {
    let req;
    try { req = indexedDB.open('spoonbank', 1); } catch(e){ return resolve(null); }
    req.onupgradeneeded = () => req.result.createObjectStore('keys');
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      try {
        const tx = req.result.transaction('keys', mode), out = fn(tx.objectStore('keys'));
        tx.oncomplete = () => resolve(out && 'result' in out ? out.result : null);
        tx.onerror = () => resolve(null);
      } catch(e){ resolve(null); }
    };
  });
}
const keyGet = name => keyStore('readonly', s => s.get(name));
const keySet = (name, key) => keyStore('readwrite', s => s.put(key, name));
const keyDel = name => keyStore('readwrite', s => s.delete(name));
function setMoney(m){
  const d = defaultSettings(), num = (v, def) => { const x = Number(v); return Number.isFinite(x) && x >= 0 ? x : def; };
  state.settings.dailyEarn = num(m && m.dailyEarn, d.dailyEarn);
  state.settings.billsGoal = num(m && m.billsGoal, d.billsGoal);
  state.settings.dailyEarnLow = num(m && m.dailyEarnLow, 0);
  state.settings.medication = num(m && m.medication, 0);
  state.settings.therapy = num(m && m.therapy, 0);
  state.settings.transport = num(m && m.transport, 0);
  state.settings.buffer = num(m && m.buffer, 0);
  state.settings.dailyBudget = num(m && m.dailyBudget, 0);
  Object.assign(state.settings, cleanPay(m));
  state.settings.spent = cleanSpent(m && m.spent);
  state.settings.items = cleanItems(m && m.items);
}
// Open the money details with this browser's key. Returns false if the password is needed first.
async function unlockMoney(){
  if (!MONEY.key){ MONEY.locked = true; return false; }
  MONEY.locked = false;
  if (MONEY.box){
    try { setMoney(await openMoneyBox(MONEY.key, MONEY.box)); }
    catch(e){
      MONEY.box = ''; setMoney(null);
      MONEY.err = 'Your money details were saved with an older password, so they can’t be opened. Please enter them again in Money.';
    }
  } else if (MONEY.legacy){
    // saved before encryption existed: encrypt them now, and the server deletes its readable copy
    setMoney(MONEY.legacy); MONEY.legacy = null;
    await apiPutSettings();
  } else setMoney(null);
  return true;
}
async function rememberKey(password, user){
  MONEY.salt = user.moneySalt || MONEY.salt;
  MONEY.key = await deriveMoneyKey(password, MONEY.salt);
  await keySet(user.username, MONEY.key);
}
function renderUnlock(){
  const err = h('p',{class:'parsenote', role:'alert', style:'color:var(--danger)'}, '');
  const pass = h('input',{id:'uPass', type:'password', autocomplete:'current-password', required:true});
  const submit = h('button',{class:'btn primary', type:'submit'}, 'Unlock');
  const form = h('form',{class:'card', style:'max-width:460px;margin:0 auto', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; submit.disabled = true; submit.textContent = 'Unlocking…';
    try {
      await api('/api/auth/check-password/', { method:'POST', body:{ password: pass.value } });
      await rememberKey(pass.value, API.user);
      await unlockMoney(); syncDraftFromToday();
      toast(MONEY.err || 'Unlocked'); MONEY.err = '';
      await refresh();
    } catch(ex){ err.textContent = ex.message; submit.disabled = false; submit.textContent = 'Unlock'; pass.focus(); }
  }},
    h('h2',{style:'margin:0 0 6px'}, '🔒 Unlock your money details'),
    h('p',{style:'margin:0 0 14px;color:var(--ink-soft)'}, 'Your earnings and savings are encrypted with your password, so the database and admin pages hold only scrambled text. Enter your password once to open them on this device.'),
    h('div',{class:'field'}, h('label',{for:'uPass'}, 'Password'), pass),
    err,
    h('div',{class:'row', style:'gap:14px'}, submit, h('button',{class:'linkbtn', type:'button', onclick: () => signOut()}, 'Sign out')),
    h('p',{style:'margin:16px 0 0;font-size:.9rem;color:var(--muted)'}, 'Forgot your password? Sign out and choose “Forgot password?”. After a reset you’ll enter your earnings and savings again. Your check-ins are kept.'));
  return [h('div',{class:'headrow'}, h('div',null, h('h1',null, 'Welcome back' + (API.user && API.user.name ? ', ' + API.user.name : '')))), form];
}
// The week plan from the server says which days are work or rest; the money part is worked out
// here, because only this browser can read the person's money details.
function applyMoney(P, st){
  if (!P) return P;
  const earn = Runway.restDayCost(st), days = P.days.map(d => ({ ...d }));
  const r100 = x => Math.round(x / 100) * 100;
  // Rest days paid leave pays for cost nothing; spare leave days also cover unplanned hard days.
  const spareLeave = Runway.applyLeave(st, days);
  const hardRest = days.filter(x => x.type === 'rest' && !x.paidLeave).length;
  const hardOther = days.reduce((s, x) => s + (x.type === 'rest' ? 0 : (x.pLow || 0) * (x.type === 'light' ? 0.6 : 1)), 0);
  const hard = hardRest + Math.max(0, hardOther - spareLeave);
  const needed = r100(hard * earn), gap = Math.max(0, needed - st.buffer);
  const share = x => (CONFIG.saveShare || {})[x.type] || 0;
  const wsum = days.reduce((s, x) => s + share(x), 0);
  let capped = false;
  for (const x of days){
    let save = wsum ? r100(gap * share(x) / wsum) : 0;
    const cap = r100(earn * ((CONFIG.maxSaveShare || {})[x.type] || 0));
    if (save > cap){ save = cap; capped = true; }
    x.save = save;
  }
  let bal = st.buffer;
  for (const x of days){
    if (x.type === 'rest' && x.paidLeave){ x.covered = true; x.short = 0; }
    else if (x.type === 'rest'){ x.covered = bal >= earn; x.short = Math.max(0, earn - bal); bal = Math.max(0, bal - earn); }
    else bal += x.save;
  }
  const opt = addMoneyOptions(days, st);
  return { ...P, days, needed, gap, capped, planned: days.reduce((s, x) => s + x.save, 0), shortDays: opt.shortDays, shortTotal: opt.shortTotal };
}

// A planned rest day the buffer cannot cover gets an option, never a forced change.
function addMoneyOptions(days, st){
  let shortDays = 0, shortTotal = 0;
  for (const x of days){
    x.option = null;
    if (x.paidLeave) x.why = (x.why || []).concat('Paid leave pays for this rest day, so your wages are not cut.');
    if (x.type === 'rest' && x.short > 0){
      shortDays++; shortTotal += x.short;
      x.option = { type: 'light', amount: x.short };
      x.why = (x.why || []).concat('Your buffer is ' + npr(x.short) + ' short for this rest day. You can keep the rest, or switch to light work to earn some of it.');
    }
  }
  return { shortDays, shortTotal };
}

/* ---------- daily spending plan ----------
   Daily totals carry over across 3 days, while item details are kept only for today and yesterday.
   The spending history and itemised entries live inside the encrypted money box for account sync. */
function trimSpent(m){ return Spending.trimLog(m, todayKey(), addDays); }
function cleanSpent(o){ return Spending.cleanLog(o, todayKey(), addDays); }
function cleanItems(o){ return Spending.cleanItems(o, todayKey(), addDays); }
const dailyAllowance = st => Spending.allowance(st);
function spendingPlan(st, today){ return Spending.plan(st, today, addDays); }
function rollExpenseData(day){
  const result = Spending.rollover(state.settings.spent, state.settings.items, day, addDays);
  const changed = JSON.stringify(result.spent) !== JSON.stringify(state.settings.spent)
    || JSON.stringify(result.items) !== JSON.stringify(state.settings.items);
  state.settings.spent = result.spent;
  state.settings.items = result.items;
  return changed;
}
function liveBudget(st, day, now = new Date()){
  const plan = spendingPlan(st, day);
  if (!plan) return null;
  const spent = Spending.total(st.spent, st.items, day);
  const remaining = Spending.remaining(plan.budget, spent);
  return { plan, spent, remaining, split:Spending.splitRemaining(remaining, now.getHours()) };
}
function remainingLabel(amount){ return amount < 0 ? 'Over by ' + npr(-amount) : npr(amount); }
async function logSpent(day, amount){ // amount: a number, or null for "skip"
  const before = stateSnapshot();
  state.settings.spent[day] = amount;
  state.settings.spent = trimSpent(state.settings.spent);
  spendPrompt._val = '';
  if (!await saveUndoableSettings(before, 'yesterday’s spending')) return;
  await refresh();
}
// The day whose spending we still need to ask about (yesterday), or null.
function spendDue(){
  if (DEMO || (API.on && !API.user)) return null;
  const st = state.settings, t = todayKey(), y = addDays(t, -1);
  if (!(dailyAllowance(st) > 0) || y in st.spent || (st.items[y] && st.items[y].length)) return null;
  const first = Object.keys(state.checkins).sort()[0];
  if (!first || first > y) return null; // brand-new users aren't asked about days before they started
  return y;
}
function moneyNudge(){
  if (!spendDue()) return null;
  return h('div',{class:'banner'},
    h('span',{class:'grow'}, 'You haven’t logged yesterday’s spending yet.'),
    h('button',{class:'btn small', 'data-fid':'nudge-money', onclick: () => go('money')}, 'Open Money'));
}
function spendPrompt(){
  const y = spendDue();
  if (!y) return null;
  const input = h('input',{id:'spendIn', type:'number', min:'0', step:'10', inputmode:'numeric', 'aria-label':'Amount spent in NPR', value: spendPrompt._val || '',
    oninput: e => { spendPrompt._val = e.target.value; }});
  return h('div',{class:'card'},
    h('h2',{style:'margin:0 0 4px'}, 'You didn’t log anything yesterday.'),
    h('p',{style:'margin:0 0 12px;color:var(--ink-soft)'}, 'Spent nothing, or add an amount?'),
    h('div',{class:'field'}, h('label',{for:'spendIn'}, 'Spent (NPR)'), input),
    h('div',{class:'row'},
      h('button',{class:'btn primary', type:'button', onclick: () => {
        const v = Number(spendPrompt._val);
        if (spendPrompt._val === '' || spendPrompt._val == null || !Number.isFinite(v) || v < 0){ toast('Enter an amount, or tap Skip.'); return; }
        logSpent(y, Math.round(v));
      }}, 'Save'),
      h('button',{class:'btn', type:'button', onclick: () => logSpent(y, 0)}, 'I spent nothing'),
      h('button',{class:'linkbtn', type:'button', onclick: () => logSpent(y, null)}, 'Skip')));
}
function budgetCard(){
  if (DEMO || (API.on && !API.user)) return null;
  const live = liveBudget(state.settings, todayKey());
  if (!live) return null;
  const { plan:P } = live;
  const adj = P.adjust === 0 ? 'on track' : (P.adjust > 0 ? '+ ' : '− ') + npr(Math.abs(P.adjust)) + ' from recent days';
  return h('div',{class:'card'},
    h('h2',{class:'cardtitle'}, 'Today’s spending plan'),
    h('p',{class:'amt', style:'margin:0'}, remainingLabel(live.remaining), h('span',{class:'of'}, ' remaining from ' + npr(P.budget) + ' today (' + adj + ')')),
    h('p',{style:'margin:8px 0 0'}, 'Afternoon ' + npr(live.split.afternoon) + ' · Evening ' + npr(live.split.evening)),
    state.settings.dailyBudget > 0 ? null : h('p',{style:'margin:8px 0 0;font-size:.9rem;color:var(--muted)'}, 'Based on your monthly bills ÷ 30. Set a daily spending allowance in Money.'));
}

/* ---------- forecasting ---------- */
function S(k){ const c = state.checkins[k]; return c ? spoonsOf(c) : null; }
function model(){
  const t = todayKey();
  const dates = Object.keys(state.checkins).filter(k => k <= t).sort();
  const n = dates.length;
  if (!n) return null;
  const in28 = dates.filter(k => dayDiff(k, t) <= 28);
  const m = mean((in28.length ? in28 : dates).map(S));
  const recent = dates.slice(-7);
  let wsum = 0, vsum = 0;
  recent.slice().reverse().forEach((k,i) => { const w = Math.pow(CONFIG.recentDecay, i); wsum += w; vsum += w*S(k); });
  const ewm = vsum / wsum;
  let s = sd(dates.slice(-14).map(S));
  if (n < 3) s = 2.5;
  s = Math.max(s, 1);
  const wdVals = Array.from({length:7}, () => []);
  dates.filter(k => dayDiff(k, t) <= 56).forEach(k => wdVals[wdOf(k)].push(S(k)));
  const eff = wdVals.map(v => v.length ? (mean(v) - m) * v.length / (v.length + 2) : 0);
  const deltas = [];
  for (const k of dates){
    const a = S(addDays(k,-1)), b = S(addDays(k,-2));
    if (a != null && b != null && a >= CONFIG.highAt && b >= CONFIG.highAt) deltas.push(S(k) - (a+b)/2);
  }
  const crashAdj = (deltas.reduce((x,y)=>x+y,0) + CONFIG.crashPrior) / (deltas.length + 1);
  return { n, m, ewm, sd:s, eff, crashAdj, crashCount:deltas.length, scarcity: n < 7 ? (7-n)*0.3 : 0 };
}
function patternProbabilities(lo, mid, hi){
  const phi = z => 0.5 * (1 + (function erf(x){
    const sign = x < 0 ? -1 : 1, a = Math.abs(x), t = 1 / (1 + 0.3275911 * a);
    return sign * (1 - (((((1.061405429*t - 1.453152027)*t + 1.421413741)*t - 0.284496736)*t + 0.254829592)*t)*Math.exp(-a*a));
  })(z / Math.sqrt(2)));
  const z = 1.2816, lowSd = Math.max((mid-lo)/z,0.3), highSd = Math.max((hi-mid)/z,0.3);
  const cdf = x => phi((x-mid)/(x < mid ? lowSd : highSd));
  const pLow = cdf(CONFIG.mediumAt - 0.5), pNotHigh = cdf(CONFIG.highAt - 0.5);
  return { pLow, pMid:Math.max(0,pNotHigh-pLow), pHigh:1-pNotHigh };
}
function predict(H){
  const M = model(); if (!M) return [];
  const t = todayKey(); const seq = {}; const out = [];
  for (let k = 0; k < H; k++){
    const d = addDays(t, k);
    const actual = S(d);
    if (actual != null){
      seq[d] = actual;
      out.push({ date:d, k, spoons:actual, actual:true, conf:'checked', lo:actual, hi:actual, reasons:['You checked in today with '+actual+' of 10 spoons.'] });
      continue;
    }
    const reasons = [];
    let base = M.m + (M.ewm - M.m) * Math.pow(CONFIG.reversion, k);
    if (k <= 1) reasons.push('Your recent check-ins average about ' + Math.round(M.ewm) + ' spoons.');
    else reasons.push('Further ahead, your check-ins suggest a usual level of about ' + Math.round(M.m) + ' spoons.');
    const e = M.eff[wdOf(d)];
    if (Math.abs(e) >= CONFIG.weekdayEffectMin){ base += e; reasons.push('Your past check-ins have tended to be ' + (e > 0 ? 'higher' : 'lower') + ' on ' + WD_LONG[wdOf(d)] + 's.'); }
    const p1 = seq[addDays(d,-1)] ?? S(addDays(d,-1)), p2 = seq[addDays(d,-2)] ?? S(addDays(d,-2));
    if (p1 != null && p2 != null && p1 >= CONFIG.highAt && p2 >= CONFIG.highAt){
      base += M.crashAdj;
      reasons.push(M.crashCount >= 2
        ? 'Your check-ins after two high-energy days have been about ' + Math.max(1, Math.round(-M.crashAdj)) + ' spoons lower, on average.'
        : 'After two high-energy days, your pattern is still unclear; this could be one to pace gently.');
    }
    const u = Math.min(M.sd * (0.5 + 0.35*k), M.sd * 1.05 + (M.n < 14 ? 0.8 : 0)) + M.scarcity; // further out, fall back on your usual weekly pattern
    const conf = u < CONFIG.highConfidenceBelow ? 'high' : u < CONFIG.mediumConfidenceBelow ? 'medium' : 'uncertain';
    const original = { lo:base-u, mid:base, hi:base+u };
    const factors = k === 0 ? SleepMeds.factors(state.daylogs, d, CONFIG, state.settings.trackSleep, false) : null;
    const shift = factors ? factors.total : 0;
    const shifted = {
      lo:clamp(original.lo + shift,1,10),
      mid:clamp(original.mid + shift,1,10),
      hi:clamp(original.hi + shift,1,10)
    };
    const p = clamp(Math.round(shifted.mid), 1, 10);
    if (conf === 'uncertain') reasons.push('The range is wide, so this is a rough guess.');
    else if (k >= 3) reasons.push('This guess mostly reflects your usual weekly pattern.');
    if (M.n < 7) reasons.push('Based on ' + M.n + ' check-in' + (M.n === 1 ? '' : 's') + ' so far. More check-ins can help show your patterns.');
    const dayLog = state.daylogs[d];
    if (k === 0 && hasSleepEntry(dayLog)){
      reasons.push(...SleepMeds.reasons(state.daylogs, d, factors, CONFIG, state.settings.trackSleep, false));
    }
    seq[d] = p;
    const probs = patternProbabilities(shifted.lo, shifted.mid, shifted.hi);
    const estimate = { date:d, k, spoons:p, actual:false, conf,
      lo:clamp(Math.round(shifted.lo),1,10), hi:clamp(Math.round(shifted.hi),1,10), reasons,
      pLow:Number(probs.pLow.toFixed(3)), pMid:Number(probs.pMid.toFixed(3)), pHigh:Number(probs.pHigh.toFixed(3)) };
    if (k === 0 && hasSleepEntry(dayLog)){
      estimate.unadjusted = { spoons:clamp(Math.round(original.mid),1,10),
        lo:clamp(Math.round(original.lo),1,10), hi:clamp(Math.round(original.hi),1,10) };
      estimate.factors = factors;
    }
    out.push(estimate);
  }
  return out;
}
function todayMeter(){
  const today = todayKey(), checkin = state.checkins[today];
  const dayLog = state.daylogs[today];
  const factors = SleepMeds.factors(state.daylogs, today, CONFIG, state.settings.trackSleep, false);
  if (checkin) return { actual:true, spoons:spoonsOf(checkin), factors, unadjusted:null };
  const estimate = (derived.forecast || []).find(day => day.date === today && !day.actual);
  if (estimate) return {
    actual:false,
    spoons:estimate.spoons,
    factors:estimate.factors || factors,
    unadjusted:estimate.unadjusted || { spoons:estimate.spoons, lo:estimate.lo, hi:estimate.hi },
    reasons:estimate.reasons,
    hasHistory:true,
    hasDayLog:hasSleepEntry(dayLog)
  };
  const unadjusted = 5;
  return {
    actual:false,
    spoons:clamp(Math.round(unadjusted + factors.total),1,10),
    factors,
    unadjusted:{spoons:unadjusted,lo:3,hi:7},
    hasHistory:false,
    hasDayLog:hasSleepEntry(dayLog)
  };
}
function meterFactors(estimate){
  if (!state.settings.trackSleep) return null;
  const hasDayLog = hasSleepEntry(state.daylogs[todayKey()]);
  if (!hasDayLog) return h('p',{class:'meter-note'}, 'No sleep details yet; no adjustment applied.');
  const f = estimate.factors || {};
  const number = value => (value < 0 ? '−' : '+') + Math.abs(value || 0).toFixed(1);
  const lines = [];
  if (state.settings.trackSleep && f.sleep) lines.push('Sleep: ' + number(f.sleep) + ' spoons');
  if (state.settings.trackSleep && f.sleepDebt) lines.push('Sleep debt: ' + number(f.sleepDebt) + ' spoons');
  if (f.total) lines.push('Total adjustment: ' + number(f.total) + ' spoons');
  if (f.capped) lines.push('The total adjustment was capped at ' + CONFIG.maxSleepMedsAdjustment + ' spoons.');
  return h('div',{class:'meter-factors'},
    estimate.actual ? h('p',{class:'meter-note'}, 'Your reported check-in is shown; sleep is not added again.')
      : h('p',{class:'meter-note'}, 'Unadjusted estimate: ' + estimate.unadjusted.spoons + ' /10 spoons'),
    lines.length ? h('ul',null, lines.map(line => h('li',null,line))) : h('p',{class:'meter-note'}, 'No sleep adjustment was applied to the logged details.'));
}

/* ---------- planning ---------- */
const TYPE = {
  work:{ pill:'Work', title:'Focus work', note:'This might be a useful time for paid work, if you choose.' },
  light:{ pill:'Light', title:'Light activity', note:'You could keep commitments small and movable.' },
  rest:{ pill:'Rest', title:'Rest', note:'A lower-commitment day is one option; choose what works for you.' }
};
function plan(){
  const days = predict(7);
  if (!days.length) return null;
  const st = state.settings;
  const types = [];
  for (const d of days){
    let type = d.spoons >= CONFIG.highAt ? 'work' : d.spoons >= CONFIG.mediumAt ? 'light' : 'rest';
    const why = [];
    if (type === 'work') why.push('Pattern estimate: ' + d.spoons + ' of 10 spoons, which might be higher energy.');
    if (type === 'light') why.push('Pattern estimate: ' + d.spoons + ' of 10 spoons, which might be medium energy.');
    if (type === 'rest') why.push('Pattern estimate: ' + d.spoons + ' of 10 spoons, which might be lower energy.');
    if (type === 'work' && d.conf === 'uncertain'){ type = 'light'; why.push('The range is wide, so this is a rough guide.'); }
    const n = types.length;
    if (type === 'work' && CONFIG.maxWorkDaysInARow > 0 && n >= CONFIG.maxWorkDaysInARow && types.slice(-CONFIG.maxWorkDaysInARow).every(t => t.type === 'work')){ type = 'light'; why.push('After several higher-energy days, a lighter option might leave room to adjust.'); }
    const suggested = type;
    const ov = st.overrides[d.date];
    if (ov && ov !== type){ type = ov; why.push('You changed this from “' + TYPE[suggested].pill + '”.'); }
    types.push({ ...d, type, suggested, overridden: !!(ov && ov !== suggested), why: why.concat(d.reasons) });
  }
  const earn = Runway.restDayCost(st);
  const HW = CONFIG.hardDayChance;
  const hardW = d => d.type === 'rest' ? HW.rest : d.type === 'light' ? (d.conf === 'uncertain' ? HW.uncertainLight : HW.light) : HW.work;
  const spareLeave = Runway.applyLeave(st, types);
  const hardRest = types.reduce((s,d)=>s+(d.type === 'rest' && !d.paidLeave ? hardW(d) : 0),0);
  const hardOther = types.reduce((s,d)=>s+(d.type === 'rest' ? 0 : hardW(d)),0);
  const hard = hardRest + Math.max(0, hardOther - spareLeave);
  const needed = r100(hard * earn);
  const gap = Math.max(0, needed - st.buffer);
  const w = d => d.type === 'work' ? CONFIG.saveShare.work : d.type === 'light' ? CONFIG.saveShare.light : 0;
  const wsum = types.reduce((s,d)=>s+w(d),0);
  let capped = false;
  for (const d of types){
    let save = wsum ? r100(gap * w(d) / wsum) : 0;
    const cap = r100(earn * (d.type === 'work' ? CONFIG.maxSaveShare.work : CONFIG.maxSaveShare.light));
    if (save > cap){ save = cap; capped = true; }
    d.save = save;
  }
  let bal = st.buffer;
  for (const d of types){
    if (d.type === 'rest' && d.paidLeave){ d.covered = true; d.short = 0; }
    else if (d.type === 'rest'){ d.covered = bal >= earn; d.short = Math.max(0, earn - bal); bal = Math.max(0, bal - earn); }
    else bal += d.save;
  }
  const counts = { work:0, light:0, rest:0 };
  types.forEach(d => counts[d.type]++);
  const opt = addMoneyOptions(types, st);
  return { days:types, needed, gap, capped, planned: types.reduce((s,d)=>s+d.save,0), counts, shortDays: opt.shortDays, shortTotal: opt.shortTotal };
}

/* ---------- graphics ---------- */
function spoonSvg(filled){
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns,'svg'); s.setAttribute('viewBox','0 0 24 64'); s.setAttribute('aria-hidden','true');
  const fill = filled ? 'currentColor' : 'none';
  const op = filled ? '1' : '0.45';
  const e = document.createElementNS(ns,'ellipse'); e.setAttribute('cx','12'); e.setAttribute('cy','14'); e.setAttribute('rx','9'); e.setAttribute('ry','12');
  const r = document.createElementNS(ns,'rect'); r.setAttribute('x','10'); r.setAttribute('y','25'); r.setAttribute('width','4'); r.setAttribute('height','36'); r.setAttribute('rx','2');
  for (const el of [e,r]){ el.setAttribute('fill', fill); el.setAttribute('stroke','currentColor'); el.setAttribute('stroke-width','2'); el.setAttribute('opacity', op); s.append(el); }
  return s;
}
function spoonRow(n){ const w = h('div',{class:'spoons', role:'img', 'aria-label': n + ' of 10 spoons'}); for (let i=1;i<=10;i++) w.append(spoonSvg(i<=n)); return w; }
const ICON = {
  high:'<svg viewBox="0 0 34 34" aria-hidden="true"><circle cx="17" cy="17" r="6.5" fill="currentColor"/><g stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M17 2.5v4.5M17 27v4.5M2.5 17H7M27 17h4.5M6.7 6.7l3.2 3.2M24.1 24.1l3.2 3.2M6.7 27.3l3.2-3.2M24.1 9.9l3.2-3.2"/></g></svg>',
  medium:'<svg viewBox="0 0 34 34" aria-hidden="true"><circle cx="13" cy="13" r="5.5" fill="currentColor"/><g stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M13 2v3M2 13h3M5.2 5.2l2.1 2.1M20.8 5.2l-2.1 2.1"/></g><path d="M11 28h15a5 5 0 0 0 0-10 7 7 0 0 0-13 2.5A3.8 3.8 0 0 0 11 28z" fill="var(--surface-2)" stroke="currentColor" stroke-width="2"/></svg>',
  low:'<svg viewBox="0 0 34 34" aria-hidden="true"><path d="M9 25h17a6 6 0 0 0 0-12 8.5 8.5 0 0 0-16 3A4.5 4.5 0 0 0 9 25z" fill="none" stroke="currentColor" stroke-width="2.2"/><g stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 28.5l-1 3M18 28.5l-1 3M24 28.5l-1 3"/></g></svg>',
  uncertain:'<svg viewBox="0 0 34 34" aria-hidden="true"><path d="M8 26h18a6.5 6.5 0 0 0 0-13 9 9 0 0 0-17 3.2A5 5 0 0 0 8 26z" fill="none" stroke="currentColor" stroke-width="2.4"/></svg>'
};
function chart(){
  const t = todayKey();
  const fc = (derived.forecast || []).filter(d => !d.actual);
  const start = addDays(t, -20);
  const cols = [];
  for (let i = 0; i < 21; i++){ const k = addDays(start, i); cols.push({ k, v:S(k), kind:'past' }); }
  fc.forEach(d => { if (d.date === t) cols[20] = { k:t, v:d.spoons, lo:d.lo, hi:d.hi, kind:'fc' }; else cols.push({ k:d.date, v:d.spoons, lo:d.lo, hi:d.hi, kind:'fc' }); });
  chart._cols = cols;
  chart._cols = cols;
  const W = 720, H = 230, L = 34, R = 10, T = 14, B = 34;
  const cw = (W - L - R) / cols.length, y = v => T + (H - T - B) * (1 - v/10);
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns,'svg'); svg.setAttribute('viewBox', '0 0 '+W+' '+H); svg.setAttribute('role','img');
  svg.setAttribute('aria-label','Spoons in your check-ins over the last three weeks, with a possible pattern range ahead');
  const add = (tag, a, txt) => { const e = document.createElementNS(ns, tag); for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; svg.append(e); return e; };
  [0,4,7,10].forEach(v => { add('line',{x1:L,x2:W-R,y1:y(v),y2:y(v),stroke:'var(--line-soft)','stroke-width':1}); add('text',{x:L-8,y:y(v)+4,'text-anchor':'end','font-size':11,fill:'var(--muted)'}, v); });
  const ti = cols.findIndex(c => c.k === t);
  if (ti >= 0) add('rect',{x:L+ti*cw, y:T-6, width:cw, height:H-T-B+6, fill:'var(--sun)', opacity:.35, rx:4});
  cols.forEach((c,i) => {
    const x = L + i*cw + cw*0.18, bw = cw*0.64;
    if (c.v == null){ add('circle',{cx:x+bw/2, cy:y(0)-3, r:2, fill:'var(--line-soft)'}); }
    else if (c.kind === 'past'){ add('rect',{x, y:y(c.v), width:bw, height:y(0)-y(c.v), rx:3, fill:'var(--brand)'}); }
    else {
      add('rect',{x, y:y(c.v), width:bw, height:y(0)-y(c.v), rx:3, fill:'var(--brand)', opacity:.28, stroke:'var(--brand)', 'stroke-dasharray':'3 2'});
      add('line',{x1:x+bw/2, x2:x+bw/2, y1:y(c.hi), y2:y(c.lo), stroke:'var(--ink)', 'stroke-width':2});
      add('line',{x1:x+bw*0.2, x2:x+bw*0.8, y1:y(c.hi), y2:y(c.hi), stroke:'var(--ink)', 'stroke-width':2});
      add('line',{x1:x+bw*0.2, x2:x+bw*0.8, y1:y(c.lo), y2:y(c.lo), stroke:'var(--ink)', 'stroke-width':2});
    }
    const d = parseKey(c.k);
    if (d.getDay() === 1 || c.k === t) add('text',{x:L+i*cw+cw/2, y:H-12, 'text-anchor':'middle', 'font-size':11, fill: c.k === t ? 'var(--ink)' : 'var(--muted)', 'font-weight': c.k === t ? 700 : 400}, c.k === t ? 'Today' : WD[d.getDay()] + ' ' + d.getDate());
  });
  return svg;
}

// A table version of the chart, for people who cannot read the picture.
function chartTable(){
  const t = todayKey();
  const r1 = x => Math.round(x * 10) / 10;
  const rows = (chart._cols || []).filter(c => c.v != null);
  const tbl = h('table',{class:'charttable'},
    h('caption',{class:'sr'}, 'Spoons per day: the last three weeks, then a possible pattern range'),
    h('thead',null, h('tr',null, h('th',{scope:'col'},'Day'), h('th',{scope:'col'},'Spoons (out of 10)'), h('th',{scope:'col'},'Kind'))),
    h('tbody',null, rows.map(c => {
      const d = parseKey(c.k);
      const label = (c.k === t ? 'Today, ' : '') + WD_LONG[d.getDay()] + ' ' + d.getDate();
      const val = c.kind === 'fc' && c.lo != null ? r1(c.v) + ' (range ' + r1(c.lo) + ' to ' + r1(c.hi) + ')' : String(r1(c.v));
      return h('tr',null, h('th',{scope:'row'}, label), h('td',null,val), h('td',null, c.kind === 'fc' ? 'Pattern guide' : 'Checked in'));
    })));
  return h('details',{class:'chartdata'}, h('summary',null,'Show as a table'), tbl);
}

// A table version of the chart, for people who cannot read the picture.
function chartTable(){
  const t = todayKey();
  const r1 = x => Math.round(x * 10) / 10;
  const rows = (chart._cols || []).filter(c => c.v != null);
  const tbl = h('table',{class:'charttable'},
    h('caption',{class:'sr'}, 'Spoons per day: the last three weeks, then a possible pattern range'),
    h('thead',null, h('tr',null, h('th',{scope:'col'},'Day'), h('th',{scope:'col'},'Spoons (out of 10)'), h('th',{scope:'col'},'Kind'))),
    h('tbody',null, rows.map(c => {
      const d = parseKey(c.k);
      const label = (c.k === t ? 'Today, ' : '') + WD_LONG[d.getDay()] + ' ' + d.getDate();
      const val = c.kind === 'fc' && c.lo != null ? r1(c.v) + ' (range ' + r1(c.lo) + ' to ' + r1(c.hi) + ')' : String(r1(c.v));
      return h('tr',null, h('th',{scope:'row'}, label), h('td',null,val), h('td',null, c.kind === 'fc' ? 'Pattern guide' : 'Checked in'));
    })));
  return h('details',{class:'chartdata'}, h('summary',null,'Show as a table'), tbl);
}

/* ---------- views ---------- */
let view = 'checkin';
const draft = { energy:2, pain:1, focus:2, source:'tap' };
let dict = null, sample = null, listening = false, partialText = '';

function emailBanner(){
  if (DEMO || !(API.on && API.user) || state.settings.email) return null;
  return h('div',{class:'banner'},
    h('span',{class:'grow'}, 'Add your email so you can reset your password if you ever forget it.'),
    h('button',{class:'btn small', onclick:()=>{ openSettings(); setTimeout(() => $('#sEmail').focus(), 50); }}, 'Add email'));
}
function feedbackBanner(){
  if (DEMO || !(API.on && API.user) || state.settings.feedbackGiven) return null;
  if (Object.keys(state.checkins).length < 3) return null;
  return h('div',{class:'banner'},
    h('span',{class:'grow'}, 'You’ve been using Spoon Bank for a few days. Would you tell us what you think? It takes about a minute.'),
    h('button',{class:'btn small sun', onclick: openFeedback}, '💬 Give feedback'));
}
function sampleBanner(){
  if (!DEMO) return null;
  return h('div',{class:'banner demo'},
    h('span',{class:'grow'}, h('b',null,'Demo: '), 'you’re looking at Maya, a freelancer whose energy varies from day to day. Try a check-in or change a day. Nothing here is saved, and ' + (API.user ? 'your own data isn’t touched.' : 'no account is needed.')),
    h('button',{class:'btn small primary', onclick: () => exitDemo()}, 'Exit demo'));
}
function emptyState(){
  return h('div',{class:'card empty'},
    h('div',{class:'hand'}, 'No check-ins yet'),
    h('p',null,'The app notices patterns in your daily check-ins. Check in today, or preview Maya’s demo to see how it works with a few weeks of history. Your own data isn’t touched.'),
    h('div',{class:'row', style:'justify-content:center'},
      h('button',{class:'btn primary', onclick:()=>go('checkin')}, 'Check in now'),
      h('button',{class:'btn sun', onclick:() => enterDemo()}, 'Preview Maya’s demo')));
}
/* Check-in tiles: an icon, the level, and a few plain words, so each choice is clear at a glance. */
const SV = (body) => '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + '</svg>';
const BATTERY = (bars, bolt) => SV('<rect x="4" y="10" width="21" height="13" rx="3"/><path d="M27.5 14.5v4"/>' +
  [0,1,2].slice(0, bars).map(i => '<rect x="' + (7 + i*5.6) + '" y="13" width="4" height="7" rx="1" fill="currentColor" stroke="none"/>').join('') +
  (bolt ? '<path d="M15.5 4.5l-2.5 4h3l-2 3.5" stroke-width="1.8"/>' : ''));
const FACE = (mouth, brows) => SV('<circle cx="16" cy="16" r="11.5"/><circle cx="12" cy="13.5" r="1.3" fill="currentColor" stroke="none"/><circle cx="20" cy="13.5" r="1.3" fill="currentColor" stroke="none"/>' + mouth + (brows || ''));
const LEVEL_UI = {
  energy: { label:'Energy', sub:'How much fuel do you have?', levels:[
    { icon: BATTERY(1), hint:'Running on empty' },
    { icon: BATTERY(2), hint:'Getting by' },
    { icon: BATTERY(3, true), hint:'Full of energy' } ] },
  pain: { label:'Pain', sub:'How much does it hurt?', levels:[
    { icon: FACE('<path d="M11.5 19.5q4.5 4 9 0"/>'), hint:'Little or none' },
    { icon: FACE('<path d="M12 20.5h8"/>'), hint:'Noticeable' },
    { icon: FACE('<path d="M11 21.5l2-1.6 2 1.6 2-1.6 2 1.6 2-1.6"/>', '<path d="M9.5 10l4 1.6M22.5 10l-4 1.6"/>'), hint:'Strong' } ] },
  focus: { label:'Focus', sub:'How clear is your head?', levels:[
    { icon: SV('<path d="M8 21h15a5 5 0 0 0 .6-9.96A7 7 0 0 0 10.2 13 4 4 0 0 0 8 21z"/><path d="M7 25.5h17" stroke-dasharray="2 3"/>'), hint:'Foggy' },
    { icon: SV('<circle cx="16" cy="16" r="10.5"/><circle cx="16" cy="16" r="3" fill="currentColor" stroke="none"/>'), hint:'Okay' },
    { icon: SV('<circle cx="16" cy="16" r="11"/><circle cx="16" cy="16" r="6.5"/><circle cx="16" cy="16" r="2.2" fill="currentColor" stroke="none"/><path d="M16 2v4M16 26v4M2 16h4M26 16h4"/>'), hint:'Sharp' } ] }
};
function segRow(field){
  const ui = LEVEL_UI[field];
  const id = 'q-' + field;
  const seg = h('div',{class:'seg', role:'group', 'aria-labelledby': id});
  LV.forEach((lv,i) => {
    const L = ui.levels[i];
    seg.append(h('button',{ type:'button', 'data-fid': field + '-' + (i+1), 'aria-pressed': String(draft[field] === i+1),
      onclick:()=>{ draft[field] = i+1; draft.source = 'tap'; render(); } },
      h('span',{html: L.icon}), h('span',{class:'lv'}, LVL_NAME[lv]), h('span',{class:'hint'}, L.hint)));
  });
  return h('div',{class:'qrow'}, h('div',{class:'qlabel', id}, ui.label, h('small',null, ui.sub)), seg);
}
let dayLogDraftDate = '', dayLogDraft = null;
function currentDayLogDraft(){
  const today = todayKey();
  if (dayLogDraftDate !== today){
    dayLogDraftDate = today;
    dayLogDraft = { ...(state.daylogs[today] || {}) };
  }
  return dayLogDraft;
}
function renderDayLogSection(){
  const trackSleep = state.settings.trackSleep;
  if (!trackSleep) return null;
  const draft = currentDayLogDraft();
  const content = [];
  if (trackSleep){
    const hours = draft.sleep_hours == null ? '' : String(draft.sleep_hours);
    const quick = [['Under 5h',4.5],['5–6h',5.5],['7–8h',7.5],['9h+',9]];
    const input = h('input',{id:'sleepHours', type:'number', min:'0', max:'14', step:'0.1', inputmode:'decimal',
      'data-fid':'sleep-hours', value:hours, oninput:e => { draft.sleep_hours = e.target.value; }});
    content.push(h('div',{class:'field'}, h('label',{for:'sleepHours'}, 'How many hours did you sleep last night?'), input));
    content.push(h('div',{class:'sleep-quick', role:'group', 'aria-label':'Quick sleep amounts'},
      quick.map(([label,value],i) => h('button',{class:'btn small' + (Number(hours) === value ? ' selected' : ''),
        type:'button', 'aria-pressed':String(Number(hours) === value), 'data-fid':'sleep-quick-' + i,
        onclick:()=>{ draft.sleep_hours = String(value); render(); }}, label))));
    content.push(h('fieldset',{class:'q'}, h('legend',null,'Sleep quality (optional)'),
      h('div',{class:'scale pills', role:'radiogroup', 'aria-label':'Sleep quality'},
        [['Low',1],['Medium',2],['High',3]].map(([label,value]) =>
          h('label',null,h('input',{type:'radio',name:'sleepQuality',value,
            checked:Number(draft.sleep_quality) === value || null,
            onchange:()=>{ draft.sleep_quality = value; }}),h('span',null,label))))));
  }
  const hasSaved = hasSleepEntry(state.daylogs[todayKey()]);
  content.push(h('div',{class:'row'},
    h('button',{class:'btn primary', type:'button', 'data-fid':'daylog-save', onclick:saveDayLog}, 'Save sleep'),
    hasSaved ? h('button',{class:'btn', type:'button', 'data-fid':'daylog-clear', onclick:clearDayLog}, 'Clear today’s sleep log') : null));
  return h('section',{class:'card daylog-card', 'aria-labelledby':'daylogTitle'},
    h('h2',{id:'daylogTitle'}, 'Sleep'),
    h('p',{class:'daylog-hint'}, 'Optional. Missing details mean no adjustment; this is a guide, not medical advice.'),
    ...content);
}
function handsFreeCard(){
  return h('section',{class:'card handsfree', 'aria-labelledby':'hfTitle'},
    h('h2',{id:'hfTitle'}, 'Hands-free check-in'),
    h('p',null, 'Spoon Bank asks out loud and listens for your answers. You can also answer with the keys 1, 2 and 3.'),
    h('div',{class:'row'},
      h('button',{class:'btn primary big', id:'handsFreeBtn', type:'button', 'data-fid':'handsfree',
        onclick:() => { if (window.HandsFree) HandsFree.open(); }}, '🎙 Start hands-free check-in'),
      state.checkins[todayKey()] ? h('button',{class:'btn big', id:'hearPlanBtn', type:'button', 'data-fid':'hearplan',
        onclick:() => { if (window.HandsFree) HandsFree.openPlan(); }}, '🔊 Hear today’s plan') : null));
}
function renderCheckin(){
  const t = todayKey(); const c = state.checkins[t];
  const name = state.settings.name;
  const ta = h('textarea',{id:'feel', 'aria-label':'How you feel today, in your own words', placeholder:'Say or type how you feel, like “Tired today, lots of pain, brain buffering”'});
  ta.value = renderCheckin._text || '';
  ta.addEventListener('input', () => { renderCheckin._text = ta.value; });
  ta.removeAttribute('aria-label');
  const voiceBtn = dict ? h('button',{class:'btn' + (listening ? ' listening' : ''), id:'voiceBtn', 'data-fid':'voice', 'aria-pressed':String(listening), onclick:toggleVoice}, listening ? '■ Stop listening' : '🎙 Voice check-in') : null;
  // Example phrases in the chosen language; each one is understood by the sentence reader.
  const chips = window.I18N && I18N.lang === 'ne'
    ? ['जोसिलो छु, दुखाइ छैन', 'धेरै थाकेको छु, दुख्यो, दिमाग चल्दैन', 'थकाइ लाग्यो, दुखाइ छैन']
    : ['High energy, no pain, sharp focus','Tired today, lots of pain, brain buffering','Thakai lagyo, mild pain, medium focus'];
  const form = h('div',{class:'card'},
    h('div',{id:'levels'}, segRow('energy'), segRow('pain'), segRow('focus')),
    h('hr',{class:'divider'}),
    h('div',{class:'saywrap', id:'saywrap'},
    h('label',{for:'feel'}, 'Or say it in your own words'),
    ta,
    partialText ? h('p',{class:'parsenote partial'}, partialText) : null,
    h('div',{class:'voicerow'}, voiceBtn, h('button',{class:'btn', id:'parseBtn', 'data-fid':'parse', onclick:()=>parseText(ta.value)}, 'Fill in from my words')),
    h('div',{class:'chips', role:'group', 'aria-label':'Quick phrases'}, chips.map((p,i) => h('button',{class:'chip', translate:'no', 'data-fid':'chip-' + i, onclick:()=>{ ta.value = p; renderCheckin._text = p; parseText(p); }}, '“' + p + '”'))),
    h('p',{class:'parsenote', id:'parseNote', 'aria-live':'polite'}, renderCheckin._note || '')),
    h('div',{class:'saverow'},
      h('button',{class:'btn primary big', id:'saveBtn', 'data-fid':'save', onclick:saveCheckin}, c ? 'Update today’s check-in' : 'Save today’s check-in'),
      h('span',{class:'meta'}, 'That’s ' + spoonsOf(draft) + ' of 10 spoons')));
  const estimate = todayMeter();
  const tcard = h('div',{class:'card today'}, h('h2',null,'Today'));
  if (c){
    const s = spoonsOf(c), lv = levelOfSpoons(s);
    const msg = { high:'You checked in with high energy. You might choose one important task, if that fits.', medium:'You checked in with medium energy. You might keep commitments small and flexible.', low:'You checked in with low energy. Rest is one option; you know what fits.' }[lv];
    tcard.append(spoonRow(s), h('p',{class:'big'}, LVL_NAME[lv] + ' · ' + s + '/10 spoons'), h('p',null,msg), meterFactors(estimate),
      h('div',{class:'row', style:'justify-content:center;margin-top:14px'}, h('button',{class:'btn sun small', onclick:()=>go('forecast')}, 'See my patterns')));
  } else {
    tcard.append(spoonRow(estimate.spoons), h('p',{class:'big'}, 'Today’s estimate · ' + estimate.spoons + '/10 spoons'),
      h('p',null,estimate.hasHistory ? 'No check-in yet. Your reported check-in will replace this estimate.' : 'The meter starts at a neutral 5 of 10 until you have check-ins.'),
      meterFactors(estimate));
  }
  const dates = Object.keys(state.checkins).filter(k => k <= t).sort().slice(-7).reverse();
  const recent = h('div',{class:'card recent'}, h('h3',null,'Recent check-ins'));
  if (!dates.length) recent.append(h('p',{style:'margin:0;color:var(--ink-soft)'}, 'Your last seven days will show here.'));
  else {
    const ol = h('ol');
    dates.forEach(k => { const s = S(k); const d = parseKey(k);
      ol.append(h('li',null, h('span',null, (k === t ? 'Today' : WD[d.getDay()] + ' ' + d.getDate())), h('span',{class:'minibar', 'aria-hidden':'true'}, h('i',{style:'width:' + (s*10) + '%'})), h('span',null, s + '/10'))); });
    recent.append(ol);
  }
  return [
    h('div',{class:'headrow'}, h('div',null, h('span',{class:'step'}, 'Step 1 of 3'), h('h1',null, name ? 'How are you today, ' + name + '?' : 'How are you today?'), h('p',{class:'lede'}, 'Tap one option in each row, or say it in words. About ten seconds.'))),
    handsFreeCard(),
    emailBanner(),
    moneyNudge(),
    feedbackBanner(),
    sampleBanner(),
    h('div',{class:'grid-checkin'}, h('div',null,form,renderDayLogSection()), h('div',null,tcard,overtimeQuestion('checkin'),renderGentleSuggestions(),recent))
  ];
}
function gentleSuggestionsDue(){
  const today = todayKey(), checkin = state.checkins[today];
  const pattern = (derived.forecast || []).find(d => d.date === today);
  return GentleSuggestions.shouldShow({
    enabled: state.settings.showGentleSuggestions,
    dismissedDay: state.settings.gentleSuggestionsDismissed,
    today,
    checkinSpoons: checkin ? spoonsOf(checkin) : null,
    patternSpoons: !checkin && pattern && !pattern.actual ? pattern.spoons : null,
    mediumAt: CONFIG.mediumAt
  });
}
function renderGentleSuggestions(){
  if (DEMO || !gentleSuggestionsDue()) return null;
  return h('section',{class:'card gentle-suggestions', role:'region', 'aria-labelledby':'gentleSuggestionsTitle'},
    h('h3',{id:'gentleSuggestionsTitle'},"Some ideas, ignore any that don't fit"),
    h('p',null,'Optional everyday ideas, not a diagnosis or medical advice.'),
    h('ul',null, GentleSuggestions.SUGGESTIONS.map(s => h('li',null,s))),
    h('button',{class:'btn small', type:'button', onclick:dismissGentleSuggestions},'Dismiss for today'));
}
async function dismissGentleSuggestions(){
  const before = stateSnapshot();
  state.settings.gentleSuggestionsDismissed = todayKey();
  if (!await saveUndoableSettings(before, 'gentle suggestions')) return;
  await refresh();
}
function renderForecast(){
  const days = derived.forecast || [];
  const head = h('div',{class:'headrow'}, h('div',null, h('span',{class:'step'}, 'Step 2 of 3'), h('h1',null,'Your energy patterns'), h('p',{class:'lede'}, 'We’ll notice your own patterns, and you stay in control.')));
  if (!days.length) return [head, emptyState()];
  const names = ['Today','Tomorrow','Day 3'];
  const grid = h('div',{class:'fgrid'});
  days.forEach((d,i) => {
    const lv = levelOfSpoons(d.spoons);
    const cls = d.actual ? 'checked' : d.conf;
    const confTxt = d.actual ? 'Checked in' : d.conf === 'high' ? 'High confidence' : d.conf === 'medium' ? 'Medium confidence' : 'Uncertain';
    const label = d.actual ? LVL_NAME[lv] + ' · ' + d.spoons + '/10 spoons'
      : d.conf === 'uncertain' ? 'The range is wide, so this is a rough guess.'
      : 'Based on your check-ins, ' + (i === 0 ? 'today' : names[i].toLowerCase()) + ' might be a ' + (lv === 'high' ? 'higher-energy' : lv === 'medium' ? 'medium-energy' : 'lower-energy') + ' day.';
    const icon = h('span',{html: d.conf === 'uncertain' ? ICON.uncertain : ICON[lv]});
    const dd = parseKey(d.date);
    grid.append(h('article',{class:'fcard ' + cls},
      h('div',{class:'ftop'}, icon, h('span',{class:'pill'}, confTxt)),
      h('h2',null, names[i], h('span',{style:'font-weight:500;font-size:.95rem;opacity:.8'}, ' · ' + WD[dd.getDay()] + ' ' + dd.getDate())),
      h('p',{class:'lbl'}, label),
      d.actual ? null : h('p',{class:'range'}, 'Based on your check-ins, this might be around ' + d.spoons + ' spoons (range ' + d.lo + ' to ' + d.hi + '). This is a guess, not a promise.'),
      h('ul',null, d.reasons.map(r => h('li',null,r)))));
  });
  const chartCard = h('div',{class:'card chartcard'}, h('h3',null,'Your last three weeks and what’s ahead'), h('div',{class:'chartwrap'}, chart()), chartTable(), chartTable(),
    h('div',{class:'legend'}, h('span',null, h('i',{style:'background:var(--brand)'}), 'Checked in'), h('span',null, h('i',{style:'background:var(--brand);opacity:.3;outline:1px dashed var(--brand)'}), 'Possible pattern range'), h('span',null, h('i',{style:'background:var(--sun)'}), 'Today')));
  const I = derived.info || { n:0, crashCount:0 };
  const how = h('div',{class:'card how'}, h('h3',null,'How the pattern guide works'),
    h('p',null,'This is a guide, not a promise. It helps notice patterns in your own check-ins, and you stay in control.'));
  if (I.method === 'ml'){
    const sources = I.metrics && I.metrics.sources || {};
    const real = Number(sources.real_people) || 0, simulated = Number(sources.simulated_people) || 0;
    const training = simulated > real ? 'The model was trained mostly on simulated data.'
      : real > simulated ? 'The model was trained mostly on real check-in histories.'
      : 'The model was trained on a mix of simulated and real check-in histories.';
    how.append(h('p',null, training + ' Real-world performance has not been established. This guidance is not medical advice.'));
  }
  else how.append(h('p',null,'This view uses simple rules based on your check-ins, not a trained model. It is a rough guide, not a promise or medical advice.'));
  how.append(h('p',null,'As you add check-ins, the app can reflect more of your own patterns.'));
  how.append(
    h('p',null,'Each estimate shows a range, how many check-ins it is based on, and a confidence label. A wider range means more uncertainty.'),
    h('p',{style:'margin:0'}, 'Based on ' + I.n + ' check-in' + (I.n === 1 ? '' : 's') + (I.crashCount ? ', including ' + I.crashCount + ' times with two high-energy days in a row.' : '.')));
  return [head, sampleBanner(), grid, chartCard, how];
}
function renderWeek(){
  const head = h('div',{class:'headrow'}, h('div',null, h('span',{class:'step'}, 'Step 3 of 3'), h('h1',null,'Your week plan'), h('p',{class:'lede'}, 'Suggested: work, light activity, or rest, based on patterns in your check-ins. You choose; use Change on any day.')));
  const P = derived.plan;
  if (!P) return [head, emptyState()];
  const st = state.settings;
  const tot = 7;
  const bar = h('div',{class:'weekbar', role:'img', 'aria-label': P.counts.work + ' work days, ' + P.counts.light + ' light days, ' + P.counts.rest + ' rest days'},
    h('span',{class:'wk-work', style:'flex:' + P.counts.work}), h('span',{class:'wk-light', style:'flex:' + P.counts.light}), h('span',{class:'wk-rest', style:'flex:' + P.counts.rest}));
  const legend = h('div',{class:'legend'}, h('span',null, h('i',{class:'wk-work'}), 'Work (' + P.counts.work + 'd)'), h('span',null, h('i',{class:'wk-light'}), 'Light (' + P.counts.light + 'd)'), h('span',null, h('i',{class:'wk-rest'}), 'Rest (' + P.counts.rest + 'd)'), h('span',null, 'Saving ' + npr(P.planned) + ' this week'), (derived.info && derived.info.planMethod) ? h('span',null, derived.info.planMethod) : null);
  const RW = Runway.runway(st);
  const t = todayKey();
  const buffer = h('p',{class:'bufline'},
    'Hard-day savings buffer: ' + npr(st.buffer) + ' · covers ' + coverText(RW),
    h('button',{class:'linkbtn', 'data-fid':'open-money', onclick: () => go('money')}, 'Open Money'));
  const grid = h('div',{class:'days'});
  P.days.forEach(d => {
    const dd = parseKey(d.date); const T = TYPE[d.type];
    let money;
    if (d.type === 'rest' && d.paidLeave) money = h('span',{class:'save'}, 'Paid leave covers it');
    else if (d.type === 'rest') money = d.covered ? h('span',{class:'save'}, 'Buffer covers it') : h('span',{class:'save'}, 'Buffer short ' + npr(d.short));
    else money = d.save ? h('span',{class:'save'}, 'Save ' + npr(d.save)) : h('span',{class:'save', style:'opacity:.75'}, 'No saving needed');
    const next = { work:'light', light:'rest', rest:'work' }[d.type];
    grid.append(h('article',{class:'day ' + d.type + (d.date === t ? ' istoday' : '')},
      h('div',{class:'dayhead'}, h('h3',{class:'dayname'}, WD[dd.getDay()] + ' ' + dd.getDate()), d.date === t ? h('span',{class:'tp today'}, 'Today') : null),
      h('span',{class:'tp ' + d.type}, T.pill),
      h('b',null, (d.overridden ? 'You chose: ' : 'Suggested: ') + d.type), money,
      h('span',null, T.note),
      d.actual ? null : h('span',{class:'est'}, d.k >= 3 ? 'Rough guide' : 'Pattern guess: ' + d.spoons + '/10'),
      h('details',null, h('summary',null,'Why?', h('span',{class:'sr'},' for ' + WD_LONG[dd.getDay()])), h('ul',null, d.why.map(r => h('li',null,r)))),
      h('div',{class:'acts'},
        d.option ? h('button',{class:'btn small', 'data-fid':'money-' + d.date, onclick:()=>setOverride(d.date, d.option.type), 'aria-label':'Switch to light work, ' + WD_LONG[dd.getDay()]}, 'Switch to light work') : null,
        h('button',{class:'linkbtn', 'data-fid':'chg-' + d.date, onclick:()=>setOverride(d.date, next), 'aria-label':'Change to ' + TYPE[next].pill.toLowerCase() + ', ' + WD_LONG[dd.getDay()]}, 'Change to ' + TYPE[next].pill.toLowerCase()),
        d.overridden ? h('button',{class:'linkbtn', 'data-fid':'back-' + d.date, onclick:()=>setOverride(d.date, null), 'aria-label':'Back to suggestion, ' + WD_LONG[dd.getDay()]}, 'Back to suggestion') : null)));
  });
  return [head, sampleBanner(), bar, legend, buffer, h('h2',{class:'sr'}, 'Day by day plan'), grid];
}

function expenseForm(day, title){
  renderExpenses._drafts = renderExpenses._drafts || {};
  const draftExpense = renderExpenses._drafts[day] || { amount:'', note:'' };
  const amount = h('input',{id:'expense-amount-' + day, type:'number', min:'0', max:'100000000', step:'1', inputmode:'numeric', required:true, value:draftExpense.amount});
  const note = h('input',{id:'expense-note-' + day, type:'text', maxlength:'40', value:draftExpense.note});
  amount.addEventListener('input', () => { draftExpense.amount = amount.value; });
  note.addEventListener('input', () => { draftExpense.note = note.value; });
  return h('form',{class:'card expense-form', onsubmit:e => {
    e.preventDefault();
    const value = Number(amount.value);
    if (amount.value === '' || !Number.isFinite(value) || value < 0 || value > 1e8){
      toast('Enter an amount from NPR 0 to NPR 100,000,000.');
      amount.focus();
      return;
    }
    addExpense(day, Math.round(value), note.value);
  }},
    h('h3',null,title),
    h('div',{class:'expense-fields'},
      h('div',{class:'field'}, h('label',{for:amount.id}, 'Amount (NPR)'), amount),
      h('div',{class:'field'}, h('label',{for:note.id}, 'Note (optional)'), note)),
    h('button',{class:'btn primary', type:'submit'}, 'Add expense'));
}
function expenseList(day, title){
  const expenses = (state.settings.items || {})[day] || [];
  const rows = expenses.slice().reverse().map(item => h('li',{class:'expense-item'},
    h('span',{class:'expense-description', translate:item.note ? 'no' : null}, item.note || 'Expense'),
    h('span',null,npr(item.amount)),
    h('button',{class:'btn small', type:'button', onclick:() => deleteExpense(day, item.id)}, 'Delete')));
  return h('section',{class:'card expense-list', 'aria-labelledby':'expense-list-' + day},
    h('h2',{id:'expense-list-' + day},title),
    rows.length ? h('ul',null,rows) : h('p',{class:'empty-expenses'},'No itemised expenses logged yet.'));
}
function renderExpenses(){
  const today = todayKey(), yesterday = addDays(today, -1);
  const live = liveBudget(state.settings, today);
  const summary = h('div',{class:'card expense-summary'},
    h('div',null,h('h2',null,'Spent so far'),h('p',{class:'amt'},npr(live ? live.spent : Spending.total(state.settings.spent, state.settings.items, today)))),
    h('div',null,h('h2',null,'Today’s budget'),h('p',{class:'amt'},live ? npr(live.plan.budget) : 'Set a budget in Money')),
    h('div',null,h('h2',null,'Remaining'),h('p',{class:'amt'},live ? remainingLabel(live.remaining) : '—')),
    live ? h('p',{class:'expense-split'},'Afternoon ' + npr(live.split.afternoon) + ' · Evening ' + npr(live.split.evening)) : null);
  const yesterdayTotal = Spending.total(state.settings.spent, state.settings.items, yesterday);
  const yesterdayHeading = h('h2',{class:'expense-yesterday-title'}, 'Yesterday',
    state.settings.spent[yesterday] != null || ((state.settings.items || {})[yesterday] || []).length > 0
      ? h('span',{class:'of'}, ' · ' + npr(yesterdayTotal) + ' spent') : null);
  return [
    h('div',{class:'headrow'},h('div',null,h('h1',null,'Expenses'),h('p',{class:'lede'},'Log spending as it happens. Entries are saved privately on this device or inside your encrypted account data.'))),
    summary,
    expenseForm(today,'Add an expense today'),
    expenseList(today,'Today'),
    h('section',{class:'expense-yesterday'},yesterdayHeading,expenseForm(yesterday,'Add an expense to yesterday'),expenseList(yesterday,'Yesterday’s expenses'))
  ];
}
/* ---------- Money tab: every money prompt and setting in one place ---------- */
const moneyDraft = {}; // what's typed in the money fields, kept while the screen redraws
function coverText(RW){
  const lo = RW.fewestRestDays, hi = RW.mostRestDays;
  return hi > lo ? lo + ' to ' + hi + ' hard days' : lo + ' hard day' + (lo === 1 ? '' : 's');
}
function bufferCard(P){
  const st = state.settings;
  const pct = st.billsGoal ? Math.min(100, Math.round(st.buffer / st.billsGoal * 100)) : 0;
  const RW = Runway.runway(st), ranged = RW.mostRestDays > RW.fewestRestDays;
  const status = !P ? null
    : P.gap === 0 ? h('span',{class:'ok'}, 'Buffer could cover this week’s possible hard days')
    : P.capped ? h('span',{class:'warn'}, 'This week may not cover the full buffer gap. You can adjust the plan or buffer.')
    : h('span',{class:'warn'}, 'Buffer is short by ' + npr(P.gap) + ' against the possible hard-day amount. You can adjust the plan or buffer.');
  const adjust = DEMO ? null : h('div',{class:'bufadjust'},
    h('div',{class:'field'}, h('label',{for:'mAdjust'}, 'Amount to add or take (NPR)'),
      h('input',{id:'mAdjust', type:'number', min:'0', step:'10', inputmode:'numeric', 'data-fid':'m-adjust', value: moneyDraft.adjust || '',
        oninput: e => { moneyDraft.adjust = e.target.value; }})),
    h('div',{class:'row'},
      h('button',{class:'btn primary', type:'button', 'data-fid':'m-add', onclick: () => adjustBuffer(1)}, 'Add amount'),
      h('button',{class:'btn', type:'button', 'data-fid':'m-take', onclick: () => adjustBuffer(-1)}, 'Take amount'),
      undoStack.length ? h('button',{class:'btn', type:'button', 'data-fid':'m-undo', disabled: undoBusy || null, onclick: undoLastChange,
        'aria-label': 'Undo last change: ' + undoStack[undoStack.length - 1].label}, 'Undo last change') : null),
    h('p',{class:'parsenote', id:'moneyError', role:'alert', style:'color:var(--danger)'}, ''));
  return h('section',{class:'card buffer', 'aria-labelledby':'bufTitle'},
    h('div',null,
      h('h2',{id:'bufTitle', class:'cardtitle'}, 'Hard-day savings buffer'),
      h('p',{class:'amt'}, npr(st.buffer), h('span',{class:'of'}, ' of ' + npr(st.billsGoal) + ' rent & bills goal (' + pct + '%)')),
      h('div',{class:'progress', role:'progressbar', 'aria-valuemin':'0', 'aria-valuemax':'100', 'aria-valuenow':String(pct), 'aria-label':'Buffer progress'}, h('i',{style:'width:' + pct + '%'})),
      h('div',{style:'font-size:.9rem;margin-bottom:6px'}, 'Covers ' + coverText(RW) + ' at ' + (ranged ? npr(RW.restDayCostLow) + ' to ' + npr(RW.restDayCost) : npr(st.dailyEarn)) + '/day'),
      Runway.leaveLeft(st, Runway.monthOf(todayKey())) > 0 ? h('div',{style:'font-size:.9rem;margin-bottom:6px'}, 'Plus ' + Runway.leaveLeft(st, Runway.monthOf(todayKey())) + ' paid leave day' + (Runway.leaveLeft(st, Runway.monthOf(todayKey())) === 1 ? '' : 's') + ' left this month') : null,
      RW.monthlyMustPay > st.billsGoal ? h('div',{style:'font-size:.9rem;margin-bottom:6px'}, 'Covers about ' + RW.essentialDays + ' day' + (RW.essentialDays === 1 ? '' : 's') + ' of essentials (bills, medication, therapy, transport)') : null,
      status),
    adjust);
}
/* Paid leave and overtime: a paid leave day costs no wages; overtime pay can go to the buffer. */
function payCard(){
  const st = state.settings, month = Runway.monthOf(todayKey()), t = todayKey();
  const per = Math.floor(Runway.num(st.paidLeaveDays)), left = Runway.leaveLeft(st, month);
  const onLeave = Runway.leaveDates(st, month).includes(t);
  const ot = Runway.overtimeThisMonth(st, month), rate = Runway.num(st.overtimeRate);
  const leave = per > 0
    ? h('div',null,
        h('p',{class:'amt'}, String(left), h('span',{class:'of'}, (left === 1 ? ' paid leave day' : ' paid leave days') + ' left this month, out of ' + per)),
        h('p',{class:'paynote'}, 'A rest day on paid leave costs no wages.' + (st.dailyEarn > 0 ? ' After that, each rest day costs about ' + npr(st.dailyEarn) + ' in unpaid wages.' : '')),
        DEMO ? null : onLeave
          ? h('div',{class:'row'}, h('span',{class:'ok'}, 'Today is paid leave'),
              h('button',{class:'linkbtn', type:'button', 'data-fid':'m-leave-off', onclick: () => takeLeaveToday(false)}, 'Not on leave today'))
          : h('button',{class:'btn', type:'button', 'data-fid':'m-leave', disabled: left < 1 || null, onclick: () => takeLeaveToday(true)}, 'I’m on paid leave today'))
    : h('p',{class:'paynote'}, 'Every rest day is unpaid' + (st.dailyEarn > 0 ? ', about ' + npr(st.dailyEarn) + ' in lost wages.' : '.') + ' If your job gives paid leave, add how many days a month under Your money details.');
  const overtime = h('div',null,
    ot > 0 ? h('p',{class:'paynote'}, 'Overtime this month: ' + npr(ot) + ' at ' + npr(rate) + ' an hour') : null,
    overtimeQuestion('money'));
  return h('section',{class:'card', 'aria-labelledby':'payTitle'},
    h('h2',{id:'payTitle', class:'cardtitle'}, 'Paid leave and overtime'), leave, overtime);
}
async function takeLeaveToday(on){
  const before = stateSnapshot(), st = state.settings, month = Runway.monthOf(todayKey()), t = todayKey();
  if (st.leaveMonth !== month){ st.leaveMonth = month; st.leaveUsed = 0; st.leaveDates = []; }
  const dates = st.leaveDates || [];
  if (on && !dates.includes(t)){
    if (Runway.leaveLeft(st, month) < 1) return;
    st.leaveDates = dates.concat(t); st.leaveUsed = Runway.num(st.leaveUsed) + 1;
    st.overrides[t] = 'rest';
  } else if (!on && dates.includes(t)){
    st.leaveDates = dates.filter(d => d !== t); st.leaveUsed = Math.max(0, Runway.num(st.leaveUsed) - 1);
  } else return;
  if (!await saveUndoableSettings(before, 'paid leave')) return;
  toast(on ? 'Today is paid leave and set as a rest day' : 'Paid leave removed for today');
  await refresh();
}
/* "Did you do overtime today?" Asked on Check-in after checking in (until answered for the day,
   or until the person turns it off) and always available on Money. */
const otAsk = { yes: false };
function overtimeQuestion(where){
  if (DEMO || (API.on && !API.user)) return null;
  const st = state.settings, t = todayKey(), rate = Runway.num(st.overtimeRate);
  const answered = st.overtimeDay === t;
  if (where === 'checkin' && (answered || st.overtimeOff || !state.checkins[t])) return null;
  const wrap = (...kids) => where === 'checkin'
    ? h('section',{class:'card', 'aria-labelledby':'otTitle'}, h('h2',{id:'otTitle', class:'cardtitle'}, 'Did you do overtime today?'), ...kids)
    : h('div',{class:'otask'}, h('h3',{class:'ottitle'}, 'Did you do overtime today?'), ...kids);
  const turnOn = st.overtimeOff ? h('button',{class:'linkbtn', type:'button', 'data-fid':'ot-on', onclick: () => setOvertimeOff(false)}, 'Ask me after check-in again') : null;
  if (answered && !otAsk.yes){
    const hrs = Runway.num(st.overtimeDayHours);
    return wrap(h('p',{class:'paynote'}, hrs > 0 ? 'You logged ' + hrs + ' hour' + (hrs === 1 ? '' : 's') + ' of overtime today.' : 'No overtime today.'),
      h('div',{class:'row'}, h('button',{class:'linkbtn', type:'button', 'data-fid':'ot-more', onclick: () => { otAsk.yes = true; render(); }}, 'Add overtime hours'), turnOn));
  }
  if (!otAsk.yes) return wrap(
    h('div',{class:'row'},
      h('button',{class:'btn primary', type:'button', 'data-fid':'ot-yes-' + where, onclick: () => { otAsk.yes = true; render(); }}, 'Yes, I did'),
      h('button',{class:'btn', type:'button', 'data-fid':'ot-no-' + where, onclick: answerNoOvertime}, 'No, not today'),
      where === 'checkin' ? h('button',{class:'linkbtn', type:'button', 'data-fid':'ot-off', onclick: () => setOvertimeOff(true)}, 'Don’t ask after check-in') : turnOn));
  const field = (id, key, label, step, max) => h('div',{class:'field'}, h('label',{for:id}, label),
    h('input',{id, type:'number', min:'0', max: max || null, step, inputmode:'decimal', 'data-fid':'f-' + id, value: moneyDraft[key] || '',
      oninput: e => { moneyDraft[key] = e.target.value; }}));
  return wrap(
    field('otHours-' + where, 'otHours', 'How many hours of overtime?', '0.5', '24'),
    rate > 0 ? h('p',{class:'paynote'}, 'At ' + npr(rate) + ' an hour') : field('otRateAsk-' + where, 'otRateAsk', 'How much are you paid per overtime hour? (NPR)', '10'),
    h('div',{class:'row'},
      h('button',{class:'btn primary', type:'button', 'data-fid':'ot-add-' + where, onclick: () => logOvertime(where)}, 'Add overtime pay'),
      h('button',{class:'linkbtn', type:'button', 'data-fid':'ot-cancel-' + where, onclick: () => { otAsk.yes = false; render(); }}, 'Cancel')),
    h('p',{class:'parsenote', id:'otError', role:'alert', style:'color:var(--danger)'}, ''));
}
async function answerNoOvertime(){
  const before = stateSnapshot(), st = state.settings;
  if (st.overtimeDay !== todayKey()){ st.overtimeDay = todayKey(); st.overtimeDayHours = 0; }
  if (!await saveUndoableSettings(before, 'overtime')) return;
  otAsk.yes = false; toast('Noted: no overtime today'); render();
}
async function setOvertimeOff(off){
  const before = stateSnapshot();
  state.settings.overtimeOff = off;
  if (!await saveUndoableSettings(before, 'overtime')) return;
  toast(off ? 'You can still log overtime in Money' : 'Spoon Bank will ask after each check-in'); render();
}
async function logOvertime(where){
  const error = $('#otError'), hours = Number(moneyDraft.otHours), st = state.settings;
  const say = m => { if (error) error.textContent = m; };
  if (!Number.isFinite(hours) || hours <= 0 || hours > 24) return say('Enter the overtime hours, between 0.5 and 24.');
  let rate = Runway.num(st.overtimeRate);
  if (!(rate > 0)){
    rate = Number(moneyDraft.otRateAsk);
    if (!Number.isFinite(rate) || rate <= 0) return say('Enter what you’re paid per overtime hour.');
  }
  const before = stateSnapshot(), t = todayKey(), month = Runway.monthOf(t);
  const pay = Math.round(hours * rate);
  st.overtimeRate = rate;
  if (st.overtimeMonth !== month){ st.overtimeMonth = month; st.overtimeTotal = 0; }
  st.overtimeTotal = Runway.num(st.overtimeTotal) + pay;
  st.overtimeDayHours = Math.min(24, (st.overtimeDay === t ? Runway.num(st.overtimeDayHours) : 0) + hours);
  st.overtimeDay = t;
  if (!await saveUndoableSettings(before, 'overtime')) return;
  delete moneyDraft.otHours; delete moneyDraft.otRateAsk; otAsk.yes = false;
  moneyDraft.adjust = String(pay);
  toast('Added ' + npr(pay) + ' overtime pay. ' + (where === 'money' ? 'It’s filled in under the buffer if you want to save it.' : 'Open Money if you want to save it in your buffer.'));
  await refresh();
}
function moneyDetails(){
  if (DEMO) return null;
  const st = state.settings;
  const field = (id, key, label, hint, step, value) => h('div',{class:'field'},
    h('label',{for:id}, label),
    h('input',{id, type:'number', min:'0', step, inputmode:'numeric', 'data-fid':'f-' + id,
      value: key in moneyDraft ? moneyDraft[key] : value, oninput: e => { moneyDraft[key] = e.target.value; }}),
    h('small',null, hint));
  return h('section',{class:'card', 'aria-labelledby':'detailsTitle'},
    h('h2',{id:'detailsTitle', class:'cardtitle'}, 'Your money details'),
    field('mEarn', 'earn', 'What you earn on a full work day (NPR)', 'A hard day costs about this much, so it helps size your buffer.', '100', st.dailyEarn),
    field('mGoal', 'goal', 'Monthly rent & bills (NPR)', 'Your buffer goal and fallback for the daily allowance.', '500', st.billsGoal),
    field('mBudget', 'budget', 'Daily spending allowance (NPR)', 'Leave empty or enter 0 to use monthly bills ÷ 30.', '10', st.dailyBudget || ''),
    field('mEarnLow', 'earnLow', 'What you earn on a bad week, per day (NPR)', 'Optional. Must be lower than your full-day earnings. It shows a range of hard days your buffer covers.', '100', st.dailyEarnLow || ''),
    field('mLeave', 'leave', 'Paid leave days per month', 'Optional. Rest days up to this number each month are paid, so they don’t cut your wages. Leave empty if you’re paid only for days you work.', '1', st.paidLeaveDays || ''),
    field('mLeaveUsed', 'leaveUsed', 'Paid leave already used this month', 'Starts again from 0 each month.', '1', Runway.leaveUsed(st, Runway.monthOf(todayKey())) || ''),
    field('mOtRate', 'otRate', 'Overtime pay per hour (NPR)', 'Optional. Lets you log overtime hours and see the extra pay.', '10', st.overtimeRate || ''),
    field('mMed', 'med', 'Monthly medication (NPR)', 'Optional. Counted with your bills, not with the cost of a rest day.', '100', st.medication || ''),
    field('mTher', 'ther', 'Monthly therapy or treatment (NPR)', 'Optional. Counted with your bills.', '100', st.therapy || ''),
    field('mTrans', 'trans', 'Monthly transport for care (NPR)', 'Optional. Counted with your bills.', '100', st.transport || ''),
    h('p',{class:'moneynote'}, API.on && API.user
      ? '🔒 Only you can see these amounts. They’re encrypted with your password before they leave this device.'
      : 'Saved only on this device.'),
    h('button',{class:'btn primary', type:'button', 'data-fid':'m-save', onclick: saveMoneySettings}, 'Save money settings'));
}
async function saveMoneySettings(){
  const before = stateSnapshot(), st = state.settings;
  const amount = (key, fallback) => {
    if (!(key in moneyDraft)) return fallback;
    const raw = moneyDraft[key];
    if (raw === '') return 0;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  };
  st.dailyEarn = amount('earn', st.dailyEarn);
  st.billsGoal = amount('goal', st.billsGoal);
  st.dailyBudget = amount('budget', st.dailyBudget);
  st.dailyEarnLow = amount('earnLow', st.dailyEarnLow);
  st.medication = amount('med', st.medication);
  st.therapy = amount('ther', st.therapy);
  st.transport = amount('trans', st.transport);
  st.paidLeaveDays = Math.min(31, Math.floor(amount('leave', st.paidLeaveDays)));
  if ('leaveUsed' in moneyDraft){
    const month = Runway.monthOf(todayKey());
    if (st.leaveMonth !== month){ st.leaveMonth = month; st.leaveDates = []; }
    st.leaveUsed = Math.min(31, Math.floor(amount('leaveUsed', 0)));
    if (st.leaveDates.length > st.leaveUsed) st.leaveDates = st.leaveDates.slice(0, st.leaveUsed);
  }
  st.overtimeRate = amount('otRate', st.overtimeRate);
  if (!await saveUndoableSettings(before, 'money settings')) return;
  delete moneyDraft.earn; delete moneyDraft.goal; delete moneyDraft.budget; delete moneyDraft.earnLow; delete moneyDraft.med; delete moneyDraft.ther; delete moneyDraft.trans;
  delete moneyDraft.leave; delete moneyDraft.leaveUsed; delete moneyDraft.otRate;
  toast('Money settings saved'); await refresh();
}
function renderMoney(){
  const head = h('div',{class:'headrow'}, h('div',null,
    h('h1',null,'Money'),
    h('p',{class:'lede'}, 'Your daily spending plan and savings buffer, together in one place.')));
  return [head, sampleBanner(),
    DEMO ? h('p',{class:'banner'}, 'In Maya’s demo you can look around Money, but amounts can’t be changed.') : null,
    spendPrompt(), budgetCard(), payCard(), bufferCard(derived.plan), moneyDetails()];
}

function render(){
  // remember which control had keyboard focus, so it keeps focus after the screen updates
  const fid = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.fid : null;
  const gate = API.on && !DEMO && (!API.user || !!resetParams);
  const locked = !gate && API.on && !DEMO && MONEY.locked;
  $('#claudePrivacyNotice').hidden = view !== 'checkin';
  document.querySelector('.tabs').hidden = gate || locked;
  document.querySelectorAll('.tab').forEach(b => {
    b.hidden = DEMO && b.dataset.view === 'expenses';
  });
  $('#openSettings').hidden = gate || locked;
  const undoButton = $('#undoChange');
  undoButton.hidden = gate || locked || DEMO || !undoStack.length;
  undoButton.disabled = undoBusy;
  undoButton.setAttribute('aria-label', undoStack.length ? 'Undo last change: ' + undoStack[undoStack.length - 1].label : 'Undo last change');
  updateWho();
  if (locked){ $('#sync').textContent = 'Locked'; document.title = 'Unlock – Spoon Bank'; $('#main').replaceChildren(...renderUnlock()); const u = $('#uPass'); if (u) u.focus(); return; }
  if (gate){ $('#sync').textContent = 'Not signed in'; document.title = 'Sign in – Spoon Bank'; $('#main').replaceChildren(...renderAuth()); return; }
  document.querySelectorAll('.tab').forEach(b => b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'));
  const main = $('#main');
  const kids = view === 'forecast' ? renderForecast() : view === 'week' ? renderWeek() : view === 'money' ? renderMoney() : view === 'expenses' ? renderExpenses() : renderCheckin();
  document.title = ({checkin:'Check-in', forecast:'Patterns', week:'Week plan', money:'Money', expenses:'Expenses'})[view] + (DEMO ? ' (demo)' : '') + ' – Spoon Bank';
  main.replaceChildren(...kids.filter(Boolean));
  if (fid){ const el = document.querySelector('[data-fid="' + fid + '"]'); if (el) el.focus(); }
}
// after switching tabs, move focus to the new page's heading so screen readers announce it
function focusHeading(){ const t = document.querySelector('main h1'); if (t){ t.setAttribute('tabindex','-1'); t.focus({preventScroll:true}); } }
function go(v){
  if (!['checkin','forecast','week','money','expenses'].includes(v) || (DEMO && v === 'expenses')) return;
  view = v;
  if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
  render(); window.scrollTo(0,0); focusHeading();
}

/* ---------- actions ---------- */
function syncDraftFromToday(){ const c = state.checkins[todayKey()]; if (c){ draft.energy = c.energy; draft.pain = c.pain; draft.focus = c.focus; } }
function newExpenseId(){
  return window.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
}
async function addExpense(day, amount, note){
  if (DEMO || (day !== todayKey() && day !== addDays(todayKey(), -1))) return;
  const before = stateSnapshot();
  const result = Spending.addItem(state.settings.items, state.settings.spent, day, {
    id:newExpenseId(), amount, note:String(note || '').trim().slice(0,40)
  });
  if (!result.added){ toast('This day already has 30 expenses, or the amount is invalid.'); return; }
  state.settings.items = result.items;
  state.settings.spent = result.spent;
  if (!await saveUndoableSettings(before, 'expense')) return;
  renderExpenses._drafts[day] = { amount:'', note:'' };
  toast('Expense added');
  await refresh();
}
async function deleteExpense(day, id){
  if (DEMO) return;
  const before = stateSnapshot();
  const result = Spending.deleteItem(state.settings.items, state.settings.spent, day, id);
  if (!result.deleted) return;
  state.settings.items = result.items;
  state.settings.spent = result.spent;
  if (!await saveUndoableSettings(before, 'expense')) return;
  toast('Expense deleted');
  await refresh();
}
async function saveDayLog(){
  const body = {};
  if (state.settings.trackSleep){
    const rawHours = $('#sleepHours').value.trim();
    body.sleep_hours = rawHours === '' ? null : Number(rawHours);
    const quality = document.querySelector('input[name="sleepQuality"]:checked');
    body.sleep_quality = quality ? Number(quality.value) : null;
  }
  await persistDayLog(body);
}
// Hands-free check-in: save last night's sleep hours, keeping any sleep quality already logged today.
async function saveSleepHours(hours){
  if (!state.settings.trackSleep) return;
  await persistDayLog({ sleep_hours: hours });
}
async function persistDayLog(body){
  const day = todayKey(), before = stateSnapshot();
  if (Object.values(body).every(value => value == null) && !state.daylogs[day]) return;
  try{
    if (DEMO){
      const merged = { ...(state.daylogs[day] || {}), date:day, ...body };
      const cleaned = cleanDayLog(merged);
      if (cleaned) state.daylogs[day] = cleaned; else delete state.daylogs[day];
    } else if (API.on && API.user){
      const saved = await api('/api/daylogs/' + day + '/?' + tq(), { method:'PUT', body });
      const cleaned = cleanDayLog(saved);
      if (cleaned) state.daylogs[day] = cleaned; else delete state.daylogs[day];
    } else {
      const cleaned = cleanDayLog({ ...(state.daylogs[day] || {}), date:day, ...body });
      if (cleaned) state.daylogs[day] = cleaned; else delete state.daylogs[day];
      saveLocal();
      await cloudSetDayLog(day, state.daylogs[day]);
    }
  }catch(e){ toast(e.message); return; }
  dayLogDraft = null; dayLogDraftDate = '';
  if (!DEMO) rememberUndo(before, 'sleep log');
  toast('Sleep saved');
  await refresh();
}
async function clearDayLog(){
  const day = todayKey(), before = stateSnapshot();
  if (!hasSleepEntry(state.daylogs[day])) return;
  const body = { sleep_hours:null, sleep_quality:null };
  try{
    if (DEMO){
      const cleaned = cleanDayLog({ ...state.daylogs[day], ...body });
      if (cleaned) state.daylogs[day] = cleaned; else delete state.daylogs[day];
    } else if (API.on && API.user){
      const saved = await api('/api/daylogs/' + day + '/?' + tq(), { method:'PUT', body });
      const cleaned = cleanDayLog(saved);
      if (cleaned) state.daylogs[day] = cleaned; else delete state.daylogs[day];
    } else {
      const cleaned = cleanDayLog({ ...state.daylogs[day], ...body });
      if (cleaned) state.daylogs[day] = cleaned; else delete state.daylogs[day];
      saveLocal();
      await cloudSetDayLog(day, state.daylogs[day]);
    }
  }catch(e){ toast(e.message); return; }
  dayLogDraft = null; dayLogDraftDate = '';
  if (!DEMO) rememberUndo(before, 'sleep log');
  toast('Sleep log cleared');
  await refresh();
}
async function saveCheckin(){
  const before = stateSnapshot(), wasCheckedIn = !!state.checkins[todayKey()];
  let c = { date: todayKey(), energy: draft.energy, pain: draft.pain, focus: draft.focus, source: draft.source, at: Date.now() };
  if (DEMO){
    state.checkins[c.date] = c; DEMO.today = { energy: c.energy, pain: c.pain, focus: c.focus, source: c.source };
  } else if (API.on && API.user){
    try{ c = cleanCheckin(await api('/api/checkins/' + c.date + '/?' + tq(), { method:'PUT', body: c })) || c; }
    catch(e){ toast(e.message); return; }
    state.checkins[c.date] = c;
  } else {
    state.checkins[c.date] = c;
    saveLocal(); cloudSetCheckin(c);
  }
  if (!DEMO) rememberUndo(before, wasCheckedIn ? 'today’s check-in' : 'check-in');
  renderCheckin._note = '';
  toast((DEMO ? 'Demo check-in: ' : 'Saved today’s check-in: ') + spoonsOf(c) + '/10 spoons');
  await refresh();
}
async function changeBuffer(delta, msg){
  const before = stateSnapshot();
  state.settings.buffer = Math.max(0, state.settings.buffer + delta);
  if (!await saveUndoableSettings(before, 'buffer balance')) return false;
  toast(msg); await refresh();
  return true;
}
async function adjustBuffer(direction){
  if (DEMO) return;
  const input = $('#mAdjust'), error = $('#moneyError');
  const value = Number(input.value);
  if (input.value === '' || !Number.isFinite(value) || value <= 0){
    error.textContent = 'Enter an amount greater than 0.';
    input.focus();
    return;
  }
  const amount = Math.round(value);
  if (amount <= 0){ error.textContent = 'Enter an amount greater than 0.'; input.focus(); return; }
  const actual = direction > 0 ? amount : Math.min(amount, state.settings.buffer);
  if (!actual){ error.textContent = 'There is no money in the buffer to take.'; return; }
  const msg = (direction > 0 ? 'Added ' : 'Took ') + npr(actual) + (direction > 0 ? ' to' : ' from') + ' your buffer';
  moneyDraft.adjust = '';
  if (!await changeBuffer(direction * actual, msg)) moneyDraft.adjust = input.value;
}
async function setOverride(date, type){
  const before = stateSnapshot();
  if (type) state.settings.overrides[date] = type; else delete state.settings.overrides[date];
  if (!await saveUndoableSettings(before, 'week plan')) return;
  await refresh();
}
async function writeCheckin(date, checkin){
  await api('/api/checkins/' + date + '/?' + tq(), {
    method:checkin ? 'PUT' : 'DELETE',
    body:checkin || undefined
  });
}
async function writeDayLog(date, log){
  await api('/api/daylogs/' + date + '/?' + tq(), {
    method:log ? 'PUT' : 'DELETE',
    body:log || undefined
  });
}
async function restoreState(snapshot){
  const current = stateSnapshot();
  if (API.on && API.user){
    const dates = [...new Set([...Object.keys(current.checkins), ...Object.keys(snapshot.checkins)])].sort();
    const daylogDates = [...new Set([...Object.keys(current.daylogs), ...Object.keys(snapshot.daylogs)])].sort();
    const applied = [];
    const appliedDayLogs = [];
    try{
      for (const date of dates){
        const previous = current.checkins[date], next = snapshot.checkins[date];
        if (JSON.stringify(previous) === JSON.stringify(next)) continue;
        await writeCheckin(date, next);
        applied.push(date);
      }
      for (const date of daylogDates){
        const previous = current.daylogs[date], next = snapshot.daylogs[date];
        if (JSON.stringify(previous) === JSON.stringify(next)) continue;
        await writeDayLog(date, next);
        appliedDayLogs.push(date);
      }
      state.settings = snapshot.settings;
      if (!await saveSettings()) throw new Error('Your settings could not be restored.');
      state.checkins = snapshot.checkins;
      state.daylogs = snapshot.daylogs;
    }catch(error){
      state.settings = current.settings;
      let rollbackFailed = false;
      for (const date of appliedDayLogs.reverse()){
        try{ await writeDayLog(date, current.daylogs[date]); }
        catch(e){ rollbackFailed = true; }
      }
      for (const date of applied.reverse()){
        try{ await writeCheckin(date, current.checkins[date]); }
        catch(e){ rollbackFailed = true; }
      }
      if (!await saveSettings()) rollbackFailed = true;
      state.checkins = current.checkins;
      state.daylogs = current.daylogs;
      if (rollbackFailed) throw new Error('Undo was only partly saved. Please check your data.');
      throw error;
    }
  } else {
    state = snapshot;
    saveLocal();
    if (cloud && !await cloudReplaceAll()){
      state = current;
      saveLocal();
      await cloudReplaceAll();
      throw new Error('Your changes could not be restored from cloud storage.');
    }
  }
  syncDraftFromToday();
  renderCheckin._text = ''; renderCheckin._note = '';
  await refresh();
}
async function undoLastChange(){
  if (undoBusy || !undoStack.length || DEMO) return;
  const item = undoStack[undoStack.length - 1], current = stateSnapshot();
  undoBusy = true; render();
  try{
    await restoreState(item.snapshot);
    undoStack.pop();
    toast('Undid ' + item.label);
  }catch(error){
    state = current;
    toast('Could not undo: ' + error.message);
  }finally{
    undoBusy = false; render();
  }
}

/* words -> levels */
// Offline copy of keyword_parse in backend/core/parsing.py. Keep the two in step
// (frontend/tests/parse.test.js runs the same sentences as backend/core/test_parsing.py).
const LP = {
  negators: new Set(['not','no','never','hardly','without','cannot','neither','cant','dont','isnt','wont','aint']),
  fillers: new Set(['at','all','so','very','really','feeling','feel','feels','felt','that','too','quite','particularly','exactly','especially','even','actually','truly','any','more','longer','am','is','are','i','im',"i'm",'i’m','it','its',"it's",'it’s','be','been','a','bit']),
  postNeg: new Set(['छैन','छैनन्','लागेन','chaina','chhaina','lagena']),
  swaps: [['a great deal of','a lot of'],['great deal of','a lot of'],['great pain','severe pain'],['strong pain','severe pain']],
  words: {
    energy: {
      1: ['exhausted','drained','tired','fatigue','wiped','no energy',"can't get out of bed",'can’t get out of bed','cant get out of bed',"can't get up",'can’t get up','cant get up','bedridden','thakai','thakeko','thaki','sakdina','gale','थाक','थका'],
      3: ['energetic','full of energy','great','fresh','strong','ramro','fit ','फुर्ती','राम्रो','जोसिलो'],
      2: ['okay','ok ','fine','so-so','so so','thikai','thik','ठीक']
    },
    pain: {
      1: ['no pain','pain free','pain-free','not in pain','dukhdaina','dukheko chaina','dukhena','mild pain','little pain','slight pain','bit of pain','दुख्दैन','दुखाइ छैन','दुखेको छैन'],
      2: ['some pain','moderate pain','achy','aching','sore'],
      3: ['lots of pain','lot of pain','severe','bad pain','really hurts','flare','dukhyo','dukheko','migraine','दुख्यो','दुखेको','दुखाइ','पीडा']
    },
    focus: {
      1: ['brain fog','foggy','buffering',"can't focus",'can’t focus','cant focus','scattered','distracted','dimag chaldaina','ध्यान दिन सक्दिन','दिमाग चल्दैन','ध्यान लाग्दैन'],
      3: ['sharp','focused','clear head','clear-headed','clear headed','locked in']
    }
  },
  flip: { energy: {1:2, 2:1, 3:1}, pain: {1:2, 2:1, 3:2}, focus: {1:2, 2:2, 3:1} },
  order: { energy: [1,3,2], pain: [1,2,3], focus: [1,3,2] }
};
function lpNegated(before, after){
  if (after.split(/\s+/).filter(Boolean).slice(0, 2).some(t => LP.postNeg.has(t))) return true;
  const toks = before.split(/\s+/).filter(Boolean).slice(-6);
  for (let i = toks.length - 1; i >= 0; i--){
    const t = toks[i];
    if (LP.fillers.has(t)) continue;
    return LP.negators.has(t) || t.endsWith("n't") || t.endsWith('n’t');
  }
  return false;
}
function lpLevels(clauses, words, flip){
  const found = new Set();
  for (const s of clauses){
    for (const key of Object.keys(words)){
      const level = Number(key);
      for (const w of words[key]){
        let start = 0;
        for (;;){
          const i = s.indexOf(' ' + w, start);
          if (i < 0) break;
          const j = i + 1 + w.length;
          found.add(lpNegated(s.slice(0, i), s.slice(j)) ? flip[level] : level);
          start = i + 1;
        }
      }
    }
  }
  return found;
}
function localParse(text){
  let t = text.toLowerCase();
  LP.swaps.forEach(([a, b]) => { t = t.split(a).join(b); });
  const clean = c => ' ' + c.replace(/[^a-z\u0900-\u097f\s/'’-]/g,' ').replace(/\s+/g,' ').trim() + ' ';
  const s = clean(t);
  const clauses = t.split(/[,.;:!?\n]|\bbut\b|\band\b|\bthough\b/).filter(c => c && c.trim()).map(clean);
  const out = {};
  const direct = (field) => {
    let m = s.match(new RegExp('(high|medium|mid|moderate|low|little|lots of|a lot of)\\s+(?:of\\s+)?' + field));
    if (m) return m[1];
    m = s.match(new RegExp(field + '\\s+(?:is\\s+|feels\\s+)?(high|medium|mid|moderate|low)'));
    return m ? m[1] : null;
  };
  const map = w => ({high:3,'lots of':3,'a lot of':3,medium:2,mid:2,moderate:2,low:1,little:1})[w];
  const fields = ['energy','pain','focus'];
  fields.forEach(f => { const d = direct(f); if (d) out[f] = map(d); });
  fields.forEach(f => {
    if (out[f] != null) return;
    const found = lpLevels(clauses, LP.words[f], LP.flip[f]);
    for (const lvl of LP.order[f]){ if (found.has(lvl)){ out[f] = lvl; break; } }
  });
  return out;
}
async function aiParse(text){
  if (!sample) return null;
  const prompt = 'You read a short daily check-in from someone whose energy changes day to day (for example chronic illness or disability). It may be in English, Nepali (Devanagari) or Romanized Nepali; for example "thakai lagyo" means "I feel tired", "dukhyo" means "it hurts", "ramro chha" means "it is good". Rate three things as "low", "medium" or "high", or null if the text says nothing about it: energy (how much energy they have), pain (how much pain they feel), focus (how clear their thinking is). Reply with JSON only, like {"energy":"low","pain":"high","focus":null}.\n\nCheck-in: """' + text.slice(0, 600) + '"""';
  const r = await withTimeout(sample.json(prompt, { modelTier:'quick' }), 15000);
  if (!r || typeof r !== 'object') return null;
  const out = {};
  ['energy','pain','focus'].forEach(f => { const i = LV.indexOf(String(r[f]||'').toLowerCase()); if (i >= 0) out[f] = i+1; });
  return out;
}
async function parseText(text){
  text = (text || '').trim();
  if (!text){ renderCheckin._note = 'Type or say how you feel first.'; render(); return; }
  const btn = $('#parseBtn'); if (btn){ btn.disabled = true; btn.textContent = 'Reading…'; }
  let res = null, by = 'keywords';
  try{
    if (API.on && API.user){
      const r = await api('/api/parse/', { method:'POST', body:{ text } });
      res = {}; ['energy','pain','focus'].forEach(f => { if (r[f]) res[f] = r[f]; });
      by = r.by; if (!Object.keys(res).length) res = null;
    } else {
      res = await aiParse(text); if (res && Object.keys(res).length) by = 'Claude'; else res = null;
    }
  }catch(e){ res = null; }
  if (!res) res = localParse(text);
  const got = ['energy','pain','focus'].filter(f => res[f] != null);
  if (!got.length){
    renderCheckin._note = 'Couldn’t pick out energy, pain or focus. Try words like “tired”, “no pain” or “foggy”, or tap the buttons.';
  } else {
    got.forEach(f => draft[f] = res[f]);
    draft.source = 'voice';
    const missing = ['energy','pain','focus'].filter(f => !got.includes(f));
    renderCheckin._note = 'Filled in ' + got.join(', ') + (by === 'Claude' ? ' (understood by Claude)' : '') + '.' + (missing.length ? ' Tap to set ' + missing.join(' and ') + '.' : ' Check it, then save.');
  }
  render();
}
function toggleVoice(){
  if (!dict) return;
  if (listening){
    dict.stop().then(() => parseText(renderCheckin._text)).catch(()=>{});
    return;
  }
  dict.start().catch(e => {
    const code = e && e.code;
    if (code === 'not_granted' || code === 'unavailable'){ dict = null; renderCheckin._note = 'Voice isn’t available here. Type instead, or tap the buttons.'; }
    else if (code === 'dismissed') renderCheckin._note = 'Voice needs your permission. Press the button again to allow it.';
    else if (code !== 'stopped') renderCheckin._note = 'Voice didn’t start. Try again in a moment, or type instead.';
    render();
  });
}
function wireDictation(d){
  dict = d;
  d.onPartial(({text}) => { partialText = text; const el = document.querySelector('.partial'); if (el) el.textContent = text; else if (view === 'checkin' && text) render(); });
  d.onFinal(({text}) => {
    let cur = renderCheckin._text || '';
    cur = cur ? cur + text : text.replace(/^\s+/, '');
    renderCheckin._text = cur; partialText = '';
    const ta = $('#feel'); if (ta) ta.value = cur;
  });
  d.onState(({state:s}) => {
    const was = listening; listening = s === 'listening' || s === 'starting' || s === 'finishing';
    if (was !== listening && view === 'checkin') render();
  });
  if (view === 'checkin') render();
}

/* ---------- voice outside Claude: the browser's own speech recognition (Chrome/Edge) ---------- */
function webSpeechAdapter(){
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return null;
  let rec = null, onP = () => {}, onF = () => {}, onS = () => {}, stopDone = null;
  return {
    start(){
      return new Promise((resolve, reject) => {
        rec = new SR(); rec.lang = CONFIG.voiceLanguage; rec.interimResults = true; rec.continuous = true;
        rec.onstart = () => { onS({state:'listening'}); resolve(); };
        rec.onresult = e => {
          let interim = '';
          for (let i = e.resultIndex; i < e.results.length; i++){
            const r = e.results[i];
            if (r.isFinal) onF({text: ' ' + r[0].transcript.trim()}); else interim += r[0].transcript;
          }
          onP({text: interim});
        };
        rec.onerror = e => reject({code: e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'not_granted' : 'upstream_error'});
        rec.onend = () => { onP({text:''}); onS({state:'idle'}); if (stopDone){ stopDone(); stopDone = null; } };
        onS({state:'starting'});
        try { rec.start(); } catch(err){ reject({code:'upstream_error'}); }
      });
    },
    stop(){ return new Promise(r => { if (!rec) return r(); stopDone = r; rec.stop(); }); },
    onPartial(f){ onP = f; }, onFinal(f){ onF = f; }, onState(f){ onS = f; }
  };
}

/* ---------- sample data ---------- */
/* ---------- Maya's demo: a preview that never touches anyone's data ---------- */
let DEMO = null; // { real: {state, derived, view}, today }
function mayaLocal(){
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const combos = [];
  for (let e=1;e<=3;e++) for (let p=1;p<=3;p++) for (let f=1;f<=3;f++) combos.push({e,p,f,s:spoonsOf({energy:e,pain:p,focus:f})});
  const target = { 1:8, 2:8, 3:3, 4:5, 5:6, 6:7, 0:5 };
  const t = todayKey(); const cs = {};
  for (let i = 28; i >= 1; i--){
    const k = addDays(t, -i);
    if (rnd() < 0.08) continue; // a few missed days, like real life
    let tg = clamp(target[wdOf(k)] + (rnd() < 0.3 ? (rnd() < 0.5 ? -1 : 1) : 0), 1, 10);
    let best = combos.filter(c => c.s === tg);
    if (!best.length){ const dmin = Math.min(...combos.map(c => Math.abs(c.s - tg))); best = combos.filter(c => Math.abs(c.s - tg) === dmin); }
    const c = best[Math.floor(rnd() * best.length)];
    cs[k] = { date:k, energy:c.e, pain:c.p, focus:c.f, source: rnd() < 0.4 ? 'voice' : 'tap', at: parseKey(k).getTime() + 9*3600000 };
  }
  return cs;
}
function mayaDaylogsLocal(){
  const logs = {};
  for (let i=28; i>=0; i--){
    const d = addDays(todayKey(), -i);
    logs[d] = i === 0 || wdOf(d) === 3
      ? { date:d, sleep_hours:4.5, sleep_quality:1, meds:'none' }
      : { date:d, sleep_hours:7.5, sleep_quality:2, meds:'all' };
  }
  return logs;
}
async function refreshDemo(){
  const body = { checkin: DEMO.today, daylog: state.daylogs[todayKey()] || null, trackMeds:false, buffer: state.settings.buffer, overrides: state.settings.overrides };
  try{
    const r = await api('/api/demo/?' + tq(), { method:'POST', body });
    state = { checkins: fromServerCheckins(r.checkins), daylogs: fromServerDayLogs(r.daylogs), settings: cleanSettings(r.settings) };
    derived = { forecast: r.forecast.days, plan: applyMoney(r.plan, state.settings),
      info: { n: r.forecast.n, crashCount: r.forecast.crashCount || 0, method: r.forecast.method, metrics: r.forecast.metrics, planMethod: r.plan && r.plan.method } };
  }catch(e){ toast(e.message); }
}
async function enterDemo(quiet){
  if (DEMO) return;
  closeSettings();
  DEMO = { real: { state, derived, view }, today: null };
  if (API.on){
    state = { checkins:{}, daylogs:mayaDaylogsLocal(), settings: { ...defaultSettings(), name:'Maya', dailyEarn:2000, billsGoal:12000, buffer:1500, sample:true } };
  } else {
    state = { checkins: mayaLocal(), daylogs:mayaDaylogsLocal(), settings: { ...defaultSettings(), name:'Maya', dailyEarn:2000, billsGoal:12000, buffer:1500, sample:true } };
  }
  dayLogDraft = null; dayLogDraftDate = '';
  renderCheckin._note = ''; renderCheckin._text = '';
  view = 'forecast'; history.replaceState(null, '', '#forecast');
  await refresh(); window.scrollTo(0,0);
  if (quiet !== true) toast('Showing Maya’s demo. Your own data isn’t touched.');
}
async function exitDemo(quiet){
  if (!DEMO) return;
  const r = DEMO.real; DEMO = null;
  state = r.state; derived = r.derived; view = ['checkin','forecast','week','money','expenses'].includes(r.view) ? r.view : 'checkin';
  dayLogDraft = null; dayLogDraftDate = '';
  renderCheckin._note = ''; renderCheckin._text = '';
  syncDraftFromToday(); history.replaceState(null, '', '#' + view);
  await refresh(); window.scrollTo(0,0);
  if (quiet !== true) toast(API.on && !API.user ? 'Left the demo' : 'Back to your own data');
}
async function clearAll(){
  if (DEMO){ toast('Exit the demo first. The demo doesn’t change your data.'); return; }
  const before = stateSnapshot();
  if (API.on && API.user){
    try{ const r = await api('/api/checkins/', { method:'DELETE' }); state = { checkins:{}, daylogs:{}, settings: cleanSettings(r.settings) }; }
    catch(e){ toast(e.message); return; }
  } else {
    state = { checkins:{}, daylogs:{}, settings: { ...defaultSettings(), updatedAt: Date.now() } };
    saveLocal(); await cloudReplaceAll();
  }
  dayLogDraft = null; dayLogDraftDate = '';
  rememberUndo(before, 'all data');
  renderCheckin._note = ''; renderCheckin._text = '';
  draft.energy = 2; draft.pain = 1; draft.focus = 2;
  closeSettings(); toast('All data cleared'); view = 'checkin'; history.replaceState(null, '', '#checkin'); await refresh();
}

/* ---------- guided tour: spotlight + arrow + short text, across all three tabs ---------- */
const GETS_ICON = {
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M8 12.5l2.8 2.8L16.5 9"/></svg>',
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>',
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="16" rx="3"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/></svg>',
  coin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M14.8 9a3 3 0 0 0-2.8-1.5c-1.7 0-3 .9-3 2.2 0 3 6 1.6 6 4.6 0 1.3-1.3 2.2-3 2.2a3.2 3.2 0 0 1-3-1.6M12 5.5v2M12 16.5v2"/></svg>'
};
const TOUR = [
  { center:true, title:'Welcome to Spoon Bank', text:'Spoon Bank helps you notice your own patterns and explore suggestions for work and money. You stay in control. This one-minute guide uses Maya’s example data, so there’s something to see. Nothing is saved.' },
  { view:'checkin', target:'#levels', title:'1. Check in each day', text:'Tap how your energy, pain and focus feel today. One tap per row, about ten seconds.' },
  { view:'checkin', target:'#saywrap', title:'Or just say it', text:'Type or speak a sentence like “tired, mild pain, foggy”, and Spoon Bank fills in the taps for you.' },
  { view:'checkin', target:'#saveBtn', title:'Save, and you’re done', text:'That’s your check-in for the day. More check-ins give Spoon Bank more of your own patterns to reflect back.' },
  { view:'forecast', target:'.fgrid', title:'2. Your energy patterns', text:'Based on your check-ins, today might be a higher- or lower-energy day. Each day shows a range, how many check-ins it is based on, and a confidence label. This is a guess, not a promise.' },
  { view:'forecast', target:'.chartcard', title:'Your past and what’s ahead', text:'Solid bars are past check-ins. Pale bars show possible patterns, and the lines show a range.' },
  { view:'week', target:'.days', title:'3. Your week plan', text:'Suggested: work, light, or rest. You choose. Tap “Why?” to see the reasoning, or use Change on any day.' },
  { view:'money', target:'.buffer', title:'Your hard-day savings', text:'How much to put aside on good days, so a rest day never costs you rent.' },
  { view:'money', target:'.tabs', title:'Move between the sections', text:'Check-in, Patterns, Week plan, Money and Expenses are always here.' },
  { view:'money', target:'.headactions', title:'Help is always one tap away', text:'Guide replays this tour. Settings holds your account options.' },
  { center:true, final:true, title:'What Spoon Bank gives you' }
];
let tourState = null;
const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
async function startTour(){
  if (tourState) return;
  closeSettings();
  tourState = { i:0, startedDemo: !DEMO, returnFocus: document.activeElement };
  if (!DEMO) await enterDemo(true);
  const shade = h('div',{class:'tour-shade', 'aria-hidden':'true'});
  const hole = h('div',{class:'tour-hole', 'aria-hidden':'true'});
  const tip = h('div',{class:'tour-tip', role:'dialog', 'aria-modal':'true', 'aria-labelledby':'tourTitle'});
  document.body.append(shade, hole, tip);
  tourState.els = { shade, hole, tip };
  tourState.onKey = (e) => {
    if (e.key === 'Escape'){ e.preventDefault(); endTour(); }
    else if (e.key === 'Tab'){ // keep keyboard focus inside the guide
      const f = [...tip.querySelectorAll('button')]; if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
    }
  };
  tourState.onMove = () => placeTour();
  document.addEventListener('keydown', tourState.onKey);
  window.addEventListener('resize', tourState.onMove);
  window.addEventListener('scroll', tourState.onMove, { passive:true });
  showTourStep();
}
async function showTourStep(){
  if (!tourState) return;
  const T = TOUR[tourState.i], { tip, hole } = tourState.els;
  if (T.view && view !== T.view) go(T.view);
  tip.replaceChildren();
  tip.className = 'tour-tip' + (T.center ? ' center' : '');
  tip.append(h('span',{class:'tour-arrow', 'aria-hidden':'true'}), h('h3',{id:'tourTitle'}, T.title));
  const n = TOUR.length - 2; // the welcome and final cards aren't numbered steps
  const back = tourState.i > 0 ? h('button',{class:'btn small', type:'button', onclick:() => { tourState.i--; showTourStep(); }}, 'Back') : null;
  if (T.final){
    tip.append(h('ul',{class:'tour-gets'},
      h('li',null, h('span',{html:GETS_ICON.check}), h('span',null,'A ten-second daily check-in, by tapping, typing or speaking')),
      h('li',null, h('span',{html:GETS_ICON.sun}), h('span',null,'A three-day view of your own patterns, with ranges and uncertainty')),
      h('li',null, h('span',{html:GETS_ICON.cal}), h('span',null,'A week plan that balances work and rest')),
      h('li',null, h('span',{html:GETS_ICON.coin}), h('span',null,'A savings buffer, so hard days don’t cost you rent'))),
      h('p',null,'Your check-ins help the app notice more of your own patterns.'));
    const noAccount = API.on && !API.user;
    tip.append(h('div',{class:'tour-foot'}, back,
      h('button',{class:'btn small', type:'button', onclick:() => endTour(true)}, 'Keep exploring the demo'),
      h('button',{class:'btn primary small', type:'button', onclick:() => endTour(false, noAccount)}, noAccount ? 'Create my account' : 'Start my first check-in')));
  } else {
    tip.append(h('p',null,T.text));
    const isWelcome = tourState.i === 0;
    tip.append(h('div',{class:'tour-foot'},
      isWelcome ? null : h('span',{class:'tour-count'}, 'Step ' + tourState.i + ' of ' + n),
      isWelcome ? h('button',{class:'btn small', type:'button', onclick:() => endTour()}, 'Skip the guide') : h('button',{class:'linkbtn', type:'button', onclick:() => endTour()}, 'Skip'),
      back,
      h('button',{class:'btn primary small', type:'button', onclick:() => { tourState.i++; showTourStep(); }}, isWelcome ? 'Show me' : 'Next')));
  }
  hole.hidden = !!T.center;
  tourState.els.shade.classList.toggle('dim', !!T.center);
  if (T.target){
    const el = document.querySelector(T.target);
    if (el){
      const r = el.getBoundingClientRect();
      const fixed = getComputedStyle(el).position === 'fixed';
      if (!fixed && (r.top < 70 || r.bottom > window.innerHeight - 40)) el.scrollIntoView({ block: r.height > window.innerHeight * 0.55 ? 'start' : 'center', behavior: reduceMotion() ? 'auto' : 'smooth' });
      await new Promise(res => setTimeout(res, reduceMotion() ? 30 : 380));
    }
  }
  placeTour();
  const primary = tip.querySelector('.btn.primary'); if (primary) primary.focus();
}
function placeTour(){
  if (!tourState) return;
  const T = TOUR[tourState.i], { tip, hole } = tourState.els;
  const arrow = tip.querySelector('.tour-arrow');
  if (T.center){ tip.style.top = ''; tip.style.left = ''; return; }
  const el = document.querySelector(T.target);
  if (!el){ tip.classList.add('center'); hole.hidden = true; return; }
  const pad = 8, r = el.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight;
  const top = Math.max(4, r.top - pad), left = Math.max(4, r.left - pad);
  const bottom = Math.min(vh - 4, r.bottom + pad), right = Math.min(vw - 4, r.right + pad);
  Object.assign(hole.style, { top: top + 'px', left: left + 'px', width: (right - left) + 'px', height: (bottom - top) + 'px' });
  const tw = tip.offsetWidth, th = tip.offsetHeight, gap = 16;
  const below = bottom + gap + th <= vh - 8, above = top - gap - th >= 8;
  let y, side;
  if (below){ y = bottom + gap; side = 'up'; }
  else if (above){ y = top - gap - th; side = 'down'; }
  else { y = vh - th - 12; side = 'none'; } // the target fills the screen: keep the tip at the bottom
  const cx = Math.min(Math.max((left + right) / 2, 24), vw - 24);
  const x = Math.min(Math.max(cx - tw / 2, 12), vw - tw - 12);
  tip.style.top = y + 'px'; tip.style.left = x + 'px';
  arrow.hidden = side === 'none';
  arrow.style.left = Math.min(Math.max(cx - x - 9, 18), tw - 36) + 'px';
  arrow.style.top = side === 'up' ? '-9px' : ''; arrow.style.bottom = side === 'down' ? '-9px' : '';
}
async function endTour(stayInDemo, toSignup){
  if (!tourState) return;
  const st = tourState; tourState = null;
  document.removeEventListener('keydown', st.onKey);
  window.removeEventListener('resize', st.onMove);
  window.removeEventListener('scroll', st.onMove);
  Object.values(st.els).forEach(e => e.remove());
  try { localStorage.setItem('spoonbank:toured', '1'); } catch(e){}
  if (st.startedDemo && !stayInDemo){
    await exitDemo(true);
    if (toSignup){ renderAuth._mode = 'signup'; render(); const u = $('#aUser'); if (u) u.focus(); return; }
    go('checkin');
    const first = document.querySelector('#levels button'); if (first) first.focus();
  } else if (st.returnFocus && st.returnFocus.focus){ st.returnFocus.focus(); }
}
$('#openGuide').addEventListener('click', () => startTour());

/* ---------- feedback form (only when signed in to the server) ---------- */
const fbDlg = $('#feedback'), fbForm = $('#fbForm');
function openFeedback(){
  fbForm.reset(); $('#fbError').textContent = '';
  fbForm.querySelectorAll('fieldset.q').forEach(f => f.classList.remove('missing'));
  if (fbDlg.showModal) fbDlg.showModal(); else fbDlg.setAttribute('open','');
}
function closeFeedback(){ if (fbDlg.open) fbDlg.close ? fbDlg.close() : fbDlg.removeAttribute('open'); }
$('#openFeedback').addEventListener('click', openFeedback);
$('#fbClose').addEventListener('click', closeFeedback);
fbForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(fbForm);
  const required = ['useful','forecastMatched','planHelped','easy','keepUsing'];
  let firstMissing = null;
  fbForm.querySelectorAll('fieldset.q').forEach(f => {
    const name = f.querySelector('input') && f.querySelector('input').name;
    const missing = required.includes(name) && !fd.get(name);
    f.classList.toggle('missing', missing);
    if (missing && !firstMissing) firstMissing = f.querySelector('input');
  });
  if (firstMissing){ $('#fbError').textContent = 'Please answer the questions marked with a star.'; firstMissing.focus(); return; }
  const body = {};
  for (const [k, v] of fd.entries()) body[k] = v;
  body.mayQuote = fd.get('mayQuote') === 'on';
  const btn = $('#fbSubmit'); btn.disabled = true; btn.textContent = 'Sending…';
  try{
    const r = await api('/api/feedback/', { method:'POST', body });
    state.settings.feedbackGiven = r.feedbackGiven;
    closeFeedback(); toast('Thank you! Your feedback was sent.'); render();
  }catch(ex){ $('#fbError').textContent = ex.message; }
  finally{ btn.disabled = false; btn.textContent = 'Send feedback'; }
});

/* ---------- settings dialog ---------- */
const dlg = $('#settings');
function openSettings(){
  document.querySelectorAll('input[name="lang"]').forEach(r => { r.checked = r.value === (window.I18N ? I18N.lang : 'en'); });
  $('#loadSample').textContent = DEMO ? 'Exit Maya’s demo' : 'Preview Maya’s demo';
  const st = state.settings;
  $('#sName').value = st.name;
  $('#trackSleep').checked = st.trackSleep;
  $('#showGentleSuggestions').checked = st.showGentleSuggestions;
  $('#confirmClear').hidden = true;
  $('#emailField').hidden = !(API.on && API.user); $('#sEmail').value = st.email || '';
  $('#acctBox').hidden = !(API.on && API.user && !DEMO);
  $('#confirmDelete').hidden = true; $('#delPass').value = ''; $('#delError').textContent = '';
  if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open','');
}
function closeSettings(){ if (dlg.open) dlg.close ? dlg.close() : dlg.removeAttribute('open'); }
$('#openSettings').addEventListener('click', openSettings);
$('#closeSettings').addEventListener('click', closeSettings);
$('#saveSettings').addEventListener('click', async () => {
  const before = stateSnapshot();
  const st = state.settings;
  st.name = $('#sName').value.trim().slice(0,40);
  st.trackSleep = $('#trackSleep').checked;
  st.trackMeds = false;
  st.showGentleSuggestions = $('#showGentleSuggestions').checked;
  if (API.on && API.user) st.email = $('#sEmail').value.trim();
  if (!await saveUndoableSettings(before, 'settings')) return;
  closeSettings(); toast('Settings saved'); await refresh();
});

$('#undoChange').addEventListener('click', undoLastChange);
$('#loadSample').addEventListener('click', () => DEMO ? exitDemo() : enterDemo());
$('#askClear').addEventListener('click', () => { $('#confirmClear').hidden = false; $('#doClear').focus(); });
$('#keepData').addEventListener('click', () => { $('#confirmClear').hidden = true; });
$('#doClear').addEventListener('click', clearAll);
$('#askDelete').addEventListener('click', () => { $('#confirmDelete').hidden = false; $('#delPass').focus(); });
$('#keepAccount').addEventListener('click', () => { $('#confirmDelete').hidden = true; $('#delPass').value = ''; $('#delError').textContent = ''; });
$('#doDelete').addEventListener('click', async () => {
  const btn = $('#doDelete'), pass = $('#delPass').value;
  if (!pass){ $('#delError').textContent = 'Type your password first.'; $('#delPass').focus(); return; }
  btn.disabled = true;
  try{ await api('/api/auth/delete/', { method:'POST', body:{ password: pass } }); }
  catch(e){ $('#delError').textContent = e.message; btn.disabled = false; $('#delPass').focus(); return; }
  btn.disabled = false;
  await signOut();
  toast('Your account was deleted.');
});

/* ---------- boot ---------- */
document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => go(b.dataset.view)));
window.addEventListener('hashchange', () => { const v = location.hash.slice(1); if (['checkin','forecast','week','money','expenses'].includes(v) && !(DEMO && v === 'expenses') && v !== view){ view = v; render(); } });
loadLocal(); pruneOverrides(); if (rollExpenseData(todayKey())) saveLocal(); syncDraftFromToday();
{ const v = location.hash.slice(1); if (['checkin','forecast','week','money','expenses'].includes(v)) view = v; }
function checkDayRollover(){
  const day = todayKey();
  if (day === observedDay) return;
  observedDay = day;
  syncDraftFromToday();
  if (DEMO){ refresh(); return; }
  const changed = rollExpenseData(day);
  if (changed && !(API.on && !API.user)) saveSettings();
  refresh();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkDayRollover(); });
window.addEventListener('focus', checkDayRollover);
setInterval(checkDayRollover, 60000);
const useBrowserVoice = () => { const w = webSpeechAdapter(); if (w) wireDictation(w); };
$('#signOut').addEventListener('click', signOut);
(async () => {
  const inClaude = !!(window.claude && claude.use);
  const qp = new URLSearchParams(location.search);
  if (qp.get('uid') && qp.get('token')) resetParams = { uid: qp.get('uid'), token: qp.get('token') };
  let me = null;
  if (!inClaude && location.protocol.startsWith('http')){
    try { me = await withTimeout(api('/api/auth/me/'), 4000); } catch(e){ me = null; }
  }
  if (me && typeof me.authenticated === 'boolean'){
    // Served by the Django backend: accounts, server storage and the ML forecaster.
    API.on = true; applyServerConfig(me.config);
    state = { checkins:{}, daylogs:{}, settings: defaultSettings() };
    useBrowserVoice();
    if (me.authenticated){
      undoStack.length = 0;
      API.user = me.user;
      try { await loadAccountData(); } catch(e){ toast(e.message); }
      syncDraftFromToday();
    }
    return refresh();
  }
  await refresh();
  if (inClaude){
    // Inside Claude: Claude's dictation, Claude for reading check-ins, and private cloud sync.
    claude.use('dictation').then(d => { if (d) wireDictation(d); else useBrowserVoice(); }).catch(useBrowserVoice);
    claude.use('sample').then(s => { sample = s || null; }).catch(()=>{});
    connectCloud().then(() => { syncDraftFromToday(); refresh(); });
  } else {
    // Running on its own (e.g. Live Server): data stays in this browser, voice uses the browser.
    useBrowserVoice();
  }
})();
/* ---------- language: English or Nepali (see js/i18n.js) ---------- */
function syncLangControls(){
  const ne = window.I18N && I18N.lang === 'ne', btn = $('#langBtn');
  // the button shows the language you can switch to, written in that language
  btn.textContent = ne ? 'English' : 'नेपाली';
  btn.setAttribute('lang', ne ? 'en' : 'ne');
  btn.setAttribute('aria-label', ne ? 'English (अंग्रेजीमा हेर्नुहोस्)' : 'नेपाली (Switch to Nepali)');
  document.querySelectorAll('input[name="lang"]').forEach(r => { r.checked = r.value === (ne ? 'ne' : 'en'); });
}
if (window.I18N){
  $('#langBtn').addEventListener('click', () => I18N.set(I18N.lang === 'ne' ? 'en' : 'ne'));
  document.querySelectorAll('input[name="lang"]').forEach(r => r.addEventListener('change', () => { if (r.checked) I18N.set(r.value); }));
  document.addEventListener('spoonbank:lang', () => { syncLangControls(); render(); });
  syncLangControls();
} else { $('#langBtn').hidden = true; }
/* ---------- for the hands-free check-in (js/voice-checkin.js) ---------- */
window.SpoonBank = {
  trackSleep: () => !!state.settings.trackSleep,
  setLevels(energy, pain, focus){ draft.energy = energy; draft.pain = pain; draft.focus = focus; draft.source = 'voice'; render(); },
  saveCheckin: () => saveCheckin(),
  saveSleepHours: hours => saveSleepHours(hours),
  checkedInToday: () => !!state.checkins[todayKey()],
  spoonsToday: () => { const c = state.checkins[todayKey()]; return c ? spoonsOf(c) : 0; },
  // Whole rupees to set aside today (0 when money details aren't set), for the spoken plan.
  saveToday(){
    const t = todayKey(), d = derived.plan && (derived.plan.days || []).find(x => x.date === t);
    return d && d.save > 0 ? Math.round(d.save) : 0;
  },
  planToday(){
    const t = todayKey(), o = (state.settings.overrides || {})[t];
    if (o) return o;
    const d = derived.plan && (derived.plan.days || []).find(x => x.date === t);
    return d ? d.type : null;
  }
};
})();
