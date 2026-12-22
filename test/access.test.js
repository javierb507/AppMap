const test = require('node:test');
const assert = require('node:assert');
const { AccessControl, generatePasscode, isLocalRequest } = require('../lib/access');

const req = (remoteAddress, headers) => ({ socket: { remoteAddress }, headers });

test('only a loopback connection to a loopback address is local', () => {
  assert.ok(isLocalRequest(req('127.0.0.1', { host: 'localhost:10000' })));
  assert.ok(isLocalRequest(req('::ffff:127.0.0.1', { host: '127.0.0.1:10000' })));
  assert.ok(isLocalRequest(req('::1', { host: '[::1]:10000' })));

  assert.ok(!isLocalRequest(req('192.168.1.7', { host: 'localhost:10000' })), 'spoofed Host');
  assert.ok(!isLocalRequest(req('127.0.0.1', { host: 'evil.example' })), 'DNS rebinding');
  assert.ok(!isLocalRequest(req('127.0.0.1', { host: '127.0.0.1.evil.example' })));
  assert.ok(!isLocalRequest(req('127.0.0.1', { host: 'localhost', 'x-forwarded-for': '1.2.3.4' })), 'proxy');
  assert.ok(!isLocalRequest(req('127.0.0.1', {})));
});

test('wrong passcodes lock one address for a minute', () => {
  let now = 1000;
  const access = new AccessControl({ passcode: 'ABCD2345', secret: 's', now: () => now });
  for (let i = 0; i < 4; i++) assert.strictEqual(access.tryPasscode('a', 'x').retryAfterSec, 0);
  assert.strictEqual(access.tryPasscode('a', 'x').retryAfterSec, 60);
  assert.ok(!access.tryPasscode('a', 'ABCD2345').ok, 'locked even with the right one');
  assert.ok(access.tryPasscode('b', 'ABCD2345').ok);
  now += 60 * 1000;
  assert.ok(access.tryPasscode('a', ' abcd2345 ').ok);
});

test('changing the passcode invalidates existing cookies', () => {
  const before = new AccessControl({ passcode: 'OLD', secret: 's' });
  const after = new AccessControl({ passcode: 'NEW', secret: 's' });
  const device = req('192.168.1.7', { host: 'x', cookie: before.cookieHeader().split(';')[0] });
  assert.ok(before.isAllowed(device));
  assert.ok(!after.isAllowed(device));
});

test('generated passcodes are typeable and differ', () => {
  assert.match(generatePasscode(), /^[A-HJKMNP-Z2-9]{8}$/);
  assert.notStrictEqual(generatePasscode(), generatePasscode());
});
