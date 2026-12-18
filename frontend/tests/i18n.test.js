// Every message the app or server can show must have Nepali. Run: node --test frontend/tests
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

// the translator expects a browser; give it just enough of one
global.window = global;
global.localStorage = { getItem: () => 'ne', setItem: () => {} };
global.document = { readyState: 'complete', documentElement: { lang: '' }, createTreeWalker: () => ({ nextNode: () => null }),
  dispatchEvent: () => {}, addEventListener: () => {} };
global.MutationObserver = class { observe(){} };
global.NodeFilter = { SHOW_ELEMENT: 1, SHOW_TEXT: 4 };
global.CustomEvent = class { constructor(t, o){ this.type = t; this.detail = o && o.detail; } };
require(path.join(__dirname, '..', 'js', 'i18n-ne.js'));
require(path.join(__dirname, '..', 'js', 'i18n.js'));

// English words that may stay as they are inside Nepali text
const KEEP = /Spoon Bank|NVDA|TalkBack|VoiceOver|Google|Claude|Anthropic|gradient-boosted quantile regression|python manage\.py train_forecaster|Asha|Maya/g;
const stillEnglish = s => /[A-Za-z]{2,}/.test(s.replace(KEEP, ''));

const MESSAGES = [
  // sentences that only appear in particular situations
  'Voice isn’t available here. Type instead, or tap the buttons.', 'Voice needs your permission. Press the button again to allow it.',
  'Voice didn’t start. Try again in a moment, or type instead.', '■ Stop listening', 'Type or say how you feel first.',
  'Request was throttled. Expected available in 3599 seconds.', 'Something went wrong (500).',
  'This password is too short. It must contain at least 8 characters. This password is too common.',
  'This password is too common. This password is entirely numeric.', 'The password is too similar to the username.',
  'That username is taken. Try another, or sign in.', 'This reset link has expired or was already used. Ask for a new one.',
  'We couldn’t send the email right now. Please try again in a few minutes.', 'Admin accounts can\'t be deleted from the app. Use the admin site.',
  'Your buffer is NPR 1,200 short for this rest day. You can keep the rest, or switch to light work to earn some of it.',
  'Added NPR 500 to your buffer', 'Took NPR 2,000 from your buffer', 'There is no money in the buffer to take.',
  'Undid buffer balance', 'Undid yesterday’s spending', 'Could not undo: Your settings could not be restored.', 'Undo last change: week plan',
  'How much did you spend on Thursday?', 'today (+ NPR 200 from recent days)', 'today (− NPR 1,050 from recent days)', 'today (on track)',
  'Short NPR 3,400 for this week’s expected hard days. The plan below closes it.', 'This week can’t fully cover the gap. Keep commitments light.',
  'Buffer short NPR 600', 'Save NPR 400', 'Planned rest', '18% chance of a low day, so rest is planned and doesn’t cost a client.',
  'You changed this from “Light work”.', 'Change to work, Sunday', 'Switch to light work, Monday', 'Third strong day in a row: we pace it to avoid a crash.',
  'After two strong days in a row, you’ve usually dropped about 4 spoons.', 'Two strong days in a row often lead to a dip, so we expect a little lower.',
  'Wednesdays usually run lower for you.', 'Only 3 check-ins so far. The forecast sharpens as you add more.', 'Based on 1 check-in.',
  'This is harder to predict, so we plan a buffer.', 'Uncertain, so we plan a buffer', 'Likely low', 'Low · 2/10 spoons',
  'A low-spoon day. Rest is the plan, and your buffer is here for exactly this.',
  'Filled in energy (understood by Claude). Tap to set pain and focus.', 'Filled in energy, pain, focus. Check it, then save.',
  'No machine-learning model has been trained on the server yet, so this uses pattern rules. Run “python manage.py train_forecaster” to switch to the model.',
  'It was trained on 3 real and 300 simulated people. On simulated people it had never seen, it was off by 1.2 spoons on average, versus 1.3 for simply guessing their usual level, and its 80% range held the true value 80% of the time.',
  'Your money details were saved with an older password, so they can’t be opened. Please enter them again in Money.',
  'Your account was deleted.', 'You haven’t logged yesterday’s spending yet.', 'Open Money', 'Your money details',
  'Expenses', 'Log spending as it happens. Entries are saved privately on this device or inside your encrypted account data.',
  'Add an expense today', 'Add an expense to yesterday', 'Amount (NPR)', 'Note (optional)', 'Add expense', 'Expense', 'Delete',
  'Spent so far', 'Today’s budget', 'Remaining', 'Yesterday', 'Yesterday’s expenses', 'No itemised expenses logged yet.',
  'Set a budget in Money', 'You didn’t log anything yesterday.', 'Spent nothing, or add an amount?', 'Spent (NPR)',
  'Enter an amount, or tap Skip.', 'This day already has 30 expenses, or the amount is invalid.', 'Expense added', 'Expense deleted',
  'Over by NPR 250', 'Enter an amount from NPR 0 to NPR 100,000,000.', 'Delete expense, NPR 250',
  'Afternoon NPR 220 · Evening NPR 180', ' · NPR 250 spent',
  'Your account was deleted.', 'Read aloud', 'Stop reading', 'Read this screen aloud', 'Reading speed', 'Read messages aloud automatically',
  'Using a Hindi voice, because this device has no Nepali voice.', 'Reading aloud isn’t available in this browser.',
  'This device has no Nepali voice, so reading may sound wrong. You can add one in your device’s text-to-speech settings.', 'Voice: Google हिन्दी',
  'The 🔊 button reads the current screen aloud. If you use a screen reader such as NVDA, TalkBack or VoiceOver, you don’t need it: the app works with your screen reader directly.', 'You haven’t logged yesterday’s spending yet.', 'Open Money', 'Your money details',
  'Hard-day savings buffer: NPR 1,500 · covers 1 hard day', 'Money – Spoon Bank', 'Money (demo) – Spoon Bank',
  'Expenses – Spoon Bank', 'Expenses (demo) – Spoon Bank',
  'In Maya’s demo you can look around Money, but amounts can’t be changed.', 'Check-in, Forecast, Week plan and Money are always here.', 'Thank you! Your feedback was sent.', 'All data cleared', 'Exit the demo first. The demo doesn’t change your data.',
];

