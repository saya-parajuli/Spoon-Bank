const assert = require('assert');
const R = require('../js/runway');

// Behaviour is unchanged when no new fields are set: same as buffer / dailyEarn today.
let r = R.runway({ dailyEarn: 2000, billsGoal: 12000, buffer: 5000 });
assert.strictEqual(r.restDayCost, 2000);
assert.strictEqual(r.fewestRestDays, 2);
assert.strictEqual(r.mostRestDays, 2);
assert.strictEqual(r.monthlyMustPay, 12000);

// An income range gives a range of affordable rest days.
r = R.runway({ dailyEarn: 2000, dailyEarnLow: 1000, buffer: 5000 });
assert.strictEqual(r.restDayCost, 2000);
assert.strictEqual(r.restDayCostLow, 1000);
assert.strictEqual(r.fewestRestDays, 2);
assert.strictEqual(r.mostRestDays, 5);

// A low figure at or above the high one is ignored.
assert.strictEqual(R.restDayCostLow({ dailyEarn: 2000, dailyEarnLow: 3000 }), 2000);
assert.strictEqual(R.restDayCostLow({ dailyEarn: 2000, dailyEarnLow: 0 }), 2000);

// Disability costs add to the monthly must-pay total but not to the rest-day cost.
r = R.runway({ dailyEarn: 2000, billsGoal: 12000, medication: 1500, therapy: 2000, transport: 500, buffer: 16000 });
assert.strictEqual(r.monthlyMustPay, 16000);
assert.strictEqual(r.restDayCost, 2000);
assert.strictEqual(r.essentialDays, 30);

// Bad input never produces NaN, negatives or a crash.
r = R.runway({ dailyEarn: 'abc', billsGoal: -5, medication: NaN, buffer: undefined });
assert.strictEqual(r.fewestRestDays, 0);
assert.strictEqual(r.mostRestDays, 0);
assert.strictEqual(r.monthlyMustPay, 0);
assert.strictEqual(r.essentialDays, 0);
r = R.runway({});
assert.strictEqual(r.fewestRestDays, 0);

// Zero earnings must not divide by zero.
r = R.runway({ dailyEarn: 0, dailyEarnLow: 500, buffer: 9000 });
assert.strictEqual(r.fewestRestDays, 0);
assert.strictEqual(r.mostRestDays, 0);

console.log('runway tests passed');

// Paid leave: the earliest rest days in a month cost nothing while leave is left.
const week = () => [
  { date: '2026-12-29', type: 'rest' }, { date: '2026-12-30', type: 'work' },
  { date: '2026-12-31', type: 'rest' }, { date: '2027-01-01', type: 'rest' }];
let days = week();
let spare = R.applyLeave({ paidLeaveDays: 2, leaveUsed: 1, leaveMonth: '2026-12' }, days);
assert.deepStrictEqual(days.map(d => d.paidLeave), [true, false, false, true], 'one leave left in December, a fresh allowance in January');
assert.strictEqual(spare, 1, 'one January leave day is still free');
// Daily wage worker (no paid leave): nothing changes.
days = week();
assert.strictEqual(R.applyLeave({ dailyEarn: 2000 }, days), 0);
assert(days.every(d => d.paidLeave === false));
// Last month's used count does not carry over.
assert.strictEqual(R.leaveLeft({ paidLeaveDays: 3, leaveUsed: 3, leaveMonth: '2026-11' }, '2026-12'), 3);
assert.strictEqual(R.leaveLeft({ paidLeaveDays: 3, leaveUsed: 9, leaveMonth: '2026-12' }, '2026-12'), 0);
// A day already recorded as leave is paid without using a second leave day.
days = [{ date: '2026-12-19', type: 'rest' }, { date: '2026-12-20', type: 'rest' }];
R.applyLeave({ paidLeaveDays: 1, leaveUsed: 1, leaveMonth: '2026-12', leaveDates: ['2026-12-19'] }, days);
assert.deepStrictEqual(days.map(d => d.paidLeave), [true, false]);
// Overtime belongs to its month.
assert.strictEqual(R.overtimeThisMonth({ overtimeTotal: 900, overtimeMonth: '2026-12' }, '2026-12'), 900);
assert.strictEqual(R.overtimeThisMonth({ overtimeTotal: 900, overtimeMonth: '2026-11' }, '2026-12'), 0);
console.log('paid leave tests passed');
