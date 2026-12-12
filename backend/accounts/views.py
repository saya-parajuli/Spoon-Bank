"""Simple username + password accounts using Django sessions (a secure cookie)."""
import re

from django.contrib.auth import authenticate, get_user_model, login, logout
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework.authentication import SessionAuthentication
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from core.models import get_profile
from ml.config import client_config

User = get_user_model()
USERNAME_RE = re.compile(r"^[A-Za-z0-9_.-]{3,30}$")


def _check_csrf(request):
    # DRF only checks CSRF for signed-in users; check it for sign-in and sign-up too.
    SessionAuthentication().enforce_csrf(request)


def _me(request):
    user = request.user
    data = {"authenticated": user.is_authenticated, "config": client_config()}
    if user.is_authenticated:
        data["user"] = {"username": user.username, "name": get_profile(user).name}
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
def register(request):
    _check_csrf(request)
    username = str(request.data.get("username", "")).strip()
    password = str(request.data.get("password", ""))
    name = str(request.data.get("name", "")).strip()[:40]
    if not USERNAME_RE.match(username):
        return Response({"error": "Usernames are 3–30 letters, numbers, dots, dashes or underscores."}, status=400)
    if User.objects.filter(username__iexact=username).exists():
        return Response({"error": "That username is taken. Try another, or sign in."}, status=400)
    candidate = User(username=username, first_name=name)
    try:
        validate_password(password, user=candidate)
    except ValidationError as e:
        return Response({"error": " ".join(e.messages)}, status=400)
    user = User.objects.create_user(username=username, password=password, first_name=name)
    profile = get_profile(user)
    profile.name = name
    profile.save()
    login(request, user)
    return Response(_me(request), status=201)


@api_view(["POST"])
@permission_classes([AllowAny])
def login_view(request):
    _check_csrf(request)
    username = str(request.data.get("username", "")).strip()
    password = str(request.data.get("password", ""))
    match = User.objects.filter(username__iexact=username).first()
    user = authenticate(request, username=match.username if match else username, password=password)
    if not user:
        return Response({"error": "That username and password don’t match."}, status=400)
    login(request, user)
    return Response(_me(request))


@api_view(["POST"])
@permission_classes([AllowAny])
def logout_view(request):
    _check_csrf(request)
    logout(request)
    return Response({"authenticated": False, "config": client_config()})
