"""Maya's sample weeks: strong Mondays and Tuesdays, then a Wednesday crash."""
import itertools
import random
from datetime import timedelta

from ml.config import spoons_of

TARGET = {0: 8, 1: 8, 2: 3, 3: 5, 4: 6, 5: 7, 6: 5}  # Python weekday: 0 = Monday


def maya_checkins(today, days=28, seed=7):
    rng = random.Random(seed)
    combos = [(e, p, f, spoons_of(e, p, f)) for e, p, f in itertools.product((1, 2, 3), repeat=3)]
    out = []
    for i in range(days, 0, -1):
        d = today - timedelta(days=i)
        if rng.random() < 0.08:
            continue  # a few missed days, like real life
        target = max(1, min(10, TARGET[d.weekday()] + (rng.choice([-1, 1]) if rng.random() < 0.3 else 0)))
        best_gap = min(abs(c[3] - target) for c in combos)
        e, p, f, _ = rng.choice([c for c in combos if abs(c[3] - target) == best_gap])
        out.append({"date": d, "energy": e, "pain": p, "focus": f, "source": "voice" if rng.random() < 0.4 else "tap"})
    return out


def maya_daylogs(today, days=28):
    """Maya's illustrative sleep and medication records; never persisted."""
    out = {}
    for i in range(days, -1, -1):
        d = today - timedelta(days=i)
        if i == 0 or d.weekday() == 2:
            out[d] = {"date": d.isoformat(), "sleep_hours": 4.5, "sleep_quality": 1, "meds": "none"}
        else:
            out[d] = {"date": d.isoformat(), "sleep_hours": 7.5, "sleep_quality": 2, "meds": "all"}
    return out


def remove_sample_checkins(user):
    """Remove Maya's sample check-ins from an account and undo the sample settings.

    The old "Load Maya's sample weeks" button saved about 26 check-ins in one go, so they share
    (almost) the same creation time. A real person checks in once a day, so any group of 10 or
    more check-ins created within the same few seconds is the sample. Real check-ins are kept.
    Returns how many check-ins were removed.
    """
    from collections import defaultdict

    from ml import config as C

    from .models import CheckIn, get_profile

    batches = defaultdict(list)
    for c in CheckIn.objects.filter(user=user).only("id", "created_at"):
        batches[int(c.created_at.timestamp() // 5)].append(c.id)
    sample_ids = [i for ids in batches.values() if len(ids) >= 10 for i in ids]
    removed = CheckIn.objects.filter(id__in=sample_ids).delete()[0] if sample_ids else 0

    profile = get_profile(user)
    if profile.is_sample or removed:
        if profile.name == "Maya":
            profile.name = user.first_name or ""
        # the money values were Maya's too, so remove them
        profile.legacy_daily_earn = profile.legacy_bills_goal = profile.legacy_buffer = None
        profile.overrides, profile.is_sample = {}, False
        profile.save()
    return removed
