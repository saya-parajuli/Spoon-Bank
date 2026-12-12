from django.urls import path

from . import views

urlpatterns = [
    path("settings/", views.settings_view),
    path("checkins/", views.checkins),
    path("checkins/<str:day>/", views.checkin_detail),
    path("sample/", views.load_sample),
    path("forecast/", views.forecast_view),
    path("plan/", views.plan_view),
    path("parse/", views.parse_view),
    path("model/", views.model_view),
    path("feedback/", views.feedback_view),
]
