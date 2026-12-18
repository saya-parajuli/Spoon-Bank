from unittest.mock import patch

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.request import Request
from rest_framework.test import APIClient, APIRequestFactory
from rest_framework.throttling import BaseThrottle


class ThrottleTests(TestCase):
    def setUp(self):
        cache.clear()

    @patch("core.views.parse_checkin", return_value={})
    def test_parse_is_capped_per_user(self, _mock):
        user = get_user_model().objects.create_user(username="t1", email="t1@example.com", password="Long-enough-pw-9")
        c = APIClient()
        c.force_login(user)
        codes = [c.post("/api/parse/", {"text": "tired"}, format="json").status_code for _ in range(65)]
        self.assertEqual(codes[0], 200)
        self.assertIn(429, codes)

    @override_settings(REST_FRAMEWORK={**settings.REST_FRAMEWORK, "NUM_PROXIES": 1})
    def test_fake_forwarded_entries_are_ignored(self):
        for fake in ("6.6.6.6", "7.7.7.7"):
            req = Request(APIRequestFactory().get("/", HTTP_X_FORWARDED_FOR=fake + ", 9.9.9.9", REMOTE_ADDR="10.0.0.1"))
            self.assertEqual(BaseThrottle().get_ident(req), "9.9.9.9")
