const test = require('node:test');
const assert = require('node:assert');
const platform = require('../lib/platform');

const { parseEtimeToSeconds, formatUptime, parsePsMetrics, parseProcStat, linuxCpuPercent, parseVmStatAvailableBytes } = platform._internal;

test('parseEtimeToSeconds handles ps etime formats', () => {
  assert.strictEqual(parseEtimeToSeconds('00:42'), 42);
  assert.strictEqual(parseEtimeToSeconds('12:05'), 725);
  assert.strictEqual(parseEtimeToSeconds('02:14:00'), 8040);
  assert.strictEqual(parseEtimeToSeconds('3-04:00:00'), 3 * 86400 + 4 * 3600);
  assert.strictEqual(parseEtimeToSeconds(''), null);
  assert.strictEqual(parseEtimeToSeconds('garbage'), null);
});

test('formatUptime produces compact labels', () => {
  assert.strictEqual(formatUptime(42), '42s');
  assert.strictEqual(formatUptime(18 * 60), '18m');
  assert.strictEqual(formatUptime(2 * 3600 + 14 * 60), '2h 14m');
  assert.strictEqual(formatUptime(3 * 86400 + 5 * 3600), '3d 5h');
  assert.strictEqual(formatUptime(null), null);
});

test('parsePsMetrics parses pid, cpu, rss and etime (incl. comma decimals)', () => {
  const total = 16 * 1024 * 1024 * 1024; // 16 GB
  const raw = [
    '  40972  12.5  204800     02:14:00',
    '    123   0,3   10240        00:42',
    'bad line'
  ].join('\n');
  const map = parsePsMetrics(raw, total);
  assert.strictEqual(map.size, 2);

  const a = map.get(40972);
  assert.strictEqual(a.cpuPercent, 12.5);
  assert.strictEqual(a.memoryMb, 200);
  assert.strictEqual(a.memoryPercent, 1.2);
  assert.strictEqual(a.uptimeSec, 8040);
  assert.strictEqual(a.uptimeLabel, '2h 14m');

  const b = map.get(123);
  assert.strictEqual(b.cpuPercent, 0.3);
  assert.strictEqual(b.memoryMb, 10);
});

test('getHostResources deduplicates PIDs listening on several ports', () => {
  const host = platform.getHostResources([
    { pid: 10, port: 3000, cpuPercent: 20, memoryMb: 300, isDevApp: true },
    { pid: 10, port: 9229, cpuPercent: 20, memoryMb: 300, isDevApp: true },
    { pid: 11, port: 5173, cpuPercent: 5, memoryMb: 100, isDevApp: false },
    { pid: null, port: 8080, cpuPercent: 0, memoryMb: 0, isManual: true }
  ]);
  assert.strictEqual(host.trackedProcessCount, 2);
  assert.strictEqual(host.trackedCpuPercent, 25);
  assert.strictEqual(host.trackedMemoryMb, 400);
  assert.strictEqual(host.devAppsMemoryMb, 300);
  assert.ok(host.hostTotalMemoryMb > 0);
  assert.ok(host.cpuCores >= 1);
});

test('parseVmStatAvailableBytes counts reclaimable macOS pages', () => {
  const raw = [
    'Mach Virtual Memory Statistics: (page size of 16384 bytes)',
    'Pages free:                                     1154.',
    'Pages active:                                 291905.',
    'Pages inactive:                               285809.',
    'Pages speculative:                              5204.',
    'Pages wired down:                             260099.',
    'Pages purgeable:                                  34.'
  ].join('\n');
  // free + inactive + speculative + purgeable = 292201 pages
  assert.strictEqual(parseVmStatAvailableBytes(raw), 292201 * 16384);
  assert.strictEqual(parseVmStatAvailableBytes('no pages here'), null);
  assert.strictEqual(parseVmStatAvailableBytes(''), null);
});

test('getProcessMetrics returns metrics for the current process', () => {
  const metrics = platform.getProcessMetrics([process.pid]);
  const mine = metrics.get(process.pid);
  // Some sandboxes block `ps`; only assert shape when data is available.
  if (mine) {
    assert.strictEqual(typeof mine.cpuPercent, 'number');
    assert.ok(mine.memoryMb > 0);
  }
  assert.strictEqual(platform.getProcessMetrics([]).size, 0);
});

test('parseProcStat copes with spaces and parentheses in the name', () => {
  const rest = 'S 1 7 7 0 -1 4194560 100 0 0 0 250 50 0 0 20 0 11 0 98765 1000 200';
  assert.deepStrictEqual(parseProcStat(`7 (my (odd) app) ${rest}`), { ticks: 300, startTicks: 98765 });
  assert.strictEqual(parseProcStat(''), null);
});

test('Linux CPU is measured between two samples of the same process', () => {
  const pid = 987654321;
  assert.strictEqual(linuxCpuPercent(pid, { ticks: 100, startTicks: 5 }, 10000), null);
  assert.strictEqual(linuxCpuPercent(pid, { ticks: 500, startTicks: 5 }, 14000), 100);
  assert.strictEqual(linuxCpuPercent(pid, { ticks: 501, startTicks: 5 }, 14010), 100, 'too soon to measure again');
  assert.strictEqual(linuxCpuPercent(pid, { ticks: 1300, startTicks: 5 }, 18000), 200);
  assert.strictEqual(linuxCpuPercent(pid, { ticks: 3, startTicks: 9 }, 22000), null, 'the pid was reused');
});
