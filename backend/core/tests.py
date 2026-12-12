from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from ml import config as C
from ml.planner import best_week


class FlowTests(TestCase):
    def setUp(self):
        self.client.get("/api/auth/csrf/")
        self.token = self.client.cookies["csrftoken"].value
        self.h = {"HTTP_X_CSRFTOKEN": self.token}

    def post(self, url, data=None):
        return self.client.post(url, data or {}, content_type="application/json", **self.h)

    def put(self, url, data):
        return self.client.put(url, data, content_type="application/json", **self.h)

    def test_register_login_and_data_is_private(self):
        r = self.post("/api/auth/register/", {"username": "saya", "password": "spoons-are-great-42", "name": "Saya"})
        self.assertEqual(r.status_code, 201)
        today = timezone.localdate().isoformat()
        r = self.put(f"/api/checkins/{today}/", {"energy": 3, "pain": 1, "focus": 3})
        self.assertEqual(r.json()["spoons"], 10)
        self.post("/api/auth/logout/")
        self.assertEqual(self.client.get("/api/checkins/").status_code, 403)
        self.client.get("/api/auth/csrf/")
        self.h = {"HTTP_X_CSRFTOKEN": self.client.cookies["csrftoken"].value}
        self.post("/api/auth/register/", {"username": "ujwal", "password": "another-good-pass-7"})
        self.assertEqual(self.client.get("/api/checkins/").json()["checkins"], [])

    def test_sample_forecast_and_plan(self):
        self.post("/api/auth/register/", {"username": "maya", "password": "spoons-are-great-42"})
        self.assertEqual(self.post("/api/sample/").status_code, 200)
        fc = self.client.get("/api/forecast/?days=3").json()
        self.assertEqual(len(fc["days"]), 3)
        for d in fc["days"]:
            self.assertAlmostEqual(d["pLow"] + d["pMid"] + d["pHigh"], 1.0, places=2)
        plan = self.client.get("/api/plan/").json()["plan"]
        self.assertEqual(len(plan["days"]), 7)
        self.assertEqual(sum(plan["counts"].values()), 7)

    def test_parse_keywords(self):
        self.post("/api/auth/register/", {"username": "sonika", "password": "spoons-are-great-42"})
        r = self.post("/api/parse/", {"text": "Thakai lagyo, mild pain, brain fog"}).json()
        self.assertEqual((r["energy"], r["pain"], r["focus"]), (1, 1, 1))

    def test_rejects_weak_password_and_future_dates(self):
        self.assertEqual(self.post("/api/auth/register/", {"username": "abc", "password": "123"}).status_code, 400)
        self.post("/api/auth/register/", {"username": "abcd", "password": "spoons-are-great-42"})
        future = (timezone.localdate() + timedelta(days=3)).isoformat()
        self.assertEqual(self.put(f"/api/checkins/{future}/", {"energy": 2, "pain": 2, "focus": 2}).status_code, 400)


class PlannerTests(TestCase):
    def test_pacing_limits_work_streaks(self):
        strong = {"pLow": 0.0, "pMid": 0.1, "pHigh": 0.9}
        week, _ = best_week([strong] * 7)
        run = longest = 0
        for t in week:
            run = run + 1 if t == "work" else 0
            longest = max(longest, run)
        self.assertLessEqual(longest, C.MAX_WORK_DAYS_IN_A_ROW)

    def test_rests_on_likely_low_days(self):
        low = {"pLow": 0.8, "pMid": 0.2, "pHigh": 0.0}
        week, _ = best_week([low])
        self.assertEqual(week, ["rest"])
