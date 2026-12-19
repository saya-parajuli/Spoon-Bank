import datetime

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase
from rest_framework.test import APIClient

from core.models import CheckIn, DayLog

PW = "Long-enough-pw-9"


class AccountTests(TestCase):
    def setUp(self):
        cache.clear()
        U = get_user_model()
        self.me = U.objects.create_user(username="me1", email="me1@example.com", password=PW)
        self.other = U.objects.create_user(username="other1", email="other1@example.com", password=PW)
        day = datetime.date(2026, 12, 1)
        CheckIn.objects.create(user=self.me, date=day, energy=2, pain=1, focus=2)
        CheckIn.objects.create(user=self.other, date=day, energy=3, pain=3, focus=3)
        DayLog.objects.create(user=self.me, date=day, sleep_hours=5.5, sleep_quality=1, meds="some")
        DayLog.objects.create(user=self.other, date=day, sleep_hours=8, meds="all")
        self.c = APIClient()
        self.c.force_login(self.me)

    def test_export_has_only_my_data(self):
        r = self.c.get("/api/auth/export/")
        self.assertEqual(r.status_code, 200)
        self.assertIn("attachment", r["Content-Disposition"])
        self.assertEqual(r.json()["account"]["username"], "me1")
        self.assertEqual(len(r.json()["checkins"]), 1)
        self.assertEqual(r.json()["daylogs"], [{
            "date": "2026-12-01", "sleep_hours": 5.5, "sleep_quality": 1, "meds": "some",
        }])
        self.assertNotIn("other1", r.content.decode())

    def test_wrong_password_deletes_nothing(self):
        r = self.c.post("/api/auth/delete/", {"password": "nope"}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertTrue(get_user_model().objects.filter(username="me1").exists())

    def test_right_password_deletes_me_and_only_me(self):
        r = self.c.post("/api/auth/delete/", {"password": PW}, format="json")
        self.assertEqual(r.status_code, 200)
        U = get_user_model()
        self.assertFalse(U.objects.filter(username="me1").exists())
        self.assertEqual(CheckIn.objects.filter(user__username="me1").count(), 0)
        self.assertEqual(DayLog.objects.filter(user__username="me1").count(), 0)
        self.assertTrue(U.objects.filter(username="other1").exists())
        self.assertEqual(CheckIn.objects.filter(user=self.other).count(), 1)
        self.assertEqual(DayLog.objects.filter(user=self.other).count(), 1)
