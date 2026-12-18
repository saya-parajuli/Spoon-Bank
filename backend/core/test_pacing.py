import datetime

from django.test import SimpleTestCase

from ml.planner import plan, trailing_strong_run


def _days(n=7):
    return [{"date": f"2026-01-{5 + i:02d}", "pLow": 0.05, "pMid": 0.15, "pHigh": 0.8, "reasons": []}
            for i in range(n)]


class PacingHistoryTests(SimpleTestCase):
    def test_fresh_week_starts_with_work(self):
        self.assertEqual(plan(_days())["days"][0]["type"], "work")

    def test_four_strong_days_before_means_no_work_first(self):
        self.assertNotEqual(plan(_days(), start_run=4)["days"][0]["type"], "work")

    def test_trailing_run_counts_back_and_stops_at_a_gap(self):
        d = datetime.date
        four = {d(2026, 1, 1 + i): 9 for i in range(4)}
        self.assertEqual(trailing_strong_run(four, _days()), 4)
        self.assertEqual(trailing_strong_run({d(2026, 1, 4): 9, d(2026, 1, 3): 3}, _days()), 1)
        self.assertEqual(trailing_strong_run({}, _days()), 0)
