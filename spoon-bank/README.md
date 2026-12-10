# Spoon Bank

Money that plans around your energy. A daily check-in (tap, type or speak), a 3-day energy forecast learned from your own check-ins, and a week planner that balances work, planned rest and a hard-day savings buffer.

No build step and no installs: plain HTML, CSS and JavaScript.

## Run it in VS Code

1. Unzip the folder and open it in VS Code (File → Open Folder).
2. Install the **Live Server** extension (VS Code will suggest it).
3. Right-click `index.html` → **Open with Live Server**. It opens at `http://127.0.0.1:5500`.

Use Live Server (or any local server) rather than double-clicking the file, because browsers only allow the microphone on `localhost` or `https`.

Alternative without the extension, in VS Code's terminal: `npx serve .` (needs Node.js), or `python -m http.server 5500`.

## Files

| File | What to change there |
| --- | --- |
| `index.html` | Page structure: header, tabs, settings dialog, fonts |
| `css/styles.css` | The whole look. Colors are variables at the top (light mode), with dark-mode versions just below |
| `js/config.js` | How the system behaves: spoon formula, thresholds, forecast tuning, pacing, savings rules, voice language |
| `js/app.js` | The app itself, in labelled sections: forecasting (`model`, `predict`), planning (`plan`), screens (`renderCheckin`, `renderForecast`, `renderWeek`), words-to-levels (`localParse`) |

## Running locally vs inside Claude

| Feature | Inside Claude (published artifact) | Locally (VS Code) |
| --- | --- | --- |
| Check-ins, forecast, planner | Yes | Yes |
| Where data is saved | Your Claude account (private) and this browser | This browser only (localStorage) |
| Voice check-in | Claude dictation | Browser speech recognition (Chrome or Edge) |
| Reading typed or spoken sentences | Claude, including Romanized Nepali | Keyword matching (`localParse` in app.js) |

To add AI reading of check-ins locally, call an AI API from a small backend server you write. Never put an API key in browser code, because anyone can read it.

## Demo tip

Open **Settings → Load Maya's sample weeks** before presenting, so the forecast has four weeks of history to learn from. **Clear all data** resets everything.
