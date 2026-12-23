/**
 * Decides which stored app each listening port belongs to.
 *
 * A fingerprint names a project, but one project can listen on several ports
 * (web + API) and two checkouts can share a package name. The first port keeps
 * the plain fingerprint; each further one gets its own "<fingerprint>@<port>".
 * An app keeps its identity when it moves port, unless that move is ambiguous.
 */

function normalizeCommand(command) {
  return String(command || '')
    .replace(/--port[=\s]\d+/g, '')
    .replace(/-p\s+\d+/g, '')
    .replace(/PORT=\d+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function signatureOf({ cwd, command }) {
  return `${cwd || ''}\n${command || ''}`;
}

/**
 * @param members [{ port, cwd, command }] ports sharing one base fingerprint now
 * @param records stored registry records of that family (may be empty)
 * @returns Map<port, fingerprint>
 */
function assignFamily(base, members, records) {
  const assigned = new Map();
  const usedKeys = new Set();
  const claim = (member, key) => {
    assigned.set(member.port, key);
    usedKeys.add(key);
  };

  // The plain fingerprint first, so it wins if two records claim one port
  const known = [...records].sort((a, b) => (b.fingerprint === base) - (a.fingerprint === base));
  const sorted = [...members].sort((a, b) => a.port - b.port);

  // 1. Same port as last time
  for (const member of sorted) {
    const record = known.find(r => r.currentPort === member.port && !usedKeys.has(r.fingerprint));
    if (record) claim(member, record.fingerprint);
  }

  // 2. Moved port
  const moved = sorted.filter(m => !assigned.has(m.port));
  for (const member of moved) {
    let record = null;
    if (known.length === 1) {
      record = known[0];
    } else {
      const sig = signatureOf(member);
      const sameRecords = known.filter(r => signatureOf(r) === sig);
      const sameMembers = moved.filter(m => signatureOf(m) === sig);
      if (sameRecords.length === 1 && sameMembers.length === 1) record = sameRecords[0];
    }
    if (record && !usedKeys.has(record.fingerprint)) claim(member, record.fingerprint);
  }

  // 3. New
  const taken = new Set(known.map(r => r.fingerprint));
  for (const member of sorted) {
    if (assigned.has(member.port)) continue;
    let key = base;
    for (let n = 1; taken.has(key) || usedKeys.has(key); n++) {
      key = n === 1 ? `${base}@${member.port}` : `${base}@${member.port}-${n}`;
    }
    claim(member, key);
  }
  return assigned;
}

/**
 * True when a command runs one of these tools: "node .../node_modules/vite/bin/vite.js",
 * but not "node /work/invite-service/server.js".
 */
function runsTool(command, ...tools) {
  const names = tools.join('|');
  return new RegExp(`(?:^|[\\s/\\\\"'])(?:${names})(?:\\.(?:[cm]?js|py|exe|cmd))?(?=$|[\\s"':])` +
    `|node_modules[/\\\\](?:${names})[/\\\\]`, 'i').test(command || '');
}

module.exports = { assignFamily, normalizeCommand, runsTool };
