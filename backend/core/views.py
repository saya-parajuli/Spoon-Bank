"""The Spoon Bank API. Every endpoint needs a signed-in user and only sees that user's data."""
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from django.db import transaction
from django.utils import timezone

from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle

from ml import config as C
from ml.forecaster import forecast, model_info
from ml.planner import plan, trailing_strong_run

from accounts.views import clean_email

from .models import CheckIn, DayLog, Feedback, get_profile, wipe_plaintext_money
from .parsing import parse_checkin
from .sample import maya_checkins, maya_daylogs

TYPES = {"work", "light", "rest"}
DAYLOG_MEDS = {value for value, _ in DayLog.MEDS}
# Fits 60 itemised expenses with 40-character notes, 30 daily totals, runway fields, and AES-GCM/base64 overhead.
MAX_MONEY_BOX_CHARS = 20_000


def _today(request):
    """The browser's local date, if it's sensible; otherwise the server's."""
    server = timezone.localdate()
    raw = request.query_params.get("today") or request.data.get("today") if hasattr(request, "data") else None
    try:
        d = date.fromisoformat(str(raw))
        if abs((d - server).days) <= 1:
            return d
    except (TypeError, ValueError):
        pass
    return server


def _parse_day(s):
    try:
        return date.fromisoformat(s)
    except ValueError:
        return None


def checkin_json(c):
    return {"date": c.date.isoformat(), "energy": c.energy, "pain": c.pain, "focus": c.focus,
            "source": c.source, "spoons": c.spoons, "at": int(c.updated_at.timestamp() * 1000)}


def settings_json(p, today=None):
    if today:  # drop re-planned days that are in the past
        keep = {k: v for k, v in (p.overrides or {}).items() if k >= today.isoformat()}
        if keep != p.overrides:
            p.overrides = keep
            p.save(update_fields=["overrides"])
    data = {"name": p.name, "email": p.user.email, "moneyBox": p.money_box, "moneySalt": p.money_salt,
            "overrides": p.overrides or {}, "sample": p.is_sample,
            "showGentleSuggestions": p.show_gentle_suggestions,
            "gentleSuggestionsDismissed": p.gentle_suggestions_dismissed.isoformat() if p.gentle_suggestions_dismissed else None,
            "trackSleep": p.track_sleep, "trackMeds": p.track_meds,
            "feedbackGiven": Feedback.objects.filter(user=p.user).count(),
            "updatedAt": int(p.updated_at.timestamp() * 1000) if p.updated_at else 0}
    # Old readable values go back to their owner only, so the browser can encrypt them.
    if not p.money_box and p.legacy_daily_earn is not None:
        data["legacyMoney"] = {"dailyEarn": p.legacy_daily_earn, "billsGoal": p.legacy_bills_goal,
                               "buffer": p.legacy_buffer or 0}
    return data


def _history(user):
    return {c.date: c.spoons for c in CheckIn.objects.filter(user=user)}


@api_view(["GET", "PUT"])
def settings_view(request):
    p = get_profile(request.user)
    if request.method == "PUT":
        d = request.data
        errors = {}

        def amount(key, attr, top=100_000_000):
            if key in d:
                try:
                    v = int(round(float(d[key])))
                    if not 0 <= v <= top:
                        raise ValueError
                    setattr(p, attr, v)
                except (TypeError, ValueError):
                    errors[key] = "Must be a number from 0 upward."

        if "name" in d:
            p.name = str(d["name"]).strip()[:40]
        if "showGentleSuggestions" in d:
            if isinstance(d["showGentleSuggestions"], bool):
                p.show_gentle_suggestions = d["showGentleSuggestions"]
            else:
                errors["showGentleSuggestions"] = "Must be true or false."
        for key, attr in (("trackSleep", "track_sleep"), ("trackMeds", "track_meds")):
            if key in d:
                if isinstance(d[key], bool):
                    setattr(p, attr, d[key])
                else:
                    errors[key] = "Must be true or false."
        if "gentleSuggestionsDismissed" in d:
            raw_dismissed = d["gentleSuggestionsDismissed"]
            if raw_dismissed in (None, ""):
                p.gentle_suggestions_dismissed = None
            elif isinstance(raw_dismissed, str) and _parse_day(raw_dismissed):
                p.gentle_suggestions_dismissed = _parse_day(raw_dismissed)
            else:
                errors["gentleSuggestionsDismissed"] = "Must be a valid date."
        if "email" in d and str(d["email"] or "").strip().lower() != (request.user.email or "").lower():
            email, err = clean_email(d["email"], exclude_user=request.user)
            if err:
                return Response({"error": err, "fields": {"email": err}}, status=400)
            request.user.email = email
            request.user.save(update_fields=["email"])
        if "moneyBox" in d:
            box = str(d.get("moneyBox") or "")
            if box and (not box.startswith("v1.") or len(box) > MAX_MONEY_BOX_CHARS):
                return Response({"error": "Money details must be encrypted by the app."}, status=400)
            p.money_box = box
            if box:
                wipe_plaintext_money(p, save=False)  # the encrypted copy replaces the readable one
        if "overrides" in d:
            ov = d["overrides"] if isinstance(d["overrides"], dict) else {}
            p.overrides = {k: v for k, v in ov.items() if _parse_day(k) and v in TYPES}
        if errors:
            return Response({"error": "Some settings weren’t valid.", "fields": errors}, status=400)
        p.save()
    return Response(settings_json(p, _today(request)))


