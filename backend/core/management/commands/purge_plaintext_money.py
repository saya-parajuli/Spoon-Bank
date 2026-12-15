"""python manage.py purge_plaintext_money

Wipes the readable money values left from before encryption, for every account.
Normally each one is wiped automatically the next time its owner opens the app;
run this to remove the rest (those people will need to re-enter their money details).
"""
from django.core.management.base import BaseCommand

from core.models import Profile


class Command(BaseCommand):
    help = "Remove readable (unencrypted) money values left from before encryption."

    def handle(self, *args, **opts):
        n = Profile.objects.exclude(legacy_daily_earn=None, legacy_bills_goal=None, legacy_buffer=None).update(
            legacy_daily_earn=None, legacy_bills_goal=None, legacy_buffer=None)
        self.stdout.write(self.style.SUCCESS(f"Wiped readable money values from {n} account(s)."))