test('every situational message has a Nepali version', () => {
  const missing = MESSAGES.filter(m => stillEnglish(I18N.t(m)));
  assert.deepStrictEqual(missing, []);
});

test('numbers, days and amounts carry over correctly', () => {
  assert.strictEqual(I18N.t('Best guess 6 spoons, likely between 4 and 8.'), 'अनुमान 6 चम्चा, सम्भवतः 4 देखि 8 बीच।');
  assert.strictEqual(I18N.t('Afternoon NPR 220 · Evening NPR 180'), 'दिउँसो रु. 220 · बेलुका रु. 180');
  assert.strictEqual(I18N.t('Mondays usually run higher for you.'), 'सोमबार प्रायः तपाईंको ऊर्जा बढी हुन्छ।');
  assert.strictEqual(I18N.t('How are you today, Asha?'), 'Asha, आज कस्तो छ?');
  assert.strictEqual(I18N.t('How are you today, Maya?'), 'माया, आज कस्तो छ?');
  assert.strictEqual(I18N.t('Over by NPR 250'), 'रु. 250 बढी खर्च');
  assert.strictEqual(I18N.t(' · NPR 250 spent'), ' · रु. 250 खर्च');
  assert.strictEqual(I18N.t('Delete expense, NPR 250'), 'रु. 250 को खर्च हटाउनुहोस्');
});

test('English mode leaves text untouched', () => {
  I18N.set('en');
  assert.strictEqual(I18N.t('Save today’s check-in'), 'Save today’s check-in');
  I18N.set('ne');
});
