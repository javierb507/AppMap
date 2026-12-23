const test = require('node:test');
const assert = require('node:assert');
const { findByName, findPortsByName } = require('../public/js/names');

const named = (...titles) => titles.map((title, i) => ({ title, port: 3000 + i, pid: 100 + i }));
const search = (titles, query) => {
  const { matches, isExact } = findByName(named(...titles), query);
  return [matches.map(a => a.title), isExact];
};

test('the full name counts as exact whatever its capitals, spacing or emoji', () => {
  for (const query of ['Recipe Box', 'recipe  box', '🍲 RECIPE BOX']) {
    assert.deepStrictEqual(search(['🍲 Recipe Box', 'Recipe Box Admin'], query), [['🍲 Recipe Box'], true]);
  }
  assert.deepStrictEqual(search(['🍲 Shop', '🚀 Shop'], '🚀 shop'), [['🚀 Shop'], true]);
  assert.strictEqual(search(['🍲 Shop', '🚀 Shop'], 'shop')[0].length, 2);
});

test('looser spellings are found but are not exact', () => {
  for (const [title, query] of [
    ['RecipeBox', 'recipe box'], ['recipe-box', 'recipe box'], ['Café Menu', 'cafe menu'],
    ['Pine & Pebble Shop', 'shop pine'], ['Pine & Pebble Shop', 'pebble'], ['Shop 1.1', 'shop 11']
  ]) {
    assert.deepStrictEqual(search([title, 'Orders API'], query), [[title], false], query);
  }
  assert.deepStrictEqual(search(['か'], 'が'), [[], false]);
});

test('a query without letters or numbers does not match everything', () => {
  for (const query of ['', ' ', '&', '🚀']) assert.deepStrictEqual(search(['Shop', '🍲'], query), [[], false]);
});

test('ports are found once, and only on this computer', () => {
  const manual = { title: 'Shop', isManual: true, pid: null, isLoopbackOnly: true };
  const { matches } = findPortsByName([
    { ...manual, port: 3000 },
    { title: 'Shop', port: 3000, pid: 1 },
    { ...manual, port: 8080, isLoopbackOnly: false },
    { ...manual, port: 0 }
  ], 'shop');
  assert.deepStrictEqual(matches.map(a => [a.port, a.pid]), [[3000, 1]]);
});
