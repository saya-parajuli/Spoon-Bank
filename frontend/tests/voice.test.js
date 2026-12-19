// Hands-free check-in: understanding answers, and every phrase having an up-to-date recording.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const M = require('../js/voice-match.js');
global.window = global;
require('../js/voice-phrases.js');
const P = global.VOICE_PHRASES;

test('levels in English and Nepali', () => {
  for (const [said, want] of [['low',1],['Medium',2],['HIGH',3],['कम',1],['थोरै',1],['मध्यम',2],['ठीक छ',2],['धेरै',3],['उच्च',3],['एक',1],['२',2],['3',3],['pretty low',1]])
    assert.strictEqual(M.level(said), want, said);
  for (const unclear of ['not sure', 'low or high', 'stop', '', 'banana'])
    assert.strictEqual(M.level(unclear), null, unclear);
  assert.strictEqual(M.level(['umm', 'medium']), 2, 'uses the next guess when the first is unclear');
});

test('yes and no, including "होइन" which starts with "हो"', () => {
  for (const [said, want] of [['yes','yes'],['save it','yes'],['हो','yes'],['हुन्छ','yes'],['no','no'],['होइन','no'],['हैन','no']])
    assert.strictEqual(M.yesNo(said), want, said);
  assert.strictEqual(M.yesNo('maybe'), null);
});

test('commands', () => {
  assert.strictEqual(M.command('stop'), 'stop');
  assert.strictEqual(M.command('रोक्नुहोस्'), 'stop');
  assert.strictEqual(M.command('फेरि भन्नुहोस्'), 'repeat');
  assert.strictEqual(M.command('repeat please'), 'repeat');
  assert.strictEqual(M.command('छोड्नुहोस्'), 'skip');
  assert.strictEqual(M.command('low'), null);
});

test('sleep hours from English and Nepali answers', () => {
  for (const [said, want] of [['less than five hours',4.5],['४ घण्टा',4.5],['पाँच घण्टाभन्दा कम',4.5],['five',5.5],['पाँच छ',5.5],
    ['seven or eight',7.5],['सात आठ',7.5],['नौ भन्दा बढी',9],['10 hours',9],['skip','skip']])
    assert.strictEqual(M.sleep(said), want, said);
  assert.strictEqual(M.sleep('banana'), null);
});

test('every phrase has English, Nepali, and an up-to-date Nepali recording', () => {
  const dir = path.join(__dirname, '..', 'audio', 'ne');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  assert.strictEqual(manifest.speaker, 6);
  for (const [key, p] of Object.entries(P)){
    assert.ok(p.en && p.ne, key + ' needs both languages');
    assert.ok(fs.existsSync(path.join(dir, key + '.mp3')), key + '.mp3 is missing: run tools/generate_voice_prompts.py');
    const fp = crypto.createHash('sha1').update(p.ne, 'utf8').digest('hex').slice(0, 12);
    assert.strictEqual(manifest.phrases[key], fp, key + ': Nepali text changed since it was recorded. Run tools/generate_voice_prompts.py');
  }
});

test('the conversation only uses phrases that exist', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'js', 'voice-checkin.js'), 'utf8');
  const used = new Set();
  for (const m of code.matchAll(/'(greet|keys|noMic|q[A-Z]\w+|notCaught|heard|w[A-Z]\w+|confirm|saved|stopped|saveFailed|plan[A-Z]\w+|sleep\d|sleepSkip|setAside|afterHint|bye)'/g)) used.add(m[1]);
  for (let n = 1; n <= 10; n++) used.add('score' + n);
  for (let n = 1; n <= 3; n++) used.add('lvl' + n);
  for (const key of used) assert.ok(P[key], 'missing phrase: ' + key);
});

test('after saving: repeat, done, and nothing that clashes with answers', () => {
  for (const [said, want] of [['repeat','repeat'],['फेरि','repeat'],['say again','repeat'],['done','done'],['thanks','done'],['सकियो','done'],['भयो','done'],['stop','done'],['रोक्नुहोस्','done']])
    assert.strictEqual(M.after(said), want, said);
  assert.strictEqual(M.after('banana'), null);
  assert.strictEqual(M.after('ठीक छ'), null, '"ठीक छ" means medium, not done');
  assert.strictEqual(M.level('ठीक छ'), 2);
});
