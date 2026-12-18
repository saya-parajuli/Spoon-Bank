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

  return { num, restDayCost, restDayCostLow, monthlyMustPay, runway };
});
