from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models

from ml import config as C

LEVEL = [MinValueValidator(1), MaxValueValidator(3)]


class Profile(models.Model):
    """Per-person settings: earnings, buffer, and any days they re-planned by hand."""

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="profile")
    name = models.CharField(max_length=40, blank=True)
    # Money details are private. The user's browser encrypts them with a key made from their
    # password, so only the encrypted text is stored here. The admin and the database console
    # can't read it. The server sees the password at sign-in, so this guards against database leaks, not a malicious operator.
    money_box = models.TextField(blank=True, default="")
    money_salt = models.CharField(max_length=32, blank=True, default="")
    # Readable values from before encryption existed. Each one is handed back to its owner's
    # browser once, encrypted there, and then wiped (see core/views.py).
    legacy_daily_earn = models.PositiveIntegerField(null=True, blank=True)
    legacy_bills_goal = models.PositiveIntegerField(null=True, blank=True)
    legacy_buffer = models.PositiveIntegerField(null=True, blank=True)
    overrides = models.JSONField(default=dict, blank=True)  # {"2026-12-14": "rest", ...}
    show_gentle_suggestions = models.BooleanField(default=False)
    gentle_suggestions_dismissed = models.DateField(null=True, blank=True)
    track_sleep = models.BooleanField(default=True)
    track_meds = models.BooleanField(default=False)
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


class DayLog(models.Model):
    """A person's optional sleep and medication record for one waking day."""

    MEDS = [("all", "All taken"), ("some", "Some"), ("none", "None"), ("na", "Doesn't apply")]

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="daylogs")
    date = models.DateField()
    sleep_hours = models.DecimalField(
        max_digits=4, decimal_places=2, null=True, blank=True,
        validators=[MinValueValidator(0), MaxValueValidator(14)],
    )
    sleep_quality = models.PositiveSmallIntegerField(null=True, blank=True, validators=LEVEL)
    meds = models.CharField(max_length=4, choices=MEDS, null=True, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "date"], name="one_daylog_per_day")]
        ordering = ["date"]


def get_profile(user):
    profile, _ = Profile.objects.get_or_create(user=user)
    if not profile.money_salt:
        import secrets
        profile.money_salt = secrets.token_urlsafe(16)
        profile.save(update_fields=["money_salt"])
    return profile


def wipe_plaintext_money(profile, save=True):
    profile.legacy_daily_earn = profile.legacy_bills_goal = profile.legacy_buffer = None
    if save:
        profile.save(update_fields=["legacy_daily_earn", "legacy_bills_goal", "legacy_buffer"])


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
    forecast_matched = models.CharField("Did the pattern suggestions fit how your days went?", max_length=8, choices=FORECAST)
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
