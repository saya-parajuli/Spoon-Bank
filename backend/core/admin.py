from django.contrib import admin

import csv

from django.http import HttpResponse

from .models import CheckIn, Feedback, Profile
from .sample import remove_sample_checkins


@admin.register(CheckIn)
class CheckInAdmin(admin.ModelAdmin):
    list_display = ("user", "date", "energy", "pain", "focus", "spoons", "source")
    list_filter = ("source", "date")
    search_fields = ("user__username",)


@admin.register(Profile)
class ProfileAdmin(admin.ModelAdmin):
    # Money details are deliberately absent: they're encrypted and only the user can read them.
    list_display = ("user", "name", "is_sample")
    fields = ("user", "name", "is_sample")
    readonly_fields = ("user",)
    list_filter = ("is_sample",)
    actions = ["remove_maya_sample"]

    @admin.action(description="Remove Maya’s sample check-ins from selected accounts (keeps real check-ins)")
    def remove_maya_sample(self, request, queryset):
        total = sum(remove_sample_checkins(p.user) for p in queryset.select_related("user"))
        self.message_user(request, f"Removed {total} sample check-ins from {queryset.count()} account(s). "
                                   "Real check-ins were kept.")


@admin.register(Feedback)
class FeedbackAdmin(admin.ModelAdmin):
    list_display = ("created_at", "user", "useful", "easy", "plan_helped", "forecast_matched",
                    "keep_using", "lived_experience", "may_quote", "checkins_at_time")
    list_filter = ("forecast_matched", "keep_using", "lived_experience", "may_quote", "useful")
    search_fields = ("user__username", "comments", "hard_to_use")
    readonly_fields = [f.name for f in Feedback._meta.fields]
    actions = ["export_csv"]

    @admin.action(description="Download selected as a spreadsheet (CSV)")
    def export_csv(self, request, queryset):
        fields = [f for f in Feedback._meta.fields if f.name not in ("id",)]
        response = HttpResponse(content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = 'attachment; filename="spoon-bank-feedback.csv"'
        response.write("\ufeff")  # so Excel shows Nepali and other characters correctly
        writer = csv.writer(response)
        writer.writerow([f.verbose_name for f in fields])
        for fb in queryset:
            writer.writerow([fb.user.username if f.name == "user" else getattr(fb, f.name) for f in fields])
        return response
