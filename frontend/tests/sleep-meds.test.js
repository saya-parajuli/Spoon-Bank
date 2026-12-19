const test = require('node:test');
const assert = require('node:assert/strict');
global.window = global;
require('../js/config');
const CONFIG = global.CONFIG;
const SleepMeds = require('../js/sleep-meds');

const today = '2026-03-10';

test('date and log helpers handle missing and valid records', () => {
  assert.equal(SleepMeds.offsetDay(today, -1), '2026-03-09');
  assert.equal(SleepMeds.offsetDay(today, 1), '2026-03-11');
  assert.equal(SleepMeds.logFor({ [today]: { sleep_hours: 5 } }, today).sleep_hours, 5);
  assert.equal(SleepMeds.logFor({}, today), null);
  assert.equal(SleepMeds.hoursOf({ sleep_hours: '5.25' }), 5.25);
  assert.equal(SleepMeds.hoursOf({ sleep_hours: true }), null);
  assert.equal(SleepMeds.hoursOf({ sleep_hours: 15 }), null);
  assert.equal(SleepMeds.hasEntry({ sleep_quality: 2 }), true);
  assert.equal(SleepMeds.hasEntry({ sleep_hours: null, meds: null }), false);
});

test('missing data is neutral and good sleep with all medication taken has no penalty', () => {
  assert.equal(SleepMeds.factors({}, today, CONFIG, true, true).total, 0);
  const rested = {
    [today]: { sleep_hours: 8, sleep_quality: 3, meds: 'all' },
    '2026-03-09': { sleep_hours: 8, meds: 'na' }
  };
  assert.deepEqual(SleepMeds.factors(rested, today, CONFIG, true, true), {
    sleep: 0, sleepDebt: 0, medsToday: 0, medsYesterday: 0,
    uncappedTotal: 0, total: 0, capped: false
  });
});

test('short sleep and partial or missed medication add today and yesterday adjustments', () => {
  const logs = {
    [today]: { sleep_hours: 5.5, meds: 'some' },
    '2026-03-09': { sleep_hours: 7.5, meds: 'none' },
    '2026-03-08': { sleep_hours: 6.5 }
  };
  const factors = SleepMeds.factors(logs, today, CONFIG, true, true);
  assert.equal(factors.sleep, -0.7);
  assert.equal(factors.sleepDebt, -0.15);
  assert.equal(factors.medsToday, -0.4);
  assert.equal(factors.medsYesterday, -0.3);
  assert.equal(factors.total, -1.55);
});

test('last night is excluded from the two-night sleep-debt adjustment', () => {
  const logs = {
    [today]: { sleep_hours: 4.5 },
    '2026-03-09': { sleep_hours: 7.5 },
    '2026-03-08': { sleep_hours: 7.5 }
  };
  const factors = SleepMeds.factors(logs, today, CONFIG, true, false);
  assert.equal(factors.sleep, -1.05);
  assert.equal(factors.sleepDebt, 0);

  logs['2026-03-09'].sleep_hours = 6.5;
  assert.equal(SleepMeds.factors(logs, today, CONFIG, true, false).sleepDebt, -0.15);
});

test('adjustment is capped and tracking switches neutralize their own factors', () => {
  const logs = {
    [today]: { sleep_hours: 0, meds: 'none' },
    '2026-03-09': { sleep_hours: 0, meds: 'none' },
    '2026-03-08': { sleep_hours: 0 }
  };
  const factors = SleepMeds.factors(logs, today, CONFIG, true, true);
  assert.equal(factors.total, -CONFIG.maxSleepMedsAdjustment);
  assert.equal(factors.capped, true);
  assert.equal(SleepMeds.factors(logs, today, CONFIG, false, false).total, 0);
  assert.equal(SleepMeds.factors(logs, today, CONFIG, true, false).medsToday, 0);
});

test('reasons use one general-rule caveat and respect the enabled trackers', () => {
  const logs = {
    [today]: { sleep_hours: 5, meds: 'none' },
    '2026-03-09': { meds: 'some' }
  };
  const factors = SleepMeds.factors(logs, today, CONFIG, true, true);
  const reasons = SleepMeds.reasons(logs, today, factors, CONFIG, true, true);
  assert.ok(reasons.some(reason => reason.includes('slept about 5 hours')));
  assert.equal(reasons.at(-1), 'These sleep and medication effects are general rules, not yet your own pattern.');
  assert.equal(reasons.filter(reason => reason.includes('not yet your own pattern')).length, 1);
  assert.ok(reasons.every(reason => !reason.includes('general guess')));
  const sleepOnly = SleepMeds.factors(logs, today, CONFIG, true, false);
  const sleepReasons = SleepMeds.reasons(logs, today, sleepOnly, CONFIG, true, false);
  assert.equal(sleepReasons.at(-1), 'These sleep effects are general rules, not yet your own pattern.');
  assert.ok(sleepReasons.every(reason => !reason.toLowerCase().includes('medication')));
  const neutral = SleepMeds.factors(logs, today, CONFIG, false, false);
  assert.deepEqual(SleepMeds.reasons(logs, today, neutral, CONFIG, false, false), []);
});
