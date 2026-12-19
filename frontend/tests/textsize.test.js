const fs = require('fs'), path = require('path'), assert = require('assert');
const TextSize = require('../js/textsize.js');
assert.deepStrictEqual(TextSize.SIZES, ['normal', 'large', 'larger']);
for (const bad of [undefined, null, '', 'huge', 'LARGE', '200%', '<script>', 5, {}]) assert.strictEqual(TextSize.clean(bad), 'normal', String(bad));
for (const ok of TextSize.SIZES) assert.strictEqual(TextSize.clean(ok), ok);

const store = {};
globalThis.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
assert.strictEqual(TextSize.load(), 'normal');
assert.strictEqual(TextSize.set('large'), 'large');
assert.strictEqual(store[TextSize.KEY], 'large');
assert.strictEqual(TextSize.load(), 'large');
store[TextSize.KEY] = 'banana';
assert.strictEqual(TextSize.load(), 'normal');
assert.strictEqual(TextSize.set('banana'), 'normal');
globalThis.localStorage = { getItem(){ throw new Error('blocked'); }, setItem(){ throw new Error('blocked'); } };
assert.strictEqual(TextSize.load(), 'normal');
assert.doesNotThrow(() => TextSize.set('larger'));

const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../css/styles.css'), 'utf8');
for (const v of TextSize.SIZES) assert(html.includes('name="textSize" value="' + v + '"'), 'missing radio ' + v);
for (const v of ['large', 'larger']) assert(css.includes('html[data-textsize="' + v + '"]'), 'missing css ' + v);
const at = html.indexOf('js/textsize.js');
assert(at > 0 && at < html.indexOf('</head>'), 'textsize.js must load in <head>');
console.log('textsize tests passed');
