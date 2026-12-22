/**
 * Who may use the dashboard.
 *
 * AppMap can read notes and stop processes, so only this computer gets in
 * without asking. "This computer" means a loopback connection that also asks
 * for a loopback address: checking the Host header too keeps out pages that
 * point their own domain at 127.0.0.1 (DNS rebinding) and tunnels running here.
 * Every other device enters the passcode once and keeps a signed cookie.
 */
const crypto = require('crypto');
const net = require('net');

const COOKIE_NAME = 'appmap_access';
const COOKIE_MAX_AGE_SEC = 90 * 24 * 60 * 60;
const MAX_FAILURES = 5;
const LOCKOUT_MS = 60 * 1000;
const MAX_TRACKED_ADDRESSES = 1000;

// No 0/O, 1/I/L: the passcode is read off one screen and typed on another
const PASSCODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const FORWARDING_HEADERS = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'cf-connecting-ip'];

function generatePasscode(length = 8) {
  let code = '';
  for (let i = 0; i < length; i++) code += PASSCODE_ALPHABET[crypto.randomInt(PASSCODE_ALPHABET.length)];
  return code;
}

function isLoopbackIp(address) {
  const ip = String(address || '').replace(/^::ffff:/i, '');
  return ip === '::1' || (net.isIPv4(ip) && ip.startsWith('127.'));
}

/** "[::1]:10000" / "localhost:10000" -> "::1" / "localhost" */
function hostnameOf(hostHeader) {
  try {
    return new URL(`http://${hostHeader}`).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch (_) {
    return '';
  }
}

function isLocalRequest(req) {
  if (!isLoopbackIp(req.socket.remoteAddress)) return false;
  if (FORWARDING_HEADERS.some(h => req.headers[h])) return false;
  const hostname = hostnameOf(req.headers.host);
  return hostname === 'localhost' || isLoopbackIp(hostname);
}

/** Browsers label cross-site requests; other clients send neither header. */
function isCrossSiteRequest(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site') return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host;
    // A page cannot set X-Forwarded-Host without a CORS preflight, which AppMap never grants
    return ![req.headers.host, req.headers['x-forwarded-host']]
      .some(h => h && h.toLowerCase() === originHost);
  } catch (_) {
    return true; // "null" from sandboxed frames and local files
  }
}

function safeEqual(a, b) {
  const digest = value => crypto.createHash('sha256').update(String(value)).digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
}

function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return '';
}

class AccessControl {
  constructor({ passcode, secret, now = Date.now }) {
    this.passcode = passcode;
    this.now = now;
    // Derived from the passcode, so changing it signs every device out
    this.token = crypto.createHmac('sha256', secret).update(`access:${passcode}`).digest('hex');
    this.failures = new Map(); // address -> { count, lockedUntil }
  }

  isAllowed(req) {
    if (isLocalRequest(req)) return true;
    const cookie = readCookie(req, COOKIE_NAME);
    return Boolean(cookie) && safeEqual(cookie, this.token);
  }

  /** Returns { ok, retryAfterSec } and slows down guessing per address. */
  tryPasscode(address, input) {
    const now = this.now();
    let entry = this.failures.get(address);
    if (entry && entry.lockedUntil > now) {
      return { ok: false, retryAfterSec: Math.ceil((entry.lockedUntil - now) / 1000) };
    }

    const cleaned = String(input || '').trim();
    if (safeEqual(cleaned, this.passcode) || safeEqual(cleaned.toUpperCase(), this.passcode)) {
      this.failures.delete(address);
      return { ok: true, retryAfterSec: 0 };
    }

    if (!entry) {
      if (this.failures.size >= MAX_TRACKED_ADDRESSES) {
        this.failures.delete(this.failures.keys().next().value);
      }
      entry = { count: 0, lockedUntil: 0 };
      this.failures.set(address, entry);
    }
    entry.count++;
    if (entry.count >= MAX_FAILURES) {
      entry.count = 0;
      entry.lockedUntil = now + LOCKOUT_MS;
      return { ok: false, retryAfterSec: LOCKOUT_MS / 1000 };
    }
    return { ok: false, retryAfterSec: 0 };
  }

  cookieHeader() {
    return `${COOKIE_NAME}=${this.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE_SEC}`;
  }
}

module.exports = {
  AccessControl,
  generatePasscode,
  isLocalRequest,
  isCrossSiteRequest
};
