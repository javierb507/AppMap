const test = require('node:test');
const assert = require('node:assert');
const { isStartedIn, customRange } = require('../public/js/started');

const NOW = new Date('2026-12-29T10:00:30').getTime();
const upFor = (minutes) => ({ uptimeSec: minutes * 60 });

test('"last 5 minutes" keeps only what started since then', () => {
  assert.strictEqual(isStartedIn(upFor(4), { withinSec: 300 }, NOW), true);
  assert.strictEqual(isStartedIn(upFor(6), { withinSec: 300 }, NOW), false);
  assert.strictEqual(isStartedIn({ uptimeSec: 0 }, { withinSec: 300 }, NOW), true);
});

test('an app without a known start is never a match', () => {
  assert.strictEqual(isStartedIn({ uptimeSec: null }, { withinSec: 300 }, NOW), false);
  assert.strictEqual(isStartedIn({}, { from: null, to: NOW }, NOW), false);
});

test('a custom range may be open on one side, and counts its last minute whole', () => {
  const between = (from, to, minutes) => isStartedIn(upFor(minutes), customRange(from, to), NOW);
  assert.strictEqual(between('2026-12-29T09:00', '2026-12-29T09:30', 45), true);
  assert.strictEqual(between('2026-12-29T09:00', '2026-12-29T09:30', 30), true); // 09:30:30
  assert.strictEqual(between('2026-12-29T09:00', '2026-12-29T09:30', 20), false);
  assert.strictEqual(between('2026-12-29T09:30', '2026-12-29T09:00', 45), true);
  assert.strictEqual(between('', '2026-12-29T09:00', 600), true);
  assert.strictEqual(between('2026-12-29T09:00', '', 600), false);
  assert.strictEqual(customRange('', ''), null);
});
