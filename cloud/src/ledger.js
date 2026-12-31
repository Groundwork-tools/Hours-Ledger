/* What Claude can read, as plain data. SELECT only: nothing in this file writes.
   The week figures follow the app's own rules (weekTotals, dayGaps and buildWeekExport in
   app.js); test-browser/claude-matches-app.cjs compares the two on the same entries. */

const TIME_ZONE = "Europe/Copenhagen"; // only decides which day "today" is
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const VERDICTS = ["increase", "keep", "cut"];
export const MAX_WEEKS = 26;

const NOTES = {
  logged: "loggedMinutes counts a minute covered by two entries once. Category minutes are plain sums, so together they can exceed it; doubleBookedMinutes is the difference.",
  unlogged: "Unlogged time is over all 24 hours of all 7 days, and in a week that has not finished it includes hours that have not happened yet.",
  entries: "An entry that crosses midnight is stored as two entries, one per date. Entries added from a saved session carry its stored times and are not marked.",
  uncategorised: "The category row with id null holds entries with no category or a deleted one.",
  dst: "Every day is counted as 24 hours, so the two clock-change days are off by one hour.",
  synced: "Only what the devices have synced is here. An entry still waiting on a phone is missing.",
};

/* ---------- dates: plain YYYY-MM-DD, worked out in UTC so no clock change can shift them ---------- */
export function isDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s; }
export function addDays(date, n) { return new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10); }
function weekday(date) { return (new Date(date).getUTCDay() + 6) % 7; } // Monday = 0
export function monday(date) { return addDays(date, -weekday(date)); }
export function today(now = new Date()) { return new Intl.DateTimeFormat("sv-SE", { timeZone: TIME_ZONE }).format(now); }
const clock = (m) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
const hours = (m) => Math.round(m / 60 * 100) / 100;

/* ---------- stretches of time: [start, end] pairs ---------- */
function merge(ranges) {
  const out = [];
  for (const [s, e] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e); else out.push([s, e]);
  }
  return out;
}
const length = (ranges) => merge(ranges).reduce((n, [s, e]) => n + e - s, 0);
const shared = (a, b) => length(a) + length(b) - length([...a, ...b]);

/* ---------- reading ---------- */
async function live(db, type) {
  const { results } = await db.prepare("SELECT data FROM records WHERE type = ? AND data ->> 'deleted' = 0").bind(type).all();
  return results.map((r) => JSON.parse(r.data));
}
async function entriesBetween(db, from, to) {
  const { results } = await db.prepare(
    `SELECT data ->> 'date' AS date, data ->> 'label' AS label, data ->> 'cat' AS cat, data ->> 'start' AS start, data ->> 'end' AS end
     FROM records WHERE type = 'entries' AND data ->> 'deleted' = 0 AND data ->> 'date' BETWEEN ? AND ?
     ORDER BY date, start, end, label, id`
  ).bind(from, to).all();
  return results;
}
const shown = (e, byId) => ({
  date: e.date, weekday: DAYS[weekday(e.date)], start: clock(e.start), end: clock(e.end),
  minutes: e.end - e.start, label: e.label || "", category: byId.get(e.cat)?.name ?? null,
});

/* ---------- one week's figures ---------- */
function weekFigures(start, entries, categories, verdicts) {
  const known = new Set(categories.map((c) => c.id)), byCat = new Map(), all = [], days = [];
  for (let d = 0; d < 7; d++) {
    const date = addDays(start, d), mine = entries.filter((e) => e.date === date);
    const logged = length(mine.map((e) => [e.start, e.end])), sum = mine.reduce((n, e) => n + e.end - e.start, 0);
    days.push({ date, weekday: DAYS[d], loggedMinutes: logged, unloggedMinutes: 1440 - logged, doubleBookedMinutes: sum - logged, entryCount: mine.length });
    for (const e of mine) {
      const id = known.has(e.cat) ? e.cat : null, r = [d * 1440 + e.start, d * 1440 + e.end];
      if (!byCat.has(id)) byCat.set(id, []);
      byCat.get(id).push(r); all.push(r);
    }
  }
  const row = (id, name) => {
    const own = byCat.get(id) || [], minutes = own.reduce((n, [s, e]) => n + e - s, 0);
    const others = [...byCat].filter(([k]) => k !== id).flatMap(([, v]) => v);
    const v = id === null ? undefined : verdicts.get(start + "|" + id);
    return { id, name, minutes, hours: hours(minutes), doubleBookedMinutes: shared(own, others), verdict: VERDICTS.includes(v) ? v : null };
  };
  const logged = length(all), sum = all.reduce((n, [s, e]) => n + e - s, 0);
  return {
    summary: {
      loggedMinutes: logged, loggedHours: hours(logged), unloggedMinutes: 10080 - logged, unloggedHours: hours(10080 - logged),
      sumOfEntryMinutes: sum, doubleBookedMinutes: sum - logged, entryCount: all.length, days,
    },
    categoryTotals: [...categories.map((c) => row(c.id, c.name)).sort((a, b) => b.minutes - a.minutes || (a.name < b.name ? -1 : 1)), row(null, null)],
  };
}
const verdictMap = (list) => new Map(list.map((v) => [v.id, v.verdict]));