@api_view(["GET", "DELETE"])
def checkins(request):
    qs = CheckIn.objects.filter(user=request.user)
    if request.method == "DELETE":  # clear everything and start fresh
        with transaction.atomic():
            qs.delete()
            DayLog.objects.filter(user=request.user).delete()
            p = get_profile(request.user)
            p.overrides, p.is_sample, p.money_box = {}, False, ""
            p.show_gentle_suggestions, p.gentle_suggestions_dismissed = False, None
            p.track_sleep, p.track_meds = True, False
            wipe_plaintext_money(p, save=False)
            p.save()
        return Response({"checkins": [], "settings": settings_json(p)})
    days = request.query_params.get("days")
    if days and days.isdigit():
        qs = qs.filter(date__gte=_today(request) - timedelta(days=int(days)))
    return Response({"checkins": [checkin_json(c) for c in qs]})


@api_view(["PUT", "DELETE"])
def checkin_detail(request, day):
    d = _parse_day(day)
    if not d or d > _today(request):
        return Response({"error": "Use a date like 2026-12-14, not in the future."}, status=400)
    if request.method == "DELETE":
        CheckIn.objects.filter(user=request.user, date=d).delete()
        return Response(status=204)
    vals = {}
    for k in ("energy", "pain", "focus"):
        try:
            v = int(request.data.get(k))
        except (TypeError, ValueError):
            v = 0
        if v not in (1, 2, 3):
            return Response({"error": f"{k} must be 1 (low), 2 (medium) or 3 (high)."}, status=400)
        vals[k] = v
    vals["source"] = "voice" if request.data.get("source") == "voice" else "tap"
    c, _ = CheckIn.objects.update_or_create(user=request.user, date=d, defaults=vals)
    return Response(checkin_json(c))


def daylog_json(log):
    return {
        "date": log.date.isoformat(),
        "sleep_hours": float(log.sleep_hours) if log.sleep_hours is not None else None,
        "sleep_quality": log.sleep_quality,
        "meds": log.meds,
    }


@api_view(["GET"])
def daylogs(request):
    logs = DayLog.objects.filter(user=request.user)
    return Response({"daylogs": [daylog_json(log) for log in logs]})


