const test = require('node:test');
const assert = require('node:assert');
const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { run, formatTable, widthOf } = require('../lib/cli');
const { freePort, request, startAppMap } = require('./helpers');

const BIN = path.join(__dirname, '..', 'bin', 'appmap.js');

const APP = {
  port: 3000, title: 'shop', framework: 'Vite', processName: 'node', pid: 4242, cpuPercent: 1.6, memoryMb: 2048,
  uptimeLabel: '5m', git: { branch: 'main' }, cwd: '/work/clients/shop', isDevApp: true, isOnline: true,
  customUrl: 'http://localhost:3000'
};
const HOLDER = {
  pid: 4242, title: 'shop', processName: 'node', cwd: '/work/shop', uptimeLabel: '5m',
  isLeftover: false, blockedReason: null, restartLine: 'cd /work/shop && npm run dev'
};

/** Runs a command in this process and collects what it printed. */
async function runCli(argv, io = {}) {
  const lines = { out: [], err: [] };
  const questions = [];
  const code = await run(argv, {
    out: (text) => lines.out.push(text),
    err: (text) => lines.err.push(text),
    port: 1,
    ...io,
    ask: io.answers ? async (question) => { questions.push(question); return io.answers.shift(); } : null
  });
  return { code, out: lines.out.join('\n'), err: lines.err.join('\n'), questions };
}

/** Stands in for AppMap with fixed answers, so that no test opens a browser. */
async function fakeAppMap(t, routes) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', c => { text += c; }).on('end', () => {
      const body = text ? JSON.parse(text) : undefined;
      calls.push({ route: `${req.method} ${req.url}`, body });
      const answer = routes[`${req.method} ${req.url}`];
      res.end(typeof answer === 'string' ? answer : JSON.stringify(typeof answer === 'function' ? answer(body) : answer));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return { port: server.address().port, calls };
}

test('wrong usage exits with 2 and says what to do', async () => {
  for (const [argv, message] of [
    [['stop'], /no "stop" command/],
    [['constructor'], /no "constructor" command/],
    [['kill'], /Give one port or name/],
    [['kill', '3000', '3001'], /Give one port/],
    [['kill', '0'], /not a port/],
    [['open', '70000'], /not a port/],
    [['open', ' '], /Give one port or name/],
    [['list', '3000'], /takes no port or name/],
    [['list', '--yes'], /--yes does not work/],
    [['list', '--nope'], /--nope/]
  ]) {
    const { code, err } = await runCli(argv);
    assert.strictEqual(code, 2, argv.join(' '));
    assert.match(err, message);
  }
  assert.strictEqual((await runCli(['list'], { port: 'abc' })).code, 2);
});

test('help and version work without AppMap running', async () => {
  assert.match((await runCli(['--help'])).out, /appmap kill <app>/);
  assert.strictEqual((await runCli(['kill', '-h'])).code, 0);
  assert.strictEqual((await runCli(['--version'])).out, require('../package.json').version);
  assert.strictEqual((await runCli([])).code, 2);
});

test('says how to start AppMap when it is not running', async () => {
  const { code, err } = await runCli(['list'], { port: await freePort() });
  assert.strictEqual(code, 1);
  assert.match(err, /not running[^]*npm start/);
});

test('another program on the AppMap port is not mistaken for AppMap', async (t) => {
  const { port } = await fakeAppMap(t, { 'GET /api/apps': '<html>' });
  assert.match((await runCli(['list'], { port })).err, /not as this version of AppMap/);
});

