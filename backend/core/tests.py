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
    def test_forecast_and_plan_for_own_data(self):
        from core.models import CheckIn
        from core.sample import maya_checkins
        self.register("maya")
        from django.contrib.auth.models import User
        u = User.objects.get(username="maya")
        CheckIn.objects.bulk_create([CheckIn(user=u, **c) for c in maya_checkins(timezone.localdate())])
        fc = self.client.get("/api/forecast/?days=3").json()
        self.assertEqual(len(fc["days"]), 3)
        for d in fc["days"]:
            self.assertAlmostEqual(d["pLow"] + d["pMid"] + d["pHigh"], 1.0, places=2)
        plan = self.client.get("/api/plan/").json()["plan"]
        self.assertEqual(len(plan["days"]), 7)
        self.assertEqual(sum(plan["counts"].values()), 7)

    def test_forecast_and_plan_can_disable_medication_effects_without_deleting_logs(self):
        from unittest.mock import patch
        from django.contrib.auth.models import User
        from core.models import DayLog, get_profile

        self.register("medsdeferred")
        user = User.objects.get(username="medsdeferred")
        profile = get_profile(user)
        profile.track_meds = True
        profile.save()
        today = timezone.localdate()
        DayLog.objects.create(user=user, date=today, meds="none")
        with patch("core.views.forecast", return_value={"days":[]}) as forecast_mock:
            response = self.client.get("/api/forecast/?days=1&trackMeds=false")
            self.assertEqual(response.status_code, 200)
            self.assertFalse(forecast_mock.call_args.args[-1])

            with patch("core.views.plan", return_value={"days":[]}), \
                 patch("core.views.trailing_strong_run", return_value=0):
                response = self.client.get("/api/plan/?trackMeds=false")
                self.assertEqual(response.status_code, 200)
                self.assertFalse(forecast_mock.call_args.args[-1])
        self.assertTrue(DayLog.objects.filter(user=user, date=today, meds="none").exists())

    def test_forecast_disables_medication_by_default_for_tracked_profile(self):
        from django.contrib.auth.models import User
        from core.models import DayLog, get_profile
        from unittest.mock import patch

        self.register("medsdefaultoff")
        user = User.objects.get(username="medsdefaultoff")
        profile = get_profile(user)
        profile.track_meds = True
        profile.save()

        today = timezone.localdate()
        yesterday = today - timedelta(days=1)
        checkin_day = yesterday - timedelta(days=1)
        self.put(
            f"/api/checkins/{checkin_day.isoformat()}/",
            {"energy": 3, "pain": 1, "focus": 3},
        )
        DayLog.objects.create(user=user, date=yesterday, meds="none")
        DayLog.objects.create(user=user, date=today, meds="all")

        with patch("ml.forecaster.load_bundle", return_value=None):
            response = self.client.get("/api/forecast/")

        self.assertEqual(response.status_code, 200)
        factors = response.json()["days"][0]["factors"]
        self.assertEqual(factors["medsToday"], 0)
        self.assertEqual(factors["medsYesterday"], 0)
        self.assertTrue(DayLog.objects.filter(user=user, date=yesterday, meds="none").exists())

    def test_demo_can_disable_medication_effects_without_removing_demo_data(self):
        from unittest.mock import patch

        with patch("core.views.forecast", return_value={"days":[]}) as forecast_mock, \
             patch("core.views.plan", return_value={"days":[]}), \
             patch("core.views.trailing_strong_run", return_value=0):
            response = self.post("/api/demo/", {"trackMeds":False})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["settings"]["trackMeds"], False)
        self.assertTrue(all(call.kwargs["track_meds"] is False for call in forecast_mock.call_args_list))
        self.assertTrue(any(log.get("meds") == "none" for log in response.json()["daylogs"]))

    def test_demo_disables_medication_by_default(self):
        from unittest.mock import patch

        with patch("core.views.forecast", return_value={"days":[]}) as forecast_mock, \
             patch("core.views.plan", return_value={"days":[]}), \
             patch("core.views.trailing_strong_run", return_value=0):
            response = self.post("/api/demo/")

        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["settings"]["trackMeds"])
        self.assertTrue(all(call.kwargs["track_meds"] is False for call in forecast_mock.call_args_list))

    def test_parse_keywords(self):
        self.register("sonika")
        r = self.post("/api/parse/", {"text": "Thakai lagyo, mild pain, brain fog"}).json()
        self.assertEqual((r["energy"], r["pain"], r["focus"]), (1, 1, 1))


