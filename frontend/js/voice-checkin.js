/* Hands-free check-in: the app asks out loud, listens for short answers, reads them back,
 * and saves on "yes". Built for people who can't see the screen or can't tap.
 * - Nepali prompts are recordings (frontend/audio/ne, Piper speaker 6); English uses the device voice.
 * - Listening uses the browser's speech recognition and only starts after each prompt has finished.
 * - Keys and on-screen buttons work at every step: 1 2 3, Y/N, R (repeat), S (skip), Escape (stop).
 * - It fills in the same choices as tapping and saves through the app's normal save functions. */
(function(){
  'use strict';
  const $ = s => document.querySelector(s);
  const P = () => window.VOICE_PHRASES || {};
  const M = () => window.VoiceMatch;
  const hooks = () => window.SpoonBank || {};
  const lang = () => (window.I18N && I18N.lang === 'ne') ? 'ne' : 'en';
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  let running = false, cancelled = false, micOk = !!SR, pending = null, audio = null, audioDone = null, rec = null;

  /* ---------- speaking ---------- */
  function playClip(key){
    return new Promise(resolve => {
      if (cancelled) return resolve();
      audio = new Audio('audio/ne/' + key + '.mp3');
      const done = () => { audio = null; audioDone = null; resolve(); };
      audioDone = done; // lets Stop finish this clip at once (pausing alone never fires "ended")
      audio.onended = done; audio.onerror = done;
      const p = audio.play(); if (p && p.catch) p.catch(done);
    });
  }
  function speakEn(text){
    return new Promise(resolve => {
      const synth = window.speechSynthesis;
      if (cancelled || !synth || !window.SpeechSynthesisUtterance){ return setTimeout(resolve, 300); }
      synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      const v = (synth.getVoices() || []).find(x => /^en[-_]/i.test(x.lang)); if (v) u.voice = v;
      const rate = window.SpeakAloud && SpeakAloud.prefs ? SpeakAloud.prefs.rate : 1; u.rate = rate || 1;
      let finished = false; const done = () => { if (!finished){ finished = true; resolve(); } };
      u.onend = done; u.onerror = done;
      setTimeout(done, 1500 + text.length * 90); // some engines never fire "end"
      synth.speak(u);
    });
  }
  // say a list of phrase keys, e.g. ['heard','wEnergy','lvl1'], and show the text on screen
  async function say(keys){
    const text = keys.map(k => (P()[k] || {})[lang()] || '').join(' ');
    showPrompt(text);
    if (lang() === 'ne'){ for (const k of keys){ if (cancelled) return; await playClip(k); } }
    else await speakEn(keys.map(k => (P()[k] || {}).en || '').join(' '));
  }

  /* ---------- listening (speech, keys and buttons all race; the first answer wins) ---------- */
  function deliver(answer){ if (pending){ const r = pending; pending = null; stopRec(); r(answer); } }
  function stopRec(){ if (rec){ try { rec.abort(); } catch(e){} rec = null; } }
  function listen(kind){
    setButtons(kind);
    return new Promise(resolve => {
      pending = resolve;
      if (!micOk || cancelled){ setStatus('Waiting for your answer'); return; }
      setStatus('Listening…');
      let got = false;
      try {
        rec = new SR();
        rec.lang = lang() === 'ne' ? 'ne-NP' : 'en-US';
        rec.continuous = false; rec.interimResults = false; rec.maxAlternatives = 4;
        rec.onresult = e => { got = true; const alts = []; const r = e.results[0]; for (let i = 0; i < r.length; i++) alts.push(r[i].transcript); deliver({ alts }); };
        rec.onerror = e => {
          if (['not-allowed','service-not-allowed','audio-capture','language-not-supported','network'].includes(e.error)){ micOk = false; deliver({ micLost:true }); }
        };
        rec.onend = () => { if (!got) deliver({ silence:true }); };
        rec.start();
        setTimeout(() => { if (rec && !got) stopRec(); if (!got) deliver({ silence:true }); }, 9000);
      } catch(err){ micOk = false; deliver({ micLost:true }); }
    });
  }

  /* ---------- one question: ask, listen, understand (asks again when unclear) ---------- */
  async function ask(promptKey, kind){
    let misses = 0;
    await say([promptKey]);
    for (;;){
      if (cancelled) return { cmd:'stop' };
      const a = await listen(kind);
      if (cancelled || a.cmd === 'stop') return { cmd:'stop' };
      if (a.micLost){ await say(['noMic']); await say([promptKey]); continue; }
      if (a.cmd === 'repeat' || a.cmd === 'help'){ await say(a.cmd === 'help' ? ['keys', promptKey] : [promptKey]); continue; }
      if (a.value != null) return { value:a.value };
      if (a.alts){
        const c = M().command(a.alts);
        if (c === 'stop') return { cmd:'stop' };
        if (c === 'repeat' || c === 'help'){ await say(c === 'help' ? ['keys', promptKey] : [promptKey]); continue; }
        const v = kind === 'level' ? M().level(a.alts) : kind === 'sleep' ? M().sleep(a.alts) : M().yesNo(a.alts);
        if (v != null) return { value:v };
      }
      if (a.silence && !micOk) continue;
      misses++;
      await say(misses >= 2 ? ['notCaught', 'keys', promptKey] : ['notCaught', promptKey]);
      if (misses >= 2) misses = 0;
    }
  }

  /* ---------- the whole conversation ---------- */
  async function run(){
    const h = hooks();
    await say(micOk ? ['greet'] : ['greet', 'noMic']);
    for (;;){
      const levels = {};
      for (const [field, key] of [['energy','qEnergy'], ['pain','qPain'], ['focus','qFocus']]){
        const r = await ask(key, 'level'); if (r.cmd === 'stop') return stopped();
        levels[field] = r.value;
      }
      let sleepHours = null;
      if (h.trackSleep && h.trackSleep()){
        const r = await ask('qSleep', 'sleep'); if (r.cmd === 'stop') return stopped();
        sleepHours = r.value === 'skip' ? null : r.value;
      }
      const sleepKey = sleepHours == null ? 'sleepSkip' : { 4.5:'sleep1', 5.5:'sleep2', 7.5:'sleep3', 9:'sleep4' }[sleepHours];
      const readBack = ['heard', 'wEnergy', 'lvl' + levels.energy, 'wPain', 'lvl' + levels.pain, 'wFocus', 'lvl' + levels.focus];
      if (h.trackSleep && h.trackSleep()) readBack.push('wSleep', sleepKey);
      await say(readBack);
      const c = await ask('confirm', 'yesno'); if (c.cmd === 'stop') return stopped();
      if (c.value !== 'yes') continue; // start again from the first question
      setStatus('Saving…'); setButtons('none');
      try {
        h.setLevels(levels.energy, levels.pain, levels.focus);
        if (sleepHours != null && h.saveSleepHours) await h.saveSleepHours(sleepHours);
        await h.saveCheckin();
      } catch(e){}
      if (!h.checkedInToday || !h.checkedInToday()){ await say(['saveFailed']); continue; }
      await afterSave(true);
      return close(true);
    }
  }

  /* ---------- after saving (or on "Hear today's plan"): say the result, then stay and listen ---------- */
  // Rupees are read by the device voice, because amounts can't be pre-recorded. For Nepali that is a
  // Nepali voice if the device has one, otherwise a Hindi voice, which reads Devanagari.
  function speakDevice(text){
    return new Promise(resolve => {
      const synth = window.speechSynthesis;
      if (cancelled || !synth || !window.SpeechSynthesisUtterance) return resolve();
      synth.cancel();
      const ne = lang() === 'ne', vs = synth.getVoices() || [];
      const v = ne ? (vs.find(x => /^ne[-_]/i.test(x.lang)) || vs.find(x => /^hi[-_]/i.test(x.lang))) : vs.find(x => /^en[-_]/i.test(x.lang));
      const u = new SpeechSynthesisUtterance(text);
      u.lang = v ? v.lang : (ne ? 'ne-NP' : 'en-US'); if (v) u.voice = v;
      let fin = false; const done = () => { if (!fin){ fin = true; resolve(); } };
      u.onend = done; u.onerror = done; setTimeout(done, 1500 + text.length * 90);
      synth.speak(u);
    });
  }
  async function sayResult(first){
    const h = hooks();
    const s = Math.max(1, Math.min(10, Math.round(h.spoonsToday())));
    const plan = h.planToday ? h.planToday() : null;
    const planKey = { work:'planWork', light:'planLight', rest:'planRest' }[plan];
    const keys = first ? ['saved', 'score' + s] : ['score' + s];
    if (planKey) keys.push(planKey);
    await say(keys);
    const amount = h.saveToday ? h.saveToday() : 0;
    if (amount > 0 && !cancelled){
      await say(['setAside']);
      const text = lang() === 'ne' ? amount + ' रुपैयाँ।' : amount + ' rupees.';
      showPrompt(((P().setAside || {})[lang()] || '') + ' ' + text);
      await speakDevice(text);
    }
  }
  async function afterSave(first){
    await sayResult(first);
    let quiet = 0;
    for (;;){
      if (cancelled) return;
      await say(['afterHint']);
      const a = await listen('after');
      if (cancelled || a.cmd === 'stop' || a.cmd === 'done' || a.value === 'done') return;
      if (a.cmd === 'repeat'){ quiet = 0; await sayResult(false); continue; }
      if (a.alts){
        const r = M().after(a.alts);
        if (r === 'done') return;
        if (r === 'repeat'){ quiet = 0; await sayResult(false); continue; }
      }
      if (a.micLost) continue;                  // buttons and keys still work
      if (++quiet >= 2){ await say(['bye']); return; } // nothing heard twice: finish gently
    }
  }
  // "Hear today's plan" for someone who has already checked in: no questions, just the result.
  async function runPlan(){
    await afterSave(false);
    close(false);
  }
  // Stopped by voice ("stop"): say so. Stopped by the Stop button or Escape: just close.
  async function stopped(){ if (!cancelled) await say(['stopped']); close(false); }

  /* ---------- dialog ---------- */
  function showPrompt(text){ const el = $('#vPrompt'); if (el){ el.textContent = text; el.setAttribute('lang', lang() === 'ne' ? 'ne' : 'en'); } }
  function setStatus(text){ const el = $('#vStatus'); if (el) el.textContent = text; }
  function setButtons(kind){
    document.querySelectorAll('#voiceDlg [data-kind]').forEach(g => { g.hidden = g.dataset.kind !== kind; });
  }
  function open(planOnly){
    if (running) return;
    const dlg = $('#voiceDlg'); if (!dlg) return;
    if (window.SpeakAloud) SpeakAloud.stop();
    running = true; cancelled = false; micOk = !!SR;
    setStatus(''); showPrompt(''); setButtons('none');
    dlg.showModal();
    $('#vTitle').focus();
    (planOnly ? runPlan() : run()).catch(() => close(false));
  }
  function close(){
    running = false; pending = null; stopRec();
    if (audio){ try { audio.pause(); } catch(e){} audio = null; }
    const dlg = $('#voiceDlg'); if (dlg && dlg.open) dlg.close();
    const start = $('#handsFreeBtn'); if (start) start.focus();
  }
  // Stop button / Escape: end every sound and wait at once; the conversation then unwinds and closes itself.
  function cancel(){
    if (!running) return;
    cancelled = true;
    if (window.speechSynthesis) speechSynthesis.cancel();
    if (audio){ try { audio.pause(); } catch(e){} }
    if (audioDone) audioDone();
    stopRec();
    if (pending){ const r = pending; pending = null; r({ cmd:'stop' }); }
  }

  function start(){
    const dlg = $('#voiceDlg'); if (!dlg) return;
    dlg.addEventListener('cancel', e => { e.preventDefault(); cancel(); });
    dlg.addEventListener('keydown', e => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      if (['1','2','3'].includes(k) && !$('#voiceDlg [data-kind="level"]').hidden){ e.preventDefault(); deliver({ value:Number(k) }); }
      else if (['1','2','3','4'].includes(k) && !$('#voiceDlg [data-kind="sleep"]').hidden){ e.preventDefault(); deliver({ value:[4.5,5.5,7.5,9][Number(k)-1] }); }
      else if ((k === 'y' || k === 'n') && !$('#voiceDlg [data-kind="yesno"]').hidden){ e.preventDefault(); deliver({ value: k === 'y' ? 'yes' : 'no' }); }
      else if (k === 's' && !$('#voiceDlg [data-kind="sleep"]').hidden){ e.preventDefault(); deliver({ value:'skip' }); }
      else if (k === 'd' && !$('#voiceDlg [data-kind="after"]').hidden){ e.preventDefault(); deliver({ cmd:'done' }); }
      else if (k === 'r'){ e.preventDefault(); deliver({ cmd:'repeat' }); }
    });
    dlg.querySelectorAll('[data-answer]').forEach(b => b.addEventListener('click', () => {
      const v = b.dataset.answer; deliver({ value: /^[\d.]+$/.test(v) ? Number(v) : v });
    }));
    $('#vRepeat').addEventListener('click', () => deliver({ cmd:'repeat' }));
    $('#vStop').addEventListener('click', cancel);
  }
  window.HandsFree = { open: () => open(false), openPlan: () => open(true), cancel, get running(){ return running; } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
