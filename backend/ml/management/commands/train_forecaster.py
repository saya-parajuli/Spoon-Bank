"""python manage.py train_forecaster [--users 400] [--real-only] [--seed 0]"""
from collections import defaultdict
from datetime import timedelta

import numpy as np
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from core.models import CheckIn, Profile
from ml.features import Series
from ml.synthetic import simulate_population
from ml.training import train


def real_series(min_checkins=14):
    """Real users' check-ins (demo/sample accounts excluded)."""
    sample_users = set(Profile.objects.filter(is_sample=True).values_list("user_id", flat=True))
    by_user = defaultdict(dict)
    for c in CheckIn.objects.exclude(user_id__in=sample_users).only("user_id", "date", "energy", "pain", "focus"):
        by_user[c.user_id][c.date] = c.spoons
    out = []
    for hist in by_user.values():
        if len(hist) < min_checkins:
            continue
        start, end = min(hist), max(hist)
        s = np.full((end - start).days + 1, np.nan)
        for d, v in hist.items():
            s[(d - start).days] = v
        out.append(Series(start, s))
    return out


class Command(BaseCommand):
    help = "Train the energy forecasting model on simulated users plus real check-ins."

    def add_arguments(self, parser):
        parser.add_argument("--users", type=int, default=400, help="number of simulated users")
        parser.add_argument("--real-only", action="store_true", help="train on real check-ins only")
        parser.add_argument("--seed", type=int, default=0)

    def handle(self, *args, **opts):
        real = real_series()
        series, sources = list(real), {"real_people": len(real), "simulated_people": 0}
        if not opts["real_only"]:
            sim = simulate_population(n_users=opts["users"], seed=42 + opts["seed"])
            series += sim
            sources["simulated_people"] = len(sim)
        if not series:
            raise CommandError("No data to train on. Real users need at least 14 check-ins each.")
        self.stdout.write(f"Training on {sources['real_people']} real and {sources['simulated_people']} simulated people.")
        try:
            m = train(series, settings.ML_ARTIFACT_DIR, sources, seed=opts["seed"], log=self.stdout.write)
        except ValueError as e:
            raise CommandError(str(e))
        o = m["overall"]
        self.stdout.write(self.style.SUCCESS("\nModel saved to ml/artifacts/forecaster.joblib"))
        self.stdout.write(
            f"On people it never saw:\n"
            f"  average error      {o['model_mae']:.2f} spoons\n"
            f"  'usual level' rule {o['usual_level_mae']:.2f} spoons\n"
            f"  'same as yesterday' {o['yesterday_mae']:.2f} spoons\n"
            f"  80% range held the real value {o['range_coverage']:.0%} of the time "
            f"(average width {o['range_width']:.1f} spoons)"
        )
        self.stdout.write("By days ahead:")
        for h, v in m["by_horizon"].items():
            self.stdout.write(f"  {h} day(s): error {v['model_mae']:.2f}, range held {v['range_coverage']:.0%}")
