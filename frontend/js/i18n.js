/* Spoon Bank languages: English and Nepali.
 *
 * The app's code writes English. This file watches the page and swaps any English text for
 * its Nepali version as soon as it appears (screens, toasts, dialogs, the guide, server
 * messages), and swaps it back when the person picks English. Translations live in
 * js/i18n-ne.js: exact sentences in NE, sentences with numbers or names in NE_PATTERNS.
 * Text in an element with translate="no" (or inside a text box) is never changed.
 */
(function(){
  'use strict';
  const KEY = 'spoonbank:lang';
  const ATTRS = ['aria-label', 'placeholder', 'title', 'alt'];
  const textOrig = new WeakMap();   // text node -> { en, shown }
  const attrOrig = new WeakMap();   // element -> { attr: { en, shown } }
  const missing = new Set();        // English with no Nepali yet (see I18N.missing())
  let lang = 'en';
  try { lang = localStorage.getItem(KEY) === 'ne' ? 'ne' : 'en'; } catch(e){}

  const dict = () => window.NE || {};
  const patterns = () => window.NE_PATTERNS || [];

  // The Nepali for one piece of text (no surrounding spaces), or undefined if there is none.
  function lookup(core, depth){
    let out = dict()[core];
    if (out !== undefined) return out;
    for (const [re, tpl] of patterns()){
      const r = core.match(re);
      if (r) return tpl.replace(/\$(\d)/g, (_, i) => part(r[+i] || '', depth + 1));
    }
    // several sentences together (for example Django's password rules): translate each one
    const parts = core.split(/(?<=[.!?।])\s+/);
    if (parts.length > 1 && depth < 3){
      const done = parts.map(x => lookup(x, depth + 1));
      if (done.every(x => x !== undefined)) return done.join(' ');
    }
    return undefined;
  }
  // A captured piece inside a pattern: translate it if we can (weekday, "NPR 400"), else keep it (a name, a number).
  function part(g, depth){
    if (depth > 3) return g;
    const m = g.match(/^(\s*)([\s\S]*?)(\s*)$/);
    if (!m[2] || !/[A-Za-z]/.test(m[2])) return g;
    const x = lookup(m[2], depth);
    return x === undefined ? g : m[1] + x + m[3];
  }
  // Translate one piece of text. Keeps surrounding spaces; leaves numbers-only text alone.
  function tr(s){
    if (lang === 'en' || s == null) return s;
    const m = String(s).match(/^(\s*)([\s\S]*?)(\s*)$/);
    const core = m[2];
    if (!core || !/[A-Za-z]/.test(core)) return s;
    const out = lookup(core, 0);
    if (out === undefined){ missing.add(core); return s; }
    return m[1] + out + m[3];
  }

  const skipText = el => !el || el.closest('[translate="no"], textarea, script, style');
  const skipEl = el => el.closest('[translate="no"], script, style');

  function doText(n){
    if (skipText(n.parentElement)) return;
    const rec = textOrig.get(n);
    const en = rec && n.nodeValue === rec.shown ? rec.en : n.nodeValue;
    const shown = tr(en);
    textOrig.set(n, { en, shown });
    if (n.nodeValue !== shown) n.nodeValue = shown;
  }
  function doAttrs(el){
    if (skipEl(el)) return;
    let recs = attrOrig.get(el);
    for (const a of ATTRS){
      if (!el.hasAttribute(a)) continue;
      const v = el.getAttribute(a);
      recs = recs || {};
      const rec = recs[a];
      const en = rec && v === rec.shown ? rec.en : v;
      const shown = tr(en);
      recs[a] = { en, shown };
      if (v !== shown) el.setAttribute(a, shown);
    }
    if (recs) attrOrig.set(el, recs);
  }
  function walk(root){
    if (root.nodeType === 3){ doText(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9) return;
    const start = root.nodeType === 9 ? root.documentElement : root;
    if (start.nodeType === 1) doAttrs(start);
    const it = document.createTreeWalker(start, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let n;
    while ((n = it.nextNode())){ if (n.nodeType === 3) doText(n); else doAttrs(n); }
  }

  const observer = new MutationObserver(muts => {
    for (const m of muts){
      if (m.type === 'characterData') doText(m.target);
      else if (m.type === 'attributes') doAttrs(m.target);
      else m.addedNodes.forEach(walk);
    }
  });

  function apply(){
    document.documentElement.lang = lang === 'ne' ? 'ne' : 'en';
    if (window.CONFIG) window.CONFIG.voiceLanguage = lang === 'ne' ? 'ne-NP' : 'en-US';
    walk(document);
  }

  window.I18N = {
    get lang(){ return lang; },
    t: tr,
    set(l){
      lang = l === 'ne' ? 'ne' : 'en';
      try { localStorage.setItem(KEY, lang); } catch(e){}
      apply();
      document.dispatchEvent(new CustomEvent('spoonbank:lang', { detail: lang }));
    },
    missing: () => [...missing].sort(),
    clearMissing: () => missing.clear()
  };

  function start(){
    apply();
    observer.observe(document.documentElement, { subtree:true, childList:true, characterData:true, attributes:true, attributeFilter: ATTRS });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
