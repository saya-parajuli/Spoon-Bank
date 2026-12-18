# Spoon Bank

Money that plans around your energy. A daily check-in (tap, type or speak), a 3-day energy forecast from a machine-learning model, a week planner that balances work, planned rest and a hard-day savings buffer, and a daily spending plan.

## Project layout

```
frontend/            the web app (HTML, CSS, JavaScript)
  index.html
  css/styles.css     the whole look (color variables at the top)
  js/config.js       settings used when the app runs offline
  js/app.js          the app
backend/             Django server + API + machine learning
  spoonbank/         project settings and URLs
  accounts/          sign up, sign in, sign out, password reset by email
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

### Password reset emails

New accounts need an email, and the sign-in screen has **Forgot password?** (it accepts a username or an email). It sends a link that works for 1 hour and only once. Accounts made before this can add an email in **Settings**.

Until you set up email, reset emails are **printed in the runserver terminal**: copy the link from there into your browser. To send real emails through Gmail:

1. Turn on 2-Step Verification for the Gmail account at myaccount.google.com/security.
2. Create an App Password at https://myaccount.google.com/apppasswords. Google shows 16 letters.
3. In `backend/.env`, set `EMAIL_HOST=smtp.gmail.com`, `EMAIL_HOST_USER` to the Gmail address, `EMAIL_HOST_PASSWORD` to the 16 letters with no spaces, and `DEFAULT_FROM_EMAIL=Spoon Bank <that address>`.
4. Restart `runserver`.

Use a personal Gmail rather than a college or work account, because those often block App Passwords. Never commit `.env`: it's already in `.gitignore`.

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

**Training data, honestly:** there isn't a public dataset of daily energy check-ins, so `ml/synthetic.py` simulates 400 people with their own baselines, weekly rhythms, crashes after pushing hard, flares and missed check-ins. These are **simulated people, not real patients**. Every real account with 14 or more check-ins is added automatically when you retrain. Maya's demo is never stored, so it can't end up in training data. Once you have enough real users, run `python manage.py train_forecaster --real-only`.

Training reports accuracy on people the model never saw. A recent run:

| | Average error (spoons) |
| --- | --- |
| Spoon Bank model | 1.21 |
| Guess the person's usual level | 1.39 |
| Guess the same as yesterday | 1.72 |

On simulated test people, its 80% range held the true value 80% of the time. This has not been checked on real users. Retrain whenever you like: the server picks up the new model automatically.

**Planning** (`ml/planner.py`): the planner scores every possible week (3 choices × 7 days = 2,187 plans) using the forecast's chances and the value table in `ml/config.py`. Working on a day that turns out low is costly, and resting on a low day helps. It keeps the best plan with no more than two work days in a row. Savings are sized from the expected number of hard days. Every day shows its reasons, and you can change any day.

## API

All endpoints except sign-in need a signed-in session. Each user only ever sees their own data. Requests that change data need the `X-CSRFToken` header (the app handles this).

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/auth/me/` | Who is signed in, plus shared config |
| POST | `/api/auth/register/` | Create an account `{username, email, password, name}` |
| POST | `/api/auth/login/` | Sign in `{username, password}`; `username` can also be the email |
| POST | `/api/auth/logout/` | Sign out |
| POST | `/api/auth/password-reset/` | Email a reset link `{identifier}` (username or email). Same answer whether or not the account exists; 5 per hour |
| POST | `/api/auth/password-reset/confirm/` | Set a new password `{uid, token, password}` and sign in |
| GET / PUT | `/api/settings/` | Name, email, re-planned days, and `moneyBox`: the encrypted money details |
| POST | `/api/auth/check-password/` | Confirms the signed-in user's password, to unlock money details on a new device |
| GET / DELETE | `/api/checkins/` | All check-ins / delete everything |
| PUT / DELETE | `/api/checkins/<YYYY-MM-DD>/` | Save or remove one day `{energy, pain, focus}` (1–3) |
| GET / POST | `/api/demo/` | Maya's demo, built in memory. Needs no account and never saves anything. POST can add a demo check-in, re-planned days and a buffer |
| GET | `/api/forecast/?days=3` | Forecast with ranges and chances |
| GET | `/api/plan/` | 7-day plan with savings |
| POST | `/api/parse/` | Read a sentence into levels `{text}` |
| GET | `/api/model/` | Which model is in use and its accuracy |

With `DJANGO_DEBUG=true` you can open these in the browser to explore them.

