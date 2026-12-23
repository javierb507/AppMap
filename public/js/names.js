/**
 * Finds services by the name shown in the dashboard. Shared by the dashboard
 * and the terminal command, so both give the same answer.
 */

const tidyName = (text) => String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const withoutEmoji = (text) => tidyName(tidyName(text).replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200D\uFE0F]/gu, ''));

/** Only letters and numbers, without Latin accents: "Café-Menu" -> "cafemenu" */
function plainName(text) {
  return tidyName(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]/gu, '');
}

/** True when the name contains every word, in any order: "service now" finds "ServiceNow". */
function nameContains(name, query) {
  const words = String(query || '').split(/\s+/).map(plainName).filter(Boolean);
  const plain = plainName(name);
  return words.length > 0 && words.every(word => plain.includes(word));
}

/**
 * The closest kind of match wins, so "shop" finds "Shop" and not "Shop Admin" too.
 * @returns {{ matches: object[], isExact: boolean }} isExact: the whole name was
 *          given, apart from capitals, spacing and emoji
 */
function findByName(apps, query) {
  const isSame = (form) => (app) => form(query) !== '' && form(app.title) === form(query);
  for (const [test, isExact] of [
    [isSame(tidyName), true],
    [isSame(withoutEmoji), true],
    [isSame(plainName), false],
    [app => nameContains(app.title, query), false]
  ]) {
    const matches = apps.filter(test);
    if (matches.length > 0) return { matches, isExact };
  }
  return { matches: [], isExact: false };
}

/** Like findByName, for acting on ports of this computer: one match per port. */
function findPortsByName(apps, query) {
  // A custom app may point at another computer, where its port means nothing here
  const local = apps.filter(a => a.port && !(a.isManual && !a.isLoopbackOnly));
  const { matches, isExact } = findByName(local, query);
  const byPort = new Map();
  for (const app of matches) {
    // A custom app can share its port with the process that serves it
    if (!byPort.has(app.port) || byPort.get(app.port).isManual) byPort.set(app.port, app);
  }
  return { matches: [...byPort.values()].sort((a, b) => a.port - b.port), isExact };
}

if (typeof module !== 'undefined') module.exports = { nameContains, findByName, findPortsByName };
