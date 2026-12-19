/* Spoon Bank settings for the app in the browser.
   When the Django backend serves the app, spoonWeights / highAt / mediumAt / maxWorkDaysInARow
   come from backend/ml/config.py instead, so both sides agree.
   Spoon Bank settings: change how the system behaves without touching app.js.
   Spoons run from 1 to 10. Check-in levels are 1 (low), 2 (medium), 3 (high). */
window.CONFIG = {
  // Where the Django API lives. Empty = the same server that serves this page.
  apiBase: "",

  // How a check-in turns into spoons. Should add up to 1. Pain counts against you.
  spoonWeights: { energy: 0.5, pain: 0.25, focus: 0.25 },

  // Spoon levels: at or above highAt is a strong day (planned as work),
  // at or above mediumAt is a middle day (light work), below that is rest.
  highAt: 7,
  mediumAt: 4,

  // Forecast
  recentDecay: 0.7,          // how fast older check-ins lose weight in the recent average (0–1)
  reversion: 0.7,            // how fast the forecast drifts back to your usual level each day ahead (0–1)
  weekdayEffectMin: 0.7,     // only mention a weekday pattern if it shifts spoons by at least this much
  crashPrior: -1,            // assumed dip after two strong days, before we have the person's own data
  highConfidenceBelow: 1.6,  // likely-range half-width under this = high confidence
  mediumConfidenceBelow: 2.6,// under this = medium, otherwise uncertain

  // General sleep and medication rules for today's estimate; not personal effects.
  sleepTargetHours: 7.5,
  sleepSpoonsPerHourShort: 0.35,
  sleepShortPenaltyCap: 1.5,
  sleepDebtDays: 2, // previous nights only; last night has its own short-sleep penalty
  sleepDebtSpoonsPerHour: 0.15,
  sleepDebtPenaltyCap: 0.75,
  medsNoneTodayPenalty: 0.8,
  medsNoneYesterdayPenalty: 0.3,
  maxSleepMedsAdjustment: 3.0,

  // Planner
  maxWorkDaysInARow: 2,      // pacing: the next strong day becomes light work (0 turns pacing off)
  hardDayChance: { rest: 1, uncertainLight: 0.5, light: 0.2, work: 0 }, // used to size the buffer
  saveShare: { work: 1, light: 0.35 },   // how savings are split between work and light days
  maxSaveShare: { work: 0.6, light: 0.3 }, // never ask to save more than this share of a day's earnings

  // New users start with these
  defaults: { dailyEarn: 2000, billsGoal: 12000 },

  // Browser voice when running outside Claude, e.g. "en-US", "en-IN" or "ne-NP" (Nepali support varies by browser)
  voiceLanguage: "en-US"
};