## The Money tab

Money is the fourth tab, after Week plan, and holds every money prompt and setting: the question about yesterday's spending (when it's due), today's spending plan, the hard-day savings buffer (add or take any amount, with undo), and the money details (pay per work day, monthly rent and bills, daily spending allowance). The Week plan shows a one-line buffer summary that links here, and Check-in shows a reminder when yesterday's spending hasn't been logged. In Maya's demo, Money can be viewed but not changed. All amounts stay encrypted in the browser.

## Read aloud (text-to-speech)

The **🔊 Read aloud** button in the header reads the current screen aloud in the chosen language, using the device's own voices: headings, instructions, numbers and the choices you've made, without button clutter. Press it again (**Stop reading**) to stop; switching tab or language also stops it. **Settings → Read aloud** has the reading speed and an option to read messages (like "Saved today's check-in") aloud automatically.

- **Who it's for:** people with low vision, reading difficulty or tired eyes who don't use a screen reader. People who use NVDA, JAWS, TalkBack or VoiceOver don't need it, because the app works with their screen reader directly, so it's off until pressed and never talks over them.
- **Nepali voices:** many devices don't have one. Then a Hindi voice reads the Devanagari text, and Settings says so. Android phones can add a Nepali voice in their text-to-speech settings.
- Code: `frontend/js/speak.js`. An axe accessibility scan of every screen, in English and Nepali, found no violations.

## Languages: English and Nepali

The **नेपाली / English** button in the header (also in **Settings → Language**) switches the whole app, including the sign-in screens, the guide, toasts and messages from the server. The choice is remembered on the device. In Nepali, voice check-in listens in Nepali (`ne-NP`; best in Chrome on Android), screen readers are told the page is Nepali, and the Noto Sans Devanagari font is used.

How it works: the app's code writes English, and `frontend/js/i18n.js` swaps each piece of English for its Nepali version as it appears on the page, and back again. Translations are in `frontend/js/i18n-ne.js`: exact sentences in `NE`, and sentences with numbers, days or names in `NE_PATTERNS`.

**Adding new text:** write it in English as usual, then add its Nepali to `i18n-ne.js`. To find anything missing, switch to Nepali, use the app, and run `I18N.missing()` in the browser console. `frontend/tests/i18n.test.js` checks messages that only appear in rare situations. **The Nepali is a first draft: a native speaker should review it.**

## Tests

```powershell
cd backend
python manage.py test
```

The daily spending budget logic also has a standalone Node test:

```sh
node frontend/js/spending.test.js
```

## Running the app without the backend

Open `frontend/index.html` with VS Code's Live Server extension. The app notices there's no server and works on its own: data stays in that browser and the forecast uses simple pattern rules.

## Privacy: money details only the user can read

Daily earnings, the rent and bills goal, the daily spending allowance, the last 14 days of spending, and the savings buffer are **encrypted in the user's browser** before they're sent:

- The key is made from the user's password (PBKDF2, 310,000 rounds, with a per-user salt) and used with AES-GCM 256. It stays in that browser (IndexedDB, not exportable) and is deleted on sign-out.
- The server stores only the encrypted text (`Profile.money_box`). The admin and the database console can't read the numbers, and the admin shows no money fields at all. The server does receive your password when you sign in, so this protects against database leaks and admin browsing, not against a malicious or compromised server operator.
- The week plan's savings amounts are worked out in the browser (`applyMoney` in `app.js`); the server only decides which days are work, light or rest.
- On a new device or browser, the app asks for the password once to unlock the money details.
- **After a password reset, the old key is gone**, so the user enters their money details again. Check-ins aren't affected.
- Values saved before encryption existed are handed back to their owner once, encrypted in their browser, and then wiped from the database. To wipe any left over from people who haven't signed in since: `python manage.py purge_plaintext_money` (those people re-enter their money details).

Use **Expenses** to record today's purchases and edit yesterday's list (up to 30 entries per day; item details are kept for today and yesterday only), and **Money** in the header to set the daily allowance and add or take a chosen amount from the buffer. On an account, itemised expenses, including their notes, are encrypted with the other money details before they are sent to the server. **Undo** reverses up to ten recent check-in, plan, settings, and money changes until you sign out or reload the app.

Check-ins (energy, pain, focus) are stored normally so the forecast can learn from them, and the admin can see them.

## Design and first-time guide

