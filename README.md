# Spoon Bank

Spoon Bank helps you notice your own patterns, and you stay in control. A daily check-in (tap, type or speak), a three-day view of possible energy patterns with ranges and confidence labels, week suggestions you can change, a hard-day savings buffer, and a daily spending plan.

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
    config.py        numbers that shape the score, pattern guide and planner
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

## How the pattern guide works

**Pattern estimates** (`ml/features.py`, `ml/training.py`, `ml/forecaster.py`)

- The model looks at features from a person's own check-ins, such as recent averages, weekday patterns and changes after several higher-energy days. It uses those patterns to produce a central estimate and a range for the next few days.
- The default model training mix is mostly simulated data. Its ranges and estimates are a guide, not a promise; real-world performance has not been established. The app shows the range, number of check-ins used and an existing confidence label so uncertainty stays visible.
- The week planner uses these rough estimates to offer suggestions for work, light activity or rest. You stay in control and can change any day.
- Until a model is trained on the server, the app uses simple rules based on check-ins.

**Training data:** there isn't a public dataset of daily energy check-ins, so `ml/synthetic.py` simulates histories with different baselines, weekday patterns, high and low periods, and missed check-ins. By default, every real account with 14 or more check-ins is added alongside simulated users when you retrain; Maya's demo, whose energy varies from day to day, is never stored. Evaluations use simulated data only and do not establish real-world performance. Retrain with `python manage.py train_forecaster --real-only` to exclude simulated histories; in that case, the model is trained only on eligible real check-ins.

**Planning** (`ml/planner.py`): the planner compares possible weeks (3 choices × 7 days = 2,187 combinations) using rough pattern estimates and the value table in `ml/config.py`. It offers one option while respecting the pacing rule, but it does not decide what you should do. Savings are sized from possible hard days. Each day shows the reasoning and has a visible Change control.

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
| GET / PUT | `/api/settings/` | Name, email, re-planned days, sleep/medication tracking switches, and `moneyBox`: the encrypted money details |
| POST | `/api/auth/check-password/` | Confirms the signed-in user's password, to unlock money details on a new device |
| GET / DELETE | `/api/checkins/` | All check-ins / delete everything |
| PUT / DELETE | `/api/checkins/<YYYY-MM-DD>/` | Save or remove one day `{energy, pain, focus}` (1–3) |
| GET | `/api/daylogs/` | This account's sleep and medication logs |
| PUT / DELETE | `/api/daylogs/<YYYY-MM-DD>/` | Save or remove a day's `{sleep_hours, sleep_quality, meds}` |
| GET / POST | `/api/demo/` | Maya's demo, built in memory. Needs no account and never saves anything. POST can add a demo check-in, day log, re-planned days and a buffer |
| GET | `/api/forecast/?days=3` | Three-day estimates with ranges and confidence labels |
| GET | `/api/plan/` | 7-day plan with savings |
| POST | `/api/parse/` | Read a sentence into levels `{text}` |
| GET | `/api/model/` | Model method and offline-evaluation metadata (not real-world accuracy) |

With `DJANGO_DEBUG=true` you can open these in the browser to explore them.

## The Money tab

Money is the fourth tab, after Week plan, and holds the hard-day savings buffer (add or take any amount, with undo) and money details (pay per work day, monthly rent and bills, daily spending allowance). Expenses is the fifth tab. The Week plan shows a one-line buffer summary that links to Money. In Maya's demo, Money can be viewed but not changed. All money amounts stay encrypted in the browser.

### Paid leave and overtime

A daily-wage worker loses a day's pay on every rest day, so by default each planned rest day costs one day of earnings from the buffer. If a job gives paid leave, set **Paid leave days per month** under Your money details: the earliest planned rest days each month are then marked "Paid leave covers it" and cost nothing, and spare leave days lower the buffer the week needs. **I'm on paid leave today** records today as leave (and as a rest day) so it is never counted twice. The used count starts again at 0 each month. If **Overtime pay per hour** is set, **Add overtime pay** turns today's overtime hours into rupees, keeps a total for the month, and fills that amount into the buffer's "Amount to add" so the person can choose to save it. These fields are encrypted in the money box with everything else. The logic is in `frontend/js/runway.js` (`applyLeave`) and tested in `frontend/tests/runway.test.js` and `money.test.js`.

