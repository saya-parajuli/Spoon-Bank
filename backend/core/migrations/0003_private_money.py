"""Money details become private: encrypted in the user's browser.

The old readable columns are kept as legacy_* only until each owner's browser encrypts them.
"""
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0002_feedback")]

    operations = [
        migrations.RenameField("profile", "daily_earn", "legacy_daily_earn"),
        migrations.RenameField("profile", "bills_goal", "legacy_bills_goal"),
        migrations.RenameField("profile", "buffer", "legacy_buffer"),
        migrations.AlterField("profile", "legacy_daily_earn", models.PositiveIntegerField(null=True, blank=True)),
        migrations.AlterField("profile", "legacy_bills_goal", models.PositiveIntegerField(null=True, blank=True)),
        migrations.AlterField("profile", "legacy_buffer", models.PositiveIntegerField(null=True, blank=True)),
        migrations.AddField("profile", "money_box", models.TextField(blank=True, default="")),
        migrations.AddField("profile", "money_salt", models.CharField(max_length=32, blank=True, default="")),
    ]
