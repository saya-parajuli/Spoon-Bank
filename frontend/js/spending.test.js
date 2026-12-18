const assert = require('node:assert/strict');
const Spending = require('./spending');

function addDays(day, offset){
  const date = new Date(day + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

const allowance = 1000;
const settings = spent => ({ dailyBudget:allowance, billsGoal:30000, spent });

const overspend = settings({ '2026-01-01':1600 });
assert.equal(Spending.plan(overspend, '2026-01-02', addDays).budget, 800);
assert.equal(Spending.plan(overspend, '2026-01-03', addDays).budget, 800);
assert.equal(Spending.plan(overspend, '2026-01-04', addDays).budget, 800);
assert.equal(Spending.plan(overspend, '2026-01-05', addDays).budget, allowance);

assert.equal(Spending.plan(settings({ '2026-01-01':10000 }), '2026-01-02', addDays).budget, 400);
assert.equal(Spending.plan(settings({ '2026-01-01':null }), '2026-01-02', addDays).budget, allowance);
assert.equal(Spending.plan(settings({ '2026-01-01':0 }), '2026-01-02', addDays).budget, 1333);

const fallback = { dailyBudget:0, billsGoal:30000, spent:{} };
assert.equal(Spending.allowance(fallback), allowance);
assert.equal(Spending.plan(fallback, '2026-01-02', addDays).allowance, allowance);

const log = Spending.cleanLog({
  '2025-12-20':500,
  '2025-12-21':100,
  '2026-01-01':200,
  '2026-01-02':null,
  '2026-01-03':-1
}, '2026-01-03', addDays);
assert.deepEqual(log, { '2025-12-21':100, '2026-01-01':200, '2026-01-02':null });
