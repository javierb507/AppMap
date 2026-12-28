const test = require('node:test');
const assert = require('node:assert');
const { chooseName } = require('../lib/naming');
const { describeApp, labelSameNames } = require('../public/js/describe');

const node = { processName: 'node', port: 3000, status: 200, isHttp: true, folder: 'storefront', isProject: true };

test('a page title that says nothing gives way to the project', () => {
  assert.strictEqual(chooseName({ ...node, title: 'Pine & Pebble' }), 'Pine & Pebble');
  for (const title of ['Vite App', 'Vite + React', 'Swagger UI', 'JSON API Endpoint', null]) {
    assert.strictEqual(chooseName({ ...node, title }), 'storefront', title);
  }
  assert.strictEqual(chooseName({ ...node, title: '404 Not Found', status: 404 }), 'storefront');
  assert.strictEqual(chooseName({ ...node, title: '404 Not Found' }), '404 Not Found');
  assert.strictEqual(chooseName({ ...node, title: 'Vite App', packageName: '@pine/shop' }), '@pine/shop');
  assert.strictEqual(chooseName({ ...node, title: 'Vite App', folder: null }), 'Vite App');
  assert.strictEqual(chooseName({ ...node, title: 'Vite App', customTitle: 'Home' }), 'Home');
});

test('a tool is not named after the folder it was started in', () => {
  const adb = { processName: 'adb', port: 5037, isHttp: false, folder: 'repository', isProject: false };
  assert.strictEqual(chooseName(adb), 'adb (repository)');
  assert.strictEqual(chooseName({ ...adb, isProject: true }), 'repository');
  assert.strictEqual(chooseName({ ...adb, folder: null }), 'adb (:5037)');
});

test('the description says what kind of app it is', () => {
  for (const [framework, category, expected] of [
    ['Vite', 'web', 'Vite web app'], ['Node Server', 'api', 'Node API'], [null, 'web', 'Web app'],
    ['FastAPI', 'api', 'FastAPI'], ['REST API', 'api', 'REST API'], [null, undefined, 'Service']
  ]) assert.strictEqual(describeApp({ framework, category }), expected);
});

test('apps with the same name are labelled by what differs', () => {
  const labels = (...apps) => [...labelSameNames(apps.map((a, i) => ({ id: i, title: 'Shop', port: 3000 + i, ...a }))).values()];
  assert.deepStrictEqual(labels({ cwd: '/w/shop' }, { cwd: '/w/admin' }), ['shop', 'admin']);
  assert.deepStrictEqual(labels({ cwd: '/w/new/shop' }, { cwd: 'C:\\w\\old\\shop', title: 'shop ' }), ['new/shop', 'old/shop']);
  const same = { cwd: '/w/shop', processName: 'node' };
  assert.deepStrictEqual(labels({ ...same, git: { branch: 'main' } }, { ...same, git: { branch: 'dev' } }), ['main', 'dev']);
  assert.deepStrictEqual(labels(same, { ...same, processName: 'adb' }), ['node', 'adb']);
  assert.deepStrictEqual(labels(same, same), ['port 3000', 'port 3001']);
  assert.deepStrictEqual(labels(same, { title: 'Blog' }), []);
});
