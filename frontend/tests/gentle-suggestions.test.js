const test = require('node:test');
const assert = require('node:assert/strict');
const GentleSuggestions = require('../js/gentle-suggestions.js');

test('gentle suggestions are disabled by default', () => {
  assert.equal(GentleSuggestions.DEFAULT_ENABLED, false);
  assert.equal(GentleSuggestions.shouldShow({
    enabled: GentleSuggestions.DEFAULT_ENABLED,
    today: '2026-03-08',
    checkinSpoons: 2,
    mediumAt: 4
  }), false);
});

test('only low actual check-ins or low pattern estimates trigger suggestions', () => {
  const base = { enabled: true, today: '2026-03-08', mediumAt: 4 };
  assert.equal(GentleSuggestions.shouldShow({ ...base, checkinSpoons: 2 }), true);
  assert.equal(GentleSuggestions.shouldShow({ ...base, patternSpoons: 3 }), true);
  assert.equal(GentleSuggestions.shouldShow({ ...base, checkinSpoons: 6, patternSpoons: 2 }), false);
  assert.equal(GentleSuggestions.shouldShow({ ...base, patternSpoons: 4 }), false);
  assert.equal(GentleSuggestions.shouldShow({ ...base }), false);
});

test('dismissal lasts only for the dismissed local day', () => {
  const base = { enabled: true, dismissedDay: '2026-03-08', checkinSpoons: 2, mediumAt: 4 };
  assert.equal(GentleSuggestions.shouldShow({ ...base, today: '2026-03-08' }), false);
  assert.equal(GentleSuggestions.shouldShow({ ...base, today: '2026-03-09' }), true);
});

test('suggestions are a fixed list of optional everyday ideas', () => {
  assert.equal(GentleSuggestions.SUGGESTIONS.length, 5);
  assert.ok(GentleSuggestions.SUGGESTIONS.every(s => typeof s === 'string' && s.length > 0));
});
