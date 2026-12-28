/**
 * Which build is running: the version and when its code was last committed.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const pkg = require('../package.json');

const ROOT = path.join(__dirname, '..');
// launchd and other service managers start AppMap with a short PATH
const EXTRA_PATHS = ['/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin', '/opt/homebrew/bin'];

function git(...args) {
  return execFileSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 1500,
    env: { ...process.env, PATH: [process.env.PATH, ...EXTRA_PATHS].filter(Boolean).join(path.delimiter) }
  }).trim();
}

/** For a copy without git. The start time would make every restart look like a new build. */
function newestFileTime() {
  const files = ['package.json', 'server.js'];
  for (const dir of ['lib', 'public', 'public/js', 'public/css']) {
    files.push(...fs.readdirSync(path.join(ROOT, dir)).map(name => path.join(dir, name)));
  }
  return new Date(Math.max(...files.map(f => fs.statSync(path.join(ROOT, f)).mtimeMs))).toISOString();
}

function readBuild() {
  try {
    const [commitHash, committedAt] = git('log', '-1', '--format=%h %cI').split(' ');
    return {
      commitHash,
      builtAt: new Date(committedAt).toISOString(),
      hasLocalChanges: git('status', '--porcelain', '--untracked-files=no') !== ''
    };
  } catch (_) {
    return { commitHash: 'unknown', builtAt: newestFileTime(), hasLocalChanges: false };
  }
}

// Read once at start: files updated later are not running until a restart
const build = readBuild();
const commitDate = build.builtAt.slice(0, 10);

module.exports = { version: pkg.version, ...build, commitDate, versionLabel: `v${pkg.version} (${commitDate})` };
