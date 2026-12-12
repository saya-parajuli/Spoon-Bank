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


class Feedback(models.Model):
    """What a tester thought of Spoon Bank. Shown in the admin and in `manage.py feedback_report`."""

    FORECAST = [("yes", "Yes"), ("mostly", "Mostly"), ("no", "No"), ("unsure", "Not sure yet")]
    KEEP = [("yes", "Yes"), ("maybe", "Maybe"), ("no", "No")]
    LIVED = [("yes", "Yes"), ("no", "No"), ("skip", "Prefer not to say")]
    SCORE = [MinValueValidator(1), MaxValueValidator(5)]

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="feedback")
    created_at = models.DateTimeField(auto_now_add=True)
    useful = models.PositiveSmallIntegerField("How useful is Spoon Bank? (1-5)", validators=SCORE)
    easy = models.PositiveSmallIntegerField("How easy is it to use? (1-5)", validators=SCORE)
    plan_helped = models.PositiveSmallIntegerField("Did the plan help pace work and rest? (1-5)", validators=SCORE)
    forecast_matched = models.CharField("Did the forecast match your days?", max_length=8, choices=FORECAST)
    keep_using = models.CharField("Would you keep using it?", max_length=8, choices=KEEP)
    lived_experience = models.CharField("Does your energy change a lot day to day?", max_length=8,
                                        choices=LIVED, default="skip")
    hard_to_use = models.TextField("Anything hard to use or access?", blank=True, max_length=2000)
    comments = models.TextField("Anything else?", blank=True, max_length=2000)
    may_quote = models.BooleanField("OK to quote anonymously", default=False)
    checkins_at_time = models.PositiveIntegerField(default=0)  # how much they'd used it when answering
    days_since_signup = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.user} {self.created_at:%Y-%m-%d}: useful {self.useful}/5"
