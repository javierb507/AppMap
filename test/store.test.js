const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { tempDataFile } = require('./helpers');

const DATA_FILE = process.env.APPMAP_DATA_FILE = tempDataFile();
const { Store } = require('../lib/store');
const DIR = path.dirname(DATA_FILE);

function reset(content) {
  for (const f of fs.readdirSync(DIR)) fs.rmSync(path.join(DIR, f));
  fs.writeFileSync(DATA_FILE, content);
}
const damagedCopies = () => fs.readdirSync(DIR).filter(f => f.includes('.damaged-'));

test('a damaged data file is kept beside the new one', () => {
  for (const content of ['{"favorites":["pkg:shop"],"settings":{', '', 'null', '[]']) {
    reset(content);
    const store = new Store();
    store.getAccess();
    assert.deepStrictEqual(store.data.favorites, []);
    const copies = damagedCopies();
    assert.strictEqual(copies.length, 1, JSON.stringify(content));
    assert.strictEqual(fs.readFileSync(path.join(DIR, copies[0]), 'utf8'), content);
    assert.ok(JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')).access.passcode);
  }
});

test('a data file that cannot be moved aside is never overwritten', (t) => {
  reset('{ broken');
  t.mock.method(fs, 'renameSync', () => { throw new Error('locked'); });
  const store = new Store();
  store.toggleFavorite('pkg:shop', 3000);
  assert.strictEqual(fs.readFileSync(DATA_FILE, 'utf8'), '{ broken');
});

test('a save that fails half way leaves the previous file intact', (t) => {
  reset(JSON.stringify({ favorites: ['pkg:shop'] }));
  const store = new Store();
  store.save();
  const before = fs.readFileSync(DATA_FILE, 'utf8');
  t.mock.method(fs, 'fsyncSync', () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); });
  store.toggleFavorite('pkg:other', 3001);
  assert.strictEqual(fs.readFileSync(DATA_FILE, 'utf8'), before);
  assert.deepStrictEqual(fs.readdirSync(DIR), [path.basename(DATA_FILE)]);
});

test('a data file that is mounted or locked is still saved', (t) => {
  reset('{}');
  const store = new Store();
  t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); });
  store.toggleFavorite('pkg:shop', 3000);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')).favorites, ['pkg:shop']);
});
