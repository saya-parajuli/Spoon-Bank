"""Accounts: sign up, sign in (username or email), sign out, and password reset by email."""
import logging
import re

from django.contrib.auth import authenticate, get_user_model, login, logout
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.tokens import default_token_generator
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.utils.encoding import force_str
from django.utils.http import urlsafe_base64_decode
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework.authentication import SessionAuthentication
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle

from core.models import CheckIn, DayLog, get_profile
from ml.config import client_config

from .emails import send_password_reset

log = logging.getLogger(__name__)
User = get_user_model()
USERNAME_RE = re.compile(r"^[A-Za-z0-9_.-]{3,30}$")
RESET_SENT = ("If that account has an email, we’ve sent it a link to choose a new password. "
              "Check your inbox and spam folder. The link works for 1 hour.")


class IPThrottle(SimpleRateThrottle):
    """Limits attempts per network address, signed in or not."""

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


class AuthThrottle(IPThrottle):
    scope = "auth"


class ResetThrottle(IPThrottle):
    scope = "password_reset"


def _check_csrf(request):
    # DRF only checks CSRF for signed-in users; check it for these endpoints too.
    SessionAuthentication().enforce_csrf(request)


def clean_email(raw, exclude_user=None):
    """Returns (email, error)."""
    email = str(raw or "").strip().lower()
    if not email:
        return "", "Please enter your email. It’s how you can reset a forgotten password."
    try:
        validate_email(email)
    except ValidationError:
        return "", "That doesn’t look like an email address."
    taken = User.objects.filter(email__iexact=email)
    if exclude_user is not None:
        taken = taken.exclude(pk=exclude_user.pk)
    if taken.exists():
        return "", "That email is already used by another account. Try signing in, or reset its password."
    return email, None


def _me(request):
    user = request.user
    data = {"authenticated": user.is_authenticated, "config": client_config()}
    if user.is_authenticated:
        p = get_profile(user)
        data["user"] = {"username": user.username, "name": p.name, "email": user.email, "moneySalt": p.money_salt}
    return data


@api_view(["GET"])
@permission_classes([AllowAny])
@ensure_csrf_cookie
def csrf(request):
    return Response({"ok": True})


@api_view(["GET"])
@permission_classes([AllowAny])
@ensure_csrf_cookie
def me(request):
    return Response(_me(request))


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([AuthThrottle])
def register(request):
    _check_csrf(request)
    username = str(request.data.get("username", "")).strip()
    password = str(request.data.get("password", ""))
    name = str(request.data.get("name", "")).strip()[:40]
    if not USERNAME_RE.match(username):
        return Response({"error": "Usernames are 3–30 letters, numbers, dots, dashes or underscores."}, status=400)
    if User.objects.filter(username__iexact=username).exists():
        return Response({"error": "That username is taken. Try another, or sign in."}, status=400)
    email, err = clean_email(request.data.get("email"))
    if err:
        return Response({"error": err}, status=400)
    candidate = User(username=username, first_name=name, email=email)
    try:
        validate_password(password, user=candidate)
    except ValidationError as e:
        return Response({"error": " ".join(e.messages)}, status=400)
    user = User.objects.create_user(username=username, password=password, first_name=name, email=email)
    profile = get_profile(user)
    profile.name = name
    profile.save()
    login(request, user)
    return Response(_me(request), status=201)


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([AuthThrottle])
def login_view(request):
    _check_csrf(request)
    ident = str(request.data.get("username", "")).strip()
    password = str(request.data.get("password", ""))
    if "@" in ident:
        match = User.objects.filter(email__iexact=ident).first()
    else:
        match = User.objects.filter(username__iexact=ident).first()
    user = authenticate(request, username=match.username if match else ident, password=password)
    if not user:
        return Response({"error": "That username or email and password don’t match."}, status=400)
    login(request, user)
    return Response(_me(request))


@api_view(["POST"])
@permission_classes([AllowAny])
def logout_view(request):
    _check_csrf(request)
    logout(request)
    return Response({"authenticated": False, "config": client_config()})


