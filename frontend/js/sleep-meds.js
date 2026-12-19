(function(root){
  'use strict';

  function offsetDay(day, offset){
    const [year, month, date] = day.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, date + offset)).toISOString().slice(0, 10);
  }
  function logFor(daylogs, day){ return daylogs && daylogs[day] || null; }
  function valueOf(log, key){
    return log && log[key] != null ? log[key] : null;
  }
  function hoursOf(log){
    const raw = valueOf(log, 'sleep_hours');
    if (raw == null || raw === '' || typeof raw === 'boolean') return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 && value <= 14 ? value : null;
  }
  function hasEntry(log){
    return !!log && ['sleep_hours','sleep_quality','meds'].some(key => valueOf(log, key) != null);
  }
  function reasons(daylogs, day, factors, config, trackSleep, trackMeds){
    const c = config || root.CONFIG;
    const todayLog = logFor(daylogs, day);
    const yesterdayLog = logFor(daylogs, offsetDay(day, -1));
    const out = [];
    if (trackSleep){
      const hours = hoursOf(todayLog);
      if (hours != null && hours < c.sleepTargetHours){
        out.push('You slept about ' + hours + ' hours last night, which can mean fewer spoons.');
      }
      if (factors.sleepDebt < 0) out.push('Recent short sleep adds a small adjustment.');
    }
    if (trackMeds){
      if (['some','none'].includes(valueOf(todayLog, 'meds'))){
        out.push('You logged medication as partly or fully not taken today.');
      }
      if (['some','none'].includes(valueOf(yesterdayLog, 'meds'))){
        out.push("Yesterday's medication record adds a smaller adjustment.");
      }
    }
    if (factors.total < 0){
      const effects = trackSleep && trackMeds ? 'sleep and medication' : trackSleep ? 'sleep' : 'medication';
      out.push('These ' + effects + ' effects are general rules, not yet your own pattern.');
    }
    return out;
  }
  function factors(daylogs, day, config, trackSleep, trackMeds){
    const c = config || root.CONFIG;
    const todayLog = logFor(daylogs, day);
    let sleep = 0, sleepDebt = 0, medsToday = 0, medsYesterday = 0;
    if (trackSleep){
      const hours = hoursOf(todayLog);
      if (hours != null) sleep = Math.min(Math.max(0, c.sleepTargetHours - hours) * c.sleepSpoonsPerHourShort, c.sleepShortPenaltyCap);
      let debtHours = 0;
      for (let offset = 1; offset <= c.sleepDebtDays; offset++){
        const logged = hoursOf(logFor(daylogs, offsetDay(day, -offset)));
        if (logged != null) debtHours += Math.max(0, c.sleepTargetHours - logged);
      }
      sleepDebt = Math.min(debtHours * c.sleepDebtSpoonsPerHour, c.sleepDebtPenaltyCap);
    }
    const missed = log => valueOf(log, 'meds') === 'none' ? 1 : valueOf(log, 'meds') === 'some' ? 0.5 : 0;
    if (trackMeds){
      medsToday = missed(todayLog) * c.medsNoneTodayPenalty;
      medsYesterday = missed(logFor(daylogs, offsetDay(day, -1))) * c.medsNoneYesterdayPenalty;
    }
    const uncappedTotal = -(sleep + sleepDebt + medsToday + medsYesterday);
    const total = Math.max(-c.maxSleepMedsAdjustment, uncappedTotal);
    const round = value => Math.round((value + Number.EPSILON) * 100) / 100;
    const penalty = value => value ? -round(value) : 0;
    return {
      sleep: penalty(sleep),
      sleepDebt: penalty(sleepDebt),
      medsToday: penalty(medsToday),
      medsYesterday: penalty(medsYesterday),
      uncappedTotal: uncappedTotal ? round(uncappedTotal) : 0,
      total: total ? round(total) : 0,
      capped: uncappedTotal < -c.maxSleepMedsAdjustment
    };
  }

  const api = { offsetDay, logFor, hoursOf, hasEntry, factors, reasons };
  root.SleepMeds = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