test('table', async (t) => {
  await t.test('lines up emoji and wide characters', () => {
    const lines = formatTable([APP, { ...APP, port: 80, title: '🚀 商店' }]).split('\n');
    const columnAt = lines.map(line => widthOf(line.slice(0, line.search(/TYPE|Vite/))));
    assert.deepStrictEqual(columnAt, [columnAt[0], columnAt[0], columnAt[0]]);
  });

  await t.test('fits the terminal and keeps port, name, PID and the end of the folder', () => {
    const long = { ...APP, title: 'x'.repeat(100), cwd: `/work/${'deep/'.repeat(40)}shop` };
    for (const width of [80, 120, 200]) {
      const lines = formatTable([long], width).split('\n');
      assert.ok(lines.every(line => widthOf(line) <= width), `${width} columns`);
      assert.match(lines[1], /3000 .*x….*4242.*….*shop$/);
    }
    assert.match(formatTable([long]), /deep\/shop$/);
  });

  await t.test('a page title cannot send commands to the terminal', () => {
    const table = formatTable([{ ...APP, title: '\u001b]0;gotcha\u0007\u001b[2Jshop\n9999\u202e' }]);
    assert.doesNotMatch(table, /[\u001b\u0007\u202e]/);
    assert.strictEqual(table.split('\n').length, 2);
  });
});

test('list shows apps, and mentions what needs attention', async (t) => {
  const moved = { ...APP, port: 3001, pid: 2, title: 'blog', portConflict: { wantedPort: 3000, holder: { title: 'shop' } } };
  const system = { ...APP, port: 5000, title: 'ControlCenter', isDevApp: false };
  const { port } = await fakeAppMap(t, {
    'GET /api/apps': { success: true, apps: [moved, { ...APP, isLeftover: true }, system] }
  });
  const { out } = await runCli(['list'], { port });
  assert.ok(out.indexOf('3000') < out.indexOf('3001'));
  assert.doesNotMatch(out, /ControlCenter/);
  assert.match(out, /blog wanted port 3000 but got 3001: shop has it/);
  assert.match(out, /terminal closed: 3000\./);
  assert.match(out, /1 system or desktop service not shown/);

  assert.match((await runCli(['list', '--all'], { port })).out, /ControlCenter/);
  const json = JSON.parse((await runCli(['list', '--json'], { port })).out);
  assert.deepStrictEqual(json.map(a => [a.port, a.branch, a.isLeftover]), [[3000, 'main', true], [3001, 'main', false]]);
});

test('open uses the address saved for the app', async (t) => {
  const { port, calls } = await fakeAppMap(t, {
    'GET /api/apps': { success: true, apps: [{ ...APP, customUrl: 'http://shop.test:3000/admin' }] },
    'POST /api/actions/open-url': { success: true }
  });
  assert.match((await runCli(['open', '3000'], { port })).out, /http:\/\/shop\.test:3000\/admin/);
  assert.deepStrictEqual(calls.at(-1).body, { url: 'http://shop.test:3000/admin' });

  const missing = await runCli(['open', '3999'], { port });
  assert.strictEqual(missing.code, 1);
  assert.match(missing.err, /Nothing is running on port 3999/);
});

test('open finds an app by name', async (t) => {
  const apps = [
    { ...APP, title: 'Recipe Box' },
    { ...APP, port: 4000, title: 'Recipe Box Admin', customUrl: 'http://localhost:4000' },
    { ...APP, port: 0, title: 'Demo Tunnel', customUrl: 'https://demo.example', isManual: true, isLoopbackOnly: false }
  ];
  const { port, calls } = await fakeAppMap(t, {
    'GET /api/apps': { success: true, apps },
    'POST /api/actions/open-url': { success: true }
  });
  const opened = async (...words) => {
    calls.length = 0;
    const result = await runCli(['open', ...words], { port });
    return { ...result, url: calls.find(c => c.body)?.body.url };
  };
  assert.strictEqual((await opened('recipe', 'box')).url, 'http://localhost:3000');
  assert.strictEqual((await opened('admin')).url, 'http://localhost:4000');
  assert.strictEqual((await opened('demo tunnel')).url, 'https://demo.example');

  const several = await opened('recipe');
  assert.deepStrictEqual([several.code, several.url], [1, undefined]);
  assert.match(several.err, /matches 2 apps[^]*3000[^]*4000[^]*appmap open 3000/);

  const none = await opened('blog');
  assert.deepStrictEqual([none.code, none.url], [1, undefined]);
  assert.match(none.err, /called "blog"/);
});

