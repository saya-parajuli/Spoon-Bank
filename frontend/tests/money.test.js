const fs = require('fs');
const assert = require('assert');
const src = fs.readFileSync(__dirname + '/../js/app.js', 'utf8');
const a = src.indexOf('function applyMoney(');
const b = src.indexOf('/* ---------- forecasting ---------- */');
assert(a > 0 && b > a, 'could not find applyMoney in app.js');
const CONFIG = { saveShare: { work: 1, light: 0.5 }, maxSaveShare: { work: 0.5, light: 0.25 } };
const npr = x => 'NPR ' + x;
const { applyMoney } = new Function('CONFIG', 'npr', 'Runway', src.slice(a, b) + '; return { applyMoney };')(CONFIG, npr, require('../js/runway.js'));

const plan = () => ({ days: [
  { date: 'd1', type: 'work', pLow: 0.1, why: [] },
  { date: 'd2', type: 'rest', pLow: 0.7, why: [] },
  { date: 'd3', type: 'rest', pLow: 0.7, why: [] },
] });
const poor = applyMoney(plan(), { dailyEarn: 2000, billsGoal: 12000, buffer: 0 });
const rich = applyMoney(plan(), { dailyEarn: 2000, billsGoal: 12000, buffer: 50000 });

assert(poor.shortDays > 0, 'low buffer should leave rest days short');
assert.strictEqual(rich.shortDays, 0, 'big buffer should cover every rest day');
assert(poor.days[1].option && poor.days[1].option.type === 'light', 'short rest day should offer light work');
assert.strictEqual(rich.days[1].option, null, 'covered rest day should offer nothing');
assert(poor.days[1].why.some(w => w.includes('short')), 'short rest day should explain why');
assert.strictEqual(poor.days[0].type, 'work', 'the planner must not force any day to change');
// Paid leave pays for rest days, so they need no buffer and are never short.
const dated = () => ({ days: [
  { date: '2026-12-21', type: 'work', pLow: 0.1, why: [] },
  { date: '2026-12-22', type: 'rest', pLow: 0.7, why: [] },
  { date: '2026-12-23', type: 'rest', pLow: 0.7, why: [] },
] });
const leave2 = applyMoney(dated(), { dailyEarn: 2000, billsGoal: 12000, buffer: 0, paidLeaveDays: 2, leaveUsed: 0, leaveMonth: '2026-12' });
assert.strictEqual(leave2.shortDays, 0, 'paid leave should cover both rest days');
assert(leave2.days[1].paidLeave && leave2.days[1].covered, 'rest day should be paid leave');
assert(leave2.days[1].why.some(w => w.includes('Paid leave')), 'paid leave day should explain why');
assert(leave2.needed < poor.needed, 'paid leave should lower the buffer needed');
const leave1 = applyMoney(dated(), { dailyEarn: 2000, billsGoal: 12000, buffer: 0, paidLeaveDays: 2, leaveUsed: 1, leaveMonth: '2026-12' });
assert.strictEqual(leave1.shortDays, 1, 'only one leave day left, so one rest day is unpaid');
assert.strictEqual(leave1.days[2].short, 2000 - leave1.days[0].save, 'an unpaid rest day costs a day of wages, less what was saved');
console.log('money tests passed');
