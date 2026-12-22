const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const { tempDataFile } = require('./helpers');

const DATA_FILE = tempDataFile();
process.env.APPMAP_DATA_FILE = DATA_FILE;
const { Store } = require('../lib/store');
const { assignFamily } = require('../lib/identity');

const web = { port: 5173, cwd: '/shop', command: 'vite' };
const api = { port: 3001, cwd: '/shop', command: 'node api.js' };

/** One scan: decide identities, then record them, as the scanner does. */
function scan(store, members, base = 'pkg:shop') {
  const ids = assignFamily(base, members, store.getFamily(base));
  const out = {};
  for (const m of members) {
    const fingerprint = ids.get(m.port);
    const info = store.registerOrUpdateApp({ ...m, fingerprint, baseFingerprint: base });
    out[m.port] = { fingerprint, shifted: info.hasPortChanged, from: info.previousPort };
  }
  return out;
}

function freshStore(data) {
  fs.rmSync(DATA_FILE, { force: true });
  fs.rmSync(DATA_FILE.replace('.json', '.backup.json'), { force: true });
  if (data) fs.writeFileSync(DATA_FILE, JSON.stringify(data));
  return new Store();
}

test('one project on two ports never reports a shift, or rewrites the file, between scans', () => {
  const store = freshStore();
  const first = scan(store, [web, api]);
  assert.notStrictEqual(first[5173].fingerprint, first[3001].fingerprint);

  let saves = 0;
  store.save = () => { saves++; };
  for (let i = 0; i < 3; i++) {
    const again = scan(store, i % 2 ? [web, api] : [api, web]);
    assert.deepStrictEqual(again, first);
    assert.ok(!again[5173].shifted && !again[3001].shifted);
  }
  assert.strictEqual(saves, 0);
});

test('stopping one of two ports does not hand its identity to the other', () => {
  const store = freshStore();
  const both = scan(store, [web, api]);
  assert.strictEqual(scan(store, [web])[5173].fingerprint, both[5173].fingerprint);
  assert.strictEqual(scan(store, [api])[3001].fingerprint, both[3001].fingerprint);
});

test('a real port move keeps notes, alone or beside a sibling', () => {
  const alone = freshStore();
  const { fingerprint } = scan(alone, [web])[5173];
  alone.setCustomMeta(5173, { notes: 'mine' }, fingerprint);
  const moved = scan(alone, [{ ...web, port: 5174 }])[5174];
  assert.deepStrictEqual(moved, { fingerprint, shifted: true, from: 5173 });
  assert.strictEqual(alone.getCustomMeta(5174, moved.fingerprint).notes, 'mine');

  const pair = freshStore();
  const both = scan(pair, [web, api]);
  const after = scan(pair, [{ ...web, port: 5174 }, api]);
  assert.strictEqual(after[5174].fingerprint, both[5173].fingerprint);
  assert.strictEqual(after[3001].fingerprint, both[3001].fingerprint);
});

test('several identical ports closing and opening is not treated as a move', () => {
  const store = freshStore();
  const docker = port => ({ port, cwd: null, command: 'com.docker.backend' });
  const before = scan(store, [docker(8080), docker(8081)], 'cmd:docker');
  const after = scan(store, [docker(8080), docker(9090)], 'cmd:docker');
  assert.strictEqual(after[8080].fingerprint, before[8080].fingerprint);
  assert.ok(!after[9090].shifted);
  assert.notStrictEqual(after[9090].fingerprint, before[8081].fingerprint);
});

test('a different app on a reused port inherits nothing', () => {
  const store = freshStore();
  scan(store, [{ port: 3000, cwd: '/a', command: 'a' }], 'cwd:/a');
  store.setCustomMeta(3000, { title: 'A', notes: 'admin/test', category: 'api', url: 'http://localhost:3000' }, 'cwd:/a');
  store.toggleFavorite('cwd:/a', 3000);
  scan(store, [{ port: 3000, cwd: '/b', command: 'b' }], 'cwd:/b');

  const meta = store.getCustomMeta(3000, 'cwd:/b');
  assert.strictEqual(meta.title + meta.notes + meta.url, '');
  assert.strictEqual(meta.category, null);
  assert.ok(!store.isFavorite('cwd:/b', 3000));
  assert.ok(store.isFavorite('cwd:/a', 3000));
  assert.strictEqual(store.getCustomMeta(3000, 'cwd:/a').title, 'A');
});

test('v1.3 data keeps every note, drops the port copies and leaves a backup', () => {
  const at = '2026-11-28T10:00:00.000Z';
  const old = {
    appRegistry: {
      'cwd:/a': {
        fingerprint: 'cwd:/a', currentPort: 3000, portHistory: [3000], favorite: true,
        customTitle: 'A', notes: 'mine', category: 'api', tags: ['x'], lastSeenAt: at, updatedAt: at
      }
    },
    customMeta: {
      3000: { title: 'A', notes: 'mine', url: 'http://a.test/admin', updatedAt: at },
      9000: { title: 'No known app', updatedAt: at }
    },
    favorites: [3000, 'cwd:/a', 9000]
  };
  old.appRegistry['cwd:/a'].previousPort = 3005;
  old.appRegistry['cwd:/a'].portChangedAt = new Date().toISOString();
  const store = freshStore(old);
  assert.ok(!scan(store, [{ port: 3000, cwd: '/a', command: 'a' }], 'cwd:/a')[3000].shifted);
  const meta = store.getCustomMeta(3000, 'cwd:/a');
  assert.deepStrictEqual([meta.title, meta.notes, meta.category, meta.url], ['A', 'mine', 'api', 'http://a.test/admin']);
  assert.strictEqual(store.getCustomMeta(3000, 'cwd:/b').title, '');
  assert.ok(!store.isFavorite('cwd:/b', 3000));
  assert.strictEqual(store.getCustomMeta(9000, 'cwd:/c').title, 'No known app');
  assert.ok(store.isFavorite(null, 9000));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(DATA_FILE.replace('.json', '.backup.json'))), old);
});

test('the passcode survives restarts and the file is private', { skip: process.platform === 'win32' }, () => {
  const { passcode } = freshStore({ appRegistry: {} }).getAccess();
  assert.strictEqual(new Store().getAccess().passcode, passcode);
  assert.strictEqual(fs.statSync(DATA_FILE).mode & 0o777, 0o600);
});

test('starring twice returns to unstarred, with and without a fingerprint', () => {
  const store = freshStore();
  scan(store, [web]);
  for (const args of [['pkg:shop', 5173], [7000, 7000], ['manual:m1', 8000]]) {
    assert.strictEqual(store.toggleFavorite(...args), true);
    assert.strictEqual(store.toggleFavorite(...args), false);
  }
  assert.deepStrictEqual(store.data.favorites, []);
});
