from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase
from rest_framework.test import APIClient

PW = "Long-enough-pw-9"


class SecurityTests(TestCase):
    def setUp(self):
        cache.clear()

    def test_security_policy_on_app_and_api(self):
        c = APIClient()
        for url in ("/", "/api/auth/me/"):
            csp = c.get(url)["Content-Security-Policy"]
            self.assertIn("script-src 'self'", csp)
            self.assertIn("frame-ancestors 'none'", csp)

    def test_ip_check_is_admin_only(self):
        U = get_user_model()
        c = APIClient()
        c.force_login(U.objects.create_user("plain", "p@example.com", PW))
        self.assertEqual(c.get("/api/auth/ip-check/").status_code, 403)
        c.force_login(U.objects.create_superuser("boss", "b@example.com", PW))
        r = c.get("/api/auth/ip-check/", HTTP_CF_CONNECTING_IP="203.0.113.9")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["cloudflare_says_visitor_is"], "203.0.113.9")

    def test_admin_account_cannot_be_deleted_from_the_app(self):
        U = get_user_model()
        boss = U.objects.create_superuser("boss2", "b2@example.com", PW)
        c = APIClient()
        c.force_login(boss)
        self.assertEqual(c.post("/api/auth/delete/", {"password": PW}, format="json").status_code, 400)
        self.assertTrue(U.objects.filter(username="boss2").exists())
