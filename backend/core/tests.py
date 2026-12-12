import re
from datetime import timedelta

from django.core import mail
from django.core.cache import cache
from django.test import TestCase
from django.utils import timezone

from ml import config as C
from ml.planner import best_week

PW = "spoons-are-great-42"


class ApiTestCase(TestCase):
    def setUp(self):
        cache.clear()  # reset the sign-in rate limits between tests
        self.fresh_csrf()

    def fresh_csrf(self):
        self.client.get("/api/auth/csrf/")
        self.h = {"HTTP_X_CSRFTOKEN": self.client.cookies["csrftoken"].value}

    def post(self, url, data=None):
        return self.client.post(url, data or {}, content_type="application/json", **self.h)

    def put(self, url, data):
        return self.client.put(url, data, content_type="application/json", **self.h)

    def register(self, username, email=None, password=PW, **extra):
        body = {"username": username, "password": password, "email": email or f"{username}@example.com", **extra}
        return self.post("/api/auth/register/", body)


class AccountTests(ApiTestCase):
    def test_register_login_and_data_is_private(self):
        self.assertEqual(self.register("saya", name="Saya").status_code, 201)
        today = timezone.localdate().isoformat()
        self.assertEqual(self.put(f"/api/checkins/{today}/", {"energy": 3, "pain": 1, "focus": 3}).json()["spoons"], 10)
        self.post("/api/auth/logout/")
        self.assertEqual(self.client.get("/api/checkins/").status_code, 403)
        self.fresh_csrf()
        self.register("ujwal")
        self.assertEqual(self.client.get("/api/checkins/").json()["checkins"], [])

    def test_email_is_required_and_unique(self):
        self.assertEqual(self.post("/api/auth/register/", {"username": "noemail", "password": PW}).status_code, 400)
        self.assertEqual(self.register("first", email="same@example.com").status_code, 201)
        self.post("/api/auth/logout/")
        self.fresh_csrf()
        self.assertEqual(self.register("second", email="SAME@example.com").status_code, 400)

    def test_sign_in_with_email(self):
        self.register("sonika", email="sonika@example.com")
        self.post("/api/auth/logout/")
        self.fresh_csrf()
        self.assertEqual(self.post("/api/auth/login/", {"username": "Sonika@Example.com", "password": PW}).status_code, 200)

    def test_rejects_weak_password_and_future_dates(self):
        self.assertEqual(self.register("abc", password="123").status_code, 400)
        self.register("abcd")
        future = (timezone.localdate() + timedelta(days=3)).isoformat()
        self.assertEqual(self.put(f"/api/checkins/{future}/", {"energy": 2, "pain": 2, "focus": 2}).status_code, 400)

    def test_add_email_later_in_settings(self):
        self.register("old", email="old@example.com")
        r = self.put("/api/settings/", {"email": "new@example.com"})
        self.assertEqual(r.json()["email"], "new@example.com")
        self.assertEqual(self.put("/api/settings/", {"email": "not-an-email"}).status_code, 400)