class DayLogApiTests(ApiTestCase):
    def test_daylogs_are_private_and_can_be_partially_updated(self):
        from core.models import DayLog

        self.register("daylog")
        today = timezone.localdate()
        yesterday = today - timedelta(days=1)
        url = f"/api/daylogs/{today.isoformat()}/"
        first = self.put(url, {"sleep_hours": 5.25, "sleep_quality": 1})
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.json()["sleep_hours"], 5.25)
        self.assertIsNone(first.json()["meds"])
        second = self.put(url, {"meds": "some"})
        self.assertEqual(second.status_code, 200)
        self.assertEqual(second.json()["sleep_hours"], 5.25)
        self.assertEqual(second.json()["meds"], "some")
        self.put(f"/api/daylogs/{yesterday.isoformat()}/", {"sleep_hours": 7.5})
        self.assertEqual(len(self.client.get("/api/daylogs/").json()["daylogs"]), 2)
        self.assertEqual(DayLog.objects.filter(user__username="daylog").count(), 2)
        self.post("/api/auth/logout/")
        self.assertEqual(self.client.get("/api/daylogs/").status_code, 403)

    def test_one_account_cannot_read_or_delete_another_accounts_daylog(self):
        from core.models import DayLog

        self.register("dayowner")
        today = timezone.localdate()
        url = f"/api/daylogs/{today.isoformat()}/"
        self.put(url, {"sleep_hours": 5})
        self.post("/api/auth/logout/")
        self.fresh_csrf()
        self.register("dayother")
        self.assertEqual(self.client.get("/api/daylogs/").json()["daylogs"], [])
        self.assertEqual(self.client.delete(url, **self.h).status_code, 204)
        self.assertEqual(DayLog.objects.filter(user__username="dayowner").count(), 1)

    def test_daylog_validation_and_future_dates(self):
        self.register("dayvalid")
        today = timezone.localdate()
        url = f"/api/daylogs/{today.isoformat()}/"
        for data in (
            {"sleep_hours": 14.01}, {"sleep_hours": "not a number"},
            {"sleep_hours": True}, {"sleep_hours": "NaN"},
            {"sleep_quality": 0}, {"sleep_quality": 2.5},
            {"sleep_quality": True}, {"meds": "private medication name"},
        ):
            response = self.put(url, data)
            self.assertEqual(response.status_code, 400, data)
            for value in ("not a number", "private medication name"):
                self.assertNotIn(value, response.content.decode())
        future = (today + timedelta(days=1)).isoformat()
        self.assertEqual(self.put(f"/api/daylogs/{future}/", {"sleep_hours": 5}).status_code, 400)
        self.assertEqual(self.put("/api/daylogs/not-a-date/", {"sleep_hours": 5}).status_code, 400)

    def test_empty_daylog_update_removes_row_and_delete_is_idempotent(self):
        from core.models import DayLog

        self.register("dayclear")
        today = timezone.localdate()
        url = f"/api/daylogs/{today.isoformat()}/"
        self.put(url, {"sleep_hours": 5, "meds": "all"})
        cleared = self.put(url, {"sleep_hours": None, "meds": None})
        self.assertEqual(cleared.status_code, 200)
        self.assertEqual(DayLog.objects.filter(user__username="dayclear").count(), 0)
        self.assertEqual(self.client.delete(url, **self.h).status_code, 204)

    def test_tracking_settings_defaults_and_save(self):
        from core.models import Profile

        self.register("tracksettings")
        settings = self.client.get("/api/settings/").json()
        self.assertIs(settings["trackSleep"], True)
        self.assertIs(settings["trackMeds"], False)
        saved = self.put("/api/settings/", {"trackSleep": False, "trackMeds": True})
        self.assertEqual(saved.status_code, 200)
        profile = Profile.objects.get(user__username="tracksettings")
        self.assertFalse(profile.track_sleep)
        self.assertTrue(profile.track_meds)
        self.assertEqual(self.put("/api/settings/", {"trackMeds": "yes"}).status_code, 400)

    def test_daylogs_are_not_registered_in_admin(self):
        from django.contrib import admin
        from core.models import DayLog

        self.assertNotIn(DayLog, admin.site._registry)

    def test_delete_all_removes_daylogs_and_resets_tracking(self):
        from core.models import DayLog, get_profile
        from django.contrib.auth.models import User

        self.register("deleteall")
        user = User.objects.get(username="deleteall")
        DayLog.objects.create(user=user, date=timezone.localdate(), sleep_hours=5, meds="none")
        profile = get_profile(user)
        profile.track_sleep, profile.track_meds = False, True
        profile.save()
        response = self.client.delete("/api/checkins/", **self.h)
        self.assertEqual(response.status_code, 200)
        self.assertFalse(DayLog.objects.filter(user=user).exists())
        profile.refresh_from_db()
        self.assertEqual((profile.track_sleep, profile.track_meds), (True, False))

    def test_demo_includes_daylogs_without_saving_them(self):
        from core.models import DayLog

        response = self.client.get("/api/demo/")
        self.assertEqual(response.status_code, 200)
        daylogs = response.json()["daylogs"]
        self.assertTrue(daylogs)
        self.assertIn("sleep_hours", daylogs[0])
        self.assertEqual(DayLog.objects.count(), 0)


