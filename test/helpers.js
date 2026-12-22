const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const PASSCODE = 'TESTCODE';

function tempDataFile() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'appmap-test-')), 'data.json');
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** Raw http so tests can set Host and Origin, which fetch forbids. */
function request(port, { method = 'GET', path: url = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, method, path: url,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }
    }, (res) => {
      let text = '';
      res.on('data', c => { text += c; }).on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch (_) { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

async function startAppMap() {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(port), APPMAP_DATA_FILE: tempDataFile(), APPMAP_PASSCODE: PASSCODE },
    stdio: 'ignore'
  });
  for (let i = 0; i < 100; i++) {
    try {
      await request(port, { path: '/api/version' });
      return { port, stop: () => child.kill() };
    } catch (_) {
      await new Promise(r => setTimeout(r, 100));
    }
  }
  child.kill();
  throw new Error('AppMap did not start');
}

module.exports = { PASSCODE, tempDataFile, freePort, request, startAppMap };
