/**
 * AppMap: Service Watchdog
 *
 * Evaluates a user-defined watchlist against each scan result and reports which
 * watched services are missing. A service is "up" when it appears in the scan at
 * all — if a port stops listening it drops out of the listener list entirely,
 * which is exactly the signal we want.
 *
 * Matching by `fingerprint` or `process` is preferred over `port`: a dev server
 * that hops 5173 -> 5174 is still the same service and must not raise an alarm.
 *
 * Alarm state is deliberately in-memory only. Persisting it would resurrect
 * stale alarms on restart for services that were never actually down.
 */

const DEFAULT_GRACE_SCANS = 2;
const MAX_GRACE_SCANS = 60;

/** Does this scanned app satisfy the watch entry? */
function matchesApp(entry, app) {
  if (!entry || !app) return false;
  switch (entry.matchType) {
    case 'port':
      return Number(app.port) === Number(entry.value);
    case 'fingerprint':
      return Boolean(app.fingerprint) && app.fingerprint === entry.value;
    case 'process':
      return Boolean(app.processName) &&
        app.processName.toLowerCase() === String(entry.value).toLowerCase();
    default:
      return false;
  }
}

function findMatch(entry, apps) {
  return (apps || []).find(app => matchesApp(entry, app)) || null;
}

function normalizeGrace(value) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return DEFAULT_GRACE_SCANS;
  return Math.min(MAX_GRACE_SCANS, n);
}

class Watchdog {
  constructor() {
    // watchId -> { status, missCount, sinceIso, lastSeenIso, lastSeenPort }
    this.state = new Map();
    this.lastEvaluatedIso = null;
  }

  /**
   * Fold a scan result into the watch state.
   * Returns { entries, downCount, transitions } where transitions only contains
   * watches whose status actually flipped on this pass, so clients can notify
   * on change instead of on every tick.
   */
  evaluate(watchlist = [], apps = []) {
    const nowIso = new Date().toISOString();
    this.lastEvaluatedIso = nowIso;

    const liveIds = new Set();
    const entries = [];
    const transitions = [];

    for (const entry of watchlist) {
      if (!entry || !entry.id) continue;
      liveIds.add(entry.id);

      let st = this.state.get(entry.id);
      if (!st) {
        st = { status: 'pending', missCount: 0, sinceIso: nowIso, lastSeenIso: null, lastSeenPort: null };
        this.state.set(entry.id, st);
      }

      // A disarmed watch keeps its history but never alarms.
      if (entry.enabled === false) {
        if (st.status === 'down') transitions.push({ entry, from: 'down', to: 'muted' });
        st.status = 'muted';
        st.missCount = 0;
        entries.push(this.describe(entry, st, null));
        continue;
      }

      const match = findMatch(entry, apps);
      const prevStatus = st.status;

      if (match) {
        st.missCount = 0;
        st.lastSeenIso = nowIso;
        st.lastSeenPort = match.port;
        if (prevStatus !== 'up') {
          st.status = 'up';
          st.sinceIso = nowIso;
          if (prevStatus === 'down') transitions.push({ entry, from: 'down', to: 'up' });
        }
      } else {
        st.missCount += 1;
        const grace = normalizeGrace(entry.graceScans);
        if (st.missCount >= grace && prevStatus !== 'down') {
          st.status = 'down';
          st.sinceIso = nowIso;
          transitions.push({ entry, from: prevStatus, to: 'down' });
        } else if (prevStatus === 'pending' || prevStatus === 'muted') {
          // Still inside the grace window on a fresh watch
          st.status = 'waiting';
        }
      }

      entries.push(this.describe(entry, st, match));
    }

    // Drop state for watches the user deleted
    for (const id of this.state.keys()) {
      if (!liveIds.has(id)) this.state.delete(id);
    }

    return {
      entries,
      downCount: entries.filter(e => e.status === 'down').length,
      transitions,
      evaluatedAt: nowIso
    };
  }

  describe(entry, st, match) {
    const grace = normalizeGrace(entry.graceScans);
    return {
      id: entry.id,
      label: entry.label,
      matchType: entry.matchType,
      value: entry.value,
      enabled: entry.enabled !== false,
      graceScans: grace,
      status: st.status,
      missCount: st.missCount,
      missesUntilAlarm: Math.max(0, grace - st.missCount),
      since: st.sinceIso,
      lastSeen: st.lastSeenIso,
      lastSeenPort: st.lastSeenPort,
      // Where it is right now, so the UI can jump to the live node
      currentPort: match ? match.port : null,
      currentPid: match ? match.pid : null,
      currentTitle: match ? match.title : null
    };
  }

  /** Last computed view without re-evaluating (for plain GETs). */
  snapshot(watchlist = []) {
    const entries = (watchlist || [])
      .filter(e => e && e.id)
      .map(e => {
        const st = this.state.get(e.id) ||
          { status: 'pending', missCount: 0, sinceIso: null, lastSeenIso: null, lastSeenPort: null };
        return this.describe(e, st, null);
      });
    return {
      entries,
      downCount: entries.filter(e => e.status === 'down').length,
      transitions: [],
      evaluatedAt: this.lastEvaluatedIso
    };
  }
}

module.exports = {
  Watchdog,
  DEFAULT_GRACE_SCANS,
  MAX_GRACE_SCANS,
  _internal: { matchesApp, findMatch, normalizeGrace }
};