class SleepMedicationForecastTests(TestCase):
    def test_sleep_only_reasons_do_not_mention_deferred_medication(self):
        from ml.forecaster import _sleep_meds_reasons

        today = timezone.localdate()
        reasons = _sleep_meds_reasons(
            {today: {"sleep_hours": 4.5, "meds": "none"}},
            today,
            {"sleepDebt": 0, "total": -1},
            track_sleep=True,
            track_meds=False,
        )
        self.assertEqual(reasons[-1], "These sleep effects are general rules, not yet your own pattern.")
        self.assertFalse(any("medication" in reason.lower() for reason in reasons))

    def test_last_night_is_excluded_from_the_two_night_sleep_debt_adjustment(self):
        from ml.forecaster import sleep_meds_factors

        today = timezone.localdate()
        logs = {
            today: {"sleep_hours": 4.5},
            today - timedelta(days=1): {"sleep_hours": 7.5},
            today - timedelta(days=2): {"sleep_hours": 7.5},
        }
        factors = sleep_meds_factors(logs, today, track_sleep=True, track_meds=False)
        self.assertEqual(factors["sleep"], -1.05)
        self.assertEqual(factors["sleepDebt"], 0)

        logs[today - timedelta(days=1)]["sleep_hours"] = 6.5
        factors = sleep_meds_factors(logs, today, track_sleep=True, track_meds=False)
        self.assertEqual(factors["sleepDebt"], -0.15)

    def test_missing_data_is_neutral_and_total_adjustment_is_capped(self):
        from ml.forecaster import sleep_meds_factors

        today = timezone.localdate()
        self.assertEqual(sleep_meds_factors({}, today)["total"], 0)
        logs = {
            today: {"sleep_hours": 0, "meds": "none"},
            today - timedelta(days=1): {"sleep_hours": 0, "meds": "none"},
            today - timedelta(days=2): {"sleep_hours": 0},
        }
        factors = sleep_meds_factors(logs, today, track_sleep=True, track_meds=True)
        self.assertTrue(factors["capped"])
        self.assertEqual(factors["total"], -C.MAX_SLEEP_MEDS_ADJUSTMENT)

    def test_model_forecast_adjusts_today_once_and_future_days_stay_neutral(self):
        from unittest.mock import patch
        import ml.forecaster as forecaster

        class FixedModel:
            def predict(self, row):
                return [0.0]

        today = timezone.localdate()
        history = {today - timedelta(days=offset): 5 for offset in range(1, 15)}
        bundle = {
            "features": forecaster.FEATURES,
            "models": {quantile: FixedModel() for quantile in C.QUANTILES},
            "adj": [0.0] * (C.HORIZON + 1),
            "metrics": {"method": "test", "sources": {}},
        }
        rested = {today: {"sleep_hours": 8, "meds": "all"}}
        short = {
            today: {"sleep_hours": 4, "meds": "none"},
            today - timedelta(days=1): {"sleep_hours": 8, "meds": "all"},
        }
        with patch.object(forecaster, "load_bundle", return_value=bundle), \
             patch.object(forecaster, "model_info", return_value={"method": "ml", "label": "test", "metrics": None}):
            good = forecaster.forecast(history, today, 2, rested, True, True)["days"]
            low = forecaster.forecast(history, today, 2, short, True, True)["days"]
            self.assertLess(low[0]["spoons"], good[0]["spoons"])
            self.assertGreater(low[0]["pLow"], good[0]["pLow"])
            self.assertEqual(low[1]["spoons"], good[1]["spoons"])
            self.assertIn("factors", low[0])
            self.assertTrue(any("slept about 4 hours" in reason for reason in low[0]["reasons"]))
            self.assertEqual(
                low[0]["reasons"][-1],
                "These sleep and medication effects are general rules, not yet your own pattern.",
            )
            self.assertEqual(
                sum("not yet your own pattern" in reason for reason in low[0]["reasons"]),
                1,
            )
            checked = forecaster.forecast(
                {**history, today: 4}, today, 1, short, True, True
            )["days"][0]
            self.assertTrue(checked["actual"])
            self.assertEqual(checked["spoons"], 4)
            self.assertNotIn("factors", checked)

    def test_model_with_daylog_features_does_not_apply_general_rule_twice(self):
        from unittest.mock import patch
        import ml.forecaster as forecaster

        class FixedModel:
            def predict(self, row):
                return [0.0]

        today = timezone.localdate()
        history = {today - timedelta(days=offset): 5 for offset in range(1, 15)}
        bundle = {
            "features": ("sleep_last_night_relative",),
            "models": {quantile: FixedModel() for quantile in C.QUANTILES},
            "adj": [0.0] * (C.HORIZON + 1),
            "metrics": {"method": "test", "sources": {}},
        }
        logs = {today: {"sleep_hours": 3, "meds": "none"}}
        with patch.object(forecaster, "load_bundle", return_value=bundle), \
             patch.object(forecaster, "model_info", return_value={"method": "ml", "label": "test", "metrics": None}):
            result = forecaster.forecast(history, today, 1, logs, True, True)["days"][0]
        self.assertNotIn("factors", result)
        self.assertNotIn("unadjusted", result)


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


