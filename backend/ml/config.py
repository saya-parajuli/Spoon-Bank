"""Numbers that shape the spoon score, the forecast and the planner.

The frontend receives the client-facing values from /api/auth/me/, so changing them here
changes both sides. (js/config.js still holds the values used when the app runs offline.)
"""
import math

# How a check-in becomes spoons (1-10). Pain counts against you. Should add up to 1.
SPOON_WEIGHTS = {"energy": 0.5, "pain": 0.25, "focus": 0.25}

# At or above HIGH_AT is a strong day; at or above MEDIUM_AT a middle day; below that a low day.
HIGH_AT = 7
MEDIUM_AT = 4

# Forecast
HORIZON = 7                       # the model predicts 1 to 7 days ahead
QUANTILES = (0.1, 0.5, 0.9)       # lower bound, best guess, upper bound (an 80% range)
HIGH_CONFIDENCE_WIDTH = 3.5       # 80% range narrower than this (in spoons) = high confidence
MEDIUM_CONFIDENCE_WIDTH = 5.5     # narrower than this = medium, otherwise uncertain

# General sleep and medication rules for today's estimate; these are not personal effects.
SLEEP_TARGET_HOURS = 7.5
SLEEP_SPOONS_PER_HOUR_SHORT = 0.35
SLEEP_SHORT_PENALTY_CAP = 1.5
SLEEP_DEBT_DAYS = 2                 # previous nights only; last night has its own short-sleep penalty
SLEEP_DEBT_SPOONS_PER_HOUR = 0.15
SLEEP_DEBT_PENALTY_CAP = 0.75
MEDS_NONE_TODAY_PENALTY = 0.8
MEDS_NONE_YESTERDAY_PENALTY = 0.3
# Medication effects are deferred until the frontend is ready to collect this data.
MEDICATION_ENABLED = False
MAX_SLEEP_MEDS_ADJUSTMENT = 3.0

# Planner: how much each kind of day is worth, depending on how the day turns out.
# Working on a day that turns out low is costly (missed deadline, lost client);
# resting on a low day helps recovery. The optimizer picks the week with the best total.
UTILITY = {
    "work":  {"high": 1.00, "medium": 0.40, "low": -0.90},
    "light": {"high": 0.45, "medium": 0.45, "low": 0.05},
    "rest":  {"high": 0.00, "medium": 0.05, "low": 0.35},
}
MAX_WORK_DAYS_IN_A_ROW = 2        # pacing rule (0 turns it off)
SAVE_SHARE = {"work": 1.0, "light": 0.35}        # how savings are split across days
MAX_SAVE_SHARE = {"work": 0.6, "light": 0.3}     # never ask to save more than this share of a day's pay

DEFAULT_DAILY_EARN = 2000
DEFAULT_BILLS_GOAL = 12000


def spoons_of(energy, pain, focus):
    """Same formula as the frontend (rounds halves up, like JavaScript's Math.round)."""
    w = SPOON_WEIGHTS
    score = w["energy"] * energy + w["pain"] * (4 - pain) + w["focus"] * focus
    return max(1, min(10, math.floor(1 + (score - 1) * 4.5 + 0.5)))


def level_of(spoons):
    return "high" if spoons >= HIGH_AT else "medium" if spoons >= MEDIUM_AT else "low"


def client_config():
    return {
        "spoonWeights": SPOON_WEIGHTS,
        "highAt": HIGH_AT,
        "mediumAt": MEDIUM_AT,
        "maxWorkDaysInARow": MAX_WORK_DAYS_IN_A_ROW,
        "sleepTargetHours": SLEEP_TARGET_HOURS,
        "sleepSpoonsPerHourShort": SLEEP_SPOONS_PER_HOUR_SHORT,
        "sleepShortPenaltyCap": SLEEP_SHORT_PENALTY_CAP,
        "sleepDebtDays": SLEEP_DEBT_DAYS,
        "sleepDebtSpoonsPerHour": SLEEP_DEBT_SPOONS_PER_HOUR,
        "sleepDebtPenaltyCap": SLEEP_DEBT_PENALTY_CAP,
        "medsNoneTodayPenalty": MEDS_NONE_TODAY_PENALTY,
        "medsNoneYesterdayPenalty": MEDS_NONE_YESTERDAY_PENALTY,
        "maxSleepMedsAdjustment": MAX_SLEEP_MEDS_ADJUSTMENT,
    }
