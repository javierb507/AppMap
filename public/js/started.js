/**
 * Filter for services started in some range of time.
 */
const CUSTOM_RANGE = 'custom';

/**
 * @param app   scanned app; uptimeSec is null for custom entries, which have no process
 * @param range { withinSec } for "the last ...", or { from, to } in ms, either may be null
 */
function isStartedIn(app, range, now = Date.now()) {
  if (app.uptimeSec == null) return false;
  if (range.withinSec) return app.uptimeSec <= range.withinSec;
  const startedAt = now - app.uptimeSec * 1000;
  return startedAt >= (range.from ?? -Infinity) && startedAt <= (range.to ?? Infinity);
}

/** Sorts by running time. Apps without a known start come last either way. */
function compareByStart(a, b, isNewestFirst) {
  if (a.uptimeSec == null || b.uptimeSec == null) {
    return Number(a.uptimeSec == null) - Number(b.uptimeSec == null) || a.port - b.port;
  }
  const difference = a.uptimeSec - b.uptimeSec;
  return (isNewestFirst ? difference : -difference) || a.port - b.port;
}

/** Reads the two date fields. Swapped dates still mean the time between them. */
function customRange(fromText, toText) {
  const minute = (text) => (text ? new Date(text).getTime() : null);
  let [from, to] = [minute(fromText), minute(toText)];
  if (from === null && to === null) return null;
  if (from !== null && to !== null && from > to) [from, to] = [to, from];
  return { from, to: to === null ? null : to + 59999 }; // the fields have no seconds
}

/** The "Started" menu in the control bar and its two date fields. */
class StartedFilter {
  constructor() {
    this.select = document.getElementById('startedSelect');
    this.customRow = document.getElementById('startedCustom');
    this.from = document.getElementById('startedFrom');
    this.to = document.getElementById('startedTo');
    this.range = null;
    this.select.addEventListener('change', () => this.update());
    for (const field of [this.from, this.to]) field.addEventListener('change', () => this.update());
    this.update(); // the browser may restore an earlier choice on reload
  }

  update() {
    const { value } = this.select;
    const isCustom = value === CUSTOM_RANGE;
    this.customRow.classList.toggle('hidden', !isCustom);
    if (isCustom) this.range = customRange(this.from.value, this.to.value);
    else this.range = value ? { withinSec: Number(value) } : null;
    this.select.parentElement.classList.toggle('is-on', Boolean(value));
    window.appState?.applyFiltersAndRender();
  }

  reset() {
    this.select.value = '';
    this.update();
  }

  matches(app) {
    return !this.range || isStartedIn(app, this.range);
  }
}

if (typeof module !== 'undefined') module.exports = { isStartedIn, compareByStart, customRange };
