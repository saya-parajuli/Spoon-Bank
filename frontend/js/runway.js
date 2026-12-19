(function(root, factory){
  const runway = factory();
  if (typeof module === 'object' && module.exports) module.exports = runway;
  else root.Runway = runway;
})(typeof globalThis === 'undefined' ? this : globalThis, function(){
  // Any bad, negative or missing value counts as 0.
  const num = v => { const x = Number(v); return Number.isFinite(x) && x >= 0 ? x : 0; };

  // Cautious cost of one rest day: the full earnings given up (the high figure).
  function restDayCost(st){ return num(st.dailyEarn); }

  // Cost on a bad week: dailyEarnLow, used only if it is set and below the high figure.
  function restDayCostLow(st){
    const hi = num(st.dailyEarn), lo = num(st.dailyEarnLow);
    return lo > 0 && lo < hi ? lo : hi;
  }

  // Rent and bills plus medication, therapy and transport. These do not change the rest-day cost.
  function monthlyMustPay(st){
    return num(st.billsGoal) + num(st.medication) + num(st.therapy) + num(st.transport);
  }

  function runway(st){
    const buffer = num(st.buffer), hi = restDayCost(st), lo = restDayCostLow(st);
    const must = monthlyMustPay(st);
    return {
      restDayCost: hi,
      restDayCostLow: lo,
      fewestRestDays: hi > 0 ? Math.floor(buffer / hi) : 0,
      mostRestDays: lo > 0 ? Math.floor(buffer / lo) : 0,
      monthlyMustPay: must,
      essentialDays: must > 0 ? Math.floor(buffer * 30 / must) : 0
    };
  }

  /* Paid leave and overtime. A month is its 'YYYY-MM' key. The used-leave count and the
     overtime total belong to one month (leaveMonth, overtimeMonth) and count as 0 in any other. */
  const monthOf = key => String(key || '').slice(0, 7);
  const leaveUsed = (st, month) => st.leaveMonth === month ? Math.floor(num(st.leaveUsed)) : 0;
  function leaveLeft(st, month){ return Math.max(0, Math.floor(num(st.paidLeaveDays)) - leaveUsed(st, month)); }
  const overtimeThisMonth = (st, month) => st.overtimeMonth === month ? num(st.overtimeTotal) : 0;

  // Days already recorded as paid leave ("I took paid leave today"); they are in the used count.
  const leaveDates = (st, month) => st.leaveMonth === month && Array.isArray(st.leaveDates) ? st.leaveDates : [];

  // Mark the rest days that paid leave pays for, so they cost nothing: days already recorded as
  // leave, then the earliest other rest days while leave is left in that month. Returns how many
  // paid leave days are still free for unplanned hard days.
  function applyLeave(st, days){
    const left = {};
    const start = m => { if (!(m in left)) left[m] = leaveLeft(st, m); };
    for (const x of days){
      x.paidLeave = false;
      const m = monthOf(x.date); start(m);
      if (x.type !== 'rest') continue;
      if (leaveDates(st, m).includes(x.date)) x.paidLeave = true;
      else if (left[m] >= 1){ left[m]--; x.paidLeave = true; }
    }
    return Object.values(left).reduce((s, n) => s + n, 0);
  }

  return { num, restDayCost, restDayCostLow, monthlyMustPay, runway, monthOf, leaveUsed, leaveLeft, overtimeThisMonth, leaveDates, applyLeave };
});
