/* Read aloud: the device's own text-to-speech reads the current screen in the chosen language.
 *
 * This is for people who don't use a screen reader (low vision, reading difficulty, tired eyes).
 * People who use NVDA, JAWS, TalkBack or VoiceOver don't need it: the app works with those
 * directly, so this stays off until someone presses the button, and never talks over them.
 * Nepali voices are missing on many devices; then a Hindi voice reads the Devanagari text.
 */
(function(){
  'use strict';
  const KEY = 'spoonbank:speech';
  const synth = window.speechSynthesis;
  const supported = !!(synth && window.SpeechSynthesisUtterance);
  const prefs = { rate: 1, auto: false };
  try { Object.assign(prefs, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch(e){}
  let reading = false;
  let langChangedAt = 0; // a language switch re-translates the last message: that isn't a new message
  const $ = s => document.querySelector(s);
  const lang = () => (window.I18N && I18N.lang === 'ne') ? 'ne' : 'en';
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch(e){} };

  function pickVoice(l){
    const vs = supported ? synth.getVoices() : [];
    if (l === 'ne') return vs.find(v => /^ne([-_]|$)/i.test(v.lang)) || vs.find(v => /^hi([-_]|$)/i.test(v.lang)) || null;
    return vs.find(v => /^en[-_](IN|GB|US)/i.test(v.lang)) || vs.find(v => /^en/i.test(v.lang)) || null;
  }
  // A short note on which voice will read, shown in Settings (English; the page translates it).
  function voiceNote(){
    if (!supported) return 'Reading aloud isn’t available in this browser.';
    const v = pickVoice(lang());
    if (lang() === 'ne' && v && /^hi/i.test(v.lang)) return 'Using a Hindi voice, because this device has no Nepali voice.';
    if (lang() === 'ne' && !v) return 'This device has no Nepali voice, so reading may sound wrong. You can add one in your device’s text-to-speech settings.';
    return v ? 'Voice: ' + v.name : '';
  }

  // Speech engines cut off long texts, so speak sentence by sentence.
  function pieces(text){
    const out = [];
    for (const s of text.split(/(?<=[.!?।])\s+|\n+/)){
      let x = s.trim();
      while (x.length > 220){ const cut = x.lastIndexOf(',', 220) > 60 ? x.lastIndexOf(',', 220) + 1 : 220; out.push(x.slice(0, cut)); x = x.slice(cut).trim(); }
      if (x) out.push(x);
    }
    return out;
  }
  function speak(text){
    if (!supported || !text) return;
    synth.cancel();
    const l = lang(), v = pickVoice(l), parts = pieces(text);
    parts.forEach((p, i) => {
      const u = new SpeechSynthesisUtterance(p);
      u.lang = v ? v.lang : (l === 'ne' ? 'ne-NP' : 'en-US');
      if (v) u.voice = v;
      u.rate = prefs.rate;
      if (i === parts.length - 1){ u.onend = () => { reading = false; sync(); }; u.onerror = u.onend; }
      synth.speak(u);
    });
    reading = true; sync();
  }
  function stop(){ if (supported) synth.cancel(); reading = false; sync(); }

  // What's on screen, read in order: headings, sentences, numbers and the choices you've made.
  // Buttons, text boxes, icons and closed "Why?" sections are skipped, so it isn't cluttered.
  function screenText(){
    const main = $('#main');
    if (!main) return '';
    const box = document.createElement('div');
    box.setAttribute('aria-hidden', 'true'); box.setAttribute('translate', 'no');
    box.style.cssText = 'position:absolute;left:-10000px;top:0;width:' + main.clientWidth + 'px';
    const copy = main.cloneNode(true);
    const stopMark = lang() === 'ne' ? '।' : '.';
    copy.querySelectorAll('[aria-pressed="true"]').forEach(b => b.replaceWith(document.createTextNode((b.getAttribute('aria-label') || b.textContent).trim() + stopMark)));
    copy.querySelectorAll('details:not([open])').forEach(d => d.remove());
    copy.querySelectorAll('details > summary, button, input, textarea, select, svg, [aria-hidden="true"], .chips, [hidden], .sr').forEach(e => e.remove());
    box.append(copy); document.body.append(box);
    const lines = box.innerText.split('\n').map(s => s.trim()).filter(Boolean);
    box.remove();
    const out = [];
    for (const s of lines) if (s !== out[out.length - 1]) out.push(/[.!?।:]$/.test(s) ? s : s + (lang() === 'ne' ? '।' : '.'));
    return out.join(' ');
  }

  function sync(){
    const btn = $('#readBtn');
    if (btn){
      btn.hidden = !supported;
      btn.setAttribute('aria-pressed', String(reading));
      btn.querySelector('.lbl-text').textContent = reading ? 'Stop reading' : 'Read aloud';
      btn.setAttribute('aria-label', reading ? 'Stop reading' : 'Read aloud (reads this screen)'); // starts with the visible words, for voice control
    }
    document.querySelectorAll('input[name="speechRate"]').forEach(r => { r.checked = Number(r.value) === prefs.rate; });
    const auto = $('#speechAuto'); if (auto) auto.checked = !!prefs.auto;
    const note = $('#voiceNote'); if (note) note.textContent = voiceNote();
    const field = $('#speechField'); if (field) field.hidden = !supported;
  }

  window.SpeakAloud = { speak, stop, screenText, get reading(){ return reading; }, prefs };

  function start(){
    const btn = $('#readBtn');
    if (btn) btn.addEventListener('click', () => reading ? stop() : speak(screenText()));
    document.querySelectorAll('input[name="speechRate"]').forEach(r => r.addEventListener('change', () => { if (r.checked){ prefs.rate = Number(r.value); save(); } }));
    const auto = $('#speechAuto'); if (auto) auto.addEventListener('change', () => { prefs.auto = auto.checked; save(); });
    // stop when moving to another tab or language, so it never reads the wrong screen
    document.addEventListener('click', e => { if (reading && e.target.closest('.tab, #langBtn, #signOut')) stop(); }, true);
    document.addEventListener('spoonbank:lang', () => { langChangedAt = Date.now(); stop(); sync(); });
    // read short messages (like "Saved today's check-in") aloud, if switched on in Settings
    const toast = $('#toast');
    if (toast) new MutationObserver(() => {
      if (!prefs.auto || reading || !toast.textContent.trim() || Date.now() - langChangedAt < 1000) return;
      setTimeout(() => speak(toast.textContent.trim()), 60); // after the translator has put it in the chosen language
    }).observe(toast, { childList:true, characterData:true, subtree:true });
    if (supported && synth.addEventListener) synth.addEventListener('voiceschanged', sync);
    const openSettings = $('#openSettings'); if (openSettings) openSettings.addEventListener('click', sync);
    sync();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
