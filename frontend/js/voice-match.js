/* Understanding short spoken answers for the hands-free check-in, in English and Nepali.
 * Speech recognition returns a few guesses for each answer; each function below looks at them
 * in order and returns the first clear meaning, or null when nothing matches (then the app asks again). */
(function(root){
  'use strict';
  const DEV = '०१२३४५६७८९';
  const WORDNUM = { 'zero':0,'one':1,'two':2,'three':3,'four':4,'five':5,'six':6,'seven':7,'eight':8,'nine':9,'ten':10,'eleven':11,'twelve':12,
    'शून्य':0,'एक':1,'दुई':2,'तीन':3,'चार':4,'पाँच':5,'पांच':5,'छ':6,'सात':7,'आठ':8,'नौ':9,'दस':10,'एघार':11,'बाह्र':12 };

  function norm(s){
    return String(s || '').toLowerCase()
      .replace(/[०-९]/g, d => String(DEV.indexOf(d)))
      .replace(/[।.,!?;:"“”'‘’()]/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  const words = s => norm(s).split(' ').filter(Boolean);
  const has = (s, list) => { const w = words(s), t = ' ' + norm(s) + ' '; return list.some(x => x.includes(' ') ? t.includes(' ' + x + ' ') : w.includes(x)); };
  const first = (alts, fn) => { for (const a of [].concat(alts || [])){ const r = fn(a); if (r != null) return r; } return null; };

  // Commands are checked before answers, so "stop" never becomes a level.
  function command(alts){
    return first(alts, s => {
      if (has(s, ['stop','cancel','quit','exit','रोक्नुहोस्','रोक','रोक्नु','बन्द'])) return 'stop';
      if (has(s, ['repeat','again please','say again','what','फेरि','फेरी','पुनः','दोहोर्‍याउनुहोस्'])) return 'repeat';
      if (has(s, ['help','मद्दत'])) return 'help';
      if (has(s, ['skip','छोड्नुहोस्','छोड','पास'])) return 'skip';
      return null;
    });
  }
  // 1 = low, 2 = medium, 3 = high
  function level(alts){
    return first(alts, s => {
      const w = words(s);
      if (w.length > 6) return null; // long sentences are better handled by the typed-sentence reader
      const low = has(s, ['low','lo','little','bad','poor','1','one','कम','थोरै','कमै','न्यून','एक']);
      const mid = has(s, ['medium','middle','mid','okay','ok','average','2','two','मध्यम','ठीक','ठिक','ठीकै','बीच','दुई']);
      const high = has(s, ['high','hi','lots','strong','good','3','three','धेरै','उच्च','राम्रो','तीन']);
      const n = [low, mid, high].filter(Boolean).length;
      if (n !== 1) return null; // nothing, or two different answers at once: ask again
      return low ? 1 : mid ? 2 : 3;
    });
  }
  function yesNo(alts){
    return first(alts, s => {
      // "होइन" starts with "हो", so check "no" first
      if (has(s, ['no','nope','not','start again','होइन','हैन','होइनन्','नाइँ','नाई','नगर्नुहोस्'])) return 'no';
      if (has(s, ['yes','yeah','yep','save','correct','right','sure','हो','हुन्छ','सेभ','ठीक छ','सही','हजुर'])) return 'yes';
      return null;
    });
  }
  // Sleep: returns representative hours (4.5, 5.5, 7.5 or 9), 'skip', or null
  function sleep(alts){
    return first(alts, s => {
      if (command(s) === 'skip') return 'skip';
      const t = ' ' + norm(s) + ' ';
      const nums = [];
      (t.match(/\d+(\.\d+)?/g) || []).forEach(n => nums.push(Number(n)));
      words(s).forEach(x => { if (x in WORDNUM) nums.push(WORDNUM[x]); });
      const less = /less than|under|below|fewer|भन्दा कम|भन्दा थोरै|कम/.test(t);
      const more = /or more|more than|over|plus|वा बढी|भन्दा बढी|बढी/.test(t);
      if (!nums.length){
        if (less && !more) return 4.5;
        return null;
      }
      const lo = Math.min(...nums), hi = Math.max(...nums);
      if (less && lo <= 5) return 4.5;
      if (more && hi >= 9) return 9;
      if (hi < 5) return 4.5;
      if (hi <= 6) return 5.5;
      if (hi <= 8) return 7.5;
      if (hi <= 14) return 9;
      return null;
    });
  }
  // After saving: repeat the result, or finish. Stop also finishes.
  function after(alts){
    return first(alts, s => {
      const c = command(s);
      if (c === 'repeat') return 'repeat';
      if (c === 'stop') return 'done';
      if (has(s, ['done','finish','finished','finished','enough','thanks','thank you','bye','that is all','सकियो','सकिन्छ','भयो','धन्यवाद'])) return 'done';
      return null;
    });
  }
  const api = { norm, command, level, yesNo, sleep, after };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.VoiceMatch = api;
})(typeof window !== 'undefined' ? window : globalThis);
