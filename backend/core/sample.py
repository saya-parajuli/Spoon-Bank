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
