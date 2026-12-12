# Spoon Bank

Money that plans around your energy. A daily check-in (tap, type or speak), a 3-day energy forecast from a machine-learning model, and a week planner that balances work, planned rest and a hard-day savings buffer.

## Project layout

```
frontend/            the web app (HTML, CSS, JavaScript)
  index.html
  css/styles.css     the whole look (color variables at the top)
  js/config.js       settings used when the app runs offline
  js/app.js          the app
backend/             Django server + API + machine learning
  spoonbank/         project settings and URLs
  accounts/          sign up, sign in, sign out
  core/              check-ins, settings, API endpoints, sentence reading
  ml/                features, simulated users, training, forecaster, planner
    config.py        numbers that shape the score, forecast and planner
  requirements.txt
  .env.example
```

Django serves the web app at `/` and the API at `/api/`, so everything runs from one server.

## First-time setup (Windows, in VS Code's terminal)

You need Python 3.10–3.13 from python.org.

```powershell
cd backend
python -m venv ..\.venv
..\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
python manage.py migrate
python manage.py train_forecaster
python manage.py runserver
```

Open http://127.0.0.1:8000 and create an account.

If PowerShell refuses to run `Activate.ps1`, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, then try again.

On macOS or Linux, use `python3 -m venv ../.venv`, `source ../.venv/bin/activate` and `cp .env.example .env`.

**Every time after that:** activate the environment (`..\.venv\Scripts\Activate.ps1` from `backend`), then `python manage.py runserver`. You can also press F5 in VS Code and pick “Django: run Spoon Bank”.

Optional extras:

- `python manage.py createsuperuser`, then visit `/admin` to see accounts and check-ins.
- Put an `ANTHROPIC_API_KEY` in `backend/.env` so Claude reads typed or spoken check-ins, including Romanized Nepali. Without it, keyword matching is used. The key stays on the server and is never sent to the browser.

## How the machine learning works

**Forecasting** (`ml/features.py`, `ml/training.py`, `ml/forecaster.py`)

- Each prediction uses about 20 features from a person's own history: the last 7 days, short and long averages, how up-and-down they've been, streaks of strong or low days, days since a low day, their usual shift on the target weekday, and how they usually change after two strong days in a row. Everything is measured relative to the person's own level, so one model works for people with very different baselines.
- Three gradient-boosted models (scikit-learn `HistGradientBoostingRegressor`, quantile loss) predict the 10th, 50th and 90th percentile for 1–7 days ahead. The middle one is the best guess, and the outer two form an 80% range.
- The range is calibrated on a held-out group of people (conformalized quantile regression), so “80%” really means about 80%.
- The range turns into chances of a low, medium or high day, which the planner uses.
- Until you train, the server uses simple pattern rules instead, and the app says so.

**Training data, honestly:** there isn't a public dataset of daily energy check-ins, so `ml/synthetic.py` simulates 400 people with their own baselines, weekly rhythms, crashes after pushing hard, flares and missed check-ins. These are **simulated people, not real patients**. Every real account with 14 or more check-ins is added automatically when you retrain (Maya's sample data is excluded). Once you have enough real users, run `python manage.py train_forecaster --real-only`.

Training reports accuracy on people the model never saw. A recent run:

| | Average error (spoons) |
| --- | --- |
| Spoon Bank model | 1.21 |
| Guess the person's usual level | 1.39 |
| Guess the same as yesterday | 1.72 |

Its 80% range held the real value 80% of the time. Retrain whenever you like: the server picks up the new model automatically.

**Planning** (`ml/planner.py`): the planner scores every possible week (3 choices × 7 days = 2,187 plans) using the forecast's chances and the value table in `ml/config.py`. Working on a day that turns out low is costly, and resting on a low day helps. It keeps the best plan with no more than two work days in a row. Savings are sized from the expected number of hard days. Every day shows its reasons, and you can change any day.

## API

All endpoints except sign-in need a signed-in session. Each user only ever sees their own data. Requests that change data need the `X-CSRFToken` header (the app handles this).

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/auth/me/` | Who is signed in, plus shared config |
| POST | `/api/auth/register/` | Create an account `{username, password, name}` |
| POST | `/api/auth/login/` | Sign in `{username, password}` |
| POST | `/api/auth/logout/` | Sign out |
| GET / PUT | `/api/settings/` | Name, daily earnings, bills goal, buffer, re-planned days |
| GET / DELETE | `/api/checkins/` | All check-ins / delete everything |
| PUT / DELETE | `/api/checkins/<YYYY-MM-DD>/` | Save or remove one day `{energy, pain, focus}` (1–3) |
| POST | `/api/sample/` | Replace data with Maya's sample weeks |
| GET | `/api/forecast/?days=3` | Forecast with ranges and chances |
| GET | `/api/plan/` | 7-day plan with savings |
| POST | `/api/parse/` | Read a sentence into levels `{text}` |
| GET | `/api/model/` | Which model is in use and its accuracy |

With `DJANGO_DEBUG=true` you can open these in the browser to explore them.

## Tests

```powershell
cd backend
python manage.py test
```

## Running the app without the backend

Open `frontend/index.html` with VS Code's Live Server extension. The app notices there's no server and works on its own: data stays in that browser and the forecast uses simple pattern rules.

## Putting it online

GitHub Pages can only host the offline version (set Pages to deploy from the `frontend` folder using a GitHub Action, or copy `frontend` to a `docs` folder). The full app needs a Python host such as Render, Railway or PythonAnywhere. Before deploying, set `DJANGO_DEBUG=false`, a long random `DJANGO_SECRET_KEY`, your domain in `DJANGO_ALLOWED_HOSTS` and `DJANGO_CSRF_TRUSTED_ORIGINS`, run `python manage.py collectstatic`, and use a proper database such as PostgreSQL.
