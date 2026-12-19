const fs = require('fs'), path = require('path'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '../js/app.js'), 'utf8');
const a = src.indexOf('async function apiPutSettings(){');
const b = src.indexOf('// Recompute the forecast');
assert(a !== -1 && b > a, 'could not locate apiPutSettings');
const fn = src.slice(a, b);
const list = (re) => { const m = fn.match(re); assert(m, 'pattern not found: ' + re); return m[1].split(',').map(x => x.trim()).filter(Boolean); };
const destructured = list(/const \{([^}]*?),\s*\.\.\.rest \} = state\.settings/);
const sealed = list(/sealMoney\(MONEY\.key, \{([^}]*)\}\)/);
const rebuilt = list(/\.\.\.cleanSettings\(s\),([^}]*)\}/);
const MONEY_FIELDS = ['dailyEarn','billsGoal','dailyEarnLow','medication','therapy','transport','buffer','dailyBudget','paidLeaveDays','leaveUsed','leaveMonth','leaveDates','overtimeRate','overtimeTotal','overtimeMonth','overtimeDay','overtimeDayHours','overtimeOff','spent','items'];
for (const f of MONEY_FIELDS){
  assert(destructured.includes(f), f + ' is not removed from the plaintext body');
  assert(sealed.includes(f), f + ' is not in the encrypted money box');
  assert(rebuilt.includes(f), f + ' is not restored after the server reply');
}
assert.deepStrictEqual([...destructured].sort(), [...sealed].sort(), 'destructured and sealed fields differ');
console.log('privacy tests passed');
