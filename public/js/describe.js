/**
 * Says in words what an app is, and tells apart apps that share a name.
 */

const APP_KINDS = {
  web: 'web app',
  api: 'API',
  ai: 'AI service',
  db: 'database',
  system: 'system service',
  tools: 'service'
};

/** "Vite web app", "Express API", "Redis database" */
function describeApp(app) {
  const kind = APP_KINDS[app.category] || APP_KINDS.tools;
  const maker = String(app.framework || '').replace(/ (Server|Script)$/, '').trim();
  if (!maker) return kind[0].toUpperCase() + kind.slice(1);
  // A framework typed by hand may already say it: "REST API", as does FastAPI
  return maker.toLowerCase().endsWith(kind.toLowerCase()) ? maker : `${maker} ${kind}`;
}

/** The shortest endings that differ: "work/shop" and "old/shop" */
function shortestPaths(paths) {
  const parts = paths.map(p => String(p || '').split(/[\\/]/).filter(Boolean));
  const longest = Math.max(...parts.map(p => p.length));
  for (let depth = 1; depth <= longest; depth++) {
    const ends = parts.map(p => p.slice(-depth).join('/'));
    if (new Set(ends).size === ends.length) return ends;
  }
  return [];
}

/**
 * For apps that share a name, the first thing that differs between all of them.
 * @returns {Map<string, string>} app id -> label, only for apps that need one
 */
function labelSameNames(apps) {
  const groups = new Map();
  for (const app of apps) {
    const name = String(app.title || '').toLowerCase().trim();
    groups.set(name, [...(groups.get(name) || []), app]);
  }

  const labels = new Map();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const options = [
      shortestPaths(group.map(a => a.cwd)),
      group.map(a => a.git?.branch),
      group.map(a => a.processName),
      group.map(a => `port ${a.port}`)
    ];
    const found = options.find(o => o.length === group.length && o.every(Boolean) && new Set(o).size === o.length);
    if (found) group.forEach((app, i) => labels.set(app.id, found[i]));
  }
  return labels;
}

if (typeof module !== 'undefined') module.exports = { describeApp, labelSameNames };
