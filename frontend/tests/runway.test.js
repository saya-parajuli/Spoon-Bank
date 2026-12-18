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
