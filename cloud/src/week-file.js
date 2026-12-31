/* The app's "Export week" file, made on the server (buildWeekExport in app.js, schema 1).
   A copy of the app's field list and wording: test-browser/claude-matches-app.cjs fails if they differ. */
import { getWeek, exportEntries } from "./ledger.js";

const DEFINITIONS = {
  logged:"loggedMinutes is the union of all entries' time: a minute covered by two or more entries is counted once. Entries created from a saved session (the 'Yes, log' button or Apply) are ordinary entries, are not marked in this file, and carry the session's stored times, so they may differ from what actually happened; the file cannot tell them from entries logged by hand.",
  categoryTotals:"Each categoryTotals minutes value is a plain sum of entry durations, so the rows together can exceed loggedMinutes. The excess is the overlap, summary.doubleBookedMinutes: sumOfEntryMinutes - loggedMinutes.",
  doubleBookedMinutes:"In summary and per day: sum of entry durations minus the union, including overlap inside one category. Per category: minutes of that category's time also covered by an entry of another category or an uncategorised entry (as the app's on-screen 'overlaps' line); overlap between two entries of the same category is not counted there. Per-category values are not additive: they do not sum to the week's doubleBookedMinutes (a minute shared by two categories appears in both rows but once in the week figure, and same-category overlap appears in no row).",
  unlogged:"unloggedMinutes is 10080 minus loggedMinutes, over all 24 hours of all 7 days. The app's visible hours range is a display setting and does not change anything in this file.",
  uncategorised:"Entries with no category, and entries whose category no longer exists (categoryMissing: true, id kept, name null), are all counted in the row with id null.",
  weekMembership:"Entries belong to the week of their calendar date. An entry that crosses midnight is stored as two entries, one per date, with no link between them; an overnight Sunday entry's tail is on the next Monday and is in the next week's file.",
  time:"All dates and times are local. exportedAt is UTC. Times are minutes since midnight and HH:MM; an end of 24:00 means midnight at the end of that date.",
  dst:"The app assumes every day has 1440 minutes (24 hours). On a daylight-saving change day the real day is 23 or 25 hours, so that day's unlogged figure is off by 60 minutes.",
  verdict:"verdict is the value set on that category for this week (increase, keep or cut), or null if none was set. Any other stored value is exported as null."
};

export const weekFileName = (weekStart) => `hours-ledger-week-${weekStart}.json`;
export async function weekFile(db, date) {
  const w = await getWeek(db, date), { days, ...sums } = w.summary;
  return {
    schemaVersion: 1, weekStart: w.weekStart, weekEnd: w.weekEnd, exportedAt: new Date().toISOString(), definitions: DEFINITIONS,
    summary: { totalMinutes: 10080, totalHours: 168, ...sums, days },
    categoryTotals: w.categoryTotals.map(({ id, name, ...rest }) => ({ id, name, uncategorised: id === null, ...rest })),
    closeout: w.closeout,
    entries: await exportEntries(db, w.weekStart, w.weekEnd),
  };
}
