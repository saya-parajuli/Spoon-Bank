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

const today = '2026-01-03', yesterday = '2026-01-02';
const item = (id, amount, note='') => ({ id, amount, note });
let items = {}, totals = {};
let added = Spending.addItem(items, totals, today, item('one', 12.6, 'Lunch'));
assert.equal(added.added, true);
items = added.items;
totals = added.spent;
assert.deepEqual(items[today], [item('one', 13, 'Lunch')]);
assert.equal(Spending.total(totals, items, today), 13);

added = Spending.addItem(items, totals, today, item('two', 20, ''));
items = added.items;
totals = added.spent;
assert.equal(Spending.total(totals, items, today), 33);
const deleted = Spending.deleteItem(items, totals, today, 'one');
assert.equal(deleted.deleted.id, 'one');
assert.equal(Spending.total(deleted.spent, deleted.items, today), 20);
assert.equal(Spending.total({}, { [today]:[item('old', 500)] }, today), 500);

assert.equal(Spending.remaining(1000, 600), 400);
assert.equal(Spending.remaining(1000, 1200), -200);
assert.deepEqual(Spending.splitRemaining(101, 17), { afternoon:56, evening:45 });
assert.deepEqual(Spending.splitRemaining(101, 18), { afternoon:0, evening:101 });
assert.deepEqual(Spending.splitRemaining(-20, 17), { afternoon:0, evening:0 });
const cleanedItems = Spending.cleanItems({
  '2026-01-01':[item('too-old', 5)],
  [yesterday]:[item('kept', 10, 'n'.repeat(50)), item('bad', -1)]
}, today, addDays);
assert.deepEqual(cleanedItems, { [yesterday]:[item('kept', 10, 'n'.repeat(40))] });

let capped = {};
for (let i=0; i<Spending.MAX_ITEMS; i++){
  capped = Spending.addItem(capped, {}, today, item('id-' + i, 1)).items;
}
assert.equal(capped[today].length, 30);
assert.equal(Spending.addItem(capped, {}, today, item('too-many', 1)).added, false);

const oldOnly = Spending.cleanItems(undefined, today, addDays);
assert.deepEqual(oldOnly, {});
const legacyRollover = Spending.rollover({ [yesterday]:500 }, undefined, today, addDays);
assert.equal(legacyRollover.spent[yesterday], 500);
assert.deepEqual(legacyRollover.items, {});

const rolled = Spending.rollover(
  { '2026-01-01':100 },
  { '2026-01-01':[item('old', 100)], [yesterday]:[item('yesterday', 240)], [today]:[item('today', 35)] },
  today,
  addDays
);
assert.deepEqual(Object.keys(rolled.items).sort(), [today, yesterday].sort());
assert.equal(rolled.spent['2026-01-01'], 100);
assert.equal(rolled.spent[yesterday], 240);
assert.equal(rolled.spent[today], 35);