class PasswordResetTests(ApiTestCase):
    def reset_link_parts(self):
        return re.search(r"uid=([^&\s]+)&token=([^\s\"<]+)", mail.outbox[-1].body).groups()

    def test_reset_by_email_link(self):
        self.register("sonika", email="s@example.com")
        self.post("/api/auth/logout/")
        self.fresh_csrf()
        r = self.post("/api/auth/password-reset/", {"identifier": "S@example.com"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(mail.outbox[0].to, ["s@example.com"])
        self.assertIn("sonika", mail.outbox[0].body)  # reminds them of their username too
        uid, token = self.reset_link_parts()
        r = self.post("/api/auth/password-reset/confirm/", {"uid": uid, "token": token, "password": "brand-new-spoons-9"})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json()["authenticated"])
        # the link only works once
        r = self.post("/api/auth/password-reset/confirm/", {"uid": uid, "token": token, "password": "another-new-one-77"})
        self.assertEqual(r.status_code, 400)
        self.post("/api/auth/logout/")
        self.fresh_csrf()
        self.assertEqual(self.post("/api/auth/login/", {"username": "sonika", "password": "brand-new-spoons-9"}).status_code, 200)

    def test_reset_by_username(self):
        self.register("ujwal", email="u@example.com")
        self.post("/api/auth/logout/")
        self.fresh_csrf()
        self.post("/api/auth/password-reset/", {"identifier": "UJWAL"})
        self.assertEqual(mail.outbox[-1].to, ["u@example.com"])

    def test_unknown_account_gets_same_answer_and_no_email(self):
        r = self.post("/api/auth/password-reset/", {"identifier": "nobody"})
        self.assertEqual(r.status_code, 200)
        self.assertIn("message", r.json())
        self.assertEqual(len(mail.outbox), 0)

    def test_bad_token_is_rejected(self):
        self.register("maya", email="m@example.com")
        r = self.post("/api/auth/password-reset/confirm/", {"uid": "MQ", "token": "fake-token", "password": "brand-new-spoons-9"})
        self.assertEqual(r.status_code, 400)

    def test_requests_are_rate_limited(self):
        codes = [self.post("/api/auth/password-reset/", {"identifier": "nobody"}).status_code for _ in range(7)]
        self.assertEqual(codes[:5], [200] * 5)
        self.assertEqual(codes[-1], 429)


class ForecastTests(ApiTestCase):
    def test_sample_forecast_and_plan(self):
        self.register("maya")
        self.assertEqual(self.post("/api/sample/").status_code, 200)
        fc = self.client.get("/api/forecast/?days=3").json()
        self.assertEqual(len(fc["days"]), 3)
        for d in fc["days"]:
            self.assertAlmostEqual(d["pLow"] + d["pMid"] + d["pHigh"], 1.0, places=2)
        plan = self.client.get("/api/plan/").json()["plan"]
        self.assertEqual(len(plan["days"]), 7)
        self.assertEqual(sum(plan["counts"].values()), 7)

    def test_parse_keywords(self):
        self.register("sonika")
        r = self.post("/api/parse/", {"text": "Thakai lagyo, mild pain, brain fog"}).json()
        self.assertEqual((r["energy"], r["pain"], r["focus"]), (1, 1, 1))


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


class FeedbackTests(ApiTestCase):
    GOOD = {"useful": 4, "easy": 5, "planHelped": 4, "forecastMatched": "mostly", "keepUsing": "yes",
            "livedExperience": "yes", "comments": "The Wednesday rest day saved my week.", "mayQuote": True}

    def test_saves_feedback_with_usage_snapshot(self):
        from core.models import Feedback
        self.register("tester1")
        today = timezone.localdate().isoformat()
        self.put(f"/api/checkins/{today}/", {"energy": 2, "pain": 1, "focus": 2})
        r = self.post("/api/feedback/", self.GOOD)
        self.assertEqual(r.status_code, 201)
        fb = Feedback.objects.get()
        self.assertEqual((fb.useful, fb.forecast_matched, fb.may_quote, fb.checkins_at_time), (4, "mostly", True, 1))
        self.assertEqual(self.client.get("/api/settings/").json()["feedbackGiven"], 1)

    def test_requires_answers_and_sign_in(self):
        self.assertEqual(self.post("/api/feedback/", self.GOOD).status_code, 403)
        self.register("tester2")
        self.assertEqual(self.post("/api/feedback/", {**self.GOOD, "useful": 9}).status_code, 400)
        self.assertEqual(self.post("/api/feedback/", {**self.GOOD, "keepUsing": "sometimes"}).status_code, 400)

    def test_report_command(self):
        from io import StringIO
        from django.core.management import call_command
        self.register("tester3")
        self.post("/api/feedback/", self.GOOD)
        out = StringIO()
        call_command("feedback_report", stdout=out)
        self.assertIn("Feedback from 1 people", out.getvalue())
        self.assertIn("Wednesday rest day", out.getvalue())


class BrevoBackendTests(TestCase):
    def test_sends_html_and_text_through_brevo_api(self):
        from unittest import mock
        from django.core.mail import EmailMultiAlternatives
        from django.test import override_settings
        with override_settings(EMAIL_BACKEND="accounts.email_backend.BrevoEmailBackend",
                               BREVO_API_KEY="test-key", DEFAULT_FROM_EMAIL="Spoon Bank <team@example.com>"):
            with mock.patch("accounts.email_backend.httpx.post") as post:
                post.return_value = mock.Mock(status_code=201, text="{}")
                msg = EmailMultiAlternatives("Hi", "plain", None, ["a@example.com"])
                msg.attach_alternative("<b>html</b>", "text/html")
                self.assertEqual(msg.send(), 1)
                payload = post.call_args.kwargs["json"]
                self.assertEqual(payload["sender"], {"email": "team@example.com", "name": "Spoon Bank"})
                self.assertEqual(payload["htmlContent"], "<b>html</b>")
                self.assertEqual(post.call_args.kwargs["headers"]["api-key"], "test-key")
