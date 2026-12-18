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
console.log('money tests passed');