## Sleep tracking

The Check-in screen has an optional **Sleep** section. Sleep tracking is on by default; missing details are neutral. Before today's check-in, short sleep can lower today's estimate using general rules. The short-sleep adjustment covers last night; the small sleep-debt adjustment uses only the two nights before last night, so a short night is not counted twice. The adjustments are capped, shown next to the meter, and do not change a check-in the person has already reported. Future-day estimates use neutral sleep values. This is a pattern guide, not medical advice. Medication entry and forecast adjustments are deferred in the app; the DayLog/API fields remain available for later work.

Sleep and medication are health information. For signed-in accounts, the values are stored as ordinary `DayLog` records in the account database (they are not encrypted like money). They are not written to application logs and DayLog is deliberately not available in Django admin. Local-only mode stores them on the current device. Existing medication entries are retained, but the app currently neither collects nor applies medication effects; **Download my data** includes DayLogs, and **Clear all data** and account deletion remove them. Maya's example logs are generated in memory and never saved.

## Read aloud (text-to-speech)

The **🔊 Read aloud** button in the header reads the current screen aloud in the chosen language, using the device's own voices: headings, instructions, numbers and the choices you've made, without button clutter. Press it again (**Stop reading**) to stop; switching tab or language also stops it. **Settings → Read aloud** has the reading speed and an option to read messages (like "Saved today's check-in") aloud automatically.

- **Who it's for:** people with low vision, reading difficulty or tired eyes who don't use a screen reader. People who use NVDA, JAWS, TalkBack or VoiceOver don't need it, because the app works with their screen reader directly, so it's off until pressed and never talks over them.
- **Nepali voices:** many devices don't have one. Then a Hindi voice reads the Devanagari text, and Settings says so. Android phones can add a Nepali voice in their text-to-speech settings.
- Code: `frontend/js/speak.js`. An axe accessibility scan of every screen, in English and Nepali, found no violations.

## Hands-free check-in

