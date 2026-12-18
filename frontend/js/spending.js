(function(root, factory){
  const spending = factory();
  if (typeof module === 'object' && module.exports) module.exports = spending;
  else root.Spending = spending;
})(typeof globalThis === 'undefined' ? this : globalThis, function(){
  const CONFIG = { days:3, maxExtra:0.5, maxCut:0.6, keep:14, split:{ afternoon:0.55, evening:0.45 } };

  function trimLog(log, today, addDays){
    const first = addDays(today, -(CONFIG.keep - 1));
    const trimmed = {};
    Object.keys(log || {}).sort().forEach(day => {
      if (day >= first && day <= today) trimmed[day] = log[day];
    });
    return trimmed;
  }

  function cleanLog(log, today, addDays){
    const cleaned = {};
    if (log && typeof log === 'object') for (const day in log){
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      if (log[day] === null){ cleaned[day] = null; continue; }
      const amount = Number(log[day]);
      if (Number.isFinite(amount) && amount >= 0 && amount <= 1e8) cleaned[day] = Math.round(amount);
    }
    return trimLog(cleaned, today, addDays);
  }

  function allowance(settings){
    return settings.dailyBudget > 0 ? settings.dailyBudget : Math.round((settings.billsGoal || 0) / 30);
  }

  function plan(settings, today, addDays){
    const daily = allowance(settings);
    if (!(daily > 0)) return null;
    let difference = 0;
    for (let offset = 1; offset <= CONFIG.days; offset++){
      const spent = (settings.spent || {})[addDays(today, -offset)];
      if (typeof spent === 'number') difference += daily - spent;
    }
    const adjustment = Math.max(Math.ceil(-CONFIG.maxCut * daily),
      Math.min(Math.floor(CONFIG.maxExtra * daily), Math.round(difference / CONFIG.days)));
    const budget = daily + adjustment;
    const afternoon = Math.round(budget * CONFIG.split.afternoon);
    return { allowance:daily, adjust:adjustment, budget, afternoon, evening:budget - afternoon };
  }

  return { CONFIG, allowance, cleanLog, plan, trimLog };
});
