"""python manage.py feedback_report  — a summary of tester feedback, ready for your slides."""
from collections import Counter

from django.core.management.base import BaseCommand
from django.db.models import Avg

from core.models import Feedback


class Command(BaseCommand):
    help = "Summarise tester feedback (latest answer per person)."

    def handle(self, *args, **opts):
        latest = {}
        for fb in Feedback.objects.select_related("user").order_by("created_at"):
            latest[fb.user_id] = fb  # keep each person's most recent answer
        rows = list(latest.values())
        if not rows:
            self.stdout.write("No feedback yet.")
            return
        qs = Feedback.objects.filter(pk__in=[r.pk for r in rows])
        avg = qs.aggregate(useful=Avg("useful"), easy=Avg("easy"), plan=Avg("plan_helped"))
        n = len(rows)

        def share(field):
            c = Counter(getattr(r, field) for r in rows)
            labels = dict(Feedback._meta.get_field(field).choices)
            return ", ".join(f"{labels[k]} {v}/{n}" for k, v in c.most_common())

        lived = sum(1 for r in rows if r.lived_experience == "yes")
        self.stdout.write(self.style.SUCCESS(f"Feedback from {n} people "
                                             f"({lived} said their energy changes a lot day to day)\n"))
        self.stdout.write(f"  Useful:        {avg['useful']:.1f} / 5")
        self.stdout.write(f"  Easy to use:   {avg['easy']:.1f} / 5")
        self.stdout.write(f"  Plan helped:   {avg['plan']:.1f} / 5")
        self.stdout.write(f"  Pattern suggestions fit their days: {share('forecast_matched')}")
        self.stdout.write(f"  Would keep using it:         {share('keep_using')}")
        self.stdout.write(f"  Average check-ins before answering: {sum(r.checkins_at_time for r in rows) / n:.1f}")
        quotes = [r for r in rows if r.may_quote and r.comments]
        if quotes:
            self.stdout.write("\nQuotes you may use (anonymous):")
            for r in quotes:
                self.stdout.write(f"  “{r.comments}”")
        issues = [r.hard_to_use for r in rows if r.hard_to_use]
        if issues:
            self.stdout.write("\nWhat people found hard (fix these first):")
            for t in issues:
                self.stdout.write(f"  - {t}")