- **Reading text** uses Atkinson Hyperlegible, a typeface designed by the Braille Institute for readers with low vision; headings use Bricolage Grotesque. Digits use the device's own font. Change fonts in `frontend/index.html` and colours at the top of `frontend/css/styles.css`.
- **Check-in tiles** show an icon, the level and a few plain words for energy, pain and focus. They're set up in `LEVEL_UI` in `frontend/js/app.js`.
- **On phones**, the four tabs move to a bottom bar within thumb reach.
- **First-time guide:** right after creating an account, a short guided tour spotlights each part of the app with an arrow and a sentence, moves across Check-in, Forecast and Week plan using Maya's demo data, and ends with what the app gives you. The **Guide** button in the header replays it anytime, including for visitors without an account. Steps are in `TOUR` in `app.js`. It works with the keyboard (Tab, Enter, Esc) and respects reduced-motion settings.

## Maya's demo

**Settings → Preview Maya's demo** (or **Just looking? Try Maya's demo** on the sign-in screen) shows four weeks of check-ins from Maya, a freelancer whose energy crashes after strong days. It's built fresh each time and **never saved**: a person's own check-ins and settings are set aside untouched and come back when they press **Exit demo**. Visitors can try it without an account.

Older versions had a "Load Maya's sample weeks" button that replaced an account's data. To clean up an account it affected: `/admin` → **Profiles**, tick the account, and choose **Remove Maya's sample check-ins from selected accounts** from the Action menu. It removes only Maya's check-ins (they were all saved in one go) and keeps the person's real ones.

## Tester feedback

Signed-in users see a **💬 Feedback** button, and after 3 check-ins a gentle prompt. The form asks five quick questions (1–5 ratings and multiple choice), plus optional comments and permission to quote them anonymously. Each answer also records how many check-ins the person had made, so you can show feedback came from real use.

- **See answers:** `/admin` → **Feedbacks**. Tick rows and choose **Download selected as a spreadsheet (CSV)** to open them in Excel.
- **Summary for your slides:** `python manage.py feedback_report` prints average ratings, the share who said the forecast matched their days, quotable comments, and what people found hard.

On Render, run `feedback_report` from the service's **Shell** tab (paid plans), or use the admin export on the free plan.

## Putting it online for free (Render + Neon + Brevo)

Free services, checked December 2026:

| Part | Service | Why |
| --- | --- | --- |
| App | **Render** free web service | Deploys from GitHub. Sleeps after 15 idle minutes, and the next visit takes about a minute to wake |
| Database | **Neon** free Postgres | No expiry, 1 GB. (Render's own free database is deleted after 30 days) |
| Email | **Brevo** free plan | 300 emails a day via web API. Render's free plan blocks normal email ports, so Gmail SMTP won't work there |

**1. Database (Neon)**
1. Sign up at neon.com and create a project (pick the AWS Singapore region, closest to Nepal).
2. On the dashboard, click **Connect** and copy the connection string (starts with `postgresql://`).

**2. Email (Brevo)**
1. Sign up at brevo.com (free plan).
2. Add and verify a sender: **Senders, domains & dedicated IPs → Senders → Add a sender**, using your project Gmail. Brevo emails a confirmation link.
3. Create an API key: **SMTP & API → API keys → Generate a new API key**. Copy it.

**3. App (Render)**
1. Sign up at render.com with your GitHub account.
2. Click **New → Blueprint**, choose the Spoon-Bank repository. Render reads `render.yaml`.
3. When asked, fill in:
   - `DATABASE_URL`: Neon's connection string
   - `BREVO_API_KEY`: Brevo's key
   - `DEFAULT_FROM_EMAIL`: `Spoon Bank <your verified sender address>`
   - `ANTHROPIC_API_KEY`: optional, leave empty for keyword matching
4. Click **Apply**. The first build takes a few minutes (it installs packages, sets up the database and trains the model). Your app appears at `https://spoon-bank-xxxx.onrender.com`.

**4. Make your admin account online.** The online database starts empty, separate from your laptop. On your computer, temporarily set `DATABASE_URL` in `backend/.env` to Neon's connection string, run `python manage.py createsuperuser`, then remove that line again so your laptop goes back to its own database.

**Every `git push` to `main` redeploys automatically** and retrains the model, including real users with 14+ check-ins.

Notes: free Render services sleep, so open the link a minute before showing it. Never put keys in `render.yaml` or commit `.env`; Render stores them as secret environment variables.
