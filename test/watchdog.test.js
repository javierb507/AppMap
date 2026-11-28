const test = require('node:test');
const assert = require('node:assert');
const { Watchdog, _internal } = require('../lib/watchdog');

const { matchesApp, normalizeGrace } = _internal;

const app = (over = {}) => ({
  port: 3000, pid: 100, fingerprint: 'fp-vite', processName: 'node', title: 'Vite', ...over
});

const watch = (over = {}) => ({
  id: 'w1', label: 'Vite', matchType: 'port', value: 3000, graceScans: 2, enabled: true, ...over
});

test('matchesApp compares by port, fingerprint and process name', () => {
  assert.ok(matchesApp(watch(), app()));
  assert.ok(!matchesApp(watch({ value: 4000 }), app()));

  assert.ok(matchesApp(watch({ matchType: 'fingerprint', value: 'fp-vite' }), app()));
  assert.ok(!matchesApp(watch({ matchType: 'fingerprint', value: 'fp-other' }), app()));

  // process name is case-insensitive
  assert.ok(matchesApp(watch({ matchType: 'process', value: 'NODE' }), app()));
  assert.ok(!matchesApp(watch({ matchType: 'process', value: 'python' }), app()));

  // an app with no fingerprint must never match a fingerprint watch
  assert.ok(!matchesApp(watch({ matchType: 'fingerprint', value: '' }), app({ fingerprint: null })));
  assert.ok(!matchesApp(watch({ matchType: 'nonsense', value: 3000 }), app()));
});

test('normalizeGrace clamps to a sane range', () => {
  assert.strictEqual(normalizeGrace(undefined), 2);
  assert.strictEqual(normalizeGrace(0), 2);
  assert.strictEqual(normalizeGrace(-5), 2);
  assert.strictEqual(normalizeGrace('3'), 3);
  assert.strictEqual(normalizeGrace(9999), 60);
});

test('a missing service only alarms after the grace window', () => {
  const wd = new Watchdog();
  const list = [watch({ graceScans: 2 })];

  let r = wd.evaluate(list, [app()]);
  assert.strictEqual(r.entries[0].status, 'up');
  assert.strictEqual(r.downCount, 0);

  // first miss is inside the grace window
  r = wd.evaluate(list, []);
  assert.notStrictEqual(r.entries[0].status, 'down');
  assert.strictEqual(r.downCount, 0);
  assert.strictEqual(r.entries[0].missesUntilAlarm, 1);

  // second miss trips the alarm, and only reports a transition once
  r = wd.evaluate(list, []);
  assert.strictEqual(r.entries[0].status, 'down');
  assert.strictEqual(r.downCount, 1);
  assert.strictEqual(r.transitions.length, 1);
  assert.strictEqual(r.transitions[0].to, 'down');

  r = wd.evaluate(list, []);
  assert.strictEqual(r.entries[0].status, 'down');
  assert.strictEqual(r.transitions.length, 0, 'already-down watches must not re-fire');
});

test('recovery clears the alarm and reports one transition', () => {
  const wd = new Watchdog();
  const list = [watch({ graceScans: 1 })];

  wd.evaluate(list, [app()]);
  let r = wd.evaluate(list, []);
  assert.strictEqual(r.entries[0].status, 'down');

  r = wd.evaluate(list, [app()]);
  assert.strictEqual(r.entries[0].status, 'up');
  assert.strictEqual(r.downCount, 0);
  assert.strictEqual(r.transitions.length, 1);
  assert.deepStrictEqual([r.transitions[0].from, r.transitions[0].to], ['down', 'up']);
});

test('a port hop does not alarm a fingerprint watch', () => {
  const wd = new Watchdog();
  const list = [watch({ matchType: 'fingerprint', value: 'fp-vite', graceScans: 1 })];

  wd.evaluate(list, [app({ port: 5173 })]);
  const r = wd.evaluate(list, [app({ port: 5174 })]);
  assert.strictEqual(r.entries[0].status, 'up');
  assert.strictEqual(r.entries[0].currentPort, 5174);
  assert.strictEqual(r.transitions.length, 0);
});

test('a port hop DOES alarm a port watch', () => {
  const wd = new Watchdog();
  const list = [watch({ matchType: 'port', value: 5173, graceScans: 1 })];

  wd.evaluate(list, [app({ port: 5173 })]);
  const r = wd.evaluate(list, [app({ port: 5174 })]);
  assert.strictEqual(r.entries[0].status, 'down');
});

test('a disarmed watch never alarms but keeps its last-seen history', () => {
  const wd = new Watchdog();
  wd.evaluate([watch({ graceScans: 1 })], [app()]);

  const r = wd.evaluate([watch({ graceScans: 1, enabled: false })], []);
  assert.strictEqual(r.entries[0].status, 'muted');
  assert.strictEqual(r.downCount, 0);
  assert.strictEqual(r.entries[0].lastSeenPort, 3000);
});

test('deleting a watch prunes its in-memory state', () => {
  const wd = new Watchdog();
  wd.evaluate([watch()], [app()]);
  assert.strictEqual(wd.state.size, 1);

  const r = wd.evaluate([], []);
  assert.strictEqual(wd.state.size, 0);
  assert.strictEqual(r.entries.length, 0);
});

test('snapshot reports current state without advancing the miss counter', () => {
  const wd = new Watchdog();
  const list = [watch({ graceScans: 3 })];
  wd.evaluate(list, []);

  const before = wd.state.get('w1').missCount;
  const snap = wd.snapshot(list);
  assert.strictEqual(wd.state.get('w1').missCount, before);
  assert.strictEqual(snap.entries.length, 1);
  assert.strictEqual(snap.entries[0].id, 'w1');
});