class GentleSuggestionSettingsTests(ApiTestCase):
    def test_opt_in_and_daily_dismissal_are_non_money_settings(self):
        from core.models import Profile

        self.register("gentle")
        initial = self.client.get("/api/settings/").json()
        self.assertIs(initial["showGentleSuggestions"], False)
        self.assertIsNone(initial["gentleSuggestionsDismissed"])

        saved = self.put("/api/settings/", {
            "showGentleSuggestions": True,
            "gentleSuggestionsDismissed": "2026-03-08",
        })
        self.assertEqual(saved.status_code, 200)
        self.assertIs(saved.json()["showGentleSuggestions"], True)
        self.assertEqual(saved.json()["gentleSuggestionsDismissed"], "2026-03-08")
        profile = Profile.objects.get(user__username="gentle")
        self.assertTrue(profile.show_gentle_suggestions)
        self.assertEqual(profile.gentle_suggestions_dismissed.isoformat(), "2026-03-08")
        self.assertEqual(profile.money_box, "")

        invalid = self.put("/api/settings/", {"showGentleSuggestions": "true"})
        self.assertEqual(invalid.status_code, 400)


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


class DemoTests(ApiTestCase):
    def test_demo_works_without_an_account_and_saves_nothing(self):
        from core.models import CheckIn
        r = self.client.get("/api/demo/")
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertGreater(len(data["checkins"]), 20)
        self.assertEqual(len(data["plan"]["days"]), 7)
        self.assertEqual(CheckIn.objects.count(), 0)

    def test_demo_never_changes_a_signed_in_users_data(self):
        from core.models import CheckIn
        self.register("tester")
        today = timezone.localdate().isoformat()
        self.put(f"/api/checkins/{today}/", {"energy": 3, "pain": 1, "focus": 3})
        r = self.post("/api/demo/", {"checkin": {"energy": 1, "pain": 3, "focus": 1}, "buffer": 500})
        self.assertEqual(r.status_code, 200)
        demo_today = [c for c in r.json()["checkins"] if c["date"] == today][0]
        self.assertEqual(demo_today["energy"], 1)          # the demo shows the demo check-in…
        mine = self.client.get("/api/checkins/").json()["checkins"]
        self.assertEqual([(c["date"], c["energy"]) for c in mine], [(today, 3)])  # …the account is untouched
        self.assertEqual(CheckIn.objects.count(), 1)
        self.assertEqual(self.client.get("/api/settings/").json()["name"], "")

    def test_old_replace_endpoint_is_gone(self):
        self.register("tester2")
        self.assertEqual(self.post("/api/sample/").status_code, 404)


