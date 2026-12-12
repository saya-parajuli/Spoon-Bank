from django.contrib import admin

from .models import CheckIn, Profile


@admin.register(CheckIn)
class CheckInAdmin(admin.ModelAdmin):
    list_display = ("user", "date", "energy", "pain", "focus", "spoons", "source")
    list_filter = ("source", "date")
    search_fields = ("user__username",)


@admin.register(Profile)
class ProfileAdmin(admin.ModelAdmin):
    list_display = ("user", "name", "daily_earn", "bills_goal", "buffer", "is_sample")
