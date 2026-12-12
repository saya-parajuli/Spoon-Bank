"""Send Django emails through Brevo's web API (HTTPS) instead of SMTP.

Free hosting plans such as Render's block the usual email ports, but normal web requests work.
Set BREVO_API_KEY, and set DEFAULT_FROM_EMAIL to a sender you verified in Brevo.
"""
from email.utils import parseaddr

import httpx
from django.conf import settings
from django.core.mail.backends.base import BaseEmailBackend

API_URL = "https://api.brevo.com/v3/smtp/email"


class BrevoEmailBackend(BaseEmailBackend):
    def send_messages(self, email_messages):
        sent = 0
        for message in email_messages:
            try:
                self._send(message)
                sent += 1
            except Exception:
                if not self.fail_silently:
                    raise
        return sent

    def _send(self, message):
        name, address = parseaddr(message.from_email or settings.DEFAULT_FROM_EMAIL)
        payload = {
            "sender": {"email": address, **({"name": name} if name else {})},
            "to": [{"email": parseaddr(r)[1]} for r in message.to],
            "subject": message.subject,
            "textContent": message.body,
        }
        for content, mimetype in getattr(message, "alternatives", []):
            if mimetype == "text/html":
                payload["htmlContent"] = content
        response = httpx.post(
            API_URL, json=payload, timeout=20,
            headers={"api-key": settings.BREVO_API_KEY, "accept": "application/json"},
        )
        if response.status_code >= 300:
            raise RuntimeError(f"Brevo refused the email ({response.status_code}): {response.text[:300]}")