@api_view(["POST"])
@throttle_classes([AuthThrottle])
def check_password(request):
    """Confirms the signed-in person's password, so the browser can unlock their money details."""
    if not request.user.check_password(str(request.data.get("password", ""))):
        return Response({"error": "That password isn’t right."}, status=400)
    return Response({"ok": True})


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([ResetThrottle])
def password_reset_request(request):
    """Takes a username or email. Always gives the same answer, so nobody can use it to find out who has an account."""
    _check_csrf(request)
    ident = str(request.data.get("identifier") or request.data.get("email") or "").strip()
    if not ident:
        return Response({"error": "Please enter your username or email."}, status=400)
    if "@" in ident:
        user = User.objects.filter(email__iexact=ident, is_active=True).first()
    else:
        user = User.objects.filter(username__iexact=ident, is_active=True).first()
    if user and user.email and user.has_usable_password():
        try:
            send_password_reset(request, user)
        except Exception as e:  # mail server problem: log it, and tell the person to try later
            log.error("Password reset email failed: %s", e)
            return Response({"error": "We couldn’t send the email right now. Please try again in a few minutes."}, status=503)
    return Response({"message": RESET_SENT})


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([AuthThrottle])
def password_reset_confirm(request):
    _check_csrf(request)
    try:
        uid = force_str(urlsafe_base64_decode(str(request.data.get("uid", ""))))
        user = User.objects.get(pk=uid)
    except (TypeError, ValueError, OverflowError, User.DoesNotExist):
        user = None
    token = str(request.data.get("token", ""))
    if not user or not default_token_generator.check_token(user, token):
        return Response({"error": "This reset link has expired or was already used. Ask for a new one."}, status=400)
    password = str(request.data.get("password", ""))
    try:
        validate_password(password, user=user)
    except ValidationError as e:
        return Response({"error": " ".join(e.messages)}, status=400)
    user.set_password(password)
    user.save()  # this also makes the link stop working
    # Money details were encrypted with the old password, so they can't be opened any more.
    p = get_profile(user)
    p.money_box = ""
    p.save(update_fields=["money_box"])
    login(request, user)
    return Response(_me(request))


@api_view(["POST"])
@throttle_classes([AuthThrottle])
def delete_account(request):
    """Delete the signed-in account and everything attached to it. Needs the password again."""
    if not request.user.check_password(str(request.data.get("password", ""))):
        return Response({"error": "That password isn't right, so nothing was deleted."}, status=400)
    user = request.user
    if user.is_superuser:  # don't let the app remove the account that runs the admin site
        return Response({"error": "Admin accounts can't be deleted from the app. Use the admin site."}, status=400)
    logout(request)
    user.delete()  # check-ins, settings and feedback go with it (on_delete=CASCADE)
    return Response({"ok": True})


@api_view(["GET"])
def export_data(request):
    """Everything we hold about the signed-in person, as a JSON download."""
    user = request.user
    p = get_profile(user)
    data = {
        "account": {"username": user.get_username(), "email": user.email, "joined": user.date_joined.isoformat()},
        "profile": {"name": p.name, "overrides": p.overrides, "track_sleep": p.track_sleep,
                    "track_meds": p.track_meds, "encrypted_money": p.money_box},
        "checkins": [{"date": c.date.isoformat(), "energy": c.energy, "pain": c.pain, "focus": c.focus,
                      "source": c.source} for c in CheckIn.objects.filter(user=user)],
        "daylogs": [{"date": log.date.isoformat(),
                     "sleep_hours": float(log.sleep_hours) if log.sleep_hours is not None else None,
                     "sleep_quality": log.sleep_quality, "meds": log.meds}
                    for log in DayLog.objects.filter(user=user)],
        "note": "Your money details are encrypted with your password, so they appear here as scrambled text only you can open.",
    }
    resp = Response(data)
    resp["Content-Disposition"] = 'attachment; filename="spoon-bank-data.json"'
    return resp
