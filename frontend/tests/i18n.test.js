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
const KEEP = /Esc|Spoon Bank|NVDA|TalkBack|VoiceOver|Google|Claude|Anthropic|gradient-boosted quantile regression|python manage\.py train_forecaster|Asha|Maya/g;
const stillEnglish = s => /[A-Za-z]{2,}/.test(s.replace(KEEP, ''));

const MESSAGES = [
  '🔊 Hear today’s plan', 'Done (D)',
  'Hands-free check-in', 'Spoon Bank asks out loud and listens for your answers. You can also answer with the keys 1, 2 and 3.',
  '🎙 Start hands-free check-in', 'Listening…', 'Waiting for your answer', 'Saving…', 'Answer', 'Low (1)', 'Medium (2)', 'High (3)',
  'Under 5h (1)', '5–6h (2)', '7–8h (3)', '9h+ (4)', 'Skip (S)', 'Yes, save (Y)', 'No, start again (N)', 'Repeat (R)', 'Stop (Esc)',
  'Read aloud (reads this screen)', 'Guide: how Spoon Bank works', 'Quick phrases',
  'Change to light', 'Change to rest', 'Change to work', '4 work days, 3 light days, 0 rest days',
  'Text size', 'Normal', 'Large', 'Larger',
  'Paid leave covers it', 'Paid leave pays for this rest day, so your wages are not cut.', 'Paid leave and overtime',
  'Today is paid leave', 'Not on leave today', 'I’m on paid leave today', 'Add overtime pay',
  'Enter the overtime hours, between 0.5 and 24.', 'Today is paid leave and set as a rest day', 'Paid leave removed for today',
  'Paid leave days per month', 'Paid leave already used this month', 'Starts again from 0 each month.', 'Overtime pay per hour (NPR)',
  'Did you do overtime today?', 'Yes, I did', 'No, not today', 'Don’t ask after check-in', 'Ask me after check-in again',
  'How many hours of overtime?', 'How much are you paid per overtime hour? (NPR)', 'No overtime today.', 'Add overtime hours',
  'Enter what you’re paid per overtime hour.', 'Noted: no overtime today', 'You can still log overtime in Money', 'Spoon Bank will ask after each check-in',
  'You logged 3 hours of overtime today.', 'You logged 1 hour of overtime today.', 'You logged 2.5 hours of overtime today.', 'At NPR 150 an hour',
  'Added NPR 450 overtime pay. Open Money if you want to save it in your buffer.',
  'paid leave days left this month, out of 5', 'paid leave day left this month, out of 5', 'Plus 2 paid leave days left this month',
  'A rest day on paid leave costs no wages. After that, each rest day costs about NPR 2,000 in unpaid wages.',
  'Every rest day is unpaid, about NPR 2,000 in lost wages. If your job gives paid leave, add how many days a month under Your money details.',
  'A rest day on paid leave costs no wages.', 'Every rest day is unpaid. If your job gives paid leave, add how many days a month under Your money details.',
  'Overtime this month: NPR 1,200 at NPR 200 an hour', 'Added NPR 600 overtime pay. It’s filled in under the buffer if you want to save it.',
  'Undo last change: paid leave', 'Undo last change: overtime',
  'After two high-energy days, your pattern is still unclear; this could be one to pace gently.',
  'remaining from NPR 120 today (on track)', 'remaining from NPR 800 today (+ NPR 67 from recent days)', 'remaining from NPR 800 today (− NPR 1,050 from recent days)',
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
  'Buffer is short by NPR 3,400 against the possible hard-day amount. You can adjust the plan or buffer.',
  'Buffer short NPR 600', 'Save NPR 400', 'Rest', 'The app’s rough pattern estimate for a lower-energy day is about 18%.',
  'You changed this from “Light”.', 'Change to work, Sunday', 'Switch to light work, Monday',
  'After several higher-energy days, a lighter option might leave room to adjust.',
  'Your check-ins after two high-energy days have been about 4 spoons lower, on average.',
  'Your past check-ins have tended to be lower on Wednesdays.', 'Based on 3 check-ins so far. More check-ins can help show your patterns.',
  'Based on 1 check-in.',
  'The range is wide, so this is a rough guess.', 'The range is wide, so this is a rough guide.',
  'Based on your check-ins, today might be a higher-energy day.',
  'Based on your check-ins, this might be around 6 spoons (range 4 to 8). This is a guess, not a promise.',
  'Pattern estimate: 5 of 10 spoons, which might be higher energy.',
  'The app’s rough pattern estimate for a higher-energy day is about 70%. Paid work is one option.',
  'The app’s rough pattern estimate for a lower-energy day is about 20%. Rest or lighter commitments are options.',
  'Compared 343 possible week combinations', 'Suggested: work', 'You chose: light', 'Pattern guess: 4/10',
  'A lower-commitment day is one option; choose what works for you.',
  'You checked in with low energy. Rest is one option; you know what fits.',
  'Filled in energy (understood by Claude). Tap to set pain and focus.', 'Filled in energy, pain, focus. Check it, then save.',
  'This is a guide, not a promise. It helps notice patterns in your own check-ins, and you stay in control.',
  'The model was trained mostly on simulated data. Real-world performance has not been established. This guidance is not medical advice.',
  'The model was trained mostly on real check-in histories. Real-world performance has not been established. This guidance is not medical advice.',
  'The model was trained on a mix of simulated and real check-in histories. Real-world performance has not been established. This guidance is not medical advice.',
  'Spoon Bank\'s pattern guidance is a guide, not a promise or medical advice. When a trained model is available, its default training mix is mostly simulated data; real-world performance has not been established. Your check-ins help the app notice your own patterns over time.',
  'As you add check-ins, the app can reflect more of your own patterns.',
  'This view uses simple rules based on your check-ins, not a trained model. It is a rough guide, not a promise or medical advice.',
  'Each estimate shows a range, how many check-ins it is based on, and a confidence label. A wider range means more uncertainty.',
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
  'Hard-day savings buffer: NPR 1,500 · covers 1 hard day', 'Money – Spoon Bank', 'Money (demo) – Spoon Bank', 'Patterns – Spoon Bank',
  'What you earn on a bad week, per day (NPR)',
  'Optional. Must be lower than your full-day earnings. It shows a range of hard days your buffer covers.',
  'Monthly medication (NPR)', 'Optional. Counted with your bills, not with the cost of a rest day.',
  'Monthly therapy or treatment (NPR)', 'Optional. Counted with your bills.',
  'Monthly transport for care (NPR)',
  'Hard-day savings buffer: NPR 2,000 · covers 2 to 5 hard days',
  'Covers 2 to 5 hard days at NPR 1,000 to NPR 2,000/day',
  'Covers about 30 days of essentials (bills, medication, therapy, transport)',
  'Expenses – Spoon Bank', 'Expenses (demo) – Spoon Bank',
  'In Maya’s demo you can look around Money, but amounts can’t be changed.',
  'Check-in, Patterns, Week plan, Money and Expenses are always here.',
  'Thank you! Your feedback was sent.', 'All data cleared', 'Exit the demo first. The demo doesn’t change your data.',
  'Show gentle suggestions on low-energy days', 'Optional everyday ideas, not a diagnosis or medical advice.',
  'You can dismiss them for the day.', "Some ideas, ignore any that don't fit", 'Do the smallest important task only.',
  'Move a commitment if you can.', 'Eat, drink water, or rest if that suits you.', 'Ask someone for help with one thing.',
  'Consider spending less today if that feels useful.', 'Dismiss for today',
  'Track sleep', "Optional. Sleep details help estimate today's energy; missing details stay neutral.",
  'Track medication', 'Optional. Medication tracking is sensitive and off by default; you can turn it off any time.',
  'Sleep', 'Optional. Missing details mean no adjustment; this is a guide, not medical advice.',
  'Save sleep', 'Clear today’s sleep log', 'Sleep saved', 'Sleep log cleared',
  'Quick sleep amounts', 'Under 5h', '5–6h', '7–8h', '9h+',
  'How many hours did you sleep last night?', 'Sleep quality (optional)', 'Sleep quality',
  'Medication today (optional)', 'Medication today',
  'All taken', 'Some', 'Not taken', "Doesn't apply", 'Save sleep and medication',
  'Clear today’s sleep and medication log', 'Sleep and medication saved', 'Sleep and medication log cleared',
  'Today’s estimate · 6/10 spoons', 'Unadjusted estimate: 7 /10 spoons',
  'Sleep: −1.2 spoons', 'Sleep debt: −0.5 spoons', 'Medication today: −0.8 spoons',
  'Medication yesterday: −0.3 spoons', 'Total adjustment: −2.8 spoons',
  'The total adjustment was capped at 3.0 spoons.',
  'You slept about 5.5 hours last night, which can mean fewer spoons.',
  'No check-in yet. Your reported check-in will replace this estimate.',
  'The meter starts at a neutral 5 of 10 until you have check-ins.',
  'No sleep details yet; no adjustment applied.',
  'Your reported check-in is shown; sleep is not added again.',
  'No sleep adjustment was applied to the logged details.',
  'Recent short sleep adds a small adjustment.',
  'You logged medication as partly or fully not taken today.',
  "Yesterday's medication record adds a smaller adjustment.",
  'These sleep effects are general rules, not yet your own pattern.',
  'These sleep and medication effects are general rules, not yet your own pattern.',
  'Did the pattern suggestions fit how your days went?',
];