/* ---------- the three things Claude can ask for ---------- */
export async function getWeek(db, date, now) {
  const start = monday(date || today(now)), end = addDays(start, 6);
  const [entries, categories, verdicts, closeouts, highlights] = await Promise.all([
    entriesBetween(db, start, end), live(db, "categories"), live(db, "verdicts"), live(db, "closeouts"), live(db, "dayHighlights"),
  ]);
  const byId = new Map(categories.map((c) => [c.id, c])), closed = closeouts.find((c) => c.id === start);
  return {
    weekStart: start, weekEnd: end, weekFinished: end < today(now), notes: NOTES,
    ...weekFigures(start, entries, categories, verdictMap(verdicts)),
    closeout: closed ? { note: closed.note || "", closedAt: closed.closedAt || null } : null,
    dayHighlights: highlights.filter((h) => h.id >= start && h.id <= end && h.text).map((h) => ({ date: h.id, text: h.text })).sort((a, b) => (a.date < b.date ? -1 : 1)),
    entries: entries.map((e) => shown(e, byId)),
  };
}

// one row per entry, exactly as the app's Export week writes it (week-file.js)
export async function exportEntries(db, from, to) {
  const [entries, categories] = await Promise.all([entriesBetween(db, from, to), live(db, "categories")]);
  const byId = new Map(categories.map((c) => [c.id, c])), order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return entries
    .sort((a, b) => order(a.date, b.date) || a.start - b.start || a.end - b.end || order(a.label, b.label) || order(String(a.cat), String(b.cat)))
    .map((e) => {
      const id = e.cat || null, c = byId.get(e.cat);
      return {
        date: e.date, weekday: DAYS[weekday(e.date)], label: e.label, category: { id, name: c ? c.name : null },
        uncategorised: !c, categoryMissing: !!id && !c,
        startMinutes: e.start, endMinutes: e.end, start: clock(e.start), end: clock(e.end), durationMinutes: e.end - e.start,
      };
    });
}

export async function compareWeeks(db, lastDate, count, now) {
  const last = monday(lastDate || today(now)), first = addDays(last, -7 * (count - 1));
  const [entries, categories, verdictList, closeouts] = await Promise.all([
    entriesBetween(db, first, addDays(last, 6)), live(db, "categories"), live(db, "verdicts"), live(db, "closeouts"),
  ]);
  const verdicts = verdictMap(verdictList), weeks = [];
  for (let w = first; w <= last; w = addDays(w, 7)) {
    const end = addDays(w, 6), f = weekFigures(w, entries.filter((e) => e.date >= w && e.date <= end), categories, verdicts);
    weeks.push({
      weekStart: w, weekFinished: end < today(now), entryCount: f.summary.entryCount,
      loggedHours: f.summary.loggedHours, unloggedHours: f.summary.unloggedHours,
      categories: f.categoryTotals.filter((c) => c.minutes || c.verdict).map((c) => ({ name: c.name, hours: c.hours, verdict: c.verdict })),
      closeoutNote: closeouts.find((c) => c.id === w)?.note || null,
    });
  }
  return { notes: { logged: NOTES.logged, unlogged: NOTES.unlogged, uncategorised: "The category named null holds entries with no category or a deleted one.", synced: NOTES.synced }, weeks };
}

export async function searchEntries(db, { text, category, from, to, limit }) {
  const [entries, categories] = await Promise.all([entriesBetween(db, from || "0000-01-01", to || "9999-12-31"), live(db, "categories")]);
  const byId = new Map(categories.map((c) => [c.id, c])), plain = (s) => (s || "").trim().toLocaleLowerCase("da");
  if (category && !categories.some((c) => plain(c.name) === plain(category))) {
    return { error: "No category with that name.", categories: categories.map((c) => c.name) };
  }
  const hits = entries.filter((e) => (!text || plain(e.label).includes(plain(text))) && (!category || plain(byId.get(e.cat)?.name) === plain(category)));
  const minutes = hits.reduce((n, e) => n + e.end - e.start, 0);
  return {
    matches: hits.length, totalHours: hours(minutes), datesWithAMatch: new Set(hits.map((e) => e.date)).size,
    note: "Totals cover every match; entries lists the newest first, up to the limit. " + NOTES.entries,
    entries: hits.reverse().slice(0, limit).map((e) => shown(e, byId)),
  };
}
