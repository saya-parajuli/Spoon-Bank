(function(root, factory){
  const spending = factory();
  if (typeof module === 'object' && module.exports) module.exports = spending;
  else root.Spending = spending;
})(typeof globalThis === 'undefined' ? this : globalThis, function(){
  const CONFIG = { days:3, maxExtra:0.5, maxCut:0.6, keep:14, split:{ afternoon:0.55, evening:0.45 } };
  const MAX_ITEMS = 30;
  const MAX_AMOUNT = 1e8;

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
      if (Number.isFinite(amount) && amount >= 0 && amount <= MAX_AMOUNT) cleaned[day] = Math.round(amount);
    }
    return trimLog(cleaned, today, addDays);
  }

  function cleanItems(items, today, addDays){
    const cleaned = {};
    if (!items || typeof items !== 'object') return cleaned;
    const allowed = new Set([today, addDays(today, -1)]);
    for (const day of Object.keys(items)){
      if (!allowed.has(day) || !Array.isArray(items[day])) continue;
      const seen = new Set(), list = [];
      for (const raw of items[day]){
        if (!raw || typeof raw !== 'object') continue;
        const id = String(raw.id || '').slice(0, 64);
        const amount = Number(raw.amount);
        if (!id || seen.has(id) || !Number.isFinite(amount) || amount < 0 || amount > MAX_AMOUNT) continue;
        seen.add(id);
        list.push({ id, amount:Math.round(amount), note:String(raw.note || '').slice(0, 40) });
      }
      if (list.length) cleaned[day] = list.slice(-MAX_ITEMS);
    }
    return cleaned;
  }

  function total(spent, items, day){
    const recorded = spent && spent[day];
    if (typeof recorded === 'number' && Number.isFinite(recorded) && recorded >= 0) return Math.round(recorded);
    return (items && Array.isArray(items[day]) ? items[day] : [])
      .reduce((sum, item) => sum + item.amount, 0);
  }

  function addItem(items, spent, day, item){
    const list = items && Array.isArray(items[day]) ? items[day] : [];
    if (list.length >= MAX_ITEMS || !item || typeof item !== 'object') {
      return { items, spent, added:false };
    }
    const id = String(item.id || '').slice(0, 64);
    const amount = Number(item.amount);
    if (!id || list.some(x => x.id === id) || !Number.isFinite(amount) || amount < 0 || amount > MAX_AMOUNT) {
      return { items, spent, added:false };
    }
    const clean = { id, amount:Math.round(amount), note:String(item.note || '').slice(0, 40) };
    return {
      items:{ ...(items || {}), [day]:list.concat(clean) },
      spent:{ ...(spent || {}), [day]:total(spent, items, day) + clean.amount },
      added:true
    };
  }

  function deleteItem(items, spent, day, id){
    const list = items && Array.isArray(items[day]) ? items[day] : [];
    const index = list.findIndex(item => item.id === id);
    if (index < 0) return { items, spent, deleted:null };
    const [deleted] = list.slice(index, index + 1);
    const nextList = list.filter((_, i) => i !== index);
    const nextItems = { ...(items || {}) };
    if (nextList.length) nextItems[day] = nextList;
    else delete nextItems[day];
    return {
      items:nextItems,
      spent:{ ...(spent || {}), [day]:Math.max(0, total(spent, items, day) - deleted.amount) },
      deleted
    };
  }

  function remaining(budget, spent){
    return Math.round(Number(budget) - Number(spent));
  }

  function splitRemaining(amount, hour){
    const value = Math.max(0, Math.round(Number(amount)));
    if (hour >= 18) return { afternoon:0, evening:value };
    const afternoon = Math.round(value * CONFIG.split.afternoon);
    return { afternoon, evening:value - afternoon };
  }

  function rollover(spent, items, today, addDays){
    const nextSpent = cleanLog(spent, today, addDays);
    const nextItems = cleanItems(items, today, addDays);
    for (const day of [addDays(today, -1), today]){
      if (nextItems[day] && typeof nextSpent[day] !== 'number'){
        nextSpent[day] = total({}, nextItems, day);
      }
    }
    return { spent:nextSpent, items:nextItems };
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

  return { CONFIG, MAX_ITEMS, allowance, addItem, cleanItems, cleanLog, deleteItem, plan, remaining, rollover, splitRemaining, total, trimLog };
});