test('kill by name never stops an app that was not clearly meant', async (t) => {
  let apps;
  let holders;
  const { port, calls } = await fakeAppMap(t, {
    'GET /api/apps': () => ({ success: true, apps }),
    'GET /api/ports/3000': () => ({ success: true, isFree: false, holders }),
    'POST /api/ports/3000/free': { success: true }
  });
  const leftover = { ...HOLDER, title: 'Recipe Box', cwd: APP.cwd, isLeftover: true };
  const killNamed = async (name, { flags = [], found = [{ ...APP, title: 'Recipe Box' }], held = [leftover], ...io } = {}) => {
    apps = found;
    holders = held;
    calls.length = 0;
    const result = await runCli(['kill', name, ...flags], { port, ...io });
    return { ...result, stopped: calls.filter(c => c.route.startsWith('POST')).flatMap(c => c.body.pids) };
  };
  const outcome = ({ code, stopped, questions }) => [code, stopped, questions.length];

  await t.test('the full name works like the port', async () => {
    assert.deepStrictEqual(outcome(await killNamed('recipe box', { answers: [] })), [0, [4242], 0]);
    const inUse = [{ ...leftover, isLeftover: false }];
    assert.deepStrictEqual(outcome(await killNamed('recipe box', { held: inUse, answers: [false] })), [1, [], 1]);
    assert.deepStrictEqual(outcome(await killNamed('recipe box', { held: inUse, flags: ['--yes'] })), [0, [4242], 0]);
  });

  await t.test('part of a name asks, even for a leftover', async () => {
    assert.deepStrictEqual(outcome(await killNamed('recipe', { answers: [true] })), [0, [4242], 1]);
    assert.deepStrictEqual(outcome(await killNamed('recipe', { answers: [false] })), [1, [], 1]);
    const scripted = await killNamed('recipe', { flags: ['--yes'], answers: [true] });
    assert.deepStrictEqual(outcome(scripted), [1, [], 0]);
    assert.match(scripted.err, /appmap kill 3000 --yes/);
    assert.deepStrictEqual(outcome(await killNamed('recipe')), [1, [], 0]);
  });

  await t.test('a shared name stops nothing', async () => {
    const found = [{ ...APP, title: 'Recipe Box' }, { ...APP, port: 3001, title: 'Recipe Box' }];
    const result = await killNamed('recipe box', { found, flags: ['--yes'] });
    assert.deepStrictEqual(outcome(result), [1, [], 0]);
    assert.match(result.err, /matches 2 apps/);
  });

  await t.test('another program on the port is not stopped along with it', async () => {
    const stranger = { ...leftover, pid: 7, cwd: '/work/blog' };
    assert.deepStrictEqual(outcome(await killNamed('recipe box', { held: [leftover, stranger], flags: ['--yes'] })), [1, [], 0]);
    const replaced = await killNamed('recipe box', { held: [stranger], flags: ['--yes'] });
    assert.deepStrictEqual(outcome(replaced), [1, [], 0]);
    assert.match(replaced.err, /no longer uses port 3000/);
    const worker = { ...leftover, pid: 4243 };
    assert.deepStrictEqual(outcome(await killNamed('recipe box', { held: [leftover, worker], flags: ['--yes'] })), [0, [4242, 4243], 0]);
  });
});

