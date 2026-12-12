"""Emails Spoon Bank sends."""
from django.conf import settings
from django.contrib.auth.tokens import default_token_generator
from django.core.mail import send_mail
from django.utils.encoding import force_bytes
from django.utils.html import escape
from django.utils.http import urlsafe_base64_encode


def reset_link(request, user):
    uid = urlsafe_base64_encode(force_bytes(user.pk))
    token = default_token_generator.make_token(user)
    base = settings.SITE_URL or request.build_absolute_uri("/").rstrip("/")
    return f"{base}/?uid={uid}&token={token}"


def send_password_reset(request, user):
    link = reset_link(request, user)
    name = getattr(getattr(user, "profile", None), "name", "") or user.username
    minutes = settings.PASSWORD_RESET_TIMEOUT // 60
    text = (
        f"Hi {name},\n\n"
        f"Someone asked to reset the password for your Spoon Bank account (username: {user.username}).\n\n"
        f"Choose a new password here:\n{link}\n\n"
        f"The link works for {minutes} minutes and only once.\n"
        "If you didn’t ask for this, you can ignore this email. Your password won’t change.\n\n"
        "Spoon Bank – money that plans around your energy"
    )
    html = f"""<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#24124F">
  <h2 style="margin:0 0 12px">Reset your Spoon Bank password</h2>
  <p>Hi {escape(name)},</p>
  <p>Someone asked to reset the password for your Spoon Bank account (username: <b>{escape(user.username)}</b>).</p>
  <p style="margin:24px 0"><a href="{escape(link)}" style="background:#5B30C9;color:#fff;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:bold">Choose a new password</a></p>
  <p style="font-size:14px;color:#5A4A8C">The link works for {minutes} minutes and only once. If you didn’t ask for this, you can ignore this email. Your password won’t change.</p>
  <p style="font-size:12px;color:#7D70A8;word-break:break-all">If the button doesn’t work, copy this link: {escape(link)}</p>
</div>"""
    send_mail("Reset your Spoon Bank password", text, settings.DEFAULT_FROM_EMAIL, [user.email], html_message=html)
