#!/usr/bin/env bash
# Runs on the host (Render) every time you deploy.
set -o errexit
pip install -r requirements.txt
python manage.py collectstatic --no-input
python manage.py migrate --no-input
# Retrain the forecaster: simulated people plus every real user with 14+ check-ins.
python manage.py train_forecaster --users 300
