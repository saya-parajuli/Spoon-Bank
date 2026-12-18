"""Content-Security-Policy header, and an admin check of which visitor address rate limits use."""
from rest_framework.decorators import api_view
from rest_framework.response import Response
from rest_framework.throttling import BaseThrottle

# Scripts only from this site; styles from this site and Google Fonts (inline style attributes
# are used for layout); fonts from Google; no framing by other sites.
CSP = "; ".join([
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data:",
    "connect-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
])


class ContentSecurityPolicyMiddleware:
    """Adds the policy to every response, including the app files WhiteNoise serves."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        response.setdefault("Content-Security-Policy", CSP)
        response.setdefault("Permissions-Policy", "camera=(), geolocation=(), microphone=(self)")
        return response


@api_view(["GET"])
def ip_check(request):
    """Admin only. Rate limits must count each real visitor separately. Render sits behind
    Cloudflare, so compare the address the limits use with Cloudflare's CF-Connecting-IP:
    they should match your own internet address."""
    if not request.user.is_staff:
        return Response({"error": "Admins only."}, status=403)
    used = BaseThrottle().get_ident(request)
    cf = request.META.get("HTTP_CF_CONNECTING_IP", "")
    return Response({
        "address_rate_limits_use": used,
        "cloudflare_says_visitor_is": cf or "(no Cloudflare header)",
        "matches": (used == cf) if cf else None,
        "x_forwarded_for": request.META.get("HTTP_X_FORWARDED_FOR", ""),
        "connection_address": request.META.get("REMOTE_ADDR", ""),
    })
