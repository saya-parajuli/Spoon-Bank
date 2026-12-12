from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models

from ml import config as C

LEVEL = [MinValueValidator(1), MaxValueValidator(3)]


class Profile(models.Model):
    """Per-person settings: earnings, buffer, and any days they re-planned by hand."""

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="profile")
    name = models.CharField(max_length=40, blank=True)
    daily_earn = models.PositiveIntegerField(default=C.DEFAULT_DAILY_EARN)
    bills_goal = models.PositiveIntegerField(default=C.DEFAULT_BILLS_GOAL)
    buffer = models.PositiveIntegerField(default=0)
    overrides = models.JSONField(default=dict, blank=True)  # {"2026-12-14": "rest", ...}
    is_sample = models.BooleanField(default=False)  # data is Maya's demo weeks
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"Profile of {self.user}"


class CheckIn(models.Model):
    """One daily check-in. Levels are 1 (low), 2 (medium), 3 (high)."""

    SOURCES = [("tap", "Tap"), ("voice", "Voice or typed words")]

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="checkins")
    date = models.DateField()
    energy = models.PositiveSmallIntegerField(validators=LEVEL)
    pain = models.PositiveSmallIntegerField(validators=LEVEL)
    focus = models.PositiveSmallIntegerField(validators=LEVEL)
    source = models.CharField(max_length=8, choices=SOURCES, default="tap")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "date"], name="one_checkin_per_day")]
        ordering = ["date"]

    @property
    def spoons(self):
        return C.spoons_of(self.energy, self.pain, self.focus)

    def __str__(self):
        return f"{self.user} {self.date}: {self.spoons}/10"


def get_profile(user):
    profile, _ = Profile.objects.get_or_create(user=user)
    return profile