@api_view(["PUT", "DELETE"])
def daylog_detail(request, day):
    d = _parse_day(day)
    if not d or d > _today(request):
        return Response({"error": "Use a date like 2026-12-14, not in the future."}, status=400)
    if request.method == "DELETE":
        DayLog.objects.filter(user=request.user, date=d).delete()
        return Response(status=204)
    data = request.data
    if not isinstance(data, dict):
        return Response({"error": "Provide sleep_hours, sleep_quality or meds."}, status=400)

    fields = {}
    if "sleep_hours" in data:
        raw = data["sleep_hours"]
        if raw in (None, ""):
            fields["sleep_hours"] = None
        else:
            try:
                if isinstance(raw, bool):
                    raise InvalidOperation
                hours = Decimal(str(raw))
                if not hours.is_finite():
                    raise InvalidOperation
                hours = hours.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                if not Decimal("0") <= hours <= Decimal("14"):
                    raise InvalidOperation
                fields["sleep_hours"] = hours
            except (InvalidOperation, ValueError, TypeError):
                return Response({"error": "sleep_hours must be a number from 0 to 14."}, status=400)
    if "sleep_quality" in data:
        raw = data["sleep_quality"]
        if raw in (None, ""):
            fields["sleep_quality"] = None
        else:
            try:
                if isinstance(raw, bool):
                    raise ValueError
                quality = Decimal(str(raw))
                if not quality.is_finite() or quality != quality.to_integral_value():
                    raise ValueError
                quality = int(quality)
                if quality not in (1, 2, 3):
                    raise ValueError
                fields["sleep_quality"] = quality
            except (InvalidOperation, ValueError, TypeError):
                return Response({"error": "sleep_quality must be 1 (low), 2 (medium) or 3 (high)."}, status=400)
    if "meds" in data:
        raw = data["meds"]
        if raw in (None, ""):
            fields["meds"] = None
        elif isinstance(raw, str) and raw in DAYLOG_MEDS:
            fields["meds"] = raw
        else:
            return Response({"error": "meds must be all, some, none or na."}, status=400)
    if not fields:
        return Response({"error": "Provide sleep_hours, sleep_quality or meds."}, status=400)

    log, _ = DayLog.objects.get_or_create(user=request.user, date=d)
    for key, value in fields.items():
        setattr(log, key, value)
    if all(getattr(log, key) is None for key in ("sleep_hours", "sleep_quality", "meds")):
        log.delete()
        return Response({"date": d.isoformat(), "sleep_hours": None, "sleep_quality": None, "meds": None})
    log.save()
    return Response(daylog_json(log))


class DemoThrottle(SimpleRateThrottle):
    scope = "demo"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


@api_view(["GET", "POST"])
@permission_classes([AllowAny])
@throttle_classes([DemoThrottle])
def demo_view(request):
    """Maya's demo, built fresh in memory. Nothing is read from or saved to any account.

    POST may include today's check-in {"checkin": {energy, pain, focus}}, re-planned days
    {"overrides": {...}} and {"buffer": n}, so the demo can be tried live.
    """
    today = _today(request)
    rows = maya_checkins(today)
    d = request.data if request.method == "POST" and isinstance(request.data, dict) else {}
    c = d.get("checkin")
    if isinstance(c, dict):
        try:
            levels = {k: int(c.get(k)) for k in ("energy", "pain", "focus")}
            if all(v in (1, 2, 3) for v in levels.values()):
                rows.append({"date": today, **levels, "source": "voice" if c.get("source") == "voice" else "tap"})
        except (TypeError, ValueError):
            pass
    try:
        buffer = max(0, min(100_000_000, int(float(d.get("buffer", 1500)))))
    except (TypeError, ValueError):
        buffer = 1500
    ov = d.get("overrides") if isinstance(d.get("overrides"), dict) else {}
    overrides = {k: v for k, v in ov.items() if _parse_day(k) and k >= today.isoformat() and v in TYPES}

    history = {r["date"]: C.spoons_of(r["energy"], r["pain"], r["focus"]) for r in rows}
    daylogs = maya_daylogs(today)
    if isinstance(d.get("daylog"), dict):
        demo_log = daylogs.get(today, {"date": today.isoformat(), "sleep_hours": None, "sleep_quality": None, "meds": None})
        for key, low, high in (("sleep_hours", 0, 14), ("sleep_quality", 1, 3)):
            if key in d["daylog"]:
                try:
                    raw = d["daylog"][key]
                    if isinstance(raw, bool) or not isinstance(raw, (int, float, str)):
                        continue
                    value = float(raw)
                    if low <= value <= high and (key != "sleep_quality" or value.is_integer()):
                        demo_log[key] = value if key == "sleep_hours" else int(value)
                except (TypeError, ValueError):
                    pass
        meds = d["daylog"].get("meds")
        if isinstance(meds, str) and meds in DAYLOG_MEDS:
            demo_log["meds"] = meds
        daylogs[today] = demo_log
    daylog_map = {day: item for day, item in daylogs.items()}
    track_meds = C.MEDICATION_ENABLED and d.get("trackMeds") is not False
    fc3 = forecast(history, today, 3, daylog_map, track_sleep=True, track_meds=track_meds)
    fc7 = forecast(history, today, C.HORIZON, daylog_map, track_sleep=True, track_meds=track_meds)
    checkins = [{"date": r["date"].isoformat(), "energy": r["energy"], "pain": r["pain"], "focus": r["focus"],
                 "source": r["source"], "spoons": history[r["date"]], "at": 0} for r in rows]
    settings = {"name": "Maya", "email": "", "dailyEarn": 2000, "billsGoal": 12000, "buffer": buffer,
                "overrides": overrides, "sample": True, "feedbackGiven": 0, "updatedAt": 0,
                "trackSleep": True, "trackMeds": track_meds}
    return Response({"checkins": checkins, "settings": settings, "forecast": fc3,
                     "daylogs": list(daylogs.values()),
                     "plan": plan(fc7["days"], overrides, trailing_strong_run(history, fc7["days"]))})