For people who can't see the screen or can't tap. On the Check-in screen, **🎙 Start hands-free check-in** opens a short spoken conversation: the app asks about energy, pain and focus (and last night's sleep, if sleep tracking is on), listens for short answers, reads them back, and saves only when the person says **yes** (or हो). It then says the spoon score and today's plan.

- **Answers:** low / medium / high, or कम / मध्यम / धेरै, or "one, two, three" in either language. "Repeat" (फेरि) and "stop" (रोक्नुहोस्) work at any time; unclear answers are asked again.
- **After saving, it stays with you:** it says the score and today's plan (and the amount to set aside, if money details are set), then says "repeat to hear this again, or done to finish". "Repeat" (फेरि) replays it, "done" (सकियो) or Escape closes, and two quiet turns end it gently. Someone who is already checked in can press **🔊 Hear today's plan** on the Check-in screen at any time. Rupee amounts are read by the device voice (a Hindi voice when the device has no Nepali one), because amounts can't be pre-recorded.
- **Keys and buttons work at every step:** 1, 2, 3 (and 4 for sleep), Y / N, R to repeat, S to skip sleep, Escape to stop. Browsers without speech recognition, or a denied microphone, fall back to these automatically.
- **Voices:** Nepali prompts are recordings made with the open-source Piper voice `ne_NP-google-medium`, speaker 6, a little slower than normal (`frontend/audio/ne/`, about 0.7 MB). English uses the device's voice. Listening uses the browser's speech recognition (best in Chrome and Edge; Chrome may send audio to Google to recognise it).
- **Changing a phrase:** edit `frontend/js/voice-phrases.js`, then re-record with `tools/generate_voice_prompts.py` (instructions at the top of that file). A test fails if a Nepali phrase changes without being re-recorded.
- **Credits:** Piper (GPL-3.0) is only used as a recording tool and is not part of the app. The Nepali voice was trained on Google's Nepali speech data (OpenSLR 43, CC BY-SA 4.0), so the recordings are shared under CC BY-SA 4.0.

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

Open `frontend/index.html` with VS Code's Live Server extension. The app notices there's no server and works on its own: data stays in that browser and the pattern guide uses simple rules.

## Privacy: money details only the user can read

Daily earnings, the rent and bills goal, the daily spending allowance, the last 14 days of spending, and the savings buffer are **encrypted in the user's browser** before they're sent:

- The key is made from the user's password (PBKDF2, 310,000 rounds, with a per-user salt) and used with AES-GCM 256. It stays in that browser (IndexedDB, not exportable) and is deleted on sign-out.
- The server stores only the encrypted text (`Profile.money_box`). The admin and the database console can't read the numbers, and the admin shows no money fields at all. The server does receive your password when you sign in, so this protects against database leaks and admin browsing, not against a malicious or compromised server operator.
- The week plan's savings amounts are worked out in the browser (`applyMoney` in `app.js`); the server only decides which days are work, light or rest.
- On a new device or browser, the app asks for the password once to unlock the money details.
- **After a password reset, the old key is gone**, so the user enters their money details again. Check-ins aren't affected.
- Values saved before encryption existed are handed back to their owner once, encrypted in their browser, and then wiped from the database. To wipe any left over from people who haven't signed in since: `python manage.py purge_plaintext_money` (those people re-enter their money details).

Use **Expenses** to record today's purchases and edit yesterday's list (up to 30 entries per day; item details are kept for today and yesterday only), and **Money** in the header to set the daily allowance and add or take a chosen amount from the buffer. On an account, itemised expenses, including their notes, are encrypted with the other money details before they are sent to the server. **Undo** reverses up to ten recent check-in, plan, settings, and money changes until you sign out or reload the app.

Check-ins (energy, pain, focus) are stored normally so the app can reflect the person's patterns, and the admin can see them. Sleep and medication logs are also account data, but are not exposed in admin; they are included in export and deleted with the account.

## Design and first-time guide

- **Reading text** uses Atkinson Hyperlegible, a typeface designed by the Braille Institute for readers with low vision; headings use Bricolage Grotesque. Digits use the device's own font. Change fonts in `frontend/index.html` and colours at the top of `frontend/css/styles.css`.
- **Check-in tiles** show an icon, the level and a few plain words for energy, pain and focus. They're set up in `LEVEL_UI` in `frontend/js/app.js`.
- **On phones**, the five tabs move to a bottom bar within thumb reach.
- **First-time guide:** right after creating an account, a short guided tour spotlights each part of the app with an arrow and a sentence, moves across Check-in, Patterns and Week plan using Maya's demo data, and ends with what the app gives you. The **Guide** button in the header replays it anytime, including for visitors without an account. Steps are in `TOUR` in `app.js`. It works with the keyboard (Tab, Enter, Esc) and respects reduced-motion settings.
- **Gentle suggestions:** an optional setting, off by default, can show small everyday ideas on low-energy days. Suggestions can be dismissed for the local day and are not medical advice.
- The tabs are **Check-in, Patterns, Week plan, Money and Expenses**. In Maya's demo the Expenses tab is hidden.

## Maya's demo

**Settings → Preview Maya's demo** (or **Just looking? Try Maya's demo** on the sign-in screen) shows four weeks of check-ins from Maya, a freelancer whose energy varies from day to day. It's built fresh each time and **never saved**: a person's own check-ins and settings are set aside untouched and come back when they press **Exit demo**. Visitors can try it without an account.

Older versions had a "Load Maya's sample weeks" button that replaced an account's data. To clean up an account it affected: `/admin` → **Profiles**, tick the account, and choose **Remove Maya's sample check-ins from selected accounts** from the Action menu. It removes only Maya's check-ins (they were all saved in one go) and keeps the person's real ones.

## Tester feedback

Signed-in users see a **💬 Feedback** button, and after 3 check-ins a gentle prompt. The form asks five quick questions (1–5 ratings and multiple choice), plus optional comments and permission to quote them anonymously. Each answer also records how many check-ins the person had made, so you can show feedback came from real use.

- **See answers:** `/admin` → **Feedbacks**. Tick rows and choose **Download selected as a spreadsheet (CSV)** to open them in Excel.
- **Summary for your slides:** `python manage.py feedback_report` prints average ratings, the share who said the pattern suggestions fit their days, quotable comments, and what people found hard.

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