test('kill asks first unless it is safe or told not to', async (t) => {
  let holder;
  let free;
  const { port, calls } = await fakeAppMap(t, {
    'GET /api/ports/3000': () => ({ success: true, isFree: false, holders: [holder] }),
    'POST /api/ports/3000/free': (body) => free(body)
  });
  const killWith = async (options, { flags = [], ...io } = {}) => {
    holder = { ...HOLDER, ...options };
    free = io.free || (() => ({ success: true }));
    calls.length = 0;
    const result = await runCli(['kill', '3000', ...flags], { port, ...io });
    return { ...result, sent: calls.filter(c => c.route.startsWith('POST')).map(c => c.body) };
  };
  const ignoresPoliteStop = ({ force }) => (force ? { success: true } : { success: false, code: 'STILL_RUNNING', error: 'Still there.' });

  const yes = await killWith({}, { answers: [true] });
  assert.deepStrictEqual([yes.code, yes.sent], [0, [{ pids: [4242], force: false }]]);
  assert.match(yes.out, /start it again: cd \/work\/shop && npm run dev/);

  const no = await killWith({}, { answers: [false] });
  assert.deepStrictEqual([no.code, no.sent], [1, []]);

  const nobodyThere = await killWith({});
  assert.deepStrictEqual([nobodyThere.code, nobodyThere.sent], [1, []]);
  assert.match(nobodyThere.err, /--yes/);

  const leftover = await killWith({ isLeftover: true }, { answers: [] });
  assert.deepStrictEqual([leftover.code, leftover.questions, leftover.sent.length], [0, [], 1]);

  const blocked = await killWith({ blockedReason: 'This is AppMap itself.' }, { flags: ['-y', '-f'] });
  assert.deepStrictEqual([blocked.code, blocked.err, blocked.sent], [1, 'This is AppMap itself.', []]);

  const stubborn = await killWith({}, { answers: [true, true], free: ignoresPoliteStop });
  assert.deepStrictEqual([stubborn.code, stubborn.sent.map(b => b.force)], [0, [false, true]]);

  const spared = await killWith({}, { answers: [true, false], free: ignoresPoliteStop });
  assert.deepStrictEqual([spared.code, spared.sent.map(b => b.force)], [1, [false]]);

  const scripted = await killWith({}, { flags: ['--yes'], free: ignoresPoliteStop });
  assert.strictEqual(scripted.code, 1);
  assert.match(scripted.err, /--force/);
  assert.strictEqual((await killWith({}, { flags: ['-yf'], free: ignoresPoliteStop })).code, 0);
});

test('the installed command lists and stops a real server', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'appmap-cli-'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"cli-shop"}');
  fs.writeFileSync(path.join(dir, 'dev.js'), "require('http').createServer((q, s) => s.end('hi')).listen(process.argv[2], '127.0.0.1')");
  const appMap = await startAppMap();
  t.after(() => appMap.stop());
  const port = await freePort();
  const server = spawn(process.execPath, [path.join(dir, 'dev.js'), String(port)], { cwd: dir, stdio: 'ignore' });
  t.after(() => server.kill('SIGKILL'));
  for (let i = 0; ; i++) {
    try { await request(port); break; } catch (err) { if (i > 50) throw err; }
    await new Promise(r => setTimeout(r, 100));
  }

  const appmap = (...args) => new Promise(resolve => {
    const child = execFile(process.execPath, [BIN, ...args], { env: { ...process.env, APPMAP_PORT: String(appMap.port) } },
      (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr }));
    child.stdin.end();
  });

  // A scan already under way may have started before the server did
  let app;
  for (let i = 0; i < 40 && !app; i++) {
    app = JSON.parse((await appmap('list', '--json')).stdout).find(a => a.port === port);
    if (!app) await new Promise(r => setTimeout(r, 250));
  }
  assert.strictEqual(app?.pid, server.pid);
  assert.match((await appmap('list')).stdout, new RegExp(`${port}.*cli-shop`));

  assert.strictEqual((await appmap('kill', 'cli-shop')).code, 1);
  await request(port); // nobody confirmed, so it still runs

  const killed = await appmap('kill', 'cli-shop', '--yes');
  assert.strictEqual(killed.code, 0, killed.stderr);
  assert.match(killed.stdout, new RegExp(`Port ${port} is free`));
  await assert.rejects(request(port));
  assert.match((await appmap('kill', String(port))).stdout, /already free/);

  const self = await appmap('kill', String(appMap.port), '--yes', '--force');
  assert.strictEqual(self.code, 1);
  assert.match(self.stderr, /AppMap itself/);
});