class SampleCleanupTests(ApiTestCase):
    def test_removes_sample_batch_and_keeps_real_checkins(self):
        from datetime import timedelta as td
        from django.contrib.auth.models import User
        from core.models import CheckIn, get_profile
        from core.sample import maya_checkins, remove_sample_checkins
        self.register("affected", name="Asha")
        u = User.objects.get(username="affected")
        today = timezone.localdate()
        # what the old button did: a month of Maya saved in one go…
        CheckIn.objects.bulk_create([CheckIn(user=u, **c) for c in maya_checkins(today)])
        p = get_profile(u)
        p.name, p.legacy_buffer, p.is_sample = "Maya", 1500, True
        p.save()
        # …then the person's real check-in today, made later
        real = CheckIn.objects.create(user=u, date=today, energy=2, pain=2, focus=2)
        CheckIn.objects.filter(pk=real.pk).update(created_at=timezone.now() + td(minutes=5))
        removed = remove_sample_checkins(u)
        self.assertGreater(removed, 20)
        self.assertEqual(list(CheckIn.objects.filter(user=u).values_list("date", flat=True)), [today])
        p.refresh_from_db()
        self.assertEqual((p.name, p.legacy_buffer, p.is_sample), ("Asha", None, False))


class PrivateMoneyTests(ApiTestCase):
    BOX = "v1.aXYxMjM0NTY3ODkw.c2NyYW1ibGVkLXRleHQ="  # what the browser sends: unreadable to the server

    def test_server_stores_only_the_encrypted_box(self):
        from core.models import Profile
        self.register("priya")
        me = self.client.get("/api/auth/me/").json()
        self.assertTrue(me["user"]["moneySalt"])
        r = self.put("/api/settings/", {"moneyBox": self.BOX, "dailyEarn": 999999})
        self.assertEqual(r.status_code, 200)
        data = r.json()
        for k in ("dailyEarn", "billsGoal", "buffer", "legacyMoney"):
            self.assertNotIn(k, data)  # readable money is never sent back
        self.assertEqual(data["moneyBox"], self.BOX)
        p = Profile.objects.get(user__username="priya")
        self.assertEqual((p.legacy_daily_earn, p.legacy_bills_goal, p.legacy_buffer), (None, None, None))

    def test_rejects_unencrypted_box(self):
        self.register("raju")
        self.assertEqual(self.put("/api/settings/", {"moneyBox": '{"dailyEarn": 2000}'}).status_code, 400)

    def test_plain_spending_log_is_not_stored_or_returned(self):
        from core.models import Profile
        self.register("spending")
        r = self.put("/api/settings/", {"spent": {"2026-01-01": 500}})
        self.assertEqual(r.status_code, 200)
        self.assertNotIn("spent", r.json())
        self.assertEqual(Profile.objects.get(user__username="spending").money_box, "")

    def test_plain_expense_fields_are_not_stored_or_returned(self):
        from core.models import Profile
        self.register("plainexpenses")
        for key in ("spent", "expenses", "items"):
            r = self.put("/api/settings/", {key: {"2026-01-01": [{"amount": 400, "note": "Private note"}]}})
            self.assertEqual(r.status_code, 200)
            self.assertNotIn(key, r.json())
            self.assertNotIn("Private note", r.content.decode())
        self.assertEqual(Profile.objects.get(user__username="plainexpenses").money_box, "")

    def test_worst_case_encrypted_expense_box_fits_and_is_accepted(self):
        import base64
        import json
        from core.views import MAX_MONEY_BOX_CHARS
        from datetime import timedelta

        self.register("manyexpenses")
        today = timezone.localdate()
        expenses = [{"id": "x" * 36, "amount": 100_000_000, "note": "n" * 40} for _ in range(30)]
        payload = {
            "dailyEarn": 100_000_000, "dailyEarnLow": 99_000_000,
            "medication": 100_000_000, "therapy": 100_000_000, "transport": 100_000_000,
            "billsGoal": 100_000_000, "buffer": 100_000_000,
            "dailyBudget": 100_000_000,
            "spent": {(today - timedelta(days=i)).isoformat(): 100_000_000 for i in range(30)},
            "items": {
                (today - timedelta(days=1)).isoformat(): expenses,
                today.isoformat(): expenses,
            },
        }
        plaintext = json.dumps(payload, separators=(",", ":")).encode()
        box = "v1." + base64.b64encode(b"\0" * 12).decode() + "." + base64.b64encode(b"\0" * (len(plaintext) + 16)).decode()
        self.assertLessEqual(len(box), MAX_MONEY_BOX_CHARS)
        r = self.put("/api/settings/", {"moneyBox": box})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["moneyBox"], box)

    def test_old_readable_values_go_back_to_their_owner_once_then_are_wiped(self):
        from django.contrib.auth.models import User
        from core.models import get_profile
        self.register("old")
        p = get_profile(User.objects.get(username="old"))
        p.legacy_daily_earn, p.legacy_bills_goal, p.legacy_buffer = 3000, 15000, 2500
        p.save()
        self.assertEqual(self.client.get("/api/settings/").json()["legacyMoney"],
                         {"dailyEarn": 3000, "billsGoal": 15000, "buffer": 2500})
        self.put("/api/settings/", {"moneyBox": self.BOX})
        p.refresh_from_db()
        self.assertIsNone(p.legacy_daily_earn)
        self.assertNotIn("legacyMoney", self.client.get("/api/settings/").json())

    def test_admin_never_shows_money(self):
        from django.contrib.auth.models import User
        from core.models import get_profile
        self.register("hidden")
        u = User.objects.get(username="hidden")
        p = get_profile(u)
        p.money_box, p.legacy_daily_earn = self.BOX, 4321
        p.save()
        User.objects.create_superuser("boss", "boss@example.com", "boss-pass-12345")
        self.client.logout()
        self.client.login(username="boss", password="boss-pass-12345")
        for url in ("/admin/core/profile/", f"/admin/core/profile/{p.pk}/change/"):
            html = self.client.get(url).content.decode()
            self.assertNotIn(self.BOX, html)
            self.assertNotIn("4321", html)
            self.assertNotIn("money", html.lower())

    def test_password_reset_clears_the_unreadable_box(self):
        import re as _re
        from core.models import Profile
        self.register("forgetful", email="f@example.com")
        self.put("/api/settings/", {"moneyBox": self.BOX})
        self.post("/api/auth/logout/")
        self.fresh_csrf()
        self.post("/api/auth/password-reset/", {"identifier": "forgetful"})
        uid, token = _re.search(r"uid=([^&\s]+)&token=([^\s\"<]+)", mail.outbox[-1].body).groups()
        self.post("/api/auth/password-reset/confirm/", {"uid": uid, "token": token, "password": "brand-new-spoons-9"})
        self.assertEqual(Profile.objects.get(user__username="forgetful").money_box, "")

    def test_check_password(self):
        self.register("checker")
        self.assertEqual(self.post("/api/auth/check-password/", {"password": PW}).status_code, 200)
        self.assertEqual(self.post("/api/auth/check-password/", {"password": "wrong-one"}).status_code, 400)

    def test_plan_contains_no_money(self):
        from django.contrib.auth.models import User
        from core.models import CheckIn
        from core.sample import maya_checkins
        self.register("planner")
        u = User.objects.get(username="planner")
        CheckIn.objects.bulk_create([CheckIn(user=u, **c) for c in maya_checkins(timezone.localdate())])
        plan = self.client.get("/api/plan/").json()["plan"]
        self.assertNotIn("needed", plan)
        self.assertNotIn("save", plan["days"][0])
