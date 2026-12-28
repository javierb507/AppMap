/**
 * Picks the name shown for an app: what the user typed, else its page title,
 * else its project. Titles that say nothing about the app only count when
 * there is no project to name it after.
 */

// Also part of how apps are recognized, so changing this list makes saved apps look new
const GENERIC_TITLES = new Set([
  'vite app', 'react app', 'document', 'index', 'home',
  'untitled', 'swagger ui', 'fastapi - swagger ui', 'bad request', 'not found', 'error'
]);

const VAGUE_TITLE = /^(vite \+ .+|create next app|webpack app|untitled document|json api endpoint|api v[\d.]+|page not found|forbidden|unauthorized|internal server error)$/i;

function isVagueTitle(title, status) {
  const text = String(title || '').trim();
  return GENERIC_TITLES.has(text.toLowerCase()) || VAGUE_TITLE.test(text) ||
    (status >= 400 && text.startsWith(String(status))); // "404 Not Found"
}

/**
 * @param app.folder    name of the folder the process runs in
 * @param app.isProject false when that folder is only where a tool was started
 */
function chooseName({ customTitle, title, status, isHttp, packageName, folder, isProject, processName, port }) {
  if (customTitle) return customTitle;
  if (title && !isVagueTitle(title, status)) return title;
  if (packageName) return packageName;
  if (folder && (isProject || isHttp)) return folder;
  if (title) return title;
  return folder ? `${processName} (${folder})` : `${processName} (:${port})`;
}

module.exports = { GENERIC_TITLES, chooseName };
