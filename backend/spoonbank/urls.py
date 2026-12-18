"""URL routes. The web app itself is served from frontend/ by WhiteNoise at /."""
from django.contrib import admin
from django.urls import include, path

from spoonbank.security import ip_check

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/auth/ip-check/", ip_check),
    path("api/auth/", include("accounts.urls")),
    path("api/", include("core.urls")),
]