test('every situational message has a Nepali version', () => {
  const missing = MESSAGES.filter(m => stillEnglish(I18N.t(m)));
  assert.deepStrictEqual(missing, []);
});

test('numbers, days and amounts carry over correctly', () => {
  assert.strictEqual(I18N.t('Based on your check-ins, this might be around 6 spoons (range 4 to 8). This is a guess, not a promise.'), 'तपाईंका चेक-इनका आधारमा यो करिब 6 चम्चा हुन सक्छ (दायरा 4 देखि 8)। यो अनुमान हो, वाचा होइन।');
  assert.strictEqual(I18N.t('Afternoon NPR 220 · Evening NPR 180'), 'दिउँसो रु. 220 · बेलुका रु. 180');
  assert.strictEqual(I18N.t('Your past check-ins have tended to be lower on Wednesdays.'), 'बुधबारका दिनमा तपाईंका चेक-इन प्रायः कम देखिएका छन्।');
  assert.strictEqual(I18N.t('How are you today, Asha?'), 'Asha, आज कस्तो छ?');
  assert.strictEqual(I18N.t('How are you today, Maya?'), 'माया, आज कस्तो छ?');
  assert.strictEqual(I18N.t('Over by NPR 250'), 'रु. 250 बढी खर्च');
  assert.strictEqual(I18N.t(' · NPR 250 spent'), ' · रु. 250 खर्च');
  assert.strictEqual(I18N.t('Delete expense, NPR 250'), 'रु. 250 को खर्च हटाउनुहोस्');
  assert.strictEqual(I18N.t('Hard-day savings buffer: NPR 2,000 · covers 2 to 5 hard days'), 'कठिन दिनको बचत कोष: रु. 2,000 · 2 देखि 5 कठिन दिन धान्छ');
  assert.strictEqual(I18N.t('Covers 2 to 5 hard days at NPR 1,000 to NPR 2,000/day'), 'दैनिक रु. 1,000 देखि रु. 2,000 का दरले 2 देखि 5 कठिन दिन धान्छ');
  assert.strictEqual(I18N.t('Covers about 30 days of essentials (bills, medication, therapy, transport)'), 'अत्यावश्यक खर्च (बिल, औषधि, थेरापी, यातायात) करिब 30 दिन धान्छ');
  assert.strictEqual(I18N.t('Today’s estimate · 6/10 spoons'), 'आजको अनुमान · १० मध्ये 6 चम्चा');
  assert.strictEqual(I18N.t('Sleep: −1.2 spoons'), 'निद्रा: −1.2 चम्चा');
  assert.strictEqual(I18N.t('You slept about 5.5 hours last night, which can mean fewer spoons.'),
    'हिजो राति तपाईं करिब 5.5 घण्टा सुत्नुभयो, जसले चम्चा कम हुन सक्छ।');
  assert.strictEqual(I18N.t('These sleep and medication effects are general rules, not yet your own pattern.'),
    'निद्रा र औषधिका यी असर सामान्य नियम हुन्, तपाईंको आफ्नै ढाँचा अझै होइनन्।');
});

test('English mode leaves text untouched', () => {
  I18N.set('en');
  assert.strictEqual(I18N.t('Save today’s check-in'), 'Save today’s check-in');
  I18N.set('ne');
});