@api_view(["GET"])
def forecast_view(request):
    try:
        days = int(request.query_params.get("days", 3))
    except ValueError:
        days = 3
    profile = get_profile(request.user)
    logs = {
        item.date: {"sleep_hours": item.sleep_hours, "sleep_quality": item.sleep_quality, "meds": item.meds}
        for item in DayLog.objects.filter(user=request.user)
    }
    track_meds = (
        C.MEDICATION_ENABLED
        and profile.track_meds
        and request.query_params.get("trackMeds") != "false"
    )
    return Response(forecast(_history(request.user), _today(request), days, logs,
                             profile.track_sleep, track_meds))


@api_view(["GET"])
def plan_view(request):
    history = _history(request.user)
    profile = get_profile(request.user)
    logs = {
        item.date: {"sleep_hours": item.sleep_hours, "sleep_quality": item.sleep_quality, "meds": item.meds}
        for item in DayLog.objects.filter(user=request.user)
    }
    track_meds = (
        C.MEDICATION_ENABLED
        and profile.track_meds
        and request.query_params.get("trackMeds") != "false"
    )
    fc = forecast(history, _today(request), C.HORIZON, logs, profile.track_sleep, track_meds)
    result = plan(fc["days"], get_profile(request.user).overrides, trailing_strong_run(history, fc["days"]))
    return Response({"plan": result, "forecast": {k: v for k, v in fc.items() if k != "days"}})


class ParseThrottle(SimpleRateThrottle):
    """Caps free-text parsing per signed-in user, because each call can cost real money."""
    scope = "parse"

    def get_cache_key(self, request, view):
        who = request.user.pk if request.user.is_authenticated else self.get_ident(request)
        return self.cache_format % {"scope": self.scope, "ident": who}


@api_view(["POST"])
@throttle_classes([ParseThrottle])
def parse_view(request):
    text = str(request.data.get("text", ""))[:600]
    if not text.strip():
        return Response({"error": "Say or type how you feel first."}, status=400)
    return Response(parse_checkin(text))


@api_view(["GET"])
def model_view(request):
    return Response(model_info())


@api_view(["POST"])
def feedback_view(request):
    """Save a tester's feedback. Ratings are 1-5; the rest are fixed choices or short text."""
    d = request.data
    errors = {}

    def score(key):
        try:
            v = int(d.get(key))
        except (TypeError, ValueError):
            v = 0
        if not 1 <= v <= 5:
            errors[key] = "Pick a number from 1 to 5."
        return v

    def choice(key, field):
        v = str(d.get(key, ""))
        if v not in dict(Feedback._meta.get_field(field).choices):
            errors[key] = "Pick one of the options."
        return v

    values = {
        "useful": score("useful"), "easy": score("easy"), "plan_helped": score("planHelped"),
        "forecast_matched": choice("forecastMatched", "forecast_matched"),
        "keep_using": choice("keepUsing", "keep_using"),
        "lived_experience": str(d.get("livedExperience") or "skip"),
        "hard_to_use": str(d.get("hardToUse", "")).strip()[:2000],
        "comments": str(d.get("comments", "")).strip()[:2000],
        "may_quote": bool(d.get("mayQuote")),
    }
    if values["lived_experience"] not in dict(Feedback.LIVED):
        values["lived_experience"] = "skip"
    if errors:
        return Response({"error": "Please answer the questions marked with a star.", "fields": errors}, status=400)
    user = request.user
    Feedback.objects.create(
        user=user, **values,
        checkins_at_time=CheckIn.objects.filter(user=user).count(),
        days_since_signup=max(0, (timezone.now() - user.date_joined).days),
    )
    return Response({"ok": True, "feedbackGiven": Feedback.objects.filter(user=user).count()}, status=201)
