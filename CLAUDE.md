# Hours Ledger

A weekly time tracker. You log the week you actually had in half-hour resolution,
see the totals per category, and decide what to increase, keep or cut.
Deployed as a static site on GitHub Pages. No backend, no accounts, no analytics.

Built and maintained by Sebastian Poulsen, who is learning to work with Claude Code
through this project. **Explain your reasoning as you go.** When there is more than
one sensible way to do something, say what the options were and why you picked one.
Teaching matters here as much as shipping.

---

## Hard rules — do not break these

1. **Never change the localStorage key `hours-ledger-v2` or the shape of the saved
   state without writing a migration first.** Real logged weeks live in that key.
   Silently orphaning them is the worst thing this codebase can do to its user.
   If the schema must change, bump to the next `-vN`, read the old key, convert,
   and keep it untouched until the new one is verified. (`hours-ledger-v1` is the
   retired predecessor, kept only as the source a one-time migration reads from —
   see `migrateFromOldKey()`/`migrateVerdicts()` in `app.js`.)
2. **No runtime dependencies.** No npm packages shipped to the browser, no
   frameworks, no CDN scripts. Google Fonts is the only external request and it
   must degrade cleanly when offline.
3. **No build step.** Files must be servable as-is by GitHub Pages. What is in the
   repo is what runs.
4. **No data leaves the browser.** No telemetry, no error reporting, no fetch to
   anything. This promise is written down in full on `privacy.html`, linked from
   the footer; keep it true. (A plain outbound `<a>` link the user chooses to
   click — like the Money Ledger link in the footer — isn't the app sending
   data; nothing is transmitted automatically. Google Drive sync — merged to
   `main` and live since 2026-08-14, see the backlog — is the one deliberate
   exception, and only for someone who explicitly presses "Connect Google
   Drive". Up to 2026-09-03 the footer itself carried a one-line version of
   this that changed text for exactly that person, via `updateColophon()`; that
   inline line (and "Built by Sebastian Poulsen" alongside it) was dropped from
   the footer that day in favor of `privacy.html`'s fuller writeup, already
   linked from the same footer — `updateColophon()` was removed with it rather
   than left as permanent dead code. The promise itself didn't move or weaken,
   just where it's written.)
5. **Every destructive action must be undoable.** Deleting an entry, deleting a
   category, clearing a week, importing over existing data — all go through
   `snapshot()` before mutating. New destructive features do too.

   **Narrow reading since 2026-10-10 (Sebastian's decision, backlog 24):** the
   *persisted* undo stack (`hours-ledger-undo-v1`) is capped at
   `UNDO_PERSIST_MAX_CHARS` = 500,000 characters (string length): the newest
   snapshots that fit are written, never fewer than 1. The in-memory stack (25)
   is not capped. Within a session every destructive action is undoable exactly
   as before. Across a reload, undo is as deep as the cap allows, and with the
   ledger at ~349,000 characters one stored snapshot is ~403,000, so the cap
   keeps exactly ONE step. Why this reading and not a wider one:
   - Every snapshot is a full copy of the ledger, so N persisted steps cost N x
     the ledger, and the cost grows as the ledger does. Uncapped, the key had
     reached 4,340 KB of a 5,169 KB origin shared with another app (hard rule
     10), and neither app could save any more.
   - Options weighed: (A) a size cap on what is written - **chosen**: about ten
     lines, the key's name and shape are unchanged (hard rule 1 untouched, old
     stacks still load), in-session undo stays whole. (B) fewer persisted
     snapshots - rejected: the bound still scales with the ledger (3 x 403,000
     is ~1.2 MB). (C) per-action diffs - would keep every step across a reload
     at a few KB each, but it is a new stack shape and rewrites
     `undoEntriesAsForwardEdits` and the sync-container carry-over (backlog
     22): the largest and riskiest change, for a case nobody has reported
     missing. (D) IndexedDB - makes snapshot/undo/redo async, adds a failure
     mode of the hard-rule-9 kind, and does nothing for the ledger key itself.
   - The floor of 1 is deliberate: a reload must never leave nothing to undo.
     The price is that the cap is a target, not a guarantee: a single snapshot
     larger than 500,000 characters (a ledger over ~430,000) is still stored.
   - An oversized key written by an older version, or by another tab, is shrunk
     at load and again at the top of `persist()`, before the ledger is written,
     so the undo key can never be the reason the ledger's own save fails. The
     shrink only ever makes the value smaller, so it cannot itself hit the quota.
   - **Revisit trigger:** if losing undo-across-reload is felt in real use,
     option C is the next step, as its own design discussion (hard rule 6).
6. **Ask before restructuring.** Propose the change and wait. Do not refactor
   broadly in a session that was asked for a small fix.
7. **No sync operation may remove or overwrite an unacknowledged record.** Every
   syncable record (entries, categories) carries per-record `updatedAt`/`updatedBy`;
   sync decisions are made per-record, never by comparing one timestamp for a
   whole file. A record absent from one side is never treated as a deletion —
   only an explicit tombstone is. This rule is written *before* any sync code
   exists, as a spec to build against, not extracted afterward from an incident —
   see `SYNC-LESSONS.md`, the record of the incident that happened when a sibling
   project (Money Ledger) got this wrong the first time. Nobody who never presses
   "Connect Google Drive" is exposed to any of this — see hard rule 4.
8. **`DEFAULTS`' category ids, names, and colors are frozen once shipped — changing
   any of them requires a migration, the same as hard rule 1.** This isn't
   theoretical: it's the direct cause of a real duplication bug (see the data
   model's sync-fields entry below for the full story). `DEFAULTS`' hex colors
   were re-tuned once already, during earlier palette-validation work, before
   sync existed to make that dangerous. Do it again without a migration and
   every existing install duplicates its own starter categories the next time
   it syncs against a fresh one.
9. **A boolean guard flag must always have a reset path that doesn't depend
   on the async operation it's guarding actually completing.** `flag=true`
   right before an async call, with the only `flag=false` living inside
   that call's own success/callback path, means the flag is stuck `true`
   forever the moment that call simply never calls back — not errors,
   silence. Hit twice in three days on real, reachable code, not a
   hypothetical: `driveSyncApplyingRemote` stuck `true` when `persist()`
   threw (fixed with `try/finally`, since `persist()` is synchronous - an
   exception is guaranteed to unwind through a `finally`), and
   `driveSyncInFlight`/the `connectDrive` button's own `disabled` state
   stuck `true` when Google's account picker was dismissed by closing it
   directly rather than clicking anything inside Google's own flow -
   GIS's `requestAccessToken()` callback only fires on an actual
   completion (a token, or an explicit `access_denied`), never on a
   silent close, so nothing was left to ever flip the flag back
   (`getAccessToken`'s `withGisTimeout` wrapper, added 2026-08-15, closes
   this one - see the backlog batch below). `try/finally` is the right
   tool when the guarded operation is synchronous; a **timeout** is the
   right tool when it's async and the third-party API gives no reliable
   "this will never complete" signal of its own. Audited every boolean
   guard flag in `app.js` against this rule when the second instance was
   found: exactly these two existed, both now safe. Check this rule
   before adding any new one.

   **A fast path is not a substitute for the guaranteed reset, even a
   good one.** `withGisTimeout`'s 25s original backstop made the flag
   technically unstuck, but a real person watching a dead-looking button
   for 25 silent seconds reasonably concludes it's broken — which is
   exactly what happened, twice, on a real device, even after the stuck-
   flag bug itself was genuinely fixed. The fix for *that* isn't a
   shorter number alone: `getAccessToken`'s `armFocusFastPath` listens
   for the parent tab regaining focus (a real OAuth popup closing
   normally hands focus back) and resolves in under a second in the
   common case — but this is a **hint, not the mechanism**. It has two
   known ways to mislead: a false positive (alt-tabbing away and back
   while the picker is still genuinely open looks identical to a close)
   and a total miss (no separate popup window, hence no focus signal at
   all, if this browser ever routes GIS through FedCM instead). Both are
   harmless *specifically because* the timeout backstop's own
   "genuine-but-late success still gets cached" behavior means an
   over-eager fast-path resolution never loses real sign-in work — it
   just means the button re-offers a tap that turns out to be
   unnecessary once the still-open flow finishes on its own a moment
   later. **Do not remove the backstop timeout on the theory that the
   focus fast path already handles this** — the fast path's own
   reliability depends on the backstop catching every case it misses,
   not the other way around. If the backstop is ever removed, the FedCM
   case (no popup, no focus signal) reintroduces the original stuck-
   forever bug from a different angle. The button also now visibly
   reflects the in-flight state itself (`disabled`, "Drive: signing
   in…") rather than looking tappable while silently doing nothing if
   pressed — the same "state lied about itself" shape as `driveConnected`
   /`driveNeedsReconnect` above, just for a shorter-lived state.

   **One more instance of the identical shape, found by real-device
   testing of the fast path itself**: a genuine sign-in completing
   *after* the fast path or backstop had already given up left the
   button reading "Drive: tap to resume syncing" — false — for an
   indefinite window, until an unrelated future tap or a reload
   happened to notice the token `withGisTimeout` had already cached.
   Caching alone isn't the same promise as the UI being honest about
   what just happened. `handleTokenSuccess` closes this: `settle()`'s
   return value distinguishes "this call actually won" from "this
   arrived after something else already resolved it," and on a late
   arrival — with no `cb` left to call, the original caller already
   moved on — it runs `runDriveSync(false)` directly so the button
   catches up immediately instead of waiting for whatever happens to
   trigger the next sync. Every new async resolution path added to this
   flow needs this same question asked of it: not just "does the data
   end up correct" but "does anything visible ever go stale in between."

10. **Every app on this origin shares ONE localStorage quota, and a new tool on
    this domain inherits it.** An origin is scheme + host + port; the path is
    not part of it, so `/Hours-Ledger/`, `/Money-Ledger/` and any tool added
    later under `groundwork-tools.github.io` read and write the same ~5 MiB
    store. (Measured in headless Chrome: 5,242,880 characters, key + value.
    The phone that reported the bug read 5,169 KB when full in DevTools units
    of 2 bytes per character, i.e. roughly half as many characters as Chrome's
    limit; that is the phone's report, not something re-measured in WebKit.)
    Why this is a rule: one app filling the store breaks the others. On
    2026-10-10 Hours Ledger's undo key (4,340 KB of that 5,169 KB) left Money
    Ledger unable to save, and neither app said so (backlog 24). What follows:
    - **Size the worst case before persisting anything new**: how big can it
      get, and who else pays for it? Anything that grows with use (history,
      logs, caches, tombstones) needs a cap or a pruning rule *when it is
      written*, not afterwards. The undo stack was exactly this: up to 12
      full-state copies, no bound.
    - **A write can fail, so failure is a code path**: handle
      `QuotaExceededError` on every localStorage write, and no status line may
      say Saved or Synced when the local write did not land
      (`noteLocalSave()`, `syncedStatusText()`).
    - **A full store still reads.** A failed write probe is not evidence that
      storage is unusable; treating it so opened an empty ledger over readable
      data (backlog 24, the startup probe).
    - **A new tool is not isolated by its own path or repo.** To get its own
      quota it needs its own origin (another host or a custom domain). Until
      then it shares this budget and can starve, or be starved by, the others.
      Keep the matching rule in Money Ledger's `CLAUDE.md` (its rule 11) in step.
    - **Current spend** (2026-10-05 export, characters): Hours Ledger state
      ~349,000; ONE persisted undo snapshot ~403,000 (1.16 x the state); Money
      Ledger ~73,000 (the phone: 143 KB in DevTools units). No per-app
      allotment has been decided; the only enforced cap is the undo cap in the
      narrow reading of rule 5.

## Testing before you claim it works

`selftest.html` runs the app's real logic in isolation (see "How the code is
organised" below) — run it before deploying anything that touches `app.js`, and
say what it reported, not just that you ran it. For anything a script can't
reach, verify manually and say which you actually did:

- Log an entry, reload the page, confirm it is still there.
- Log something that crosses midnight (23:30–07:00) and confirm it splits across
  two days and appears correctly in both.
- Check the week totals still add up after your change.
- Resize below 820px and confirm the day view and the "Log now" button behave.
- Undo something destructive with Ctrl/Cmd+Z.

For sync/merge code specifically: a test lands in the *same commit* as the code
it covers, written and watched to fail against the old code first, not added
afterward as cleanup — this is the specific discipline that was missing for the
first ~24 hours of Money Ledger's sync existing, and it's why both of that
incident's data-loss bugs shipped before any test could have caught them.

For anything touching touch behavior or mobile layout specifically: verify on
a real device via a branch preview *before* merging, not after. Both the
grid's scroll trap and the time input's auto-close were shipped once already
as phone fixes verified only on a laptop — `selftest.html` and a desktop
browser can exercise the JS logic and the DOM, but neither can reproduce real
touch dispatch or a real device's rendering engine (a headless Chromium
sandbox is a different engine from mobile Safari's WebKit, and doesn't
promote layers or dispatch touch the same way — see the item 10 saga in the
backlog for exactly what that gap let through twice). `raw.githack.com` off
a feature branch serves the real files uncached, so a fresh push is testable
within moments — use it for this category of change specifically, not just
whenever convenient.

### Running `selftest.html` headless (what worked, 2026-10-05)

Serve the repo (`python3 -m http.server 8765`) and run Chrome with
`--headless=new --disable-gpu --no-sandbox --user-data-dir=<tmp>
--virtual-time-budget=300000 --dump-dom http://localhost:8765/selftest.html`,
redirected to a file, then read the `id="summary"` div and the
`.row` divs from that file. The summary reads `PASS - 0 failing / N total`,
`FAIL - ...`, or `RUNNING - ... so far`; **only a line starting `PASS` counts**
(2026-10-12 guard: a page whose test chain never started used to print
`0 failing / 0 total`). The page appends a failing `GUARD` row if the finished
run has fewer rows than `EXPECTED_MIN_ROWS` in `selftest.html` (639 when this
was written); raise it in the same commit that adds tests, lower it only on
purpose. A scratch copy that runs only one block will trip the guard by design. A full run takes several minutes, so start it in
the background. Chrome keeps running after it has written the dump, so a
command that waits for it to exit never returns — poll for the output file
instead and parse it directly (then `pkill` the leftover Chrome and server).
macOS has no `timeout`. Do not use the desktop app's built-in browser pane for
the full suite: it throttles timers while hidden and a run can stall for
minutes. To iterate on one block, serve a scratch copy of `selftest.html`
(untracked, delete it afterwards) with `runTests`/`runAsyncTests` swapped out
for just that block; for a mutation check, serve one copy of the app per
mutation on separate ports and run them in parallel.

## Deploy

Push to `main`. GitHub Pages redeploys automatically, usually within a minute or
two, and caches for up to ten. There is nothing else to run.

**Release version (`HL_ASSET_VERSION`, added 2026-10-27).** `index.html` carries one release
string, currently `logbox4`, in two places that must be equal: the `var HL_ASSET_VERSION`
in the bootstrap script at the bottom (it builds `app.js?v=<version>&t=<Date.now()>`) and
the `styles.css?v=<version>` link in `<head>`. **On every release that changes `styles.css`
or `app.js`, bump both** (e.g. `logbox2`, or a date such as `2026-11-03a`), in the same
commit; `selftest.html`'s AV tests fail if they differ or if either is missing. Why: the
stylesheet has no per-load bust, so a device could run new markup with an old stylesheet;
the version in the URL makes the browser fetch it fresh. It only helps if bumped, which is
the "remember to do this" weakness backlog 16.11 rejected for `app.js` - that is why
`app.js` keeps its `Date.now()` and only `styles.css` depends on the bump. GitHub Pages
already revalidates after at most ten minutes, so a forgotten bump costs up to ten minutes
of a stale stylesheet, not permanence.

## What's live and verified

A running note of what's actually been confirmed working, and how — useful
for picking this back up cold. Suite passing is not the same claim as
"seen working on a real device with real data"; both are listed separately
on purpose.

- **Core grid/entries/undo/close-out/review**: covered by `selftest.html`'s
  automated suite (199 tests as of the phase 2 sync merge below), run before
  every change that touches `app.js`. Manually verified on real usage over
  the life of the app (midnight-crossing entries, mobile resize, etc. — see
  "Testing before you claim it works" above).
- **Google Drive sync, phase 1 — entries + categories** (2026-08-14): merged
  to `main` and live. Verified on two real devices (a laptop and a phone)
  with real account data, both directions:
  - Non-sync path on the laptop: clean, no console errors, entries persist —
    confirming the merge changed nothing for someone who never connects.
  - Phone connect: all 14 categories and all four logged weeks intact, one
    Drive file created, three newly-logged entries all reached it.
  - Laptop connect: pulled everything down, including an entry logged a
    minute earlier on the phone.
  - Both directions confirmed live: laptop→phone and phone→laptop edits
    both propagate.
  - The known pre-tombstone resurfacing case (see the data model's
    sync-fields entry on `dedupeCategoriesByName()`) was hit exactly as
    predicted — two already-diverged categories reappeared once on a fresh
    device's first connect — and resolved by deleting them once real
    tombstones exist; confirmed gone for good after a reload.
- **Google Drive sync, phase 2 — weekly verdicts + week close-outs**
  (2026-08-15): merged to `main` and live. Verified on the same two real
  devices, both directions:
  - Verdict set on the phone appeared on the laptop after connect.
  - A verdict cleared on the laptop stayed cleared — the specific case this
    phase existed to get right (an absence must never be misread as "new"
    and resurrected; see hard rule 7).
  - A close-out note written on the laptop appeared on the phone.
  - All weeks and entries stayed intact throughout — no regression to
    phase 1's coverage.
  - A second look at what first appeared to be a duplication (16 categories
    shown vs. 14 expected) turned out to be a stale page, not a bug — the
    live Drive file itself held exactly 14 live categories with the two
    stale ones correctly tombstoned; a reload resolved it. Worth remembering
    this shape specifically: before treating a category-count mismatch as a
    sync bug, check the Drive file directly, since a stale local render can
    look identical to a real duplication from the screen alone.
- **Real-user bug batch** (2026-08-15): merged to `main` and live. Items
  1–9 and 11 confirmed by Sebastian on a real device before the merge —
  item 1 as a closed non-issue (cache artifact), the rest as working
  fixes; item 4 specifically went three real-device rounds (the stuck
  `driveSyncInFlight` flag, the 25s-silence-reads-as-broken UX, the
  late-token-leaves-the-button-lying bug) before it was actually done —
  see `SYNC-LESSONS.md` for why the suite staying green throughout all
  three wasn't evidence either way for that one code path. **Item 10
  (`touch-action:pan-x` on `.gridscroll`) merged unverified, by explicit
  decision** — Sebastian judged waiting on his friend's schedule wasn't
  worth blocking eleven already-verified fixes for a single, isolated
  CSS property whose failure mode is "no change," not breakage. **Update,
  2026-08-17: the friend's device confirmation did land, and it found a
  real regression, not a confirmation** — see the backlog's item 10
  continuation below for the full story (the fix's own `touch-action`
  property was blocking a fresh touch from scrolling the page at all when
  it started inside the grid). Now properly fixed and verified on both
  Sebastian's device and his friend's — see the entry below.
- **Six-item real-user batch — close-out button visibility, Review's FAB,
  close-out sheet outside-click, verdict scale rename, bar hover tooltip,
  weekday ticks removed** (2026-08-16): merged to `main` and live. All
  six confirmed by Sebastian directly on the branch before merge: the
  close-out button correctly disappears once last week is closed; Log
  now hides in Review and returns via Back to log; the close-out sheet
  closes on an outside click while a drag-select-release-outside still
  leaves it open; Increase/Keep/Cut renders in the right order including
  in Review's own tally; the bar's hover tooltip is smooth and positioned
  correctly; the weekday labels/ticks are gone. `selftest.html`:
  259/259, including fail-first-confirmed coverage for the close-out
  button fix and the verdict-scale sync self-heal (a stale un-updated
  device pushing a fresh "compress" now clears within the same sync
  exchange it arrives in, not on a later reload — see the data model's
  verdict-fields entry).
- **Phone scroll trap + time-input auto-close, two regressions from
  earlier fixes** (2026-08-17): merged to `main` and live. Both were
  phone bugs that had only been verified on a laptop the first time
  around — see the process note in "Testing before you claim it works"
  above, added because of exactly this. Verified on **two** real
  devices (Sebastian's and his friend's), via a `raw.githack.com`
  preview off the feature branch before merging: the grid no longer
  traps vertical scroll starting from inside it, stop-and-resume works,
  the original item 10 symptom hasn't returned, horizontal scroll is
  intact at both a 6–24 and a full 24h day range, and the native time
  picker no longer auto-closes on phone at all (desktop keeps closing
  only on the conclusive two-same-segment-digits signal, no timer).
  `selftest.html`: 259/259.
- **Modal scroll lock (iOS Safari)** (2026-08-18): merged to `main` and
  live. See backlog item 17 for the full diagnosis and the design
  decisions (counter-based lock, `overscroll-behavior:contain`,
  `scrollTop` reset on open, the `.scrim`-as-terminator fallback on
  record). Verified via a `raw.githack.com` preview before merging, on a
  real iPhone (Chrome/WebKit) and a laptop: all three original leak
  symptoms fixed, outside-tap-to-close still works, the on-screen
  keyboard doesn't interfere, repeated open/close is stable, the grid's
  drag-to-log is unaffected, and the close-out sheet's nested scroll
  behaves correctly. `selftest.html`: 292/292.
- **Weekly verdicts silently reverting, compress-sweep toast, undo
  coverage** (2026-08-18): merged to `main` and live. See backlog item 18
  for the full diagnosis, including a real fix that only turned out to
  be a partial one on first pass (a test-harness race patched at two
  call sites, then found to affect four more and fixed at its actual
  source). Verified before merge: the real Drive file and both real
  devices' local storage checked directly and found clean of the stale
  `"compress"` records that caused this; undo confirmed on a real device
  across every category in a real week, all deselecting correctly with
  no reappearance. `selftest.html`: 302/302, re-run three times for
  flakiness and fail-first re-confirmed with the corrected test harness.
- **Weekly verdicts silently reverting, take two — the real root cause**
  (2026-08-19): merged to `main` and live. The fix directly above turned
  out to be real but incomplete — see backlog item 18's continuation
  below for the full trace (found via live instrumentation against a
  real Drive account, not code reading) and the actual root cause (a
  tombstone-collision bug in `setVerdict`/`flattenVerdicts`/
  `mergeRecords`). Verified by Sebastian against his real account: all
  three original symptoms fixed and holding, undo confirmed working, and
  the new one-time migration caught and resolved real collisions live
  against his actual Drive data (visible in the console log — category
  ids `false2c`, `xpk30a7`, `nq4jy4v`, `9kp6uh7` all resolved correctly).
  `selftest.html`: 317/317.
- **Org transfer, SebPoulsen → Groundwork-tools** (2026-09-05): repo
  transferred and all hardcoded links (OG images, README, cross-links,
  sync scripts) updated accordingly. Google OAuth authorized origins
  updated to `groundwork-tools.github.io` (old `sebpoulsen.github.io`
  origin removed after real-device sync confirmed working on both apps).
  As reported by Sebastian — the OAuth console change and the
  real-device confirmation happened outside this tool session, so
  they're recorded here on his word, not independently verified from
  here.
- **Eager expired-Drive-token detection** (2026-09-06): merged to `main`
  and live. See backlog item 21 for the full trace. Both fixes confirmed
  by Sebastian via real-browser localhost testing before merge: (1) an
  expired token is now detected immediately on page interaction —
  actually faster than expected, before an explicit reload — and the
  account picker opened on the first tap; (2) tab-refocus detection
  works — returning to a tab whose token lapsed while backgrounded
  showed "tap to resume syncing" immediately, the picker opened on the
  first tap, and the sync completed afterward. The phone-specific
  touch/visibility path wasn't separately device-tested (real Drive
  OAuth only works from the live origin, not a branch preview) — the
  localhost real-browser check on the same code paths was accepted as
  sufficient. `selftest.html`: 369/369.
- **Full localStorage incident** (2026-10-10): merged to `main` (`03355d9`) and
  live; **closed**. Verified by Sebastian on a real iPhone (Chrome) on the real
  origin with Drive connected: Hours Ledger loads real data with no red box and
  a new entry saves and survives reload; Money Ledger logs an expense with no
  "Not saved" toast and it survives reload (the original symptom); sync reached
  the laptop in both directions. Not verified: the undo key shrinking on the
  real phone, local-only users on the real origin, preset 2, Safari. Full
  diagnosis, the fixes and the ran-versus-not record: backlog item 24.
  `selftest.html`: 0 failing / 575. Open follow-ups: items 25, 26 and 27.
- **Export week** (2026-10-12): merged to `main` (`4e073b8`) and live; full
  design, schema and mutation record: backlog item 28. `selftest.html`:
  `PASS - 0 failing / 647 total` on the merged `main` before the push.
  - *Verified on the live site (ran, this session):* the new code was served
    (checked with cache-busting requests, then in a fresh browser-pane profile
    with empty storage, not a literal incognito window); the "Export week" button
    sits next to "Export a copy"; the click produced
    `hours-ledger-week-2026-10-12.json`; the file has exactly the nine agreed
    top-level keys; `definitions.verdict` ends "Any other stored value is
    exported as null." and `definitions.dst` is the date-free wording; no
    `fetch` call fired during the click. The download was intercepted to read
    it, so this run did not test a browser writing the file to disk.
  - *Real phone (reported by Sebastian, 2026-10-12; recorded on his word, not
    observed from this tool):* on the live site the Export week button saved a
    downloadable file on his phone.
  - *First real use, as reported by Sebastian (not observed from this tool):*
    the export of week 2026-10-05 (162 entries) was recounted independently with
    a per-minute oracle and matched with zero mismatches in entries, per-day
    totals, week totals and all 19 category totals. He also checked the app's
    category panel against the file by hand and it matched, and an agent audit
    of the file reproduced the same totals. This is the first evidence on real
    data, as opposed to the suite's fixtures.
  - *NOT verified:* the midnight, overlap and verdict cases against live data
    (the suite covers them with fixtures; the real week above is evidence for
    totals and counts, not for those cases); the two daylight-saving days; a
    literal incognito window.
- **Daily close-out / day highlights** (2026-10-20): merged to `main` as `0b852ef`
  and pushed; see backlog 29. Only what was actually run after the deploy:
  - *Ran:* polled `https://groundwork-tools.github.io/Hours-Ledger/app.js` with a
    random cache-busting query string every ~10 s; the first four polls (until
    18:54:32 UTC) returned the old code, the fifth (18:54:43) the new, under a
    minute after the push at 18:53:52. Then compared SHA-256 of the live files with
    the merged repo files: `app.js`, `index.html` and `styles.css` match
    byte-for-byte (`3174afab...`, `fe65e7ec...`, `b0f02bba...`). The live `app.js`
    contains `undoDayHighlightsAsForwardEdits`, `attachDayPreview`,
    `flattenDayHighlights`, `saveDayHighlight` and `openDay`; the live
    `index.html` contains `dayScrim`, `dayTip` and `closeoutHighlightsField`.
  - *Not yet verified:* see "Not yet verified" under backlog 29. None of it is
    marked verified.

---

## The data model

```js
{
  version: 2,
  settings: { startHour: 6, endHour: 24 },
  categories: [ { id, name, color } ],
  entries: {
    "2026-07-27": [ { id, label, cat, start, end } ]   // start/end = minutes from midnight
  },
  weeklyVerdicts: {
    "2026-07-27": { categoryId: 'increase'|'keep'|'cut' }   // keyed by that week's Monday
  },
  weekCloseouts: {
    "2026-07-27": { note: string, closedAt: isoString }   // keyed by that week's Monday
  },
  dayHighlights: {                                        // optional; absent on older ledgers
    "2026-10-20": { text: string, updatedAt?, updatedBy? } // keyed by real date, <= 140 characters
  },
  deletedDayHighlights: { "2026-10-20": { updatedAt, updatedBy, deletedAt } }  // tombstones, sync only
}
```

- Entries are keyed by real date, so every week ever logged is retained.
- `cat` may be `null` — an uncategorised entry is deliberate, not an error state.
- Times are minutes since midnight, `0`–`1440`. Never store strings.
- A verdict is per category *per week* (keyed by that week's Monday), not global —
  cutting a category one week doesn't cut it the next. The weekly review view
  shows whichever verdict is set on the most weeks, ties shown as `"keep/cut"`
  etc., blank if none of the visible weeks have one set. A category with no key
  under a given week just means no verdict was chosen that week.
  Stored values are exactly `increase`, `keep` or `cut`; the pre-rename
  `compress` is cleared on load, import and undo/redo and swept on sync
  (backlog item 18), and any other string counts as no verdict on screen and
  in Export week.
- A close-out is keyed the same way, one per week, written only when the user
  actually closes that week out. `note` is a single optional freeform line —
  there is deliberately no separate notes-browsing view; it only ever surfaces
  back inside that week's own close-out sheet. Only a week strictly before the
  current one can ever be opened for close-out (see `openCloseout()` in
  `app.js`) — the ritual looks back at a finished week, never judges one still
  in progress.
- A day highlight (backlog 29, branch `feature/day-closeout`, not merged) is one
  optional single line of text per calendar day, at most 140 characters
  (`DAY_HIGHLIGHT_MAX`, counted in code points). Both `dayHighlights` and
  `deletedDayHighlights` are new top-level keys: a state without them reads as
  "no highlights" (`migrateDayHighlights()` runs on load, import and undo/redo),
  `hours-ledger-v2` and every existing field are unchanged (hard rule 1), and old
  code that re-saves a state keeps the unknown keys. Stamped with
  `updatedAt`/`updatedBy` at EDIT time, but only once the device has sync fields
  (`state.deletedEntries` exists, the `removeEntry` gate); a never-connected
  device stores just `{text}` and `migrateSyncFields` stamps it at first connect.
- Device-local, outside the ledger: `hours-ledger-unsynced-v1` = `{n, since}`, the number of saves Drive has not confirmed (backlog 36).
  Never in `hours-ledger-v2`, never pushed, removed when it reaches 0.
- Undo history lives separately under `hours-ledger-undo-v1`: up to 12 states are
  written, but only the newest that fit 500,000 characters (never fewer than 1) -
  see the narrow reading under hard rule 5. The in-memory stack holds 25.
- **Sync fields exist only once a device has connected Google Drive sync at
  least once — a device that never does sees none of this, ever.** Once
  connected, every entry and category gains `updatedAt` (ISO string) and
  `updatedBy` (a `DEVICE_ID`, itself in its own untracked localStorage key,
  never part of synced state); two new top-level maps, `deletedEntries` and
  `deletedCategories`, hold tombstones (`{id, date?, updatedAt, updatedBy,
  deletedAt}`) for anything removed after that point — a deleted record is
  never just omitted, because an omission and an intentional delete look
  identical to a merge that has no other way to tell them apart. See
  `migrateSyncFields()`/`syncEngine()` in `app.js` and `SYNC-LESSONS.md` for
  the reasoning; hard rule 7 is the constraint this data shape exists to
  satisfy.
- **Categories from two devices that have never shared an id are reconciled by
  name alone** — `normalizeName()` (trimmed, lowercased) then
  `dedupeCategoriesByName()`, run in `syncEngine()` immediately after the
  ordinary id-based merge, on the merged result. This is a deliberate
  *reversal* of the checkpoint-1 design, which matched on exact name **and**
  color and refused anything less, on purpose — "err toward under-merging":
  a missed match just leaves two visible categories to sort out by hand,
  while a wrong match silently reassigns real entries, so the checkpoint-1
  design took the safer failure mode. That held up under extensive testing —
  until real second-device testing (not synthetic tests) surfaced a genuine
  duplication bug: 8 identically-named default categories duplicated on a
  second device's first connect. The cause wasn't seeding or id randomness —
  it was that `DEFAULTS`' colors had actually changed across this app's own
  history (the earlier palette-validation pass), so a months-old install and
  a freshly-seeded one disagreed on hex color for every untouched default,
  and exact name+color matching correctly refused to merge them. The
  circumstances that justified "err toward under-merging" no longer held:
  color is a display preference the user can change with a hue slider at
  any time, never a stable identity signal, and — once hard rule 8 fixes
  `DEFAULTS`' ids and colors going forward — the only records left for this
  path to ever see are genuine user-created name collisions, which is a
  narrower, more acceptable risk than the duplication that was actually
  shipping. Matching is case/whitespace-insensitive because real data
  contains exactly this kind of variance (a category literally named
  `"Errands / Shower "`, trailing space and all, that must still match
  `"errands / shower"`). Two decoupled tie-break rules, not one: the
  surviving **id** is whichever record is *older* (minimizes churn — a
  freshly-migrated device's records get stamped "now" during migration, so
  "newest wins the id" would flip the survivor practically every time a new
  device connects, the opposite of the goal), while the surviving
  **name/color** come from whichever record was updated most *recently*
  (display fields should reflect the latest real edit, same as everywhere
  else in this app). Because this is one always-on mechanism rather than a
  one-time reconciliation step, it doubles as an automatic, idempotent
  self-heal for categories that had already diverged before this fix
  existed — no manual repair action needed, it collapses on the very next
  ordinary sync. Every merge it performs is logged via `console.log`
  (category name, surviving id, merged-away ids, entries reassigned) so a
  total that looks wrong can be traced without a UI.
- **`driveConnected` (boolean) lives inside `state` itself, not a separate
  key like `DEVICE_ID`** — so it is saved and snapshotted with everything
  else, **but undo/redo never restore it**: `applyState()` keeps the current
  device's value, in both directions (decision 2026-10-05, see backlog item
  22's follow-up). It is device state — "is *this* device syncing" — not
  ledger state. The earlier design had undoing "before Drive connect" (the
  snapshot `connectDrive()` takes first) disconnect the device, on the
  theory that it should revert the whole operation; in practice it left the
  button saying "Drive: synced" with sync silently off. It never travels to
  Drive; the payload `syncEngine()` builds only ever contains categories,
  entries, verdicts, and close-outs.
  An imported file's `driveConnected` is deliberately never honored on
  import, even if the file says `true` — see the import handler in
  `app.js` — so opening an arbitrary backup can never silently resume a
  background network sync. When that import turns an actually-connected
  device's `driveConnected` from `true` back to `false`, `importBackupJson()`
  says so on the Drive button itself (`"Drive: disconnected after import —
  reconnect to resume"`) rather than leaving it on whatever it said before —
  found from real usage, the same silent-desync shape as the sync-on-load
  fix above: local saves keep working normally, so nothing else on screen
  would have hinted that Drive had stopped hearing about them. Only fires
  when there was a real connection to lose; importing into a device that
  was never connected leaves the button on its correct default.
- **`driveNeedsReconnect`/`driveReconnectAttemptedThisSession` (both
  in-memory only, never persisted, reset on every load)** exist for the
  same silent-desync shape one more time, from a third direction: a Drive
  access token silently expiring (~1hr life) mid-session, on a device that
  still looks fully connected. Without this, the automatic sync paths
  (page-load catch-up, the post-edit debounce) would either open an
  interactive Google account picker with no click behind it (the actual
  bug — see the backlog batch below) or, once that's closed off, would
  otherwise just quietly stop reaching Drive with nothing on screen to
  say so, the same "entries save locally, nothing hints they've stopped
  syncing" shape as the import and `driveSyncApplyingRemote` fixes above.
  `driveNeedsReconnect` flips the `connectDrive` button to a visible
  "Drive: tap to resume syncing" state instead of failing silently; a
  capture-phase `pointerdown` listener on `document` resolves it from
  whatever the user taps next anywhere in the app — deliberately not a
  dedicated button, since requiring one defeats the point of a ledger
  that's supposed to stay out of the way. Both fields are session-scoped
  on purpose, same as `driveSyncInFlight`: a fresh load always starts
  clean, and a dismissed/failed attempt only suppresses auto-retry for
  that one episode, not forever, so a later, separate expiry can still
  resolve itself smoothly.
- **Undo/redo of entries is a forward edit, and does persist and push
  (reverses the earlier "known, accepted gap: undo/redo doesn't trigger a
  Drive push").** That gap was deliberately accepted while undo only ever
  swapped state wholesale, because the reverted content went up with the
  next sync anyway. It stopped being acceptable once undo had to write
  tombstones (see backlog item 22): an undo that creates a tombstone is a
  real edit, so it has to be durable and reach other devices like any
  other. `applyState()` now calls `persist()` when `driveConnected`; a
  never-connected device skips it and behaves exactly as before. Snapshots
  stay full-state (`hours-ledger-undo-v1` is unchanged, old stacks still
  work) — the diff against the current entries is computed at apply time,
  see `undoEntriesAsForwardEdits()`.
- **Weekly verdicts and week close-outs sync too, as of the phase 2 work
  (see the backlog)** — `weeklyVerdicts`/`weekCloseouts` are nested maps
  keyed by week with no record ids of their own, a different shape from
  entries/categories, so their sync unit is a composite key instead:
  `weekIso+"|"+categoryId` for a verdict, `weekIso` alone for a close-out.
  A verdict's live value is a bare string, so its sync metadata can't live
  inline the way it does on an entry or category — it lives in a side
  table, `verdictMeta`, keyed by that same composite key. `verdictMeta` is
  never itself read as a signal that a record exists — `flattenVerdicts()`
  only ever iterates `weeklyVerdicts` (live) and `deletedVerdicts`
  (tombstones), and only *consults* `verdictMeta` to enrich a record it's
  already decided to emit — so a stray or stale `verdictMeta` entry can't
  cause a wrong merge decision. The invariant `migrateSyncFields()`
  maintains is stricter than "don't misread garbage," though: a
  `verdictMeta` entry is pruned whenever there's no live verdict behind it,
  even if a tombstone exists — a tombstone carries its own
  `updatedAt`/`updatedBy`, so a lingering `verdictMeta` copy for the same
  key would just be a second, potentially disagreeing, source of truth for
  the same fact. Verdicts get real tombstones (`deletedVerdicts`) because
  clearing one — tapping the same verdict button twice — is a real,
  reachable delete path today. Close-outs don't: their leaf
  (`weekCloseouts[weekIso]`) is already an object, so `updatedAt`/
  `updatedBy` go inline, same as entries/categories, and there's no
  tombstone container because no delete/reopen-to-clear path exists for a
  close-out yet — if one is ever added, tombstones get designed alongside
  it then, same rule as always, not retrofitted and not built ahead of
  need. `dedupeCategoriesByName()` also remaps any verdict pointing at a
  category id that loses a name-collision merge, the same way it already
  remaps `entries.cat` — required, not optional, once verdicts sync:
  without it, a verdict silently orphans on a dead category id the next
  time two devices' same-named categories collapse to one survivor. When
  that remap causes two verdicts (one from each side of the collision) to
  land on the same composite key, they're resolved by folding them
  through `mergeRecords()` itself, pairwise — the same six-case logic,
  including last-write-wins, rather than inventing a second conflict rule.

Three files: `index.html` (markup only), `styles.css`, and `app.js` — a single
IIFE containing storage → dates → time helpers → sync engine → Drive OAuth →
Drive network calls → entry CRUD → render → colour → modal → grid interaction
→ rail (category delete-with-reassignment lives here) → nav/tools → weekly
review → weekly close-out → Drive connect flow & ongoing sync.

It was one file because it originally had to survive being downloaded. It is
hosted now, so that constraint is gone, and it has already been split. `selftest.html`
(never linked from the real app) exercises the app's real logic in isolation via
a `TEST_MODE` switch — open it by hand before deploying anything that touches
`app.js`. `sync-dryrun.html` (same isolation, also never linked) runs migration
and a first push/pull against a copy of a real export, entirely inside
`TEST_MODE` storage — see the Google Drive sync backlog item and
`SYNC-LESSONS.md` for why this exists as its own tool rather than folded into
`selftest.html`'s automated suite (it's a manual, one-real-file-at-a-time check,
not a repeatable assertion).

## Design constraints

The look is deliberate — accounting ledger paper. Do not drift toward generic
dashboard styling.

- Paper `#FAFAF7`, ledger stripe `#E8EFE6`, ink `#16211B`, rule `#C2CDC1`,
  muted `#6C7A70`, grey `#9AA5A0` (uncategorised only). Flag red `#B23A2F` is
  still the fixed color for destructive actions (delete buttons, etc.) and is
  Drift's own shipped default color — but as of the color picker redesign
  (2026-08-20) it is **no longer a reserved hue category colors must avoid**.
  This reverses the line that used to read here ("flag red ... destructive
  and Drift only"). Reasoning, recorded because it's a real reversal, not a
  quiet drift: the original reservation copied a pattern from apps where red
  means "wrong" (over budget, an error state) — Hours Ledger has no such
  state anywhere. It's a plain logging tool, not a budget with an over/under;
  Drift is just unlogged time shown plainly, not a flagged bad outcome, and
  it's a normal category like any other that a user can recolor or delete
  same as any of the defaults. Nothing in this app needs a warning color
  reserved to warn about anything, so no hue needs to stay off-limits. The
  picker's presets are Google Calendar's 24 event colors, red included (`PALETTE`
  in `app.js`, backlog 43).
- **Text on a block in the week grid is always white**, on every color (Sebastian, 2026-12-31).
- Type: Archivo for display, Spline Sans Mono for anything numeric or label-like.
  Numbers are always monospaced.
- Square corners everywhere. No border-radius, no drop shadows except the one on
  the mobile button.
- The grid itself stays plain. Decoration goes around it, never in it.
- The 168-hour bar at the top is the signature element. Unlogged time renders as
  visibly blank, not hidden and not excluded from the denominator. That discomfort
  is the product working as intended — do not "fix" it.

---

## Backlog, roughly in order

1. ~~Split into three files.~~ Done.
2. **Offline support.** A service worker so it opens on the train with no signal.
   Deliberately deprioritized for now (not a workflow gap for the current user) —
   still worth doing eventually, not a dead item. **Interacts with backlog item
   16.11**: `app.js` is now deliberately never browser-cached (a `?v=`+`Date.now()`
   bust on every load, to close a stale-JS bug that had cost three separate
   debugging sessions) — a service worker's own cache strategy for offline use
   has to be designed against that decision on purpose (e.g. the service worker
   itself becomes the one place `app.js` gets cached, with its own explicit
   invalidation on deploy) rather than either fighting the no-cache bootstrap or
   silently reintroducing the staleness risk item 16.11 exists to close. Read
   that item's reasoning before starting this one.
3. ~~Weekly review view.~~ Done — last 4 weeks side by side, paged by full 4-week
   windows, majority verdict per category, % of that week's logged time per cell.
4. **Ideal-week layer.** A second grid where chosen blocks are placed first and
   everything else fits around them. This was in the original design and never got
   built. Arguably the whole point.
5. ~~Touch drag on the grid.~~ Done, including auto-scroll near the screen edge
   while dragging.
6. **Duplicate a week** as a starting point for the next one.
7. **Expand the color palette.** More options beyond the current 8 validated
   presets/hue-slider range. Low priority — a someday item, not a workflow gap.
8. **Account system + cross-device sync.** A genuine architectural pivot, not
   a feature — needs a backend, auth, and a database, and turns "no accounts,
   nothing leaves your browser" into "true unless you opt in." This directly
   conflicts with hard rules 2 and 4 above; if it moves forward, revisit those
   rules explicitly rather than quietly break them, and keep local-only mode
   working for anyone who doesn't want an account.
9. **Native app store listing.** Probably a wrapped version of the existing
   web app (e.g. Capacitor) rather than a rewrite — only worth it if push
   notifications or app-store discoverability specifically matter. Depends on
   item 8: a phone app and a laptop both need the same sync layer underneath.
10. **Energy-level tracking.** An hourly energy check-in, separate from the
    time log, to spot patterns between energy and task timing. Real risk of
    scope drift — this is a different axis of data (how you felt, not what you
    did). If built, keep it a clearly optional layer beside the grid, not
    merged into it, or treat it as its own separate experiment entirely.
11. ~~Weekly close-out ritual.~~ Done — a "Close out last week" entry point
    (masthead button, a Monday-only banner that's gone by Tuesday, and
    reopening a past week from Review) that shows that week's totals with
    verdict-setting, exactly where its unlogged time fell, and one optional
    freeform note. Only ever opens a week that's actually finished, never the
    one still in progress. Added outside the numbered order above after an
    explicit "is this actually needed or will it cloud the purpose" check —
    kept deliberately narrow (no notes-browsing view, no required action) so
    it stays a look-back ritual and not a second product.
12. **Google Drive sync.** Shipping in two phases — tracked here explicitly
    because "sync is done" reading as "everything syncs" is exactly what let
    the phase 2 gap go unwritten-down the first time.
    - **Phase 1 (entries + categories): ~~done~~ — merged to `main` and live
      since 2026-08-14.** What shipped: the per-record merge engine (see hard
      rule 7, `SYNC-LESSONS.md`), an opt-in connect flow (a "Connect Google
      Drive" button — nothing before that click touches Google, an OAuth
      script, or the network), name-based category dedup for devices that
      have never synced before, including an automatic self-heal for
      categories that already diverged (see hard rules 7–8 and the data
      model's sync-fields entries), and a delete-with-reassignment picker so
      a duplicate category never has to be resolved by hand-editing entries.
      Verified against a real Google account across two real devices, both
      before and after the merge — see "What's live and verified" above for
      the full post-merge check. Genuinely conflicts with hard rules 2 and 4
      for anyone who opts in — both rules now carry the exact carve-out (see
      hard rule 4's note and the data model section's sync-fields entries)
      rather than being quietly broken.
    - **Phase 2 (weekly verdicts + week close-outs): ~~done~~ — merged to
      `main` and live since 2026-08-15.** Deliberately excluded from phase 1
      — `weeklyVerdicts`/`weekCloseouts` are nested maps keyed by week with
      no record ids, a different shape from entries/categories, and that
      exclusion was a real scope decision made at phase 1's design time, not
      an oversight discovered later. Composite key (`weekIso|categoryId` for
      verdicts, `weekIso` alone for close-outs) reuses `mergeRecords()`
      unmodified. Verdicts get a `verdictMeta` side table (metadata can't
      live inline because a verdict's live value is a bare string, not an
      object) plus real tombstones (`deletedVerdicts` — clearing a verdict by
      tapping it twice is a real, reachable delete path today). Close-outs
      get `updatedAt`/`updatedBy` inline (their leaf is already an object)
      and no tombstones (no delete/reopen-to-clear path exists yet — same
      rule as always, tombstones get designed *when* that capability is
      added, not before). Also required: `dedupeCategoriesByName()` extended
      to remap verdicts pointing at a category id that loses a name-collision
      merge, the same way it already remaps `entries.cat` — otherwise a
      verdict silently orphans on a dead category id, the same invisible-loss
      shape phase 1 kept finding. Verified on two real devices, both
      directions — see "What's live and verified" above.
13. **Friend's laptop feedback.** A friend is using Hours Ledger day-to-day
    on a laptop and has feedback on things that need attention. Specifics
    not yet gathered — placeholder so it isn't lost; fill in and re-slot
    into the ordered list once the actual items are known.
14. **Web app manifest logs two console warnings** — `"Manifest: property
    'start_url' ignored, URL is invalid"` and the same for `'scope'`. The
    manifest is built as a blob URL at runtime, so relative paths in it can't
    resolve against it. Harmless today (nothing currently depends on either
    field), but it affects Add to Home Screen, which needs a resolvable
    `start_url` to install as anything more than a bookmark. Not urgent —
    noted from real usage on the live site.
15. **Tombstone accumulation.** *(Dated follow-up with growth numbers and a
    runway estimate: item 27.)* `deletedCategories`/`deletedVerdicts` (and
    to a lesser extent `deletedEntries`) only ever grow — nothing currently
    prunes an old tombstone. Observed for real: one real Drive file holds
    roughly 40 tombstones against 14 live categories after phase 1 and
    phase 2 testing. Harmless at this size (nothing reads them but the merge
    engine itself), but the file has no ceiling. Genuinely open question, not
    a known answer yet: is there a safe point at which an old tombstone can
    be dropped — e.g. once every device sharing a file has demonstrably seen
    it (how would that even be confirmed, with devices that sync
    intermittently and no server to track "last seen" per device?) — or does
    any pruning rule reintroduce exactly the resurrection risk tombstones
    exist to prevent (hard rule 7)? Needs its own design discussion before
    any code, same discipline as phases 1 and 2 — not a quick fix.

16. **Real-user bug batch (reported 2026-08-15) — ~~merged to `main`,
    live~~.** One real friend using Hours Ledger day-to-day on a laptop,
    plus Sebastian's own list. Items 1–9 and 11 confirmed by Sebastian on
    a real device before merging — see "What's live and verified" above.
    **Item 10 is the one exception**, merged unverified by explicit
    decision rather than blocked on the friend's schedule for a single,
    low-risk CSS property; still needs his confirmation to count as done
    by this file's own standard, same as everywhere else here.
    - **(1) "Also put it on" — investigated, not reproduced, confirmed
      closed.** Static reading found the `fDay`-change/`saveSheet`
      fallback logic already correct. Built an actual repro instead of
      trusting that reading: ran the full suite headless (0/199 failing)
      via a real Chrome binary, then added two direct assertions on the
      Repeat toggle's own `aria-pressed` state (not just the save outcome,
      which an existing test already covered) for the exact scenario
      reported — Monday deselects, Tuesday should auto-select. Both pass
      against current code. Per the standing rule this project already
      follows for a passing repro: not fixed, because nothing was broken.
      **Confirmed by Sebastian on a hard-refreshed browser: picking
      another day does auto-select it.** Cache artifact, not a bug — this
      exact shape is the reason item 11 below exists. Closed; the two new
      assertions stay in as permanent regression coverage.
    - **(2) Add entry (laptop) only filled one hour forward — fixed.**
      `addBtn`'s handler always set `end = start + 60`; the FAB's handler
      already anchored `end` to the real current time on today. Extracted
      the FAB's logic into a shared `defaultEntryTimes(dateStr)` and had
      both `addBtn` and `fab` call it, so the two entry points can't drift
      apart again — also folded in `addBtn`'s existing 23:30 clamp on the
      last entry's end, fixing a latent zero-length-entry edge case that
      existed in both copies once a day's last entry runs to exactly
      midnight. New real-clock `selftest.html` cases, same pattern as the
      FAB's own existing clock-dependent tests.
    - **(3) "Add a break" full-width click target — fixed.** `.breaktoggle`
      is a `<label>` that was `display:flex`, stretching to the sheet's
      full width; a label toggles its checkbox on a click anywhere in its
      own box. Swapped to `display:inline-flex` so only the checkbox and
      text are clickable. CSS-only.
    - **(4) Interactive OAuth without a click — fixed, and expanded beyond
      the original ask.** Confirmed the automatic sync paths (page-load
      catch-up, post-edit debounce) could reach the real
      `requestAccessToken()` with no gesture at all, whenever the cached
      token (~1hr life) had expired — the root cause of the phone/Amazon
      incident. Sebastian rejected a dedicated-button-only fix as adding
      friction; what's built instead: `getAccessToken(cb, interactive)`
      now refuses to call `requestAccessToken()` when `interactive` is
      false, and a capture-phase `pointerdown` listener on `document`
      resolves a pending reconnect from *whatever the user taps next,
      anywhere in the app* — not a dedicated button. `pointerdown` (not
      `click`) specifically because the grid's own touch handlers call
      `preventDefault()` on `touchend` in several places, which suppresses
      the synthetic `click` that would otherwise follow, so a click-based
      listener would have silently never fired for a tap on the grid
      itself — the single largest tappable surface in the app. Excludes
      the `connectDrive` button (has its own handler) and won't reprompt
      again this session after a dismissed/failed attempt until a token is
      actually obtained (`driveNeedsReconnect`/
      `driveReconnectAttemptedThisSession`, both in-memory only). The GIS
      script is pre-warmed on page load (the same inert JS-library fetch
      that already happened unconditionally before this change — no
      account interaction, nothing shown) so the eventual
      `requestAccessToken()` call runs synchronously off the real tap
      rather than behind an async script-load gap, which is what actually
      determines whether a browser treats a popup as gesture-backed.
      Verified by construction, not just by reasoning: grepped afterward
      and confirmed `requestAccessToken()` has exactly one call site
      (inside `getAccessToken`'s interactive branch) and
      `getAccessToken(..., true)` is only ever reached from the
      `connectDrive` button's own click or the pointerdown listener — no
      timer, no page-load path reaches it, by construction rather than by
      promise. `selftest.html` covers the listener's gating (fires on a
      real tap, excluded on the `connectDrive` button itself, doesn't
      reprompt twice in one episode) under `TEST_MODE`'s always-succeeds
      fake token; the interactive popup itself isn't testable that way by
      design (see `SYNC-LESSONS.md`) and needs a real connected device.
      **Real-device testing (2026-08-15) found a second, worse bug in
      this same flow**: dismissing the account picker by closing it
      directly (not clicking anything inside Google's own UI) left the
      `connectDrive` button doing nothing at all afterward — no popup, no
      reaction, permanently, until a full reload. Root cause: GIS's
      `requestAccessToken()` callback only fires on an actual completion
      (a token, or an explicit `access_denied`), never on a silent close,
      so nothing ever reset `driveSyncInFlight` back to `false` -
      `runDriveSync`'s own first line then blocked every future call,
      including the button's manual retry. Same class as
      `driveSyncApplyingRemote`'s earlier fix, now written up as hard
      rule 9. Fixed with `withGisTimeout()`, a wrapper guaranteeing
      `getAccessToken`'s callback fires exactly once regardless of
      whether GIS's own callback ever does (25s timeout; a genuine-but-
      late success past that window is still cached, so the very next
      attempt just works instead of prompting again). This also silently
      fixes a second, previously-unreported instance of the identical
      bug: `connectDrive`'s own first-ever-connect flow disables the
      button and only re-enables it inside the same never-guaranteed
      callback. Fail-first verified: a `TEST_MODE`-only hang simulation
      (`setTestHangToken`) reproduced the stuck flag against the
      pre-fix code (1/218 failing, the intended assertion), then passed
      once the timeout wrapper was added (0/218 failing).
      **Deliberate reproduction, precise**: get the button into "Drive:
      tap to resume syncing" (expire the cached token, then let an
      automatic sync attempt run), tap anything to raise the picker, then
      close the picker using the browser/OS's own close control — the
      window's X, a back-gesture, swiping it away — specifically *not*
      a "Cancel" or "Deny" link if Google's own screen offers one, since
      that path *does* fire the callback (with `access_denied`) and
      doesn't reproduce this. Pre-fix, the button goes permanently dead.
      **Confirmed working by Sebastian on a real device**, but the 25s
      wait itself was reported as broken, twice — silence for 25 seconds
      after a tap is indistinguishable from dead, so the fix wasn't
      "correct" until it was also fast and honest about its own state.
      Landed together, not separately (see hard rule 9's own addendum
      for the full reasoning): the backstop dropped to 10s (safe to
      shorten because a genuine-but-late success still gets cached
      regardless of the timeout — see `withGisTimeout`'s doc comment);
      `armFocusFastPath` resolves the common explicit-dismiss case in
      under a second via the parent tab regaining focus, as a hint
      layered in front of the backstop, not a replacement for it; and
      the button itself now shows `disabled`, "Drive: signing in…" for
      the duration of a live attempt, so a tap during that window simply
      can't happen rather than silently doing nothing — no toast needed,
      since a real `disabled` button never dispatches `click` at all.
      **What's automated vs. what needs a real device**: the guard-flag
      fix, the shortened backstop, the button's disabled/text state
      during an attempt, and the focus listener's own wiring (via a
      synthetic `focus` event dispatched at the real registered
      listener, distinguished from the backstop by a `viaFocus` flag on
      the resulting error rather than by timing, since headless virtual-
      time runs can't measure wall-clock elapsed time reliably) are all
      covered by `selftest.html`. What can't be: whether a *real* popup
      closing in a *real* browser actually fires a real `focus` event
      reliably enough to matter, which only a real device can confirm.
      Manual check: reach "Drive: signing in…" (expire the cached token,
      trigger a reconnect attempt), close the picker with the window's
      own X, and confirm the button flips to "Drive: tap to resume
      syncing" in well under a second rather than the old 10s wait.
      Deliberate false-positive check for the backstop specifically:
      reach "Drive: signing in…" again, but this time **don't close the
      picker** — alt-tab/Cmd-tab away to a different application entirely
      and back. The fast path should fire from the refocus alone (the
      button flips to "tap to resume" almost immediately) even though
      the real picker is still genuinely open in the background; then
      actually complete the sign-in in that still-open picker.
      **Confirmed by Sebastian, twice, real device**: no data was lost —
      the token really was cached — but the button stayed on "tap to
      resume syncing" indefinitely afterward, only updating once he
      tapped again or reloaded. `handleTokenSuccess` (added 2026-08-15)
      closes this: a late-arriving real success now runs
      `runDriveSync(false)` itself when nothing else is left to call it
      forward, so the button catches up to "Drive: synced" on its own
      within moments of the sign-in actually completing, not on the next
      unrelated trigger. Automated this time (`selftest.html`'s
      `setTestLateSuccessMs`, exercising the real `handleTokenSuccess`),
      fail-first confirmed (2/231 failing with the catch-up call
      disabled, 0/231 with it restored) — the false-positive repro above
      still needs a real device to confirm the button visibly catches up
      in practice, not just that the test suite is satisfied.
    - **(5) Drag-selecting text in the entry sheet closed the sheet —
      fixed.** `scrim`'s `click` listener checked `ev.target===scrim`, but
      a `click` event's target resolves to the nearest common ancestor of
      the `mousedown`/`mouseup` targets — a drag starting inside the sheet
      and releasing outside it resolves to `scrim` itself. Now tracks
      whether `mousedown` itself landed on `scrim` and only closes if both
      the press and the release did. New `selftest.html` case simulates
      the browser's actual click-target resolution for a drag-out gesture
      without needing a real drag.
    - **(6) Native time picker doesn't self-close on laptop — fixed, then
      found to have a real regression, then fixed again with a debounce.**
      No custom picker exists in this codebase to control. First version:
      once a time field's value becomes a complete valid `HH:MM`, `.blur()`
      hands focus away, closing the native popup in most browsers.
      **Real regression found afterward, on the same laptop**: clicking
      directly into a two-digit segment (no dropdown involved at all) and
      typing normally — e.g. minutes reads `00`, click it, type `1` then
      `0` for `:10` — lost the second keystroke. Cause, confirmed against
      the real handler rather than assumed: a native time input's `.value`
      can become a complete-looking `HH:MM` after a *single* keystroke on
      an ordinary typing cadence (typing `1` into a two-digit minute
      segment can commit to `:01` before a second digit arrives, not just
      on a fast type) — dispatching one synthetic `input` event shaped
      like that single keystroke made the old handler blur immediately,
      reproducing the exact symptom before touching any code. **Checked
      whether the two cases (dropdown pick vs. mid-keystroke) could be
      told apart directly before reaching for a debounce, not defaulted
      to one**: no property on a time input's `input` event distinguishes
      them — unlike `<input type=text>`'s `InputEvent.inputType`, time
      inputs expose no equivalent. If this is ever revisited, re-confirm
      that gap still holds before trying to build a "smarter" per-path
      check; it was a real dead end once already, not an oversight.
      Fix: debounce instead of blur-immediately —
      `TIME_INPUT_BLUR_DEBOUNCE_MS` (a single named constant, 500ms,
      chosen as a guess about typing speed and expected to need tuning
      either direction) — wait that long with no further `input` event on
      *that specific field* before blurring; another edit within the
      window cancels and reschedules. The debounce id lives on the
      element itself, not one shared timer, since `fStart`/`fEnd`/break
      rows can all be mid-edit independently. Tabbing between a field's
      own hour/minute segments fires no `input` event at all (confirmed,
      not assumed), so it never disturbs a pending timer either way — one
      of the four paths this had to keep working (single-digit minute,
      two-digit minute, tabbing between segments, a completed dropdown
      pick) turned out to need no special handling because the debounce's
      own trigger condition (an `input` event) never fires for it.
      **Testable this time, differently than the first version**:
      `document.activeElement` is meaningless inside `selftest.html`'s
      `display:none` sandbox iframe (the exact trap flagged in the first
      version of this entry, and documented in `SYNC-LESSONS.md`) — so
      the regression test spies on the `.blur()` *method call* itself
      instead of real focus state, which tests exactly what this fix's
      logic controls without needing real browser focus this environment
      structurally can't provide. Fail-first confirmed both ways: the new
      assertions fail against the pre-debounce code (2/234), and the
      original item 6 case — a completed value with no further edit —
      still resolves via the same debounce, one dropdown-shaped `input`
      event followed by silence. What's still not covered by the suite,
      same as the first version: whether a real native picker's own
      keystroke-by-keystroke internals actually behave the way this
      fix assumes on a real device — synthetic events can't drive that,
      only trusted OS-level input can, which needs a human typing at a
      real keyboard.

      **Fast path added on top (2026-08-16), after Sebastian confirmed
      the debounce worked but felt slow for ordinary two-digit entry.**
      No direct API exists for "how many digits have been typed" (no
      `selectionStart`/segment index for a time input), but there's an
      indirect signal that works: `changedTimeSegment()` compares each
      `input` event's value against that field's own previous value and
      reports which half — hour or minute — actually changed. If the
      *same* half changes on two consecutive edits, that can only mean
      its second digit just landed (a 2-digit segment has no third digit
      coming) — close immediately, no need to wait. Anything else (first
      edit since focus, a different half changing, or both changing at
      once) stays genuinely ambiguous and falls through to the debounce
      exactly as before. Known, accepted gap: a keystroke that doesn't
      actually change `.value` (e.g. minutes already reads `00` and the
      first digit typed is also `0`) fires no `input` event, so it can't
      count toward "two edits to the same half" — that case still takes
      the full debounce, same as before the fast path existed, not a
      new regression, just not improved by this either.

      **The debounce is the backstop, not superseded by the fast path —
      same reasoning as the OAuth reconnect flow's focus-fast-path/
      timeout-backstop split (see hard rule 9's addendum), recorded here
      for the same reason: so `TIME_INPUT_BLUR_DEBOUNCE_MS` isn't deleted
      later on the theory that the fast path now covers everything.** It
      doesn't — a genuinely single-digit entry and a dropdown pick both
      depend on the debounce entirely; the fast path only ever fires for
      the specific case of two consecutive same-segment edits.
      Fail-first confirmed the same way as the debounce itself: disabled
      `closeNow`'s condition, watched the new fast-path assertion fail
      (1/237) while everything else stayed green, restored it (0/237).

      **What changes by feel vs. what stays the same, for Sebastian's
      own manual check**: typing a full two-digit value into either
      segment (e.g. `00`→`10`) should now close *immediately* on the
      second digit — a felt difference from before. A genuinely
      single-digit entry, tabbing between segments, and a completed
      dropdown pick should all feel *exactly as they did* right after
      the debounce fix landed — same ~500ms wait, nothing sped up for
      those three, because none of them ever produces two consecutive
      edits to the same half.
    - **(7) No floating "Log now" button on laptop — fixed.** `.fab` was
      `display:none` by default, only `display:block` under
      `@media(max-width:820px)`. Now always `display:block`, same fixed
      bottom-right position at every width — nothing else fixed-positioned
      shares that corner. CSS-only; the FAB's click handler already had
      the correct anchoring logic (shared with item 2's fix).
    - **(8) Logo now returns to the main page — fixed.** Single-page app,
      so "return to main page" is a `goHome()` reset: closes Review if
      open (reuses `reviewClose`'s own handler), drops out of Day view,
      closes any open entry sheet, jumps `weekStart` to the current week —
      the same state a fresh load starts in.
    - **(9) "Connect Google Drive" button text overflowed on phone —
      fixed.** Every other state this button shows already used a short
      "Drive: …" phrasing; only the unclicked default label was the longer
      "Connect Google Drive." Shortened the label itself to "Connect
      Drive" to match the existing convention, rather than a CSS-only
      patch — fixes the overflow and the inconsistency together.
    - **(10) Scroll trapping inside the log grid on phone — root cause
      corrected mid-investigation, fixed.** The first pass here (based on
      static reading alone) blamed the grid's 350ms drag-select-commit
      timer. Sebastian's friend's own screenshots disproved that: a
      captured drag blocks scroll entirely via `preventDefault()` — it
      cannot produce a scrolling *visual* — and what was actually reported
      is the grid's own interior genuinely scrolling (hours disappearing
      off the top) while the header and everything below stay fixed,
      exactly like a second, independent scroll container. The real root
      cause: `.gridscroll` has `overflow-x:auto` and **no `touch-action`
      declared at all**, leaving the browser free to also decide it owns
      vertical panning for that element — a known WebKit behavior where
      such an element can get promoted to its own scrolling/compositing
      layer under certain content-size/zoom conditions (plausibly
      explaining the "zoomed fully out" correlation in both reports, and
      why it varies by device) and capture a vertical swipe that should
      have chained through to the page. Fix: `touch-action:pan-x` on
      `.gridscroll`, telling the browser explicitly this element only
      handles horizontal touch panning — horizontal scroll for the seven
      day columns is unaffected. **Not reproducible or verifiable from
      here**: this is real WebKit touch-dispatch/layer-promotion behavior
      on an actual iOS device; Chrome DevTools' device toolbar emulates
      viewport size and synthesizes touch on Blink, a different rendering
      engine, and will not reproduce it. `selftest.html` confirms no
      regression (0/213 failing) but can't confirm the fix itself — the
      friend's own device, after this branch is verified and merged, is
      the actual test. See the message Sebastian is sending them for
      exactly what to try and what they should see.
    - **(10) continued, 2026-08-17 — the friend's device confirmation
      surfaced a real regression from the fix above, not just a
      confirmation of it: fixed properly this time, verified on both his
      device and Sebastian's.** `touch-action:pan-x` stopped the original
      WebKit layer-capture bug, but it did it by disabling the browser's
      default vertical-pan behavior for any touch *starting* on
      `.gridscroll` at all — not just locally, but for the whole gesture,
      including chaining a scroll up to the page. Symptom: a finger
      landing outside the grid scrolled fine and could continue scrolling
      through the grid once already in motion, but a fresh touch starting
      *inside* the grid didn't move the page at all; stopping mid-scroll
      with a finger still down inside it re-triggered the same dead
      state. **Real root cause, found via `getComputedStyle` rather than
      the stylesheet** (Sebastian's own instruction, since the stylesheet
      alone had already misled the first pass at this bug): `.gridscroll`
      set `overflow-x:auto` with no `overflow-y` declared, and CSS
      silently computes `overflow-y` as `auto` too whenever the other
      axis is a scrolling value and this one is left at its default
      `visible` — confirmed directly (`overflow-y` read back as `"auto"`
      despite never being set), not inferred from the spec alone.
      `.gridscroll` had been an accidental *vertical* scroll container
      this entire time, and that's almost certainly what the *original*
      item 10 report was really seeing too — an element WebKit will
      promote to its own independently-scrolling compositing layer under
      certain zoom/content conditions is exactly an `overflow:auto`
      element, needing no separate explanation once this was found.
      **Fix:** `overflow-y:hidden` (an explicit non-`visible` value isn't
      subject to the auto-coercion, so this genuinely removes the
      scroll-container status rather than hiding its effects) and
      `touch-action:pan-x` removed outright — with the real cause gone,
      there's nothing left for it to guard against, and its own side
      effect was the regression. The grid's existing JS drag-select logic
      (a 350ms hold-then-commit, `passive:true` on `touchstart`, only
      calling `preventDefault()` once a drag has actually committed)
      already resolves the scroll-vs-drag-select ambiguity correctly on
      its own and needed no changes. **Verified for real this time**: a
      preview branch (`raw.githack.com` off the feature branch, confirmed
      to reflect a fresh push immediately, not cached) let Sebastian
      reproduce the *original* live-site bug first (finger inside the
      grid, doesn't move at all) as a baseline, then confirm the fix
      resolves it — identical feel starting inside or outside the grid,
      stop-and-resume works, the original item 10 symptom (hours
      disappearing off the top) hasn't returned, horizontal scroll intact
      at both a 6–24 and a full 24h day range — and his friend confirmed
      the same independently on his own device. **CSS gotcha worth
      remembering on its own**: this is the second time in two batches a
      computed style diverged from what the stylesheet appeared to say,
      after `.breaktoggle`'s `display:flex`-on-a-label specificity bug
      earlier in the same real-user batch. When a CSS-driven bug doesn't
      make sense from the stylesheet alone, check the *computed* style in
      a real browser before theorizing further — the stylesheet is what
      was written, not what the browser actually did with it.
    - **Split out separately, not fixed in this batch**: the grid's 350ms
      drag-select-commit timer really is ambiguous on its own terms — a
      finger resting motionless on a slot for over ~350ms before it starts
      moving can still get captured by the *drag-select* path even after
      item 10's fix above, because direction alone can't tell a deliberate
      long-press-then-drag apart from an unhurried scroll swipe that
      happened to pause first. Real, reproducible on demand (rest a finger
      on any slot for >350ms before swiping, then swipe — no dependency on
      `.gridscroll`, zoom, or device), but a distinct, much smaller issue
      from item 10's WebKit-layer bug, and explicitly not conflated with
      it per Sebastian's own instruction. Options if this gets picked up:
      raise the 350ms threshold, require a minimum post-hold movement
      within a short window before fully committing to drag-select, or a
      visible cue the instant drag-mode arms so an accidental hold can be
      released before it eats a scroll — needs a decision, not built yet.
    - **(11) Cache-bust `app.js` on every load — fixed, deliberate
      decision.** Closing item 1 above (a report that ultimately turned
      out to be stale deployed JS, not a real bug) was the *third* time
      this exact shape has cost real debugging time — `SYNC-LESSONS.md`
      documents two prior incidents in this project's sibling (Money
      Ledger) and explicitly notes the first didn't produce a habit that
      prevented the second; it hadn't prevented a third either, this time
      in Hours Ledger itself. `index.html`'s plain
      `<script src="app.js">` let a browser's disk cache keep serving an
      old `app.js` indefinitely, with nothing to force a re-fetch. Fixed
      structurally rather than with another "be more careful" note:
      replaced with a two-line bootstrap
      (`var s=document.createElement("script");
      s.src="app.js?v="+Date.now(); document.body.appendChild(s);`) that
      cache-busts on every single load, no manual version string to
      remember to bump, no build step, no git hook — the repo file does
      its own busting at runtime, so hard rule 3 ("what's in the repo is
      what runs") stays exactly true. `selftest.html`'s own iframe loads
      (both the initial sandbox and `freshSandbox()`'s reload-simulation)
      got the identical treatment — its `?hltest=1` was static, not
      actually cache-busting despite `SYNC-LESSONS.md`'s note (written
      about Money Ledger's harness, before Hours Ledger's own harness
      existed to check the pattern had actually carried over — it hadn't;
      corrected here rather than assumed).
      **Rejected alternative**: a version string bumped by hand on every
      `app.js`-touching commit (e.g. `?v=2026-08-15a`). Rejected because
      it reintroduces the exact "remember to do this every time" manual
      step that had already failed twice before this fix — a note to be
      careful a third time wasn't judged good enough once the pattern was
      that consistent.
      **Accepted tradeoff, decided deliberately**: `app.js` is now never
      cached between opens — every load re-fetches it fresh from GitHub
      Pages' CDN instead of reusing a valid cached copy. For a small file
      opened a handful of times a day this is a negligible cost against
      three lost debugging sessions. **This interacts with backlog item 2
      (offline support) below** — a service worker built later needs to
      reconcile with "never cache `app.js`" deliberately rather than
      silently fighting it or quietly reintroducing the staleness risk
      this item exists to close; flagged there too so whoever builds
      offline support hits this as a known interaction, not a surprise
      mid-build.
17. **Modal scroll lock (iOS Safari) — merged to `main` and live, verified
    on a real device.** Reported bug: with
    any of the three scrims open (entry sheet, close-out sheet, intro),
    touch scrolling on an iPhone (Chrome, i.e. WebKit) often scrolled the
    page underneath instead of the modal's own content — a touch on the
    bare scrim background, a touch inside the sheet when its content
    genuinely didn't need to scroll, and a scroll that ran the sheet's own
    content out and kept going, all leaked to the page. The page's scroll
    position also stayed wherever it leaked to after the modal closed,
    since nothing restored it.

    **Root cause, diagnosed from code before any fix was written**: none
    of `.scrim`/`.sheet`/`<body>` had `overscroll-behavior` set anywhere,
    so a scroll that exhausted `.sheet`'s own limit chained straight to
    the page by the browser's default behaviour; there was no body scroll
    lock at all (`overflow:hidden` on `<body>` is a well-known no-op for
    touch scroll on iOS Safari specifically, not attempted here); and
    `openSheet()`/`openCloseout()` never reset `.sheet`'s own `scrollTop`,
    so a sheet reopened later in the same session could start mid-content
    instead of at a predictable boundary, making which direction leaked
    depend on session history rather than being consistent.

    **Fix**: `lockBodyScroll()`/`unlockBodyScroll()`, shared across all
    three scrims (`app.js`, next to `wireOutsideClose`) — `position:fixed`
    on `<body>` with the pre-open `scrollY` captured as a negative `top`
    offset and `width:100%` (fixed positioning otherwise collapses body to
    content width, reflowing whatever's underneath), removed and restored
    via `scrollTo` on close. `overflow:hidden` on body was rejected as the
    technique itself, not just skipped as redundant — it doesn't work on
    iOS Safari, the exact browser this bug was reported on; general
    WebKit knowledge, not something re-derived from this codebase.
    **A counter, not a plain boolean pair**: nothing in the reachable UI
    can open two scrims at once (every scrim is a full-viewport,
    highest-z-index, `pointer-events:auto` overlay, so opening one
    physically blocks every tap that could open another — the existing
    Enter-to-log handler already checks this explicitly before opening a
    fresh sheet), but proving that invariant perfectly was judged not
    worth the risk: a failed unlock leaves the page permanently
    unscrollable until reload, worse than the bug it fixes. The counter
    costs nothing extra over a boolean and stays correct even if that
    invariant is ever wrong. Two failure modes a boolean would have
    gotten wrong, both closed by the counter's guards: locking twice
    would re-capture `scrollY` on the second call — and a locked body
    reports `scrollY` as 0 regardless of the real saved position, so a
    naive re-lock would silently overwrite the real value with 0, and the
    eventual unlock would snap to the top instead of restoring it;
    unlocking when never locked would call `scrollTo` with a stale or
    default value, jumping the page somewhere it was never at. (This was
    caught for real, not just reasoned about: the self-test suite's
    pre-existing setup left the intro modal open for its entire run on a
    genuinely fresh profile — see below — which surfaced exactly the
    "opened twice, closed once" shape the counter exists to survive.)

    `overscroll-behavior:contain` added to `.sheet` and separately to
    `.closeout-gaps` (a second, nested scroll container inside the
    close-out sheet — its own chain link needs the same containment, or a
    scroll exhausted there chains straight past `.sheet` to the page).
    Real on desktop too, not iOS-specific: without it, a mouse wheel
    scrolled past either container's own limit already scrolls the page
    underneath on every platform, so this is a genuine (if smaller,
    less-noticed) desktop fix as well as a phone one. A defensive
    `touchmove` block on each scrim's own background, gated on
    `ev.target===scrimEl` (the same check `wireOutsideClose` already
    uses, so it can never intercept a touch meant for the sheet's own
    scroll) — likely redundant once the body lock holds, kept as a cheap
    second line of defense specifically against any WebKit quirk (e.g.
    address-bar collapse) that might let a touch through the lock.

    **`.sheet`'s `scrollTop` now resets to 0 on every open**
    (`openSheet()`, `openCloseout()`) — a real decision this
    investigation surfaced, not a given. Argued for: every other field
    `openSheet()` touches is already reset to a known state on open
    (`fDay`, `fStart`/`fEnd`, `fBreakToggle`, `breakRows`, `fLabel`,
    `chosenCat`) — leftover scroll position was the one piece of UI state
    that wasn't following that existing convention, not a deliberate
    design choice. It also directly closes the leftover-scrollTop
    ambiguity above: with every open starting at the same, predictable
    position, "opens at a boundary" is a clean, singular starting
    condition instead of depending on whatever a previous session left
    behind. Argued against and rejected: preserving scroll position
    across a close/reopen isn't a feature this app has ever had anywhere
    else, and `openSheet()`/`openCloseout()` already represent fresh data
    (a different entry, a different week) even when reopened quickly, so
    there's nothing meaningful being "resumed" by keeping it. `#intro` was
    deliberately left alone — its content is fixed and short, never
    genuinely overflows `.sheet`'s `max-height`, so there's no leftover
    state to reset there in the first place.

    **`#intro`'s outside-click asymmetry — known gap, deferred, not fixed
    in this batch.** `#intro`'s outside-click-to-close is a plain
    `if(ev.target===introEl) closeIntro()` listener, not
    `wireOutsideClose()` — meaning it doesn't have the entry/close-out
    sheets' fix for a drag that starts inside the sheet and releases on
    the scrim (see the real-user bug batch's item 5 above), which would
    read as a false outside-click on `#intro` the same way it once did on
    the other two. Left as-is deliberately: testing it properly needs
    dismissing the intro modal on a real phone, which means clearing
    `hours-ledger-seen` on that device first — a real step, not a
    trivial one to fold into this batch's already-planned device-testing
    pass. Revisit together with a real-device round, not as a silent
    side effect of this fix.

    **Alternative considered and rejected as the primary mechanism,
    recorded as the fallback**: making `.scrim` itself the scroll-chain
    terminator (`overflow:hidden` plus `overscroll-behavior:contain` on
    `.scrim`, no body lock at all). Simpler in one real way — it never
    touches `<body>`'s own position or layout, so there's no `scrollY`
    save/restore to get wrong and no interaction with Safari's
    address-bar collapse/expand to worry about. Not used as the primary
    fix because its reliability is less certain: `overscroll-behavior` is
    specified to govern chaining out of a genuine scroll container, and
    `.scrim` with `overflow:hidden` isn't one — it has no scrollable
    content of its own, so a touch landing there likely still gets routed
    past it to the next real scrollable ancestor by the browser's normal
    hit-testing, the same as today. Making this reliable would likely
    mean turning `.scrim` into an actual (even if invisible,
    exactly-viewport-sized) scroll container purely to give it something
    to contain — a hackier, less-precedented pattern than the
    well-documented `position:fixed` body lock. Kept on record as the
    fallback specifically for the risk named above: if the body lock
    proves flaky under Safari's address-bar collapse on real-device
    testing, try this next, not as a co-equal first option.

    **Verification split, stated explicitly per the project's own
    standing rule**: `selftest.html` (292/292 as of this entry) covers
    mechanism only — the lock/unlock wiring fires on every one of the six
    open/close paths, the counter's double-lock and unlock-when-never-
    locked edge cases, `overscroll-behavior:contain`'s presence in
    computed style, the touchmove block's target-gating logic, and the
    `scrollTop` reset. None of that proves scrolling actually stays
    contained on a real device — this sandbox iframe is `display:none`
    with no real touch dispatch or scroll physics, the same limitation
    already true of every other touch-handling test in this file. Adding
    these tests surfaced a genuine, previously-invisible gap in the test
    harness itself: the pre-existing suite never dismissed the intro
    modal that auto-opens on a genuinely fresh profile (no persisted
    `hours-ledger-seen`), which cost nothing observable before this work
    since nothing tracked intro's open state — now fixed by dismissing it
    once, right after the suite's own state reset, before any other test
    runs. **Real-device verification (2026-08-18), confirmed by Sebastian
    on an actual iPhone (Chrome/WebKit) and a laptop, via a
    `raw.githack.com` preview off `fix/modal-scroll-lock`, before
    merging** — per the project's standing rule for anything touching
    touch or mobile layout, not DevTools emulation: all three original
    symptoms fixed; outside-tap-to-close still works on all three scrims;
    the on-screen keyboard doesn't interfere; repeated open/close is
    stable (no stuck lock, matching the counter design's own goal); the
    grid's drag-to-log is unaffected (it lives behind the scrim and
    shares no code with this fix, but was re-verified anyway, same
    discipline item 10 required); and the close-out sheet's own nested
    scroll (`.closeout-gaps`) behaves correctly. Merged to `main`
    2026-08-18.

18. **Weekly verdicts silently reverting — ~~merged to `main` and live,
    verified before merge~~ turned out to be a real but incomplete fix;
    the actual root cause is a separate bug, found via live tracing and
    fixed in the "take two" continuation below (merged to `main`
    2026-08-19).** Reported bug: setting a verdict appeared to work,
    stayed selected for roughly 4-5 seconds, then deselected on its own -
    affecting a different set of categories week to week, only on weeks
    with pre-existing data, always a full deselect rather than a switch
    to a different verdict.

    **Root cause, confirmed by real-device testing, not just code
    reading**: `sweepCompressVerdicts()` (the continuous half of the
    Keep/Compress/Cut -> Increase/Keep/Cut cleanup - see hard rule 8's
    neighbour and the data model's verdict-fields entry) runs on every
    Drive sync, converts any surviving `"compress"` string in the merged
    verdict set into a tombstone, and pushes that tombstone straight back
    to Drive in the same round. It's a real, working self-heal - but it
    was entirely silent. A batch of pre-existing stale `"compress"`
    records already sitting in the real Drive file (most likely pushed
    during this app's own Drive-sync development, before the
    Increase/Keep/Cut rename existed) meant that the first time *any*
    device touched a given week+category since that rename, its freshly
    set verdict lost to the stale remote value in `mergeRecords()`'s
    last-write-wins case, then got swept to a tombstone by the very same
    sync - visually indistinguishable from "I set it and it silently
    cleared itself." Each affected key only ever misfires once (the
    tombstone that sync produces protects all of that key's *future*
    edits via `mergeRecords()`'s case 3, "remote is my own echo, trust
    local") - which is exactly why the affected set kept changing rather
    than repeating: it wasn't the same categories failing over and over,
    it was different pre-existing leftovers each getting hit for the
    first time as Sebastian happened to touch them.

    **A separate, confirmed-real risk, investigated because it was a
    plausible source of the stale batch: opening `index.html` from
    `localhost:8000` with no query parameter runs against real data, not
    test data.** `TEST_MODE` (`app.js`'s very first meaningful line) is
    gated purely on the literal `?hltest=1` query string - there is no
    hostname check anywhere in the file. A local dev checkout that ever
    had "Connect Drive" clicked becomes a permanent, independent sync
    participant against the real Drive file (Drive finds the sync file by
    name, not by web origin - any origin, any account session, the same
    account, finds the same file), running whatever code happened to be
    checked out at the time, on every load, indefinitely, until
    disconnected. Confirmed as a real standing risk from reading the code;
    **ruled out as the ONGOING source of this specific recurrence** by
    Sebastian closing that tab entirely and reproducing the bug again
    anyway - consistent with the leftover-batch explanation above (closing
    a tab can't retroactively un-push what it already wrote), not with an
    actively-reintroducing source. Whether it ever *was* connected, and
    therefore whether this habit was unsafe in the past, is a fact only
    checkable in that origin's own localStorage - not resolved here either
    way.

    **Fix, three parts:**
    - **A stale `"compress"` sweep now surfaces to the user, not just
      `console.log`** (which is all it ever did before, exactly why this
      went unnoticed for weeks). `sweepCompressVerdicts()` now returns
      `{records, swept}` instead of a bare array; `syncEngine()` threads
      `swept` through as a new `sweptCompress` field on its return value
      (additive - `newLocalState`/`toPush`, everything every existing
      caller already depended on, are unchanged). The actual `showToast()`
      call lives in the caller, not inside the engine - `syncEngine()` and
      its helpers are deliberately kept side-effect-free and independently
      testable (see `sync-dryrun.html`, and every synchronous test in
      `selftest.html` that calls `syncEngine()` directly), and a toast
      needs real DOM the engine has no business assuming exists.
      **Discovered while wiring this in, not anticipated up front:
      `connectDrive()` has its own separate, undocumented first-connect
      implementation that doesn't call `runDriveSync()` at all** - so the
      toast had to be added to two call sites, not one, or a stale
      `"compress"` swept on a device's very first connect (exactly the
      scenario a genuinely fresh device is most likely to hit) would have
      shipped with the fix silently not covering it. That duplication
      between `connectDrive()`'s first-connect path and `runDriveSync()`'s
      ongoing-sync path is a real, separate piece of debt this fix did
      not take on unifying - flagged here rather than fixed, since
      unifying it wasn't what was asked and is exactly the kind of
      broadening hard rule 6 exists to stop. `connectDrive()` already
      shows its own toast on success/failure ("Connected - your weeks are
      syncing." / "...first push to Drive failed...") - a second,
      independent `showToast()` call right after would just silently
      clobber it a moment later (`showToast()` replaces its text, it
      doesn't queue), so the sweep summary is *appended* to whichever of
      those two messages fires, not shown standalone there. On an
      ordinary background sync (`runDriveSync()`), which shows no toast
      of its own, it's a standalone toast. Every swept record still gets
      its own `console.log` line inside `sweepCompressVerdicts()` itself
      regardless - the toast is a user-facing summary layered on top, not
      a replacement for the existing trace.
    - **One-time cleanup of the real Drive file - confirmed clean,
      before this fix even merged.** `sweepCompressVerdicts()` already
      self-heals idempotently on every sync (same always-on shape
      `dedupeCategoriesByName()` uses), so no separate cleanup *code* was
      needed. Sebastian downloaded `hours-ledger-sync.json` directly from
      Drive and searched its raw text for `"compress"` - zero matches -
      and separately checked `localStorage.getItem('hours-ledger-v2')`'s
      `weeklyVerdicts` on both real devices (laptop and a separate Chrome
      window) for the same string, also zero. All three real-data checks
      were already clean before this branch merged, meaning the specific
      leftover batch behind the original report had already fully
      self-healed by the time of this check - not something this session
      could verify itself, no Google account access exists here.
    - **`snapshot()` now precedes both `setVerdict()` call sites** (the
      week rail and the close-out sheet's own verdict buttons) - a real,
      separate gap against hard rule 5 found during this investigation,
      not a side effect of the sync bug: neither handler ever snapshotted
      before this fix, so `Ctrl+Z` could never recover a verdict change,
      going back to before verdicts synced at all. Matches the existing
      description-string convention exactly (`c.name+" verdict"`, same
      style as `"delete "+nm` / `"edit entry"`).

    **Test coverage, fail-first confirmed against the true pre-fix
    baseline (`git stash` on `app.js` alone, both before this batch and
    isolated per-fix) - `selftest.html`: 302/302 with the fix, 4/302
    failing without it.** Two of those four are a synchronous
    `syncEngine()` check (does it report the right week/category swept -
    extends the existing item-D compress test rather than duplicating its
    setup); one is a full async connect-through-fakeDrive test confirming
    the actual toast text; one drives the real rail click handler through
    to `undo()` confirming a verdict change now actually reverts.

    **Two more bugs found by the testing process itself, not anticipated
    up front - exactly the value fail-first discipline is supposed to
    provide.** First found narrow, then found to be systemic on being
    asked to confirm it wasn't just worked around - recorded as it
    actually happened, not cleaned up to look like it was caught in one
    pass:
    - The Drive-toast test's fresh sandbox iframe loaded with
      `driveConnected=true` already inherited from an earlier test's
      *shared, same-origin* `TEST_MODE` localStorage, firing that
      device's own automatic page-load catch-up sync (`scheduleDriveSync()`
      at `app.js`'s own bottom) before the test's own seeded fake-Drive
      data had a chance to matter - the test's `waitFor("Drive: synced")`
      was satisfied by that unrelated race, not by the sync under test.
      The undo/snapshot test failed the identical way, for the identical
      reason, on the undo stack (`UKEY`) instead of `driveConnected`: a
      fresh sandbox could inherit an unrelated leftover snapshot and have
      `undo()` pop *that* instead of the test's own click, landing on
      "verdict reads null afterward" for the wrong reason entirely - it
      passed even with the real `snapshot()` fix reverted.
    - **First fix, and its own gap**: both were patched at their own call
      site only - clearing storage via the *outer*, already-loaded sandbox
      (or, for the undo stack, `localStorage` directly, deliberately not
      through `clearLocalStateForTest()` - that hook lives in `app.js`,
      and stashing `app.js` to fail-first-isolate the `snapshot()` fix
      would have silently reverted the hook's own fix for this too,
      contaminating the very check meant to isolate it) *before* creating
      the fresh sandbox, not after - clearing after only touches
      localStorage, not the fresh iframe's in-memory `state`/`undoStack`,
      both already parsed at load time. That fixed both tests. **It did
      not fix the bug** - asked directly whether this was fixed in the
      harness itself or worked around, checking honestly turned up four
      *pre-existing* `freshSandbox()` call sites (the
      `driveSyncApplyingRemote`, `driveSyncInFlight`, focus-fast-path, and
      late-success-catch-up tests) using the exact same "clear after"
      pattern, equally exposed, not fixed by patching only the two new
      tests that happened to surface it.
    - **Real fix**: `freshSandbox()` itself now takes a `clean` argument -
      `true` wipes every `TEST_MODE` storage key *before* the iframe is
      created, using this test file's own top-level `localStorage`
      directly (same origin as every sandbox) rather than any app.js hook,
      for the same stash-isolation reason as above. All five
      "connect from a blank slate" call sites now pass `clean:true` and
      dropped their now-redundant post-load `fakeDriveReset()`/
      `clearLocalStateForTest()` calls. `clean` defaults to `false`,
      deliberately, not `true`: `killSandboxAndOpenFresh()` (the
      close-tab/reopen simulation covering BUG 2's real fix - an entry
      saved right before a reload reaching Drive on the next load's
      catch-up sync) exists specifically to verify state *survives* a
      simulated reload; wiping storage there would break the exact thing
      that test checks. Re-ran the full suite (not just the previously-
      failing tests) three times after this fix, consistently 302/302 -
      and re-confirmed fail-first against the true pre-fix `app.js`
      (checked out from its parent commit, not stashed, since `app.js`
      was already committed by this point) with the *corrected* harness:
      still exactly the same 4/302 failing, now for real.

    **Real-device verification, confirmed by Sebastian on the branch
    preview before merging**: set a verdict on every category in a real
    week deliberately (not a random subset), pressed Ctrl+Z - all
    deselected correctly and stayed deselected, none reappeared. The
    toast itself couldn't be field-tested against genuine stale data,
    since the real Drive file and both real devices were already clean by
    the time of this check (see the cleanup entry above) - covered
    instead by `selftest.html`'s fake-stale-record test, walked through
    line by line and re-run live on request before merge. Merged to
    `main` 2026-08-18.

    **Take two, 2026-08-19 — the fix above was real but incomplete; the
    actual root cause was a different bug entirely, merged to `main` and
    live.** The compress-sweep-toast fix shipped, and the bug came back.
    Confirmed in a fresh incognito window (ruling out any caching
    explanation) with the exact same shape as before: specific
    categories/weeks sitting empty on load, a verdict click holding for
    ~4-5 seconds then silently deselecting. One fact anchored the whole
    investigation from the start: **Sebastian had already searched the
    real Drive file and both real devices' local storage for the literal
    string `"compress"` and found zero matches, before the first fix was
    even merged.** That ruled out the first fix's own mechanism as the
    *ongoing* cause and was treated throughout as a constraint on any new
    theory, not a detail to explain around — explicitly stated as the
    ground rule for this round: no new theory gets to contradict a fact
    already checked against real data.

    **How this one was actually found — direct instrumentation against
    the real account, not another pass of reading the code.** This was
    the second attempt at this exact bug, and re-reading `app.js` was
    explicitly ruled out as the method this time. Instead: temporary
    `[SYNCDEBUG]` logging was added across the real sync/merge path
    (`mergeRecords`, `syncEngine`, `sweepCompressVerdicts`, `connectDrive`,
    `runDriveSync`) on its own throwaway branch
    (`debug/verdict-sync-trace`, never merged, discarded after this fix
    landed), logging every field of every verdict record touched at each
    stage. Tested against Sebastian's real Drive account from
    `localhost:8000`, deliberately **not** a `raw.githack.com` preview —
    `raw.githack` isn't a registered authorized JavaScript origin for
    this app's real Google OAuth client, so real Drive sign-in can't
    complete from it at all; `localhost` was already Sebastian's own
    habitual way of testing real Drive sync locally, and is registered.
    (This surfaced a separate, real, standing risk while investigating it
    as a possible cause here: a local checkout with no `TEST_MODE` query
    param runs against *real* data — `TEST_MODE` is gated purely on the
    literal `?hltest=1` string, no hostname check exists anywhere — so a
    dev checkout that's ever had "Connect Drive" clicked becomes a
    permanent, independent sync participant against the real file,
    running whatever code happens to be checked out, indefinitely. Ruled
    out as *this* bug's ongoing source — Sebastian closed that tab
    entirely and reproduced the bug again anyway, and closing a tab can't
    retroactively un-push what it already wrote — but real, and still
    open as its own risk.)

    First capture was unusable for a reason that was this session's own
    fault, not the data's: `console.log(label, obj)` — logging an object
    as a separate argument — renders as an expandable tree in a live
    DevTools panel, but Chrome's "Save as..." export flattens that same
    argument to an unexpandable `{...}` placeholder. Every logged record
    in the first exported trace was unreadable. Fixed by concatenating
    every log line into one string via `JSON.stringify()` before logging,
    and the corrected capture was usable end to end.

    Tracing a real key (`2026-08-10|xzizalk`, corroborated against 3-4
    more) through the corrected log found: the local side flattened
    correctly as a fresh, live "keep" record — then `mergeRecords` chose
    the *remote* side, an old tombstone from a different device pushed
    the day before. Hand-scanning a multi-thousand-line dump couldn't
    reliably confirm *which* of `mergeRecords`' six cases had actually
    fired for that key, and rather than guess, a further
    `[SYNCDEBUG][WATCH-CASE]` tag was added specifically so this could be
    confirmed by grep instead of by eye. **This is also where a
    plausible-but-wrong hypothesis almost formed and didn't**: the
    timestamps and device IDs available at that point were consistent
    with a story about case 4 ("one deleted, one live", newer-wins) being
    miscomparing something — but that theory was never asserted, because
    the exact case label wasn't confirmed yet. Sebastian found it first,
    in the *already-saved* log, no re-run needed: `case=2-sameContent`,
    consistently, across every sync pass in the trace. That single data
    point ruled out the case-4 theory outright and reframed the entire
    question: `case=2-sameContent` means `mergeRecords` correctly did
    nothing, because by the time it ran, the *local* side it was handed
    already equalled the stale remote tombstone. The real bug wasn't in
    the merge logic at all — it was upstream, in whatever silently
    replaced the correct local value with the stale one before the merge
    ever saw it.

    **The actual root cause — a three-function chain, confirmed by
    reading the real code once the trace had narrowed exactly where to
    look, not by re-reading it broadly:**
    1. `setVerdict()`'s live-set branch (`if(v){...}`) set
       `state.weeklyVerdicts[weekIso][catId]` and stamped
       `state.verdictMeta[key]`, but never cleared
       `state.deletedVerdicts[key]` — so a key that had a tombstone from
       an earlier clear (or sweep) could end up existing live *and*
       tombstoned at the same time the moment a fresh verdict was set for
       it again.
    2. `flattenVerdicts()` walked `weeklyVerdicts` and `deletedVerdicts`
       as two independent loops with no shared-id check, so a key in both
       containers produced *two* flat records sharing one `id` — the
       live one, then the tombstone.
    3. `mergeRecords()`'s `byId` construction
       (`localArr.forEach(function(r){ (byId[r.id]=byId[r.id]||{}).local=r; })`)
       silently kept whichever record was pushed *last* on a duplicate
       id — and since `flattenVerdicts` always emits `deletedVerdicts`
       after `weeklyVerdicts`, that was always the tombstone. The fresh
       local edit was discarded before any of the six merge cases ever
       ran to compare timestamps.

    **The causal link back to the first fix, confirmed consistent with
    the evidence**: `sweepCompressVerdicts()` (the first fix's own
    mechanism) is a real, correct self-heal that converts a stale
    `"compress"` value into a tombstone — and `unflattenVerdicts()`
    rebuilds `deletedVerdicts`/`weeklyVerdicts` fresh from the flat array
    every time, so right after a sweep, a swept key exists *only* as a
    tombstone — no corruption yet. The corruption was created the very
    next time *any* device set a fresh verdict for that same key, via
    `setVerdict`'s pre-existing gap (point 1 above). The first fix wasn't
    the bug; it was what *seeded* a batch of tombstones — most of them
    dated 2026-08-14 to 2026-08-18, right around when Drive sync was
    built and the compress-sweep fix itself was merged — that a later,
    unrelated bug in `setVerdict` then collided with the first time each
    one got touched again. That's also why the affected set kept shifting
    from report to report rather than repeating: it was never the same
    categories failing twice, it was different pre-existing tombstones
    each getting hit for the first time as Sebastian happened to click
    them. The undo-gap half of the first fix — `snapshot()` now
    preceding both verdict click handlers — was a real, separate,
    correctly-diagnosed gap against hard rule 5, unrelated to this
    recurrence, and remains permanently valid; it was re-confirmed
    working in this round's real-device verification too, not just left
    alone on faith.

    **The fix, four parts, proposed in full before any code was written
    and approved before building:**
    - **Root fix**: `setVerdict`'s live-set branch now deletes
      `state.deletedVerdicts[key]` when setting a live value — a real,
      deliberate local edit responding to an explicit user action, not an
      inference from absence, so this doesn't conflict with hard rule 7.
    - **Defense in depth**: `flattenVerdicts` itself now guards against
      ever emitting two records for one id, via a new
      `verdictCollisionWinner()` helper — same "newer wins" principle
      `mergeRecords` already uses, with one deliberate exception: if the
      live side has no `verdictMeta` timestamp to compare (a verdict that
      predates this device's first sync — `migrateSyncFields` isn't
      called at load/undo/import, only lazily inside `syncEngine`, so
      this is reachable), it keeps live rather than deleting real data on
      a guess, matching this app's standing bias everywhere else. This
      guard holds even if some future code path reintroduces the
      corrupted state some other way — not solely relying on the root
      fix above.
    - **Historical cleanup**: `migrateVerdictTombstoneCollisions()`, a
      new one-time migration wired at the same three call sites
      `migrateVerdicts`/`migrateVerdictScale` already use (initial load,
      undo/redo, import), resolving any collision already sitting in real
      stored data by the same timestamp comparison — never a blind
      "tombstone always wins" or "live always wins" rule. The surviving
      record's own original `updatedAt`/`updatedBy` is left untouched;
      the loser is deleted directly rather than routed back through
      `setVerdict`, which would have fabricated a brand-new timestamp/
      device for a fact that already had a real one. Console-only, not a
      toast — unlike the compress sweep, this is a one-time repair that
      can't recur once every device is on the fix, not an ongoing process
      someone could otherwise never notice.
    - **A mechanism proof, not just a regression test**: confirmed
      directly, not just inferred, that `mergeRecords`' own `byId`
      construction can never let a duplicate id leak into what gets
      pushed to Drive — its output is built by iterating
      `Object.keys(byId)`, so it's one-record-per-id by construction
      regardless of whether its *input* was corrupted. A dedicated test
      feeds `mergeRecords` a hand-built corrupted local array (two
      records sharing one id) against a real, independent remote array
      and asserts the output has exactly one record — and, separately,
      that it's the *wrong* one (demonstrating the actual data loss),
      since this specific test passes on both old and new code: it
      proves an existing, unchanged property of `mergeRecords`, not a
      regression the fix introduces. What actually prevents the
      corrupted array from being built in the first place is the root
      fix and the defense-in-depth guard above, tested separately.

    **Fail-first, in two passes because the new tests split into two
    groups with different failure modes.** The two migration tests
    referenced a function (`migrateVerdictTombstoneCollisions`) that
    didn't exist yet in unpatched code, and calling it would throw and
    abort the whole synchronous test run (`selftest.html`'s runner
    wraps the entire suite in one try/catch, so one uncaught throw hides
    every result, not just the new ones) — so those two blocks were
    temporarily commented out for one confirmatory run first: 7 clean
    assertion failures against unpatched code (not crashes), covering the
    `flattenVerdicts` guard, `setVerdict`'s root fix, and the end-to-end
    `syncEngine` reproduction. Restored, run again unpatched: a clean
    crash citing exactly the missing function, confirming the migration
    genuinely didn't exist yet. Fix applied: **317/317, 0 failing.**

    **Real-device and real-Drive verification, confirmed by Sebastian
    against his actual account before this was merged**: all three
    original symptoms fixed and holding, undo confirmed working (the
    first fix's own coverage, re-checked), and — the one thing no
    synthetic fixture could stand in for — the new migration ran against
    his real, already-corrupted Drive data on load and resolved real
    collisions live, visible in the console log by category id:
    `false2c`, `xpk30a7`, `nq4jy4v`, `9kp6uh7`. Merged to `main`
    2026-08-19.

    **The general lesson, worth keeping on its own**: a fix that is
    real, correctly targets a genuine problem, and is well-reasoned from
    the code is still not evidence that it's *the* problem, if nothing
    has actually confirmed the mechanism against live data. The first
    fix here was exactly that — a real bug, a real gap, a plausible and
    well-argued fit for the reported symptom — and it shipped, verified,
    and was still wrong about being the cause of the recurrence. What
    actually closed this was refusing to re-derive a second theory from
    the code alone (the explicit instruction going into round two,
    stated because round one had already tried that) and instead
    instrumenting the real path and reading what real data actually did.
    The one fact that made this tractable at all — zero matches for
    `"compress"` in real, already-checked data — was available before
    round two even started; the discipline that mattered was treating it
    as a hard constraint on any new theory rather than a loose end to
    explain away once a new plausible story appeared. When a fix feels
    right and the bug comes back anyway, that combination is itself the
    signal to go get live evidence next, not to reason harder from the
    same code a second time.

19. **Mobile Google sign-in fails with a 400 after a long-backgrounded tab
    — a real race fixed and fail-first tested; NOT confirmed as the actual
    cause, and NOT merged.** Reported bug: pinned Hours Ledger tab on
    phone, backgrounded for a while, switched back via the tab overview,
    tapped to trigger sign-in — either landed on `accounts.google.com`'s
    "400. That's an error. The server cannot process the request because
    it is malformed." before reaching the account picker, or after
    picking an account. Never seen on laptop, only mobile, on identical
    code.

    **Diagnosis, in two rounds — the first from code alone, the second
    from a real-device test that ruled half of it out.** Round one (code
    reading only): `initTokenClient`/`requestAccessToken()` have exactly
    one call site in `app.js`, both re-created fresh per interactive
    attempt — so the two-outcome pattern (fails before vs. after the
    picker) is one client-side path with Google's own server-side
    validation order determining how far the flow visibly gets, not two
    different code paths here. Considered and could not rule out from
    code alone: mobile Chrome's Page Lifecycle "freezing" a backgrounded
    tab (JS paused, DOM/heap retained, nothing re-runs) versus fully
    discarding it under memory pressure and silently reloading it when
    the tab is next foregrounded (a real navigation, everything
    reinitializes). Both were consistent with the reported symptoms from
    code alone.

    **Round two: a real-device test that needed no debugger, just the
    live UI.** Before backgrounding, left the "Log now" entry sheet open
    — state that lives only in memory, never in `localStorage` — then
    backgrounded the tab for ~1.5 hours and switched back without
    tapping anything. The sheet appeared briefly, then was replaced by
    the normal closed register view. A genuine freeze would have kept it
    open indefinitely (nothing re-runs to close it); a reload explains
    exactly what was seen. **This confirmed the tab is being silently
    discarded and reloaded, not frozen** — and, separately, explains
    "mobile only, identical code" without needing any platform-specific
    code difference: mobile Chrome discards backgrounded tabs under
    memory pressure far more readily than desktop ever does, so this
    whole scenario — a fresh reload landing right as the user is about to
    interact — essentially never arises on laptop at all.

    **Given a genuine reload was confirmed, not a freeze, the real
    question became: what about a reload specifically could fail
    intermittently rather than every time?** Traced, not guessed, from
    the actual reload sequence:
    - `index.html`'s cache-busting bootstrap
      (`s.src="app.js?v="+Date.now()`) means a reload re-fetches and
      re-executes `app.js` from scratch — `window.google` is gone,
      everything rebuilds.
    - At the bottom of `app.js`, anyone already connected pre-warms GIS
      unconditionally on every load: `if(!TEST_MODE&&state.driveConnected)
      loadGisScript(function(){});` — kicking off a real network fetch of
      `https://accounts.google.com/gsi/client`.
    - `loadGisScript(cb)` had exactly one guard: "is
      `window.google.accounts.oauth2` already fully loaded." No
      "currently loading" state existed at all. Because the whole IIFE
      runs synchronously to completion before any user gesture can be
      dispatched, every click/pointerdown listener (including
      `getAccessToken`'s own path to `loadGisScript`) is already wired up
      by the moment the pre-warm's fetch is merely *in flight* — so a tap
      landing before that fetch resolves hits the exact same "not yet
      loaded" branch the pre-warm did, and **injects a second,
      independent `<script src=".../gsi/client">`**, running Google's own
      setup code twice in one document. This is fully confirmed from this
      repo's own code, not inferred.
    - Why this is intermittent rather than constant: purely timing. A
      fast tap on a slow fetch loses; a normal tap on an already-resolved
      fetch never sees it. Mobile makes both halves of that more likely
      at once — every repro here follows directly on a fresh
      discard-reload (never true of a laptop's steady-state open tab),
      and the first network request right after a phone resumes from
      ~1.5 hours backgrounded plausibly faces real radio/connection
      reassociation latency, stretching what's normally a sub-100ms fetch
      into a window a reflexive tap can beat.

    **The fix**, on `fix/gis-script-load-race`, entirely self-contained
    inside `loadGisScript()` — neither the pre-warm call nor
    `getAccessToken`'s own call site needed to change:
    - `gisScriptCallbacks`: `null` when no load is in flight, an array of
      every caller currently waiting on it. A caller arriving while one
      is already in flight is queued behind it instead of starting a
      second `<script>` tag.
    - `settleGisScriptLoad(err)` resets the queue to `null` *before*
      calling anything in it (so a callback that itself calls
      `loadGisScript` again sees accurate state, not a deadlock on an
      already-finished load), then notifies every queued caller with the
      same outcome. A script element's `load`/`error` events are a
      browser-guaranteed exactly-one-fires pair, so — unlike GIS's own
      token callback elsewhere in this file — no timeout backstop is
      needed to guarantee this runs.
    - An error resets the queue too, so a failed load doesn't
      permanently wedge every future `loadGisScript` call the way an
      un-reset guard flag would (the same shape hard rule 9 exists for,
      applied here to a plain internal variable rather than a boolean
      this time).
    - `TEST_MODE` gets a controllable fake load path
      (`resolveTestGisScriptLoad`, mirroring `setTestHangToken`'s
      existing shape) so the real de-dup logic is exercised by tests
      without a test ever touching Google's real CDN — consistent with
      this file's standing rule that nothing under `TEST_MODE` makes a
      real Google network call.

    **Fail-first, same pattern as the crash-based confirmation used for
    the previous fix's migration tests**: against unpatched `app.js`, the
    new tests call a hook (`loadGisScript`/`resolveTestGisScriptLoad`)
    that doesn't exist yet, which throws inside the async test
    continuation's promise chain — and because a rejected promise chain
    never reaches its own final `return results;`, that discards *every*
    accumulated async result, not just the new ones, replaced by one
    honest synthetic failure naming exactly what threw
    (`h.loadGisScript is not a function`). Restoring the fix brought the
    full count back. **328/328 passing, 0 failing**, stable across
    repeated runs.

    **What this proves and what it doesn't, stated plainly, not
    implied.** The tests prove the de-dup mechanism itself is correct in
    isolation: three simultaneous callers collapse into exactly one load
    attempt (not three) and all three are notified once it resolves; a
    failed load notifies every queued caller with the same error and
    correctly clears itself so a later call can retry rather than queuing
    forever behind a dead attempt; the pre-existing already-loaded fast
    path is unchanged. **What isn't proven, and can't be from here: that
    this race is actually what produced the real 400 errors.** Confirming
    that would need a live repro that reliably reproduces the exact
    timing — a real mobile discard-reload racing a fast tap against a
    slow post-resume network fetch — which isn't something forceable on
    demand the way, say, item 10's touch bug was. This is architecturally
    the most plausible mechanism found, consistent with every symptom
    reported (intermittent, mobile-only despite identical code, both
    picker-reached and picker-not-reached outcomes), and closes a real,
    independently-confirmed gap (the missing in-flight guard) regardless
    of whether it's the whole story. It is not confirmed the way the
    verdict-tombstone bug was, with a specific real Drive-account trace
    pinning the exact mechanism. **Built and fail-first tested on
    `fix/gis-script-load-race`; not merged.** Sebastian is deciding
    whether to build/merge it before or after this coming Sunday.

20. **`#fChips` (the category chip list inside the open entry sheet) can go
    stale if categories change while the entry sheet is open.** Found
    2026-08-21 while tracing an unrelated bug (the mid-drag Drive-sync
    render issue in the category colour picker — see the "What's live and
    verified" entry for that fix). `paintChips()` is what populates
    `#fChips`, and it only ever runs from `openSheet()` — `render()`
    (and everything that calls it, including a background Drive sync)
    never touches it. So if a category is added, renamed, recoloured, or
    deleted by an incoming sync while the entry sheet happens to be open,
    the chip list keeps showing whatever it had at the moment the sheet
    was opened until it's closed and reopened. Not fixed — recorded so
    it isn't rediscovered from scratch. Confirmed narrow in one respect:
    `render()` never rebuilds the entry sheet's own DOM the way it used to
    rebuild the category rail's `.picker` panel, so this is staleness, not
    the same destroy-mid-interaction shape that fix addresses — a stale
    chip list is a smaller problem than a panel vanishing out from under
    an active drag. Low priority on its own (needs both an open entry
    sheet and a landing sync in the same narrow window), but real.

21. **Slow detection of an expired Drive token — ~~built and fail-first
    tested on `fix/eager-token-expiry-check`, NOT merged~~ merged to
    `main` and live 2026-09-06, confirmed via real-browser localhost
    testing (see "What's live and verified" above).** Reported: after the cached Drive token
    expires, reloading the page took ~1-2s before the button flipped
    from "Drive: synced" to "tap to resume syncing"; during that window
    a logged entry saved locally but didn't sync, with no warning. On
    phone, the "tap anywhere to reconnect" behaviour needed several taps
    before reacting.

    **Root cause (traced, not guessed):** token expiry was never checked
    eagerly at load. `index.html`'s old line set the button to "Drive:
    synced" unconditionally whenever `driveConnected`; the *only* thing
    that ever discovered an expired token was `runDriveSync(false)`,
    reached solely through `scheduleDriveSync()`'s `setTimeout` —
    `DRIVE_SYNC_DEBOUNCE_MS` = 2000ms. So the flip happened a flat ~2s
    after load, and *later* if the user kept editing, since every
    `persist()` does `clearTimeout` + a fresh 2000ms timer. The
    underlying check (`getCachedToken()`) is fully synchronous — a
    localStorage read plus a timestamp compare — it was just only ever
    called from behind that timer. The phone "several taps" symptom was
    downstream of the same lag, confirmed not separate: the
    `pointerdown`-anywhere reconnect listener bails unless
    `driveNeedsReconnect` is already `true`, and nothing set that flag
    until the debounced sync finally ran.

    **Not silent data loss:** an entry logged in the lag window stays in
    `state.entries` and gets stamped + pushed by the next successful
    sync (`syncEngine()` builds `toPush` from current state, not a
    diff), via either the tap-to-reconnect flow or the next load's
    catch-up. The bug was the misleading "synced" label during the
    window, not lost data — which lowered urgency but not the fix.

    **Fix, two parts on one branch:**
    - **Eager load check** (`app.js`, the `if(state.driveConnected)`
      block after `setStatus()` near the file bottom): call
      `getCachedToken()` synchronously at load. Valid → "Drive: synced"
      + the existing catch-up `scheduleDriveSync()` (BUG 2 fix, moved
      verbatim into the `else`). Missing/expired → `showDriveReconnectNeeded()`
      immediately (0ms) and *don't* schedule a sync (it could only
      rediscover the same state and can't push anyway). Production uses
      `!getCachedToken()`; TEST_MODE uses `driveCachedTokenPresentButExpired()`
      so a fresh test sandbox that never seeded a token stays optimistic
      (the fake-token connect flow never calls `cacheToken`).
    - **Tab-refocus re-check** (`app.js`, after the `pointerdown`
      listener): `recheckDriveToken()` → `surfaceDriveReconnectIfTokenLapsed()`
      wired to `visibilitychange` (guarded on `visibilityState`),
      `focus`, and `pageshow`. A token that lapses while the tab sits
      open now surfaces the moment the user returns to the tab — no
      reload. This never opens the picker (no user gesture); it only
      arms `driveNeedsReconnect` so the next tap does, same as the
      existing reconnect flow. Guarded against firing mid-sign-in
      (`driveSyncInFlight`) and when reconnect is already shown.
    - New shared helper `showDriveReconnectNeeded()` sets the same
      button text / stale status / `driveNeedsReconnect=true` that
      `runDriveSync()`'s error branch already sets — comment on both
      notes they must stay in sync (not worth refactoring
      `runDriveSync`'s branch, which also does flag/disabled bookkeeping
      the load path doesn't need).

    **Tests (`selftest.html`, 369/369 with the fix, stable over 3
    runs):** unit coverage for `showDriveReconnectNeeded`,
    `driveCachedTokenPresentButExpired` (absent vs. expired vs. valid),
    and `recheckDriveToken` (fires on a lapsed token, no-ops on a valid
    one); plus an end-to-end reload test — connect, seed an expired
    token into the TESTMODE key via `localStorage` directly (no app
    hook, so it runs against pre-fix code too), reload, assert the
    button reads "tap to resume syncing" at load and the first
    `pointerdown` drives a full reconnect. Fail-first: the e2e block's
    two new-behaviour assertions fail cleanly against pre-fix `app.js`
    (button stays "Drive: synced", flag never armed) while the
    pre-existing tap→sync assertion still passes; the hook-dependent
    unit block was confirmed separately by temporarily skipping it (the
    documented missing-hook pattern — a throw collapses the async
    continuation), same approach as items 18-19.

    **What tests can't prove here — the real-device phone check before
    merge:** (1) reload with an expired token → status flips
    immediately, first tap opens the account picker; (2) leave the
    app/tab open past token expiry, background it, return → status
    flips to reconnect on return with no reload, and the very next tap
    opens the picker. A green suite isn't proof for this one — the bug
    is about timing and real focus/visibility dispatch, which the
    headless virtual-time harness doesn't reproduce faithfully.

22. **Undo vs. Drive sync — "ghost entries" — fix built and fail-first
    tested, merged to `main` 2026-10-05 after a real-device check on the
    laptop against the real Drive file and on the phone on the live site (both
    as reported by Sebastian).** Reported:
    with Drive connected, create an entry, Ctrl+Z, create another — the
    undone entry reappears as a live entry, once per cycle.

    **Root cause (reproduced in `selftest.html`, not just read):**
    `undo()`/`redo()` restored a whole-state JSON snapshot, which made the
    undone record *absent* locally rather than tombstoned. The next sync
    saw it present on Drive only and kept it (`mergeRecords` case 1, "an
    omission is not a deletion" — hard rule 7 working as designed). Needs
    the create to have synced before the undo (undo inside the 2s debounce
    leaves nothing on Drive to resurrect). Undo-edit produced a
    *duplicate* (old entry revived by case 3, edited copy re-added by case
    1). Undo-delete happened to work on one device only because the pushed
    tombstone carries this device's own id (case 3, "remote is my own
    stale echo"); with a second device that had already seen the delete it
    diverged (A kept the entry, B did not). The snapshot does capture
    `deletedEntries`/`deletedCategories`, but that didn't help: for an
    undone create there never was a tombstone to restore, and for an undone
    delete the restore drops the tombstone.

    **Decisions (Sebastian, 2026-10-05):**
    1. **Scope: entries only.** **Known open bug of the same class, not
       fixed here:** undo/redo of categories (delete, rename, recolor),
       weekly verdicts, week close-outs, "clear week" and import still
       restore whole-state and can resurrect or diverge after a sync. Not
       run or reproduced — reasoned from the identical mechanism. Needs its
       own pass, same approach, per record type.
    2. **Undo/redo persist() and push** when connected (see the data
       model entry that replaces the old "accepted gap").
    3. **Keep full-state snapshots; diff at apply time and apply as forward
       edits** with fresh `updatedAt`/`updatedBy` (rejected: storing
       per-action deltas — a new undo-store shape and key for no extra
       correctness once the guards below exist). Three cases, each guarded
       on "this device last touched it" (`updatedBy` is this device, or
       unstamped): record not in the snapshot → tombstone; record in the
       snapshot but not current → revive, unless another device's
       tombstone is on it; content differs → put the snapshot's content
       back. A record another device created, edited or deleted since the
       snapshot is left alone — otherwise an undo of something unrelated
       would silently delete or overwrite their work (the main risk of a
       naive diff). Only runs once the device has sync fields
       (`state.deletedEntries` exists, same gate as `removeEntry`); a
       device that never connected takes the old whole-snapshot path.
       The guard is a heuristic on `updatedBy`, not a log of what the undone
       action touched.
       **Deliberate no-op, not a bug:** undoing the *creation* of a record
       another device has since edited does nothing to that record. The
       edit made it the other device's (`updatedBy` is theirs), and the
       guard exists precisely to protect that edit, so undo leaves it alone
       rather than deleting someone else's work. Confirmed in the
       `OLD-STACK` scenario (undoing E1's original creation leaves "E1 by
       B"). The cost is that the user's Ctrl+Z can appear to do nothing for
       that step — accepted; the alternative is an undo that silently
       destroys another device's change.

    **Tests (`selftest.html`, `runUndoSyncTests()`), fail-first against the
    pre-fix `app.js`:** the three required scenarios plus a two-device
    undo-delete, (a) undo then reload with no sync, (b)/(c) another device
    edits E then this device undoes an unrelated action (back-dated, and
    with a real 3s gap), (d) a snapshot predating sync fields restored after
    connecting, (e) redo of an undone create, one scenario per guard
    (`GUARD-TOMBSTONE`, `GUARD-REVIVE`; the content-revert guard is pinned
    by (b)/(c)), and `OLD-STACK` (a 4-deep stack of real snapshots restored
    by reload, older than another device's edit/create/delete, undone to the
    bottom). **Mutation-checked:** removing each guard alone in a copy of
    `app.js` makes its own scenario fail and restoring it passes. Worth
    remembering: the tombstone guard's scenario only flips if the other
    device's record is back-dated — inside `mergeRecords`' 5s window a wrongly
    written tombstone is masked, so a fast test can't see a missing guard.
    (d) and (e) and the
    single-device undo-delete and undo-before-sync controls passed even
    before the fix — they're regression guards, not fail-first tests. Not
    covered: real devices, real Drive, and the interplay with an undo stack
    left over from before this fix on a connected device.

    **Follow-up, built on `fix/undo-keeps-connection` (2026-10-05, not yet
    merged): undo/redo never change `driveConnected`.**
    Observed first in test mode against the fake Drive: connect, undo
    through the "before Drive connect" snapshot, and `driveConnected`
    became undefined while the button still read "Drive: synced" and the
    status line "Synced with Drive". Sync off, new edits not pushed,
    nothing on screen saying so — a silent not-syncing state.

    **Decisions (Sebastian, 2026-10-05), each with its reason:**
    1. **`applyState()` keeps the current `driveConnected`, both
       directions.** It is device state, not ledger state. This *reverses*
       the earlier documented behaviour (undoing "before Drive connect"
       disconnects). Reason: a Ctrl+Z that silently turns sync off while the
       label says synced costs more than a surprising non-revert. The other
       direction matters too: a snapshot taken before an import says
       `true`, and `importBackupJson` deliberately forces `false`; copying
       the snapshot's value would let undo silently resume a sync the
       import turned off. A device that never had the key doesn't get one.
    2. **Sync containers the snapshot lacks are carried over from the
       current state** (`carrySyncContainers()`): `deletedCategories`,
       `deletedVerdicts`, `verdictMeta`. A pre-connect snapshot predates
       them, and several writes are *gated on the container existing*
       (`setVerdict`, `doDeleteCategory`, the category-recolor stamp): with
       them stripped, a delete writes no tombstone, reads to the next merge
       as an absence, and Drive resurrects the record (hard rule 7). Only
       missing containers are carried; a snapshot's own container is left
       alone. **Collision rule: a carried tombstone always wins over a
       restored live category or verdict with the same key** — the live
       record is dropped, no revive. Categories and verdicts have no
       forward-edit undo path yet, and a revive would put an old stamp on
       the record with no way to tell whose delete it overrides. Close-outs
       have no tombstones, so nothing can collide. Entries are untouched:
       they keep `undoEntriesAsForwardEdits()`'s guards.
    3. **`settings` stay as the snapshot has them** (display preference;
       nothing silent depends on it, and it never syncs).
    4. **Left open on purpose, both the same class as the known category/
       verdict/close-out undo gap above:**
       - *The stamping gap.* A restored category or close-out from a
         pre-connect snapshot has no `updatedAt`; the next sync stamps it
         "now", so a stale name/colour can win last-write-wins over another
         device's earlier rename. (Reconnecting after the old disconnect-on-
         undo had the same exposure.)
       - *A snapshot that already contains the containers* (taken after the
         first sync) restores its own, older tombstone set, rather than the
         current one.

    **Changed expectation, said plainly:** the `OLD-STACK` scenario's undo
    #4 pops "before Drive connect" and used to be commented "goes false, by
    design". It now asserts Drive stays connected after every undo. That
    changed because the decision above changed, not because a check went
    green.

    **Tests** (`selftest.html`, `runUndoKeepsConnectionTests()` plus the
    `OLD-STACK` assertion), written first. Against the unchanged
    `applyState()` (with only a test hook added to `app.js`): 29 failing /
    105 in the two undo blocks, e.g. `driveConnected` observed `undefined`
    after undoing the connect, "Drive: synced" shown while it was
    undefined, the import undo observed `true`, containers `undefined`,
    both category collisions and the verdict collision observed the record
    still live. With the fix: 0 failing / 105; full `selftest.html` 0
    failing / 474 (500 after the second round below). Passing even before the fix, so regression guards rather
    than fail-first: redo after a plain undo (the discriminating redo case
    is the deliberate-disconnect one), Pre keeping its sync fields.
    **Mutation-checked**, each failing alone and passing restored: removing
    the `driveConnected` guard (23 failing), removing the container
    carry-over (9), and flipping the collision rule for this-device
    tombstones only (2) and other-device tombstones only (2; the other
    device's records are back-dated so the 5s merge window can't mask it).
    Two test-design notes worth keeping: the container checks must run
    *before* `settle()` — the next sync re-creates missing containers
    lazily via `migrateSyncFields`, which hid the gap in the first draft
    (found by the mutation run, not by the fail-first run); and a test that
    flips `driveConnected` directly can't assert the button, since only
    import updates it. Not covered: real devices, real Drive.

    **Second round, same branch (2026-10-05): pre-connect snapshots are
    stale against the merged state — clear the undo stack on connect, and
    guard the entry restore.** Found on a real device (fresh incognito
    profile, one entry made before connecting to the real file) and
    reproduced in test mode against the fake Drive:
    - *The finding.* Undo #2 through "before Drive connect" emptied the
      category list and greyed every entry; undo #3 appeared to bring them
      back. Reproduced when the real file holds the starter categories' names
      under other ids: name-dedup (`dedupeCategoriesByName`) tombstones the
      device's own `seed-*` ids at connect, the snapshot has only those seed
      ids, and the carried-tombstone-wins rule from the first round then
      removes them too, so zero categories. What brought them back was the
      next sync, not #3: categories absent locally read to the merge as new
      on Drive (case 1, hard rule 7 working as designed). **Drive's
      categories were never removed or changed.**
    - *The dead-category-id finding.* An *entry* on Drive was changed: the
      pre-connect entry had been remapped to the surviving category at
      connect (`r-seed-studies`); the entry restore put the snapshot's
      `seed-studies` back — an id the merge had already tombstoned — and the
      next sync pushed it. The entry stays grey on every device. This flaw
      is in the already-deployed `8238f2f` (the "changed since the snapshot →
      put the snapshot's content back" branch restores `cat` too), not in the
      first round of this branch.
    - *Not reproduced:* the empty-profile report ("Nothing left to undo"
      instead of a reachable connect snapshot). In test mode, empty profile,
      connect, Ctrl+Z #1 said "Undone: before Drive connect" and #2 said
      "Nothing left to undo". `connectDrive()` pushes the snapshot
      unconditionally, right after the backup confirm and before sign-in
      (no dedup, no empty-state check); only `snapshot()`/`undo()`/`redo()`
      and the load touch the stack. **Unexplained.** Sebastian confirmed the
      "Nothing left to undo" came on the **second** Ctrl+Z press; the first
      undid his own entry, made after connecting. So the stack held the
      entry's snapshot but, on that run, no "before Drive connect" snapshot
      under it — whereas in test mode, same sequence, the connect snapshot is
      there and press #2 pops it. Why it was missing on his run is not
      known. Reasoned candidate, untested: the device was already connected,
      so the button took the "sync now" path, which pushes no snapshot.

    **Decisions (Sebastian, 2026-10-05):**
    1. **A successful connect clears the undo history** (*narrowed in the third round below: it now trims instead of emptying*) —
       `clearUndoHistoryAfterConnect()`, called in `connectDrive()` right
       after the first merge is applied and saved: in-memory stack, redo
       stack, and the persisted `hours-ledger-undo-v1` (to `[]`). A failed or
       cancelled connect never reaches it, so that stack is kept. Reason:
       every pre-connect snapshot is stale against the merged state, and
       merely not pushing the connect snapshot (option b) would have left an
       older pre-connect snapshot reachable — undo #3 wiped the categories in
       the real repro. **The cost, said plainly:** undo for actions made
       before connecting is lost, once, after the existing backup-export
       confirm. That is a narrow reading of hard rule 5 ("every destructive
       action must be undoable") — it holds for everything after connecting,
       not for the one-time connect boundary. Alternatives considered:
       (b) don't push the connect snapshot — smaller, but leaves older
       pre-connect snapshots with the same problem; (c) category forward
       edits now — the real fix for categories, but a bigger change that
       widens scope and still left the entry flaw. (c) is still open.
    2. **Entry guard: `undoEntriesAsForwardEdits` never puts back a dead
       category id.** "Dead" = tombstoned in the state being restored (carried
       over, e.g. name-dedup) or deleted by *another* device (not ours to
       undo, same idea as the entry guards). For the in-place branch the
       entry keeps its current category (and if that makes the content
       identical, nothing is written, so no pointless push); for a *revived*
       entry there is no current entry, so it gets no category (null,
       "No category") rather than a dead id. A category this device deleted
       itself is not dead here: the snapshot restore brings it back with the
       entry, so undoing a delete-with-reassign still works. **Correction to
       the first framing:** "edit an entry's category, delete the old
       category, undo the edit" is not reachable in that order on one
       device — undo pops the delete first and brings the category back. The
       reachable ways in are another device's delete, and name-dedup at
       connect; both are tested. Edits are replace-with-new-id
       (`putEntry(replaceId)`), so the revive branch is the common one; the
       in-place branch is covered by a direct state change in the test.
    3. **The collision rule from the first round is left as it is** (a
       carried tombstone always beats a restored live category). It produced
       the zero-categories result in the real repro when name-dedup
       tombstoned the seed ids. With decision 1 it only matters for stacks
       that already exist on already-connected devices (a newly connected
       device no longer has a pre-connect snapshot to restore). Revisit
       later.
    4. **Still open, unchanged:** the stamping gap and snapshots that already
       contain the sync containers (see the first round, decision 4), and
       category/verdict/close-out undo generally (option c).

    **Tests** (`selftest.html`, `runUndoStaleSnapshotTests()`), written
    first. Against the unchanged logic (only a test seam added to `app.js`):
    11 failing / 131 in the three undo blocks — e.g. after a successful
    connect the stack observed `["add entry","before Drive connect"]` and
    Ctrl+Z said "Undone: before Drive connect"; `Edited E->seed-work` and
    `Untitled-pre->seed-studies` observed on the fake Drive (a dead
    category). With the fix: 0 failing / 131; full `selftest.html` 0 failing /
    500. **Mutation-checked**, each alone: removing the stack clear → 6
    failing; removing the entry guard → 5 failing; restored → passing.
    Guard scenarios back-date the category's stamp *before* the snapshot is
    taken and the other device's delete after it — otherwise the restore
    just revives the category (the known category-undo gap) and the guard has
    nothing to guard (found when the first draft passed against the old
    code). Passing before the fix, so regression guards only: a failed
    connect and a cancelled connect keep the stack; the redo stack is empty
    after connect (`snapshot()` already clears it).
    **How legacy stacks are still tested:** a connected device that
    connected before this change still has a pre-connect snapshot in its
    persisted stack. `setKeepUndoOnConnectForTest` (TEST_MODE-only, off by
    default, never read outside TEST_MODE) makes a connect keep the stack so
    `OLD-STACK` and the undo-through-connect scenarios can still build one.
    Their assertions are unchanged; only their connect helpers turn the seam
    on. The new tests do not.
    **Real-device status:** at the time of this round nothing here had been
    seen on a real device. What has since been checked on real devices (laptop
    on the branch, phone on the live site after the merge) is recorded under
    the third round below. The entry guard and the import → reconnect →
    Ctrl+Z path are still not covered by it.

    **Third round (2026-10-05): the clear is a trim, not a full clear.**
    Found by reading, then confirmed in test mode: `connectDrive()` is also
    what runs when a device that is *not* connected presses "Connect Drive" —
    including **reconnecting after an import** forced `driveConnected` to
    false. That pushed a fresh "before Drive connect" snapshot and, with the
    full clear, wiped the stack, so the import's undo ("open a copy") was
    gone: after import → reconnect → Ctrl+Z the toast read "Nothing left to
    undo". The other reconnect paths never reach it: the expired-token login
    popup goes through `runDriveSync(true)` (no snapshot, no clear), and
    pressing the button on an already-connected device after a reload
    delegates to `runDriveSync(true)` too (all three confirmed in test mode).

    **The rule** (`clearUndoHistoryAfterConnect(connectSnap)`): on connect
    success, (1) always drop the "before Drive connect" snapshot just pushed,
    whatever it contains (`connectDrive` hands it over by identity, so an
    edit made while the sign-in is open can't be mistaken for it); (2) drop
    every snapshot from before this device ever synced — its saved state has
    neither `deletedCategories` nor `deletedEntries` (an empty `{}` counts as
    *present*: a device that synced but deleted nothing has `{}`, checked);
    (3) keep the rest. A snapshot that can't be parsed is dropped. Redo
    stays cleared. A first-ever connect behaves exactly as the full clear
    did, since every snapshot is then pre-sync. Which paths create the
    containers (read): only `syncEngine`'s output on connect/sync, and the
    gated carry-over in `applyState`; load, v1 migration and the verdict
    migrations never do — **except import**, which is the known gap below.

    **Known gap (KNOWN GAP, pinned by a test).** The predicate is "has
    containers", and `importBackupJson` does `state=d` (export writes the
    whole state, containers included). So importing a backup exported from a
    *synced* device onto a *never-connected* device hands it the containers,
    and a snapshot taken after that import looks synced and **survives that
    device's first connect**. Ran in test mode: stack before the connect
    `["add entry","open a copy","add entry"]`, after it `["add entry"]` (the
    post-import one; the pre-import ones, "open a copy" and the connect
    snapshot are dropped). In that run the surviving snapshot did no visible
    harm because the imported categories already matched Drive's. **Reasoned,
    not run:** it could restore the imported category set instead of the merged
    one when Drive holds extra categories, the same stale-snapshot mechanism as
    before. Why accepted: it is rare, and recoverable — Drive keeps the data
    and the entry guard covers dead category ids.

    **Options not taken, with reasons (Sebastian, 2026-10-05):**
    - *Require `driveConnected===true` in the snapshot:* would permanently
      drop undo history for edits made after an import-disconnect on a device
      that really did sync — a loss that cannot be recovered. Worse than the
      gap it closes.
    - *Strip the containers on import for an unconnected device:* fixes the
      source, but changes import behaviour, so it needs its own decision
      under hard rule 6.
    The `KNOWN GAP` tests fail loudly the day either behaviour changes, so
    that day someone has to decide again rather than quietly update a test.

    **Tests** (`selftest.html`, `runUndoConnectRuleTests()`), written first.
    Against the full clear: 8 failing / 153 — e.g. the import's "open a
    copy" observed absent, Ctrl+Z "Nothing left to undo", the imported
    category still present after the "undo", a mixed stack observed `[]`
    instead of the post-sync survivors, and the gap pin observed `[]`. With
    the rule: 0 failing / 153. **Mutation-checked**, each failing and then
    restored: revert to a full clear → 8 failing; keep everything → 16
    failing; remove the always-drop of the connect snapshot → 5 failing.
    No record in these tests depends on the 5 s merge window (they assert
    stack contents and the immediate undo result), so nothing needed
    back-dating. Two harness notes: a scenario that ends on an undo must
    `settle()` before the next one starts — the mixed-stack scenario didn't
    at first, and its late sync wrote a connected state into the shared
    storage, so the *next* scenario's page loaded as already connected
    (found because the malformed-snapshot test failed even with the correct
    rule); and an always-true assertion I had left in was removed rather
    than kept as a green row.
    **Real-device checks (as reported by Sebastian):**
    - *Laptop, on the branch, before the merge:* fresh incognito profile, an
      entry made before connecting, then connect, then Ctrl+Z, which said
      "Nothing left to undo" (the trim working as designed); and a
      create-undo-reload sequence held.
    - *Phone, on the live site after the merge:* the earlier phone run had
      used the old live code, so it didn't count. This one did: fresh
      incognito profile, **the phone doing the undo**, the laptop checked
      afterwards for ghosts (none), the tab closed right after the undo (it
      held), and the Drive button stayed on "synced". **Phone-side undo on
      the new code is verified.**
    - *Still not covered on a real device:* the entry guard (dead category
      id), the import → reconnect → Ctrl+Z path, and the pinned KNOWN GAP.

23. **A sleep that synced late — investigated 2026-10-05, not reproduced,
    nothing built beyond a wording fix; six open items recorded below.**
    Reported (details uncertain, days old): a pre-logged midnight-crossing
    sleep did not reach the laptop after its login popup and sync; it
    appeared only after the phone was opened and the laptop reloaded. No
    data was lost, only delayed. Which device it was logged on and what
    the phone's Drive button said are unknown, so Hypothesis A (a push
    failed or was deferred silently and sat pending on the originating
    device) fits but is **not confirmed**. Hypothesis B (the two halves
    syncing partly) is unlikely: the halves are separate records with
    different ids and no link (`putEntry`), but `saveSheet` and
    `syncEngine` are each synchronous, so one sync never sees half a save
    (ran in test mode: both halves stamped identically, pushed in one
    payload). They can diverge later (edit or delete one half on another
    device; ran).

    **Shipped:** the failed-push status said "Drive sync failed, will
    retry" but no retry exists. It now reads "Drive sync failed — press the
    Drive button to sync again" (both sites in `runDriveSync`).
    `runFailedPushTests()` in `selftest.html` pins this: it failed against
    the old wording (1 failing / 528) and passes after (0 failing / 528).
    Its check is "if the status says retry, a retry happens", matched on the
    word "retry" — the new wording avoids that word on purpose, so a future
    wording that says "retry" again without a retry behind it fails the
    test. `connectDrive`'s "it'll retry on the next change" toast was left:
    it is true (the next change pushes everything).

    **SUPERSEDED 2026-11-10 for (a) and (b): see backlog 36.** The decision below stands as history.

    **Decision (Sebastian, 2026-10-05): no retry, no pending indicator now.**
    Reason: not reproduced, no data lost, and every later sync pushes the
    whole state. **Trigger to revisit any of the below: a second
    reproducible occurrence, or evidence that other people use sync.**

    Open items, each with its reasoning:
    - **(a) No retry after a failed push.** Ran: after a simulated failed
      push, with the failure cleared and 3s of no action, the change stayed
      off Drive; a tap anywhere did nothing; an unrelated edit pushed it.
      Recovery needs an edit, a reload with a valid token, or the rail
      button. Nothing is lost, only delayed.
    - **(b) No pending-changes indicator.** Nothing records "local differs
      from Drive"; `toPush` is rebuilt from full state each sync. A dirty
      flag must be cleared only on a confirmed push and carry a timeout
      (hard rule 9), or it becomes the same bug again. Options considered:
      count near the logging UI, per-entry mark on the grid (conflicts with
      "the grid stays plain"), moving the existing button up when not
      synced.
    - **(c) The Drive button and status line sit below the grid on
      phones.** Both are inside `.rail`, which follows `main` and is one
      column below 1000px. Read from the DOM order and CSS (ran: DOM order
      confirmed; not seen on a device). It makes (a), (b) and (d) easy to
      miss while logging.
    - **(d) Expired token needs a user tap.** Read, not run: a non-
      interactive sync with no cached token refuses (`getAccessToken`) and
      shows "tap to resume syncing". The tap-anywhere reconnect is one-shot
      per episode, so after a dismissed picker only the rail button works.
      **Not testable in test mode:** `getAccessToken` returns a fake token
      before reaching the refusal branch, so a probe of this path just
      synced normally and proves nothing.
    - **(e) Edit during an in-flight push is dropped (reasoned only).** If
      the push is still running when the 2s debounce fires,
      `runDriveSync` returns at its guard and nothing reschedules; the
      button says "synced". Needs a push slower than 2s. No test seam
      exists; the fake Drive resolves synchronously.
    - **(f) Hung fetch leaves `driveSyncInFlight` true (reasoned only).**
      The Drive fetches have no timeout, so a request that never settles
      blocks every later sync silently until reload, with the button still
      saying "synced". Same shape as hard rule 9; the earlier audit of
      guard flags did not cover it. No test seam exists.
    - **(g) The display hours range does not sync.** `settings` never leave
      the device (by design, see item 22), so a laptop on 06:00–24:00 and a
      phone on a full day show different slices of one midnight-split
      sleep (the morning half is mostly hidden before 06:00). Not part of
      the incident as far as known, but a possible confound for "I don't
      see it".

    **Ran vs. reasoned.** Ran (headless Chrome, test mode, fake Drive):
    midnight split, ids and stamps, one-half divergence, the failed-push
    sequence above, DOM order, the full suite. Reasoned from code only:
    the production expired-token branch, tap-anywhere being one-shot after a
    dismissal, (e), (f), the CSS layout on a real phone.
    **For export analysis:** a new entry has no `updatedAt` until the first
    sync stamps it (`migrateSyncFields`), and the stamp happens before the
    push, so it can precede a failed push; `updatedBy` is the device that
    first synced the record. `updatedAt` is not the time the entry was
    logged.

24. **A full localStorage — CLOSED 2026-10-10: investigated, fixed, merged to
    `main` (`03355d9`) and on a real phone on the real origin the symptom is gone
    (undo shrink not measured there, see below).** (Built
    on `investigate/quota-full`. The incident is closed; its follow-ups, items
    25-27, are not.) Reported: on a phone the shared origin
    (`groundwork-tools.github.io`, Hours Ledger + Money Ledger) was full at
    5,169 KB: `hours-ledger-undo-v1` 4,340 KB, `hours-ledger-v2` 679 KB,
    `money-ledger-v1` 143 KB; Money Ledger could no longer save. (DevTools
    counts UTF-16, so those are about half as many characters.)

    **Found by running, in `selftest.html` against a quota-limited
    `setItem`, not by reading:** (1) `writeStore` swallowed
    `QuotaExceededError` into `mem`, which nothing reads while `storageOK` is
    true: the status line said "Saved", then "Synced with Drive", and a pull
    from Drive was written nowhere, without a word; the edit did reach
    Drive. (2) At exactly full, the startup probe throws, `storageOK` went
    false, and the app opened an EMPTY ledger with `driveConnected`,
    `DEVICE_ID` and the cached token gone (the data stayed in localStorage,
    unread). (3) A sync from that state did not push an empty ledger over
    Drive; it restored the ledger in memory only. (4) A pull on a connected
    device fails silently on the local write (same as 1).

    **Fixed, three commits, each tests-first:** `writeStore` returns whether
    the value landed; `noteLocalSave()` sets "Not saved on this device" and a
    persistent `#warn` (memory-only, names the biggest keys, as Money Ledger's
    does) and clears both on the next save that lands; both sync paths use
    `syncedStatusText()`. The persisted undo stack is capped at
    `UNDO_PERSIST_MAX_CHARS` (500,000 characters, floor 1 snapshot, in-memory
    stack unchanged) and an oversized key is shrunk at load and at the top of
    `persist()`, before the ledger is written. A failed probe keeps
    `storageOK` when `KEY`/`OLD_KEY` read back. `selftest.html`: 575, tests in
    `runQuotaSaveFailureTests`/`runUndoCapTests`/`runQuotaProbeTests`, harness
    `selftest-quota-frame.html`, fake Drive talks to localStorage directly.

    **Cost, said plainly (hard rule 5):** with a ~350,000-character ledger the
    cap keeps ONE undo step across a reload; within a session undo is whole.
    **Not done:** `hours-ledger-v2` itself still grows (tombstones, item 15,
    ~60 a week; entries) toward the shared quota; nothing prunes it (item 27).
    Money Ledger's side is in its own `CLAUDE.md` ("General fixes 2026-10-10"
    and Backlog 5-6; merged there too). The tests' quota model counts characters
    in headless Chrome; the phone verification records below are the WebKit
    evidence.

    **Found later, 2026-10-10 (ran, headless Chrome, staging rig, prefill
    preset 1): on the pre-fix build, "Export a copy" writes an EMPTY ledger when
    storage is full at load.** Hours Ledger `main` (`414b033`): the startup
    probe fails, `storageOK` goes false, the app opens the default ledger (8
    default categories, 0 entries) while the real ledger sits unread in
    localStorage, and the export button then writes a 928-byte file with no
    entries. The pre-fix banner told the person to "export a copy before
    closing" - advice that produced a file without their data. Anyone who
    exported in that state and then cleared or overwrote anything has no backup
    of the real ledger in that file. **Live `main` still has this until this
    branch merges.** On this branch (the probe fix, `07b918f`) the same export on
    a full origin wrote the complete ledger: 1,571 of 1,571 entries,
    byte-identical, and with an edit that failed to save included (1,572).
    Money Ledger's export was complete on both builds. Run in headless Chrome;
    how a phone presents the downloaded file was not tested.

    **Phone verification (reported by Sebastian, 2026-10-10; written down here
    on his word, not observed from this tool).** A real iPhone, Chrome (so
    WebKit), over plain http from the laptop (`192.168.1.69:8000`, serving
    `~/Desktop/hl-staging`), Drive never connected, the synthetic prefill data.
    - *Ran, pre-fix build, presets 1 and 3, both apps:* failed exactly as
      predicted. Hours Ledger showed SAVED and lost the entry on reload (preset
      1 also showed the red box and the default categories). Money Ledger
      showed "Expense logged" and lost the entry on reload. That the
      empty-ledger case (preset 1) reproduces on a real iPhone is the point:
      it is not only a Chrome-headless artefact. Whether his own phone was ever
      in that state is still unknown. One earlier first attempt did NOT fail;
      unexplained, not investigated.
    - *Ran, fix build, undo key at phone size (B1), presets 1 and 3:* no red
      box, real data loads, the undo key shrank from 4,339 KB to 785 KB (the
      same figure as the headless run), entries survive reload in both apps,
      Hours export 519 KB, Money export about 100 KB.
    - *Ran, fix build, undo key already small (B2), preset 1:* both apps showed
      "Not saved on this device" instead of success; the entries were gone
      after reload, as expected; Hours export 519 KB, Money export 101 KB. The
      Hours export, opened on the laptop, contains "Phone test" (the unsaved
      entry; one match).
    - ***Not covered:*** preset 2; Safari; the real origin
      (`groundwork-tools.github.io`); the Drive-connected path; the contents of
      the Money export's unsaved entry (only its size was checked). (The
      real-origin and Drive-connected gaps are partly closed by the next
      record.)

    **Real phone, real origin, after the merge (observed by Sebastian himself,
    2026-10-10; written down here on his report, not observed from this
    tool).** iPhone, Chrome (WebKit), `groundwork-tools.github.io` itself,
    Drive connected, running the merged `main`.
    - *Ran:* Hours Ledger - no red box, real categories and entries loaded, a
      new entry saved and survived a reload. Money Ledger - an expense logged
      with no "Not saved" toast, and it survived a reload; this was the
      original symptom and it is gone. Sync worked in both directions: both new
      entries arrived on the laptop. He deleted his test entries afterwards.
    - ***Not verified:*** the undo key shrinking on the real phone (that check
      was skipped; working saves are indirect evidence only); local-only users
      on the real origin (Drive was connected for this run); preset 2; Safari.
      The first pre-fix attempt on the staging rig that did not fail is still
      unexplained.
    - **Incident closed, 2026-10-10.** What stays open is the follow-up
      backlog, not the incident: item 25 (a way to free space in the app),
      item 26 (the banner's Drive sentence) and item 27 (the 2026-11-10
      re-measure of `hours-ledger-v2` growth and the 2026-12-10 deadline).
      None of those is done.

25. **No in-app way for a local-only user to free space.** When the red
    banner appears the only thing it tells them to do is "Export a copy now".
    Nothing in the app frees space: there is no "clear undo history", and the
    usage list in the banner names storage keys (`hours-ledger-undo-v1`,
    `money-ledger-v1`) that mean nothing to a non-developer. Once the undo key
    is already at or under its cap, the origin can be full because of the
    ledger itself or because of another app on the origin (hard rule 10), and
    the person has no move except exporting. Options, none chosen: a "Clear
    undo history" button (costs the undo depth that hard rule 5's narrow
    reading kept); a plain-language usage line ("Undo history 0.4 MB, Hours
    Ledger 0.35 MB, other apps 0.07 MB"); pointing them at the other app when
    it is the biggest user. Revisit when item 27's 2026-11-10 re-measure is in:
    if the runway there is under three months, do this first.
26. **The banner mentions Drive to people who don't use it.** `noteLocalSave()`
    always ends with "If Drive sync is connected it still goes to Drive." For a
    local-only user that sentence is noise about a feature they never turned
    on, and it sits next to the one instruction that matters. Show it only when
    `state.driveConnected`. Small change; the test is the banner text with and
    without `driveConnected`, written first and watched failing like the rest of
    item 24. (The same sentence is in Money Ledger's toast, which is its
    Backlog 5-6 to decide.)
27. **Tombstone cleanup and entry growth - re-measure on 2026-11-10, decide by
    2026-12-10 (proposed dates).** Extends item 15. **Status: OPEN** (as of
    2026-10-10 neither date has passed and nothing below is done).
    - *Measured* (compact JSON characters, two real exports): 2026-08-31
      186,063 -> 2026-10-05 348,903, i.e. +162,840 in 35 days, about 4,650 a
      day or 140,000 a month. Entries 820 -> 1,567 (about 95,000 a month),
      tombstones 302 -> 593 (about 38,000 a month, 27% of the growth), the rest
      (verdict metadata and so on) about 6,000 a month.
    - *ESTIMATE, not a measurement - runway until the origin is full again with
      the item 24 fixes in place:* assume the phone's limit is 5 MiB at 2
      bytes per character (about 2,621,440 characters; inferred from the 5,169
      KB full reading, unverified in WebKit) and that the spend is the state +
      ONE undo snapshot (1.16 x the state) + Money Ledger (~73,000, held
      constant) + ~5,000 of small keys. Then the state can reach about
      1,180,000 characters. At the observed 140,000 a month that is **about 6
      months from 2026-10-05 (April 2027)**; if growth doubles, **about 3 months
      (January 2027)**; for "worse than doubling" (Money Ledger also
      grows, or the phone's limit is lower than assumed), **about 2 months
      (December 2026)** - that end is a judgement, not an arithmetic result;
      the arithmetic above gives 6 and 3. So "2 to 6 months" is a range with
      an optimistic and a pessimistic end, not a forecast. Weak points: only two data points five weeks apart; the
      tombstone share included heavy testing and sync churn that may not
      continue; entry growth is real use and will. (With Chrome's larger limit
      the same arithmetic gives 7 to 15 months, but the phone is the binding
      case.)
    - *Dates:* **2026-11-10** - export again, measure the compact size the same
      way, compare with 348,903 characters / 1,567 entries / 593 tombstones on
      2026-10-05, and redo the runway; the re-measure also settles which end of
      the range is real. **2026-12-10** - the pessimistic end of the runway;
      the chosen approach must be built and verified before it, or the
      re-measure must have shown the optimistic end and moved this date.
    - *What can and cannot be done:* live entries are the user's data and are
      never pruned. Tombstones can only go once every device sharing the file
      has seen them, which hard rule 7 makes a design question with no known
      answer yet (item 15). So for entry growth the levers are *where and how*
      the state is stored, not deletion: a more compact stored shape (needs a
      `-vN` migration, hard rule 1) or moving the state out of localStorage.
      Needs its own design discussion before any code (hard rule 6).

28. **Export week - a data-only JSON file for the week on screen. Built on
    `feature/export-week` (2026-10-11); merged to `main` as `4e073b8` and live
    since 2026-10-12.** Purpose (Sebastian): hand
    one file to an agent that audits the week, instead of screenshotting the
    grid, which gets misread. Data and static definitions only, no conclusions.
    A button "Export week" in the "Your data" tools, next to "Export a copy";
    downloads `hours-ledger-week-YYYY-MM-DD.json` (the Monday). The name
    differs on purpose from the full backup's `hours-ledger-YYYY-MM-DD.json`.
    The week is `weekStart`, also in day view (E16 pins this). Code:
    `buildWeekExport(ws, exportedAt)` and the click handler in `app.js`,
    `privacy.html` has the one-line note, tests are `runExportWeekTests()` in
    `selftest.html` (E01-E19, 72 rows).
    - **Reuse, not reimplementation.** Week figures come from `weekTotals(ws)`;
      per-day logged/unlogged from `dayGaps(dateStr)`. **Checked by running,
      not only reading:** `dayGaps` does not depend on `settings.startHour/
      endHour` (an entry at 03:00-04:00 under a 06-24 setting gives the same
      gaps under 00-24), so the display range cannot leak into "unlogged".
    - **The equation, verified against an independent per-minute oracle on 300
      random weeks (0 mismatches), then pinned in E07/E14.** With S = the sum of
      every entry's duration: `sum(weekTotals.t) + weekTotals.none = S`;
      `weekTotals.logged` = the union (a minute covered twice counts once);
      `S - logged` = double-booked minutes. `weekTotals.overlap[cat]` is
      narrower: only time shared with ANOTHER category or an uncategorised
      entry. **Overlap between two entries of the same category is in S - logged
      but in no `overlap[]` value** (seen in 23 of the oracle's random
      categories). So per-category `doubleBookedMinutes` does not add up to the
      week's. That is a property of what the screen shows, kept so the file
      matches the screen, and stated in the file's definitions.
    - **Schema (schemaVersion 1; all keys, no others - E01 pins each level):**
      `schemaVersion, weekStart, weekEnd, exportedAt (UTC ISO), definitions
      {logged, categoryTotals, doubleBookedMinutes, unlogged, uncategorised,
      weekMembership, time, dst, verdict}` (static strings), `summary
      {totalMinutes 10080, totalHours 168, loggedMinutes, loggedHours,
      unloggedMinutes, unloggedHours, sumOfEntryMinutes, doubleBookedMinutes,
      entryCount, days[7] {date, weekday, loggedMinutes, unloggedMinutes,
      doubleBookedMinutes, entryCount}}`, `categoryTotals[]` (every category in
      app order incl. zero ones, then ONE row with `id: null, name: null,
      uncategorised: true`; each row `{id, name, uncategorised, minutes, hours,
      doubleBookedMinutes, verdict}`), `closeout` (`{note, closedAt}` or null),
      `entries[]` (`{date, weekday, label, category {id, name}, uncategorised,
      categoryMissing, startMinutes, endMinutes, start, end, durationMinutes}`,
      sorted by date, start, end, label, category id). Hours = minutes/60 to
      2 decimals; minutes are authoritative.
    - **Decisions (Sebastian, 2026-10-11):** `doubleBookedMinutes` at week, per
      day and per category. No break flag (a "Break" entry is an ordinary
      uncategorised entry whose label happens to be Break; the data cannot tell
      it from one the user typed). Midnight halves stay unlinked, as stored.
      A deleted category: id kept, name null, `categoryMissing: true`, counted
      in the uncategorised row, as on the screen. A static definitions block, no
      conclusions. One line in `privacy.html`. Nothing else.
    - **Per-category overlap is not additive, and no same-category overlap field
      (Sebastian, 2026-10-12).** `definitions.doubleBookedMinutes` now says so in
      words: per-category values do not sum to the week's. **Why no extra
      field:** adding a per-category "overlap within the same category" number
      would not make the figures reconcile, so it would add a column and
      promise a reconciliation it cannot deliver. Worked on the test fixture:
      Work/Admin (A) 60 cross-category + 30 same-category, Deep (B) 60
      cross-category. The week's double-booked is 90. Per-category cross values
      sum to 120, because the 60 minutes A and B share appear in BOTH rows but
      once in the week figure. Adding A's same-category 30 gives 150, further
      from 90, not closer. Reconciling would need a per-minute breakdown, a
      different and much larger file. **Reopen only if an agent actually
      misreads the file** (for example, sums the per-category values and
      reports the total as the week's double-booking).
    - **Verdicts are whitelisted on export (2026-10-12).** `exportVerdict()` writes
      a verdict only if it is exactly `increase`, `keep` or `cut`
      (case-sensitive, the rail's own `v===dv` comparison); anything else is
      `null`, and `definitions.verdict` says so. Why: the screen already treats
      any other stored string as "no verdict" (no button pressed,
      `majorityVerdict` ignores it), so the file must too. **Found by running a
      probe:** the legacy `"compress"` is cleared on load, import and undo and
      swept on sync, so it does not normally reach state, but any other string
      (`"Compress"`, `"maybe"`) survives import and load untouched and the
      export used to pass it through. Load, import and sync validation were
      deliberately NOT changed. The list is a local constant, not a shared one
      (the app inlines it in three places); E19 pins it to the buttons the rail
      actually renders and to what `setVerdict` writes. The close-out sheet's own
      button list is not separately pinned.
    - **Midnight and week edges.** `putEntry` splits at write time, so the
      export just reads two ordinary entries (first ends `1440` / `"24:00"`,
      second starts `0`). Entries belong to the week of their calendar date: a
      Sunday 23:00-02:00 entry has its Monday tail in the NEXT week's file, and
      the previous Sunday's late half is not in this one (both in E02/E12). A
      week with no entries is a full file (entries `[]`, 10080 unlogged),
      never an error.
    - **No sync fields, by construction and by test.** Every record is built
      field by field from a fixed list, never copied. E17 runs with the device
      CONNECTED to the fake Drive, asserts first that the state really has
      `updatedAt`/`updatedBy`/tombstones/`verdictMeta` (so it cannot pass
      vacuously), then walks the export's KEYS recursively (not a string search)
      for the sync/device keys and for any key outside the agreed set.
    - **Hard rules.** 4: a user-initiated download only, the same Blob + object
      URL + anchor as "Export a copy"; E16 stubs `fetch`, `XMLHttpRequest` and
      `sendBeacon` during a click and asserts none were called, and scans the
      builder and handler source for them. 1, 5, 10: read-only - no state write,
      no snapshot (E09), no storage key. 2, 3: no dependency, no build step.
    - **Known limitation: daylight saving.** The app assumes 1440 minutes in
      every day (minutes-from-midnight model). On a daylight-saving change day
      the real day is 23 or 25 hours, so that day's "unlogged" is off by 60
      minutes, in the app and in the file. Stated in the file's
      `definitions.dst`. **The wording is date-free on purpose (2026-10-12):** the
      first version named "Sun 25 Oct 2026", static text that would have gone
      stale the day after and needed someone to remember to edit it. E11 now
      fails if the note contains a year or a month name.
    - **Tests, fail-first and mutation-checked.** Written first: against the
      code with no builder, 53 of the 62 rows failed (the 9 that passed were
      setup rows and controls; four of those passed vacuously on an empty file
      and were tightened to require a non-empty one). The checks compare with an
      oracle that rebuilds the week as a per-minute array from `state.entries`
      without calling `weekTotals`/`dayGaps`/`toHM` - a check against
      `weekTotals` would pass if the builder and the screen were wrong
      together. 44 mutations, at least one per check group (E01-E18), each applied to a
      scratch copy of the repo and run against the final tests: every one
      makes the rows it targets fail (table below; "n failing / 62" is the
      block's own count; the table below was produced with the 62-row block, the
      two E11 rows added on 2026-10-12 were mutation-checked separately: date
      put back, vague "23 or 25 hours", "not additive" sentence removed, "do not
      sum" weakened - each failed exactly its own row). **Two weaknesses in my own tests were found
      by the mutation run, not by reading:** flooring hours instead of rounding
      passed because the fixture's totals were whole hours (fixed: an entry
      making logged 970 minutes = 16.17 h); sorting `state.entries` in place
      passed because E09 took its "before" snapshot after the first build had
      already sorted (fixed: the snapshot is taken before any build).
    - **Mutation results (2026-10-11, final tests; check groups that failed):**
      M01  entry gets an extra isBreak key  ->  E01, E17  (2 failing / 62)
      M02  header: weekEnd is Monday+7 instead of +6  ->  E01  (1 failing / 62)
      M03  loop reads 8 days (leaks next Monday)  ->  E01, E02, E04, E05, E06, E07, E12, E13  (11 failing / 44)
      M04  loop reads 6 days (drops Sunday)  ->  E01, E02, E03, E04, E05, E06, E07, E13, E14, E16  (11 failing / 62)
      M05  no sort (insertion order)  ->  E02, E10  (2 failing / 62)
      M06  end '24:00' printed as '00:00'  ->  E02  (3 failing / 62)
      M07  weekday off by one  ->  E02  (1 failing / 62)
      M08  duration = end instead of end-start  ->  E02, E15  (3 failing / 62)
      M09  uncategorised name shown as 'Uncategorised'  ->  E03  (2 failing / 62)
      M10  deleted-category entry not treated as uncategorised  ->  E03  (1 failing / 62)
      M11  categoryMissing always false  ->  E03  (1 failing / 62)
      M12  deleted-category entry id dropped (null)  ->  E03  (1 failing / 62)
      M13  logged = naive sum of durations  ->  E04, E05, E06, E07, E14  (6 failing / 62)
      M14  unlogged measured against the 06-24 window  ->  E04, E13, E14, E15  (5 failing / 62)
      M15  hours floored instead of rounded to 2 decimals  ->  E04, E07  (2 failing / 62)
      M16  per-day logged = naive sum of the day's durations  ->  E05, E14  (3 failing / 62)
      M17  per-day unlogged against the visible window  ->  E05, E13, E14, E15  (5 failing / 62)
      M18  week double-booked = sum of per-category overlaps  ->  E06, E07, E14  (3 failing / 62)
      M19  per-category double-booked always 0  ->  E06, E14  (2 failing / 62)
      M20  categories with 0 minutes omitted  ->  E07, E13  (3 failing / 62)
      M21  uncategorised row counts only null-category entries (drops deleted-category minutes)  ->  E07, E14  (3 failing / 62)
      M22  verdict read from the wrong week  ->  E08, E13  (3 failing / 62)
      M23  close-out always null  ->  E08  (1 failing / 62)
      M24  close-out copied whole (leaks updatedAt/updatedBy once connected)  ->  E17  (2 failing / 62)
      M25  entry copied whole from the stored record  ->  E01, E17  (3 failing / 62)
      M26  sorts the stored array in place  ->  E09  (1 failing / 62)
      M27  builder pushes an undo snapshot  ->    (0 failing / 0)
      M28  definitions: DST sentence removed  ->  E11  (1 failing / 62)
      M29  definitions: next-week sentence changed  ->  E11  (1 failing / 62)
      M30  definitions: 'union' wording removed  ->  E11  (1 failing / 62)
      M31  definitions: 'local' removed  ->  E11  (1 failing / 62)
      M32  definitions: exceed sentence removed  ->  E11  (1 failing / 62)
      M33  definitions: hours-range sentence removed  ->  E11  (1 failing / 62)
      M34  empty week returns null  ->  E08, E11, E13, E14  (5 failing / 62)
      M35  entries outside the visible range dropped  ->  E02, E04, E05, E06, E07, E14, E15, E16  (9 failing / 62)
      M36  filename collides with the full backup's  ->  E16  (2 failing / 62)
      M37  handler exports the focused day in day view, not the week  ->  E16  (2 failing / 62)
      M38  network call inside the builder  ->  E16  (2 failing / 62)
      M39  network call inside the click handler  ->  E16  (2 failing / 62)
      M40  button label changed to 'Export'  ->  E16  (1 failing / 62)
      M41  privacy note removed  ->  E18  (1 failing / 62)
      M42  weekStart header uses the day after  ->  E01, E16  (3 failing / 62)
      M43  totalMinutes 10079  ->  E04  (1 failing / 62)
      M44  builder resets the display range to 00-24  ->  E09, E15  (2 failing / 62)
      One harness caveat: in the batch run, M27 printed "0 failing / 0 total"
      (the headless page produced no result rows - the same thing happened
      once to M12 and M26 in the first batch); each was re-run alone and
      flipped as shown. Rows with no mutation of their own are setup rows,
      preconditions and controls (E01 "builder exists", E15/E16 setup, E17
      connect/precondition/"state keeps its sync fields"); an empty-file
      pass would show there as a failing row, not a green one.
    - **Not covered (updated 2026-10-12):** the suite spies on
      `createObjectURL` and the anchor's `click`, so it proves the wiring, not
      that a browser saves the file; that part was checked on a real phone after
      the merge (see "What's live and verified" and the decision below). Still
      not covered anywhere: the two daylight-saving days themselves, and
      midnight, overlap and verdict cases against live data (the suite only).
    - **Phone check moved from before the merge to after it (Sebastian,
      2026-10-12).** The standing rule asks for a real-device preview of anything
      touching touch or mobile layout before merging. Here the check was done on
      the live site after the merge instead. Why: the feature is read-only (no
      state write, no storage key, no sync), so the worst case is a button that
      does nothing or a file that does not download, and a revert means
      reverting one merge commit. The LAN preview suggested at the time (serving
      the branch from the laptop) would have cost a setup for a risk that small.
      The phone check passed. This narrows the rule for read-only additions; it
      is not a precedent for anything that writes state.

29. **Daily close-out - click a day header, see that day's time per category,
    write one optional highlight line. Phase A (engine) built on
    `feature/day-closeout` (commit `759e1c8`); Phase B (the day sheet, the header
    buttons and marker, the hover preview, the Highlights section in the week
    close-out sheet) is commit `893032f`. MERGED to `main` as `0b852ef` and pushed
    on 2026-10-20; LIVE.**
    - **Rollback:** `git revert -m 1 0b852efa63fc8007b9a371e1d4fe00a58956e193` on
      `main`, then push (revert the merge commit, not the two feature commits).
      Before the merge `main` was `d106b022a29c8dd80edca98417a38022f1e4e31c`. A
      rollback does not delete highlights already written: they stay in
      `hours-ledger-v2` as unknown keys, and in the Drive file until an older device
      pushes a file without the key.
    - **Verified after deploy (ran):** the live `app.js`, `index.html` and
      `styles.css` are byte-for-byte the merged files; details under "What's live
      and verified".
    - **Reported before the deploy, not observed from this tool:** Sebastian checked
      Phase B on a phone and a laptop (test-mode build) and took a downloaded backup
      of the live Drive file and an exported copy of the local data before the first
      deploy.
    - **Not yet verified (nothing here is marked verified):**
      1. Real two-device Drive sync of highlights (set on one device, seen on the
         other; clear on one, gone on the other).
      2. The real Drive file after the first write: that it still matches the
         downloaded backup apart from the new `dayHighlights` key.
      3. Other devices and browser profiles beyond the ones checked before deploy.
      4. Any cached old tab: a tab still running pre-deploy code has no
         `dayHighlights` in memory, and its next save drops highlights from the local
         ledger (see "Known gaps" below).
    Decisions (Sebastian, 2026-10-20), each with
    its reason:
    - **D1: 140 characters.** Enforced in the setter (`normalizeHighlightText`,
      code points so an emoji is never cut) and, in Phase B, `maxlength` on the
      input. NEVER enforced in sync or import: truncating a record that arrived
      from Drive would be data loss. A longer synced note is stored whole and only
      clamped on display. The weekly close-out note has no cap and stays as it is.
    - **D2: same-day conflict between two devices is last-write-wins on
      `updatedAt`, and the sentence that lost goes to `console.log`**
      (`logSupersededHighlights`, in `syncEngine`). Same precedent as Money
      Ledger's: its first version showed a notice whenever last-write-wins
      discarded an edit and reversed that the next commit (SYNC-LESSONS.md) - an
      event that rare is noise by the time it appears, and the resolution is
      right either way. Reason this still logs the text: unlike a verdict, what
      is discarded is the user's own prose, so it is kept recoverable for anyone
      looking in DevTools. Not logged: a remote copy that is this device's own
      stale echo (mergeRecords case 3 - not another device's work), and a loser
      whose text equals the winner's. It also logs text that loses to a newer
      clear. **Known weakness:** last-write-wins trusts both devices' wall
      clocks, so a device with its clock ahead always wins. The only live-versus-
      tombstone protection is mergeRecords' 5-second window (live wins inside it).
    - **D3: undoing a highlight edit or clear is a FORWARD edit**
      (`undoDayHighlightsAsForwardEdits`, called from `applyState` under the same
      gate as the entry path), **scoped to highlights only.** Entries keep
      `undoEntriesAsForwardEdits`; categories, verdicts and close-outs keep the
      whole-snapshot behaviour, and **backlog 22 stays open for those.** Why a
      plain snapshot restore is wrong here: it brings back the OLD stamp, which
      loses last-write-wins forever against a device that already holds the newer
      text. Reproduced before the fix (selftest `DH15`/`DH16`/`DH17`, 4 failing of
      110): A edits first->second, B pulls it, A undoes, and A ends on "first"
      while B and Drive stay on "second"; an undone clear is back on A but stays
      deleted on B; and undoing an unrelated action rolled another device's newer
      highlight back. Rule, per date: same text as now -> keep the current record
      untouched (no restamp, no sync churn); different -> write the snapshot's text
      (or a tombstone if the snapshot had none) with a fresh stamp from this
      device, unless the current record was last written by ANOTHER device (theirs;
      an undo of something else must not roll it back). A device that never
      connected takes the plain snapshot path and gets no tombstone container.
    - **D4: names `dayHighlights` / `deletedDayHighlights`.**
    - **D5: the day-view header also opens the sheet** (Phase B).
    - **D6: the week close-out sheet lists only the days that HAVE a highlight, in
      day order; days without one show nothing, no dashes** (`weekHighlights()`
      returns exactly that; a whitespace-only text counts as none).
    - **Also decided:** today and past days can be opened, future days cannot
      (`dayIsOpenable`); no notes-browsing view; no required action.
    - **Sync design (hard rule 7).** Close-out shape (inline stamp, date as the
      record id) plus verdict-style tombstones, merged by the unmodified
      `mergeRecords()` with `DAYHIGHLIGHT_FIELDS=["text","deleted","deletedAt"]`.
      Clearing writes a tombstone, **only for a highlight that exists on this
      device** (a date it has never seen a note on may have one on Drive; a
      tombstone for it would delete something nobody acknowledged). Setting a
      highlight removes its tombstone, and `flattenDayHighlights` resolves a date
      found in both containers to ONE record (tombstone only if strictly newer than
      a stamped live record; an unstamped live record is kept) - the backlog-18
      collision, closed twice. A remote file with no `dayHighlights` key (an older
      device's push) is read as `[]`; local highlights survive and go back up. Both
      push call sites (`connectDrive`, `runDriveSync`) carry the field.
    - **Per-day figures.** `dayTotals(date)` mirrors `weekTotals` for one date. A
      midnight-crossing entry is already two entries on two dates (`putEntry`
      splits at write time), so per-day totals use the split with no extra code;
      checked against an independent per-minute oracle. For TODAY, unlogged time is
      only the part of the day that has already happened (`dayElapsedMinutes`: a past
      day is 1440, a future day 0, today the minutes since midnight;
      `dayUnloggedMinutes`). A past day's unlogged time stays fully visible.
    - **Known limitation: daylight saving.** The app assumes every day has 1440
      minutes. On a change day the real day is 23 or 25 hours: Sunday 25 Oct 2026
      (Europe) is a 25-hour day, so that day's "unlogged" is off by 60 minutes -
      here as in the week view and Export week. Not fixed; the minutes-from-midnight
      model cannot represent it.
    - **Known gaps, said plainly.** (1) An already-open tab running pre-deploy code
      has no `dayHighlights` in memory; its next save rewrites `hours-ledger-v2`
      without them. Connected devices recover them from Drive (an absent record is
      kept); a local-only user's highlights written in the new tab can be lost.
      Narrow window, cannot be prevented from here. (2) Hover is a convenience
      only (Phase B): below 820px and on touch the sheet must be fully usable.
      (3) Highlights are deliberately NOT in Export week (E-tests unchanged; DH20
      pins it); "Export a copy" includes them because it writes the whole state.
    - **Tests (`selftest.html`, `runDayHighlightTests()`, 137 rows, DH01-DH21b).**
      Written first. Against the unchanged `app.js`: 31 failing / 47 rows (a
      scenario that cannot run becomes ONE failing row naming the missing hook).
      With the engine but WITHOUT the D3 forward-edit: 4 failing / 110 rows, all
      undo divergences (the evidence for D3 above). With it: 0 failing. Full
      `selftest.html`: `PASS - 0 failing / 853 total` after Phase B (647 before
      this branch, +137 highlight engine, +69 Phase B UI); `EXPECTED_MIN_ROWS` is 853. Sync tests use the real `syncEngine()` for a
      second device ("dev-B") against the same fake Drive, as in the undo blocks;
      stamps a test depends on being old are written explicitly (the 5-second
      window masks a wrongly-written tombstone otherwise).
    - **Mutation checks (2026-10-20, 52 mutations, each applied to a scratch copy
      and run against the final tests; every one makes at least one row fail).**
      Two things the first mutation run found in my OWN tests, fixed before this
      count: no row covered the LOAD-path migration (added `DH01b`), and `M49`
      (undo revive leaves the old tombstone) survived because the flatten guard
      and the sync rebuild clean it up later (added an immediate-after-undo row to
      `DH16`). Two kills are by crash, not assertion: `M01` (no empty map -> the app
      does not load at all) and, in the first run, `M43`, which was a malformed
      mutation of mine (a dangling `else`) and was redone as a valid one.
    - **Rows no mutation turns red (31 of 115, said plainly).** "Every mutation is
      caught" is a statement about the 52 mutations, not about every row. Of the 31:
      8 are setup rows (the fake-Drive connect completed); about a dozen are basic
      behaviour my mutation set does not target (trim, newline collapse, "exactly
      140 kept", the cap constant, a past day is openable, per-category raw sums,
      the split fixture's own precondition, an empty day is all zeros); and 5 are
      CONTROLS for merge cases that the unmodified, shared `mergeRecords()`
      delivers (a local edit newer than a tombstone wins, the 5-second window,
      identical text, local newer wins, my own stale echo). Those controls passed
      even before the engine existed (they are in the 31-failing/47 run as PASS)
      and would only flip if `mergeRecords` itself changed, which the older sync
      suite already guards. Do not read them as evidence for the new code.
    - **D3 stress test (2026-10-20, `DH21`/`DH21b`) - it already behaved correctly.**
      Scenario: B writes a newer highlight and syncs; A, having pulled nothing and
      still holding its older text, undoes an UNRELATED action (an entry delete),
      then syncs. Result: A, B and the fake Drive all end on B's newer text, and A's
      highlight record is byte-for-byte unchanged by the undo (same text, same
      stamp). Why: the snapshot being restored holds the same highlight A already
      has, so the equal-text rule leaves the current record alone; nothing is
      restamped. The "restamp only what the undone action itself changed" fix
      proposed for this case is therefore what the rule already does, using
      "text equals the snapshot's" as the proxy (a whole-state snapshot cannot say
      which keys an action touched; it can only be compared with the state it
      replaces). The mutation that breaks it is `M48` (drop the equal-text early
      return, so every key is restamped): A, B and Drive all end on A's OLDER text,
      which silently overwrites B's newer prose. `DH21` fails under `M48`. Related,
      and decided here rather than assumed (`DH21b`): when A undoes its OWN highlight
      edit while B has since written something newer that A has not pulled, A's undo
      is a new edit and wins last-write-wins; B's sentence is logged as superseded
      (D2). **Known hole, not built:** two tabs of the same browser profile share one
      device id, so the ownership guard cannot tell a second tab's edit from this
      tab's own; an undo in a stale tab can restamp over the other tab's newer text.
      That is the same multi-tab hazard that already applies to the whole ledger.
    - **Boundary rows (`DH03b`).** 139, 140, 141 and 142 characters; whitespace
      inside the budget (140 real characters inside 10 spaces is kept whole); a cut
      that lands on a space leaves no trailing space; trim; and collapse of `\n`,
      `\r\n`, tab and runs of spaces to one space; a whitespace-only value clears.
      Mutations `M53` (cut at 141), `M54` (cut at 139), `M59` (cut at 138), `M55` (no
      trim), `M56` (no trim after the cut), `M57` (no collapse) and `M58` (collapse
      spaces only) each turn their matching rows red; total 59 mutations on the
      engine block.
    - **Not covered (engine):** a real device, real Drive, a real browser clock
      around midnight, the two daylight-saving days.

    **Phase B - the UI (built 2026-10-20, uncommitted when written).**
    - **What it is.** A day header (today or a past day; in day view too) is a real
      `<button class="daybtn">` that opens a sheet for that one date: time per
      category, an Unlogged line ("Unlogged so far" for today), and a single-line
      field (`maxlength` 140; Enter saves, Escape or Cancel discards; empty clears)
      saved through `saveDayHighlight` (one undo snapshot) with a toast that has
      Undo. A future day is plain text, not a button. A day with a highlight carries
      a small **square** mark (`.hl-mark`) and says so in its accessible name. The
      marker is square, not a dot, because the design allows no rounded corners.
      The week close-out sheet shows a Highlights section listing only the days that
      have one, in day order, and the whole section is hidden when there are none.
      All highlight text is inserted as text, never as markup.
    - **Hover is a convenience only.** `attachDayPreview()` attaches the hover
      preview only when the browser reports hover capability (`hoverCapable()`, the
      same signal as the 168-hour bar). Nothing else depends on it. A TEST_MODE-only
      query flag `?hltest=1&nohover=1` makes a sandbox behave as a touch device, so
      the suite runs the whole flow (header, sheet, save, week sheet) without hover
      (`PB07b`); mutation `P39` (buttons only on hover-capable browsers) turns it red.
    - **Behaviour worth knowing.** The sheet does not re-render while it is open: a
      background sync landing mid-edit cannot replace what is being typed, so its
      totals are as of the moment it opened. A save the browser refuses is reported
      as "Not saved on this device", never "Saved" (`PB09`). The global Enter
      shortcut that opens a new entry is blocked while the day sheet is open.
    - **Tests (`runDayCloseoutUITests()`, 69 rows, PB01-PB09).** Written first:
      against code with no UI, 15 failing of 17 rows (the scenarios stop at the first
      missing element). 46 mutations on the UI (`P01`-`P46`, across `app.js`,
      `styles.css` and `index.html`), each turns at least one row red. Rows no
      mutation turns red (18 of 68, said plainly) are mostly basics the engine tests
      already cover (save stores trimmed text, 140 stored, unlogged on an empty day),
      setup preconditions, and negative checks (no verdict buttons in the day sheet).
      The Phase B suite runs in a `display:none` iframe: it reads DOM, state and
      computed style and dispatches synthetic events, so it **cannot** prove layout,
      tap-target size, real touch dispatch or how a phone renders the header button,
      the square marker or the sheet.
    - **Not covered (Phase B):** a real phone below 820px, real touch, the on-screen
      keyboard with the field focused, a real mouse hover and the tooltip's real
      position, text-selection drag on a real device.

    **Testing and deploy rules for this feature (Sebastian, 2026-10-20).**
    - **Real two-device Drive sync of highlights cannot be verified before deploy.**
      Google sign-in only completes on the production origin and on `localhost`; no
      preview origin is authorised and the test build uses a fake Drive. So the suite
      (a fake Drive, plus "device B" driven through the real `syncEngine()`) is the
      only pre-deploy evidence for highlight sync. The first real two-device run
      happens on the live site, after deploy.
    - **Before the FIRST deploy, both of these must exist:** (1) a downloaded backup
      of the live Drive file `hours-ledger-sync.json`, and (2) an "Export a copy" of
      the local data on each device that syncs. The first deploy is the first time
      any device writes `dayHighlights` into the real Drive file.
    - **How the branch is tested on devices.** No origin-guard code is added (that
      would be new behaviour under hard rule 6). The phone uses the LAN URL with
      `?hltest=1` ONLY, e.g. `http://<laptop-LAN-IP>:<port>/index.html?hltest=1`,
      served from the laptop on a port other than 8000; test-mode storage is
      suffixed and the Drive functions return before any `fetch()`. Real data goes
      in by importing an "Export a copy" there (import forces `driveConnected` off).
      On the laptop, `localhost` is used ONLY in a fresh incognito window: the
      normal profile's `localhost:8000` may hold a connected ledger, and a normal
      window there would auto-sync this branch to the real Drive file. Do not push to
      get a `raw.githack.com` preview; that origin cannot sign in to Drive and the
      branch is deliberately not pushed before it has been tested.

30. **The existing week close-out is stamped at sync time, not edit time, so an
    offline edit can beat a newer one - REASONED, NOT REPRODUCED. Not fixed in
    `feature/day-closeout`.** `closeoutSave` (`app.js`) replaces
    `state.weekCloseouts[wk]` with `{note, closedAt}` and no `updatedAt`/
    `updatedBy`; `migrateSyncFields` stamps an unstamped close-out with the time of
    the next SYNC, not of the edit. Consequence, from reading `mergeRecords` case 6
    (last-write-wins on `updatedAt`): device A edits the note offline at 10:00 and
    syncs at 18:00; device B edited it at 12:00 and synced at 12:05. A's record is
    stamped 18:00, newer than B's 12:00 edit, so A's older text wins and B's edit is
    lost. Same shape as the "stamped late" flaw the entry path avoids by stamping
    on write. Two other things on the same code path, also read and not run:
    `closeoutSave` takes no `snapshot()` (an edit of an existing note overwrites it
    with no undo - hard rule 5), and a close-out has no tombstone (backlog 12
    phase 2). The day highlights (item 29) stamp at edit time and do not share the
    flaw. A fix would stamp in `closeoutSave` under the same `state.deletedEntries`
    gate and add the snapshot; it needs its own test written first (two devices,
    the offline edit ordering above) and its own decision.

32. **Repeat-day toggle keeps focus inside the entry sheet.** After a click on a Repeat day button the button stays focused; the sheet's Enter-to-save ignores BUTTON targets, so Enter toggles it again instead of saving. Same cause as the Enter bug fixed outside modals (the page-level blur skips `.scrim`); the preset chips were fixed individually. Found by reading, not fixed.
33. **The Enter-to-open-entry shortcut does nothing on devices without hover.** It is gated on `(hover: hover)`, so on a touch-only device (iPad without a mouse) Enter silently does nothing. Found by reading, not fixed.
34. **The close-out sheet has no Escape handler** (the entry, day, Sessions and intro sheets do), and neither do the category picker or the category-delete panel. Escape silently does nothing there. Found by reading, not fixed.
35. **Enter on the page silently does nothing in several states:** with a date input or `<a>` focused, in Review, while any modal, the category picker or the delete panel is open, and when the focused element is an input, select or button. Most of these are deliberate guards, none says so on screen. Found by reading, not fixed.

36. **Phone bug 3: a failed push is kept, retried on foreground, and shown - REVERSES the backlog 23 decision. Built on
    `hours-ledger-phone-bugs` (2026-11-10), NOT merged, never run against a real Drive file or a real phone.**
    - **The decision it reverses, quoted verbatim from backlog 23 (Sebastian, 2026-10-05):** "**Decision (Sebastian, 2026-10-05): no retry, no pending indicator now.** Reason: not reproduced, no data lost, and every later sync pushes the whole state. **Trigger to revisit any of the below: a second reproducible occurrence, or evidence that other people use sync.**"
    - **What overrides it (the stated trigger was met):** a second occurrence, on Sebastian's phone, reproduced in TEST_MODE. A real entry logged on the phone showed "sync failed", was not on the laptop 1h20 later, and appeared only after he tapped sync on the phone, signed in to Google again, reloaded the phone and reloaded the laptop. Phase 1 (`DIAGNOSIS.md`) showed why: one push failed, nothing retried (backlog 23(a), reproduced by running), and the cached token then expired while the phone sat idle, so recovery needed a Google sign-in. **Retry alone would not have caught that case**: the retry cannot run once the token has expired (a silent popup is blocked without a tap), so what covers it is the visible bar, and the two are decided together. "Not reproduced, no data lost" no longer holds: the data was not lost, but it was invisible-and-absent for over an hour with nothing on screen saying so.
    - **Scope approved (Sebastian, 2026-11-10): cause + retry + visible bar. Bugs 1 and 2 of that report are not part of this.**
    - **(1) Cause kept.** `runDriveSync`'s two failure paths (the merge `catch` and the final `.catch`, which used to take no argument and discard the error) now go through `showDriveSyncFailed(e, fromMerge)`. `describeDriveFailure` sorts a failure into `network` (a TypeError whose message reads like fetch's own: "failed to fetch", "load failed", "networkerror"; a plain code-bug TypeError is NOT labelled network), `auth` (HTTP 401), `http` (any other status), `merge` (from `syncEngine`) or `other`. The status line names it ("Drive sync failed (no connection) - press the Drive button to sync again"), `console.warn("[drive] sync failed: ...")` logs it, `lastDriveFailure` holds it (in memory). Nothing is sent anywhere (hard rule 4). The Drive HTTP errors now carry their status as `e.status` (`driveHttpError`, same message text as before). **A 401 also drops the cached token** and goes to the reconnect state: the token looked valid (not expired) but Google refused it, so a retry or a tap that reused it could only fail again (reasoned; a real 401 with an unexpired token was not produced).
    - **(2) Retry on foreground.** `retryUnsyncedOnForeground()`, called from `recheckDriveToken` (visibilitychange to visible, focus, pageshow): if the device is connected, has unsynced changes, no sync is in flight, reconnect is not already needed and a valid cached token exists, it runs `runDriveSync(false)`. **Non-interactive on purpose, and with no valid token it does nothing**: the existing foreground check has already put the button and bar in the reconnect state, and the next real tap (the bar, the button, or anywhere) is the gesture. The three events a phone fires together are one attempt (the in-flight guard). **Not built: a timer retry while the app stays in the foreground.** The approved scope said foreground and focus only; a failed push with the app held open still waits for the next edit, a foreground event or a tap on the bar. Said plainly because it is the one gap left.
    - **(3) The bar.** `#unsyncedBar`, a `<button>` above the masthead in normal flow, "N changes not on Drive yet - tap to sync". Ink background, paper text, square, no shadow, 44px minimum height, NOT flag red. **Placed in flow at the top, not fixed or sticky**, so it cannot sit over the grid, the log sheet or its Save button; the cost is that it is seen when the page is at the top, not while scrolled down to the grid (the Drive button lives below the grid on a phone, backlog 23(c), which is part of why the bar exists). Hidden on print. Tapping it runs `runDriveSync(true)`: the existing resume/reconnect flow, the tap being the gesture. `pointerdown` skips it, as it skips the Drive button, so one tap is one attempt.
    - **When it shows:** `driveConnected` and a count above 0 and (a recorded failure, or a reconnect needed, or the first unsynced save is more than `UNSYNCED_GRACE_MS` = 30 s old). The grace period is the answer to "an ordinary save is on Drive in about 2 s; a bar that flashed on every edit would be noise" (a test samples every 5 ms across an ordinary save and sees it never shown). A timer only re-evaluates the bar; it guards nothing (hard rule 9). A count left by an earlier session with a first save older than the grace period shows at load, so on a reload with a valid token it can show for the second or two before the catch-up sync clears it.
    - **(4) The count.** `unsyncedCount` is saves, not entries: every `persist()` on a connected device adds one (an undo of an entry is a save too). Only a push that landed removes the ones it covered: the count is read at the line where the merge reads the state, so a save made while a push is in flight stays counted. It lives in its own device-local key `hours-ledger-unsynced-v1` as `{n, since}` (a few dozen characters, removed at 0; `-TESTMODE` suffix in tests), like `DEVICE_ID`: never in `hours-ledger-v2`, never pushed, so hard rule 1 holds and a test fails if the ledger ever gains such a field. Hard rule 10: negligible spend. It survives a reload (a phone discards backgrounded tabs): a fresh page with an expired token shows the same bar and count. **Edge cases, said plainly:** a settings change (display hours) is a save and is counted although settings never sync, so a failure can say "1 change" for something Drive never held; the connect flow's own first push failing does not add a count (the old "Connected, first push failed" path is unchanged).
    - **(5) Hard rule 7: no merge semantics changed.** Not touched, checked by diffing the hunk headers and grepping the diff: `mergeRecords`, `syncEngine`, `dedupeCategoriesByName`, every `flatten*`/`unflatten*`, `sweepCompressVerdicts`, `migrateSyncFields`, `sameContent`, the `*_FIELDS` lists, `applyState` and the undo forward-edit functions. The diff only touches `persist` (one counter call), `runDriveSync`/`connectDrive` (failure display, the covered count, clearing on a confirmed push), `getAccessToken`/`driveWriteFile`/`driveFindFileId`/`driveReadFile` (a TEST_MODE seam, and the status-carrying error), the foreground and pointerdown listeners, `showDriveReconnectNeeded` (refreshes the bar), and the load-time bar refresh. The merge reads the same state and pushes the same payload as before; a retry is just another ordinary sync.
    - **Tests (`selftest.html`, `runPhoneBug3RecoveryTests` + `runPhoneBug3FixTests`, 79 rows), written first.** Against the code before the fix: 41 failing of 73 rows (clean assertions, no crashes). With it: `PASS - 0 failing / 79` for the two blocks, and the full suite `PASS - 0 failing / 1878 total`. **TEST_MODE seam for the expired-token branch:** `setTestRealTokenCache(true)` makes `getAccessToken` read the real token cache and refuse a non-interactive call with no valid token, as production does. Structural limit: the branch returns in every case (cached token, refusal, or the fake token for an interactive tap) before `loadGisScript` or `google.accounts`, so it cannot open a sign-in or reach googleapis.com; the tests also replace `fetch` with a counter that rejects and assert no request and no Google `<script>`. Fault injection for the cause tests (`setTestDriveFault("network" | status)`) builds its errors with the real `driveHttpError`. **Mutation-checked, 25 mutations, each applied to a scratch copy and run against the final tests; every one turns at least one row red** (retry removed, retry made interactive, count never cleared / never counted / not stored / leaked into the ledger, grace removed / never ending, network or merge or HTTP failures mislabelled, 401 keeping the token, status without reason, no console log, bar not refreshed on failure, bar click dead, the test seam reaching the network, bar fixed-position / rounded / shadowed / flag red / 40px / placed after the masthead, count zeroed on failure). Two mutants of mine survived their first run because the mutation was wrong (it hit the production refusal path, which TEST_MODE never reaches; and it re-inserted the bar where it already was), not because a row was weak; both were redone as valid mutations and killed.
    - **Not covered by any test, said plainly:** an edit made while a push is in flight (the covered-count logic is reasoned, not run: the fake Drive resolves synchronously); a real 401 with an unexpired token; a real expired token on a real phone; how the bar looks and wraps on a phone, and whether it is "hard to miss" while the page is scrolled; real `visibilitychange` dispatch on a phone; the real GIS popup after a bar tap.
    - **Adjacent problems found, NOT fixed (hard rule 6):** (i) backlog 23(f): a Drive fetch that never settles leaves `driveSyncInFlight` true, so a tap on the bar would then do nothing; the bar would be showing, but its tap blocked. **FIXED the same day, see the timeout follow-up below** (it was a failure mode of the recovery path itself). (ii) backlog 23(e): an edit made while a push is in flight does not reschedule a sync; it stays counted and the bar shows after the grace period, and a foreground event or a tap pushes it. (iii) the pre-existing connect flow's failed first push has no count. (iv) the status text of a retry that fails again is overwritten each time (no history).
    - **Follow-up 2026-11-10: a hung Drive request is a counted failure of kind "timeout" (closes backlog 23(f); hard rule 9).** Reproduced first by running: with a request that never settles, `driveSyncInFlight` stayed `true` for good, the button kept reading "Drive: synced" with 1 change unsynced, no bar, and a tap did nothing (27 of 117 rows failing against the code before the fix). Fix: every Drive request (the four real `fetch` calls: search, read, upload, create) runs through `driveTimed(start)`: an `AbortController` aborts it after `DRIVE_REQUEST_TIMEOUT_MS` and it is rejected with an error marked `.timeout`; `describeDriveFailure` records it as kind `timeout` ("Drive sync failed (Drive did not answer in time) - ..."), the existing failure path then releases the flag, counts it, shows the bar and leaves the bar tappable. First settle wins; a late response or the abort's own error is ignored. The timer is per request (a sync is up to three) and covers reading the body.
    - **Why 30 s (arithmetic, NOT measured on a real network):** the ledger is ~350 KB, so an upload at a poor ~100 kbps takes ~28 s and must not be called hung; a truly silent request should free the bar within half a minute. Too short turns a slow but working upload into a failure that repeats on every retry (and a retry would then never get through); too long keeps the bar dead for that long. 300 ms under `TEST_MODE`. Revisit if the real-phone check shows slow uploads failing, or a hang lasting visibly long.
    - **Reasoned, not run:** a timed-out upload may still have reached Drive; the retry resends the whole state, an ordinary idempotent sync, so nothing is duplicated or lost (the merge treats it as the device's own echo). That a real `fetch` honours the abort and closes the connection. A real silent connection on a phone. Not covered: `connectDrive`'s own first-connect requests share the wrapper, but no test hangs them (a timeout there reaches `driveConnectFailed` with the message "Drive did not answer within 30 s"). Late-settle ordering (a response arriving just after the timeout) is by construction (the `done` flag), not tested.
    - **Tests (`runDriveTimeoutTests`, 40 rows):** a hang on each of the three requests (`setTestDriveHang`) frees the flag with no tap, records kind `timeout`, shows a status line that is not "no connection", logs the cause, counts it (count 1, bar shown), aborts the request (the hang seam listens to the real `AbortController` signal and counts it), and then a tap on the bar pushes the entry and returns the count to 0; a foreground event retries after a timeout; a source scan requires all four real requests to sit inside `driveTimed` (the real `fetch` calls are unreachable under `TEST_MODE`, so this is the only guard on them). Mutation-checked, 9 mutations, each turns rows red: timer never fires (25), error not marked (9), kind not classified (9), one request left bare (1, the source scan), flag not released (17), not counted (4), reads as "no connection" (3), abort not called (3, after the first version of the test missed it and the abort-counting seam was added), bar tap swallowed after a timeout (6). `selftest.html`: `PASS - 0 failing / 1918 total`; `EXPECTED_MIN_ROWS` 1918. The other adjacent items (23(e), the settings count, the connect flow's first push) were not touched.

37. **Entry sheet: Save entry sat below the fold on a phone (2026-11-13, branch `hours-ledger-save-button`, NOT merged, NOT seen on a real phone).** Reported by Sebastian: after typing a note on his phone, Save is not visible; he CAN scroll the sheet with the keyboard up, so nothing is clipped, Save is just below the fold. **Cause (from the diff of 9796148..c35d017, reasoned about the effect, not measured):** the 2026-10-27 label presets replaced the one-line `.recent` row (10.5px chips, 3px padding) with `.labelpresets`, which on a phone are 40px-tall chips, two per row, up to 8 (up to 4 rows, ~178px as measured in the presets entry above). Nothing about `.sheet`, `.scrim` or `.sheet-actions` changed in that diff, and Save is the last block of the sheet, so the sheet got taller and Save moved down. Whether a Chrome update also contributed cannot be checked from here. **Options weighed:** (a) sticky Save row inside the sheet - **chosen**: CSS only, three lines, no change to the sheet's size, works with the sheet's existing scroll; (b) `dvh` instead of `vh` for max-height - only helps the URL-bar case, and does nothing for an on-screen keyboard (dvh does not shrink for it), so it would not have fixed what was reported; (c) scroll Save into view on focus - JS, fires only on focus, fights the user's own scrolling. **Fix:** `#scrim .sheet-actions{position:sticky;bottom:0;margin:20px -20px -20px;padding:12px 20px 20px;background:var(--paper);border-top:1px solid var(--rule)}`; entry sheet only (intro, close-out, day sheets unchanged); square, no shadow. **Tests:** `runSaveFooterTests` SB01-SB06 pin the computed CSS (failed 2 of 6 against `main`'s stylesheet; 4 mutations caught). They cannot show Save is visible with a real keyboard: the iframe has none. **Not covered:** a real phone with the keyboard up (iOS and Android may differ), the sheet at 320px, and the sticky row covering the last ~70px of content while scrolling (by design).
    - **Second attempt (2026-11-13): the sticky row alone did NOT keep Save visible on iPhone Chrome (WebKit) with the keyboard open (reported by Sebastian).** Reasoning (what I know vs guess): the entry scrim is `position:fixed; inset:0`, i.e. the LAYOUT viewport, and `92vh` is measured against that too. On iOS the keyboard does not resize the layout viewport (known, documented WebKit behaviour; not re-measured here); only `window.visualViewport` shrinks, and iOS may also pan it (`offsetTop > 0`) to reveal the focused field. So the scrim still reached under the keyboard and the sheet's bottom, with the sticky row pinned to it, sat under the keyboard. Guess (not checked): that `visualViewport` fires `resize` as the keyboard opens and `scroll` as iOS pans it, on this iPhone/Chrome version. **Fix:** `applyVisualViewportFit(vv, coarse)` in `app.js`, called on `visualViewport` resize and scroll and when the sheet opens: while the entry sheet is open on a coarse-pointer device with no pinch zoom it sets `--vvh`/`--vvt` on the scrim and adds `.vv`; the stylesheet then places the scrim at the visual viewport's top with its height and caps the sheet at that height minus the scrim's 40px padding. Desktop (no coarse pointer), a pinch-zoomed page, a missing `visualViewport` and a closed sheet all remove `.vv`, so desktop behaviour is unchanged; `closeSheet` clears it. No flag, no timer (hard rule 9). The sticky Save row stays (it keeps Save pinned when the sheet is taller than the visible area). Entry sheet only. `runVisualViewportTests` VV01-VV15 drive the function with FAKE visualViewport values and read computed style; 10 mutations caught (one survived first because my VV12 re-applied the fit with the sheet already closed; the test was fixed, not the code). They do NOT prove it works on an iPhone. **Open:** other sheets (Sessions, day, close-out) have the same kind of exposure and were not touched.
    - **Shipped 2026-11-18 on code reasoning and passing tests only: NOT verified on a real iPhone.** `selftest.html` `PASS - 0 failing / 1939 total` at `savebtn2`. A debug readout and a seeded-storage preview were built to look at the tall label-chip case (two temporary commits, reverted before the merge; main contains no debug code); the iPhone test of the preview showed Save fine with empty test storage and the tall case was never seen on the device, so the cause of Save getting stuck after a note-chip tap on Sebastian's real data is **not** established (the 92vh/large-viewport hypothesis was neither confirmed nor ruled out). Sebastian verifies in real use. **Roll-back rule: if Save is hidden or the entry sheet is mis-sized on his iPhone, revert the merge** (`git revert -m 1 <merge-sha>`, then push). Other sheets (Sessions, day, close-out) may share the same keyboard exposure; untouched. Separately, the Google sign-in handoff landing on another Chrome tab on iPhone is a known platform issue with no app-side fix.

38. **Sync without help from the person (2026-12-31, branch `claude/project-thread-8iz6mn`, NOT merged, not run on a real phone or against a real Drive file).** Groundwork for replacing Drive with a real database: both gaps exist with any remote, so they were fixed in the shared sync path.
    - **An edit made while a push is running is now pushed afterwards** (closes backlog 23(e), which was only reasoned until now; reproduced first by running, with a slowed fake push). After a push lands, `runDriveSync` schedules another sync if anything is still counted as unsynced.
    - **A failed sync retries by itself while the page is open** (the gap backlog 36 left on purpose): 5 s, 15 s, 1 min, then every 5 min, plus at once on the browser's `online` event. Not retried: a rejected sign-in and a failed merge. Always non-interactive, so it never opens a sign-in window. No merge semantics changed (hard rule 7), no stored key or shape changed (hard rule 1).
    - **Still not covered:** an expired Google token needs a tap. That is the problem the database replaces, not one this fixes.
    - **Tests:** `runUnattendedSyncTests` US01-US10, written first (5 of 14 rows failed against the old code). 5 mutations, each caught; the one that made the retry hammer without a pause survived the first version, so US04b was added. Full suite run in four parallel parts: 369 + 473 + 673 + 439 = 1954 rows, 0 failing.
    - **Database: Cloudflare, free plan (Sebastian, 2026-12-31).** Appwrite's free plan pauses a project after 7 days without a browser visit to its Console; app traffic does not count.

39. **Database instead of Google Drive (2026-12-31, branch `claude/project-thread-8iz6mn`, NOT merged; `main` keeps Drive because Andreas uses it).** At Sebastian's request this version drops "no backend" and Google; hard rules 2 and 4 now read "one exception: this app's own server, only after signing in". Rules 1, 3, 5, 7 stand.
    - **Merge change with the 5 s check (2026-12-31): the 5-second "live wins" window no longer applies when both stamps come from the SAME device.** The window exists because two devices' clocks can disagree. With the faster check, an entry logged and undone on the phone within 5 s was seen by the laptop in between and stayed there as a ghost (caught by the browser test's undo step, which failed every time). One device has one clock, so the later stamp is simply later. Identical stamps, and stamps from two devices, keep the old rule: deleting on the laptop an entry the phone saved less than 5 s earlier still brings it back.
    - **Server (`cloud/src/worker.js`, schema in `cloud/migrations/`): one Cloudflare Worker serves the app and `/api`, with a D1 database.** It stores and guards records and never merges. Each write names the `rev` it was based on; if the stored rev differs, that record is refused and the device pulls and merges first. That is hard rule 7 enforced by the database, which Drive could not do (it replaced the whole file).
    - **App: the merge engine is untouched.** Only the transport under it changed, so internal names still say "Drive" (`runDriveSync`, `connectDrive`); renaming them is a separate change. A page pulls everything once, then only changes; it asks for changes every 5 s while visible (30 s until Seb asked for real time, 2026-12-31; two devices visible around the clock make ~35,000 of the free plan's 100,000 daily requests) and on return to the foreground. Nothing new is kept in localStorage except a "has signed in" marker.
    - **Sign-in: one password, stored as the Worker secret `APP_PASSWORD` (12+ characters), exchanged for a cookie page scripts cannot read, 400 days, renewed while used.** Weighed: Google again (the hourly login being removed), email codes (needs a mail service). 10 wrong tries per address lock sign-in for 15 minutes; signed-in devices are unaffected.
    - **Own address, own storage quota** (hard rule 10 no longer shared with Money Ledger there). Data does not move by itself between addresses: it goes over with Export a copy / Open a copy.
    - **Tests.** `cd cloud && npm install && npm test` (server against a local D1, 15) and `npm run test:browser` (the real app in two browsers against the real server, 14: offline, lost answer, simultaneous edits, undo, signed out). `selftest.html` 1949 rows with backlog 40 merged in; the 27 fewer than before tested Google's sign-in window, which is gone.
    - **Not covered:** a real phone, the real Cloudflare database, whether the login survives weeks on an iPhone. Two tabs of one browser still share one device id, so a stale tab can win over the other tab's edit (unchanged from Drive).

40. **The log box on a phone is a pop-over that fits the screen (2026-12-31, second version).** Sebastian called the old floating frame very buggy, so it first became
    a full screen; after using that the same day they asked for the pop-over back: the week visible behind it, a tap outside to close it, recents above the categories
    and the times visible on opening. **Decided by Sebastian: pop-over, recents above.** Do not go back to full screen or to recents below.
    - **What the first version was right about is kept:** title fixed on top, Save row fixed at the bottom, only the form between them scrolls, nothing past the edge.
    - **Recents are one line that is always there and swipes sideways.** Wrapped rows above the categories pushed them down by up to 184 px as one was tapped; a line of
      fixed height cannot. When it is empty it says why. Cost: more than two or three recents need a swipe.
    - **Date, From and To share one line** and category buttons are 36 px tall (other controls 40+), so all three are visible on opening with 20 categories at 393x670 and up. On a
      phone narrower than 375 px the date has its own line and the times need a scroll.
    - **The empty strips on the iPhone, second diagnosis (`logbox4`); the first one (`visualViewport` reports short) was wrong or incomplete: its fix shipped and the
      strips stayed.** Seb's second screenshot shows the dimmed layer AND the week behind it cut off at the same lines, about 22 px from the top and 68 from the bottom. Measured in
      Chromium: `lockBodyScroll()` (item 17) makes the body fixed, so the page drops from ~2,700 px to one screen and its scroll to 0. **Inference, not seen on a phone from
      here:** iPhone Chrome with its toolbar folded then gives the page a shorter area. The lock now holds `<html>` at its old height, for every sheet; body stays fixed, so
      nothing behind can visibly scroll. The dimming also runs 160 px past its edges as a backstop. If a strip returns, measure on the phone before a third theory.
    - **The box may use everything but 12 px above and 40 below** (was 12% of the height; Seb: "still quite a lot more space to be used. The sides are good"). At 393x761
      the whole form fits without scrolling, 20 categories included. The wider strip is below because the thumb is there.
    - `visualViewport` places the box only when it is at least `KEYBOARD_MIN_PX` (150) shorter than the page, i.e. when a keyboard is up.
    - **A tap outside no longer loses a half-filled entry:** if anything changed since the box opened, a toast offers "Bring back" for 14 s, on the laptop too. The hidden
      form keeps its values, so nothing new is stored. Cancel and Escape close for good.
    - `runLogBoxPhoneTests` LB01-LB20 and `runVisualViewportTests`. **Not covered by the suite:** WebKit's own date and time controls, the real keyboard, touch. The other
      sheets (Sessions, day, close-out) keep the old frame.

41. **Claude can read the ledger: a connector at `/mcp` (2026-12-31, branch `claude/project-thread-e22d99`, built on item 39; live since 2026-12-31).** Asked for by Sebastian. **DECIDED by Sebastian 2026-12-31: Claude stays read-only here.** Why: the weekly audit only needs reading, and writing would need its own code and an undo. Checked with real use: the week of 2026-11-30 went through `export_week` into Life Hub and all 154 entries matched.
    - **Four tools** (`cloud/src/ledger.js`, SELECT only): `get_week` (the figures of Export week plus close-out note and day highlights), `compare_weeks`, `search_entries`. The week arithmetic is a second copy of the app's, because app.js needs a browser; `npm run test:browser` syncs a random messy ledger through the real app and requires `get_week` to equal the app's Export week file. Change one, run that.
    - **`export_week` (2026-12-31, for Sebastian's weekly audit into Life Hub).** It returns a link to the app's own Export week file (`cloud/src/week-file.js`); the receiving app fetches it. Why a link: the alternative is Claude retyping 120-170 entries into another tool, where one slip corrupts the stored history unseen. The link is 32 random bytes, kept in `OAUTH_KV` for 10 minutes, opens one week, needs no sign-in (the other app has none). Rejected: a permanent key shared between the two apps (one more secret, and it would open everything). Highlights stay out, as in the app's file. The browser test requires the file to equal the app's download; only the order of the category rows may differ, because the database does not keep the app's order.
    - **After adding or renaming a tool,** use "Refresh tools list" on the connector in Claude's settings and open a new chat; until then Claude keeps its old list.
    - **Same Worker, not a second one:** one address, one password, one deploy. `cloud/src/index.js` sends only the connector's own paths to it; everything else goes to `worker.js` as before. Without the `OAUTH_KV` binding the connector is off.
    - **Sign-in is OAuth, because Claude offers personal accounts nothing else but an open server** (fixed keys are a limited beta). It uses `@cloudflare/workers-oauth-provider` rather than code of our own; `/authorize` is ours and takes the app password, under the same guess limit as the app. Only Claude's two published identities are accepted, and open registration is off, so no other app can even show the password page. The connection lasts while used, 90 days idle. Changing `APP_PASSWORD` ends it within an hour.
    - **Claude's token does not open `/api`.** Writing would need its own scope and its own code.
    - **Dependencies:** two server libraries plus zod, bundled by Wrangler at deploy. Nothing new reaches the browser (hard rules 2 and 3 stand).
    - **Hard rule 4:** connecting Claude sends what it reads to Anthropic. `privacy.html` says so.
    - **"This week" is the Copenhagen date**, fixed in `ledger.js`; the server cannot know the phone's time zone.
    - **Tests:** `claude.test.js` (14: the whole sign-in, another app, a forged form, a stolen code, a changed password, nothing written); six protections removed one at a time, each caught. **Not covered:** the real Claude, the real database.

42. **"Categories" and "Your data" are folded (2026-12-31, branch `claude/project-thread-1tgu0t`; Sebastian confirmed it on their phone in a test copy).** Asked for by Sebastian.
    - **Native `<details>`, folded on every load, opened with a tap.** He did not say whether they start folded or remember their state; folded each time is
      the reading taken. Weighed: remembering the last state per device - one more stored key for little gain, and it would drift back to "always open".
    - **The save and sync status stays in the "Your data" heading**, so a failed or signed-out sync is readable while folded; the "changes not synced" bar on top is untouched.
      **Cost, said plainly:** the button text itself is hidden, so a device where sync was never turned on (or was turned off by opening a copy, then reloaded) shows only "Saved".
    - "Add" moved from the heading into the fold as "Add category" (a button inside a clickable heading invites mis-taps). The two storage warnings now say the export is
      "under Your data". A folded section is left out of a printout; the totals above still name every category.
    - Enter on a heading reached with Tab opens the heading, not a new entry; after a mouse click the heading gives up focus, as buttons do.
    - **Tests:** `runFoldTests` FO01-FO15 at 390 and 1200 px, written first (failed on the old page). `test-browser` opens the sections as a person does, and signs a
      signed-out phone back in by tapping the folded "Your data" heading.

43. **Category colours and the colour picker (2026-12-31, asked for by Sebastian).** He likes how Google Calendar's colours stay distinguishable; ours were "not amazing" and turned "too bright or dark" quickly.
    - **Presets: Google Calendar's 24 colours**, in its order, replacing the 15 of 2026-08-20. Those had to reach 3:1 against the paper, a floor that existed because block text was always white; it forced every hue into one dark, muddy range. **That floor and the "order is load-bearing" rule are dropped.** Instead `inkOn()` picks white or ink per block (at least 4:1 on every preset, tested). Cost: yellow and lime are weak against the paper itself, so shape comes from the block's border. The hex values are Google's published ones, not samples from his screenshot, which carries his display's colour profile.
    - **Picker: the saturation/brightness box is gone.** It gave every colour a path to black, white and neon. Two strips replace it, Colour and Shade, in OKLCH, limited to lightness 45-86 (`SHADE_MIN/MAX`), so equal positions look equally light at every hue. Rejected: limiting the old HSV box, because the same position in it is glaring in yellow and near black in blue.
    - Presets show which one the category has (outline) and which are taken (corner mark, names in the tooltip). A new category gets the preset least like any in use (`nextColor()`), not the next in the list.
    - `dragStrip` is the guard for a sync landing mid-drag (was `dragBox`). Reset paths, hard rule 9: release, cancel, change, window blur, and a 15 s timeout.
    - **Bug found and fixed:** Sessions declared a second `catColor()` in the same scope, which replaced the grid's; uncategorised blocks got no colour, so white text on a pale block. It is `catDotColor()` now.
    - **Not changed:** stored colours and `DEFAULTS` (hard rule 8). The presets recolour nothing.
    - **Not covered by the suite:** a finger on the strips, and how it looks on a real iPhone.
    - **Reversed the same day: block text is white on every colour again ("only white text").** `inkOn()` now only draws the "in use" mark on the presets. Known cost: white is hard to read on light colours (Meditate 1.8:1, Girlfriend 2.1, Walk 2.2, Transport 2.5; 4.5 is the usual minimum). Stored colours were not touched.
    - **Turned down the same day: a Google-like week grid** (rounded blocks, no borders, no stripes, true heights). He was shown it beside today's grid and chose "Keep it as it is". Do not propose it again unless he asks. Known and left as is: an entry of about 10 minutes is drawn taller than its time and gets partly covered by the next one.

## Sessions design decisions

Backlog 31, branch `feature/sessions` (built overnight 2026-10-22 under written instructions; NOT merged, NOT
deployed, never tried on a real device or against a real Drive - see `OVERNIGHT-STATUS.md` for what was run).
A session is a named, ordered set of blocks stored as offsets from a start time. Each decision below was made
before the build and is recorded with its reason so it is not reopened by accident.

**Stage 1 - the data, its sync, save-as-session, manual apply**
- **Shape.** `state.sessions[id] = {id, name, blocks:[{offset,duration,label,cat}], schedule, updatedAt?,
  updatedBy?}` and `state.deletedSessions[id] = {updatedAt, updatedBy, deletedAt}`. Both keys are optional and
  additive (`migrateSessions` on load, import and undo/redo): `hours-ledger-v2` is unchanged (rule 1).
  Applying creates ordinary entries. No link back, no planned/confirmed state, no new entry field.
- **The whole session is the sync unit, last write wins.** Why: a session is edited as a unit; per-block records
  would let two devices produce an interleaved session nobody wrote. The text that loses is `console.log`ged
  (same precedent as day highlights), not shown.
- **blocks and schedule are flattened to canonical JSON text for sync.** Why: `mergeRecords` compares content
  with `===` (`sameContent`), so an array or object field from two separately built states never reads as
  equal and would always fall through to last-write-wins. As text, equal blocks are equal strings and take case
  2 ("same content"). `mergeRecords` itself is shared and untouched. Pinned by S06 (with a control row that
  shows the raw-array trap).
- **Random ids, no name dedup.** Why: nothing references a session id (entries carry no back-link), so a
  duplicate cannot silently reassign anything, unlike categories (which is why category name dedup exists and
  hurts). The user deletes the extra one. Rejected: an id derived from the pattern - it breaks the first time
  the user edits the session.
- **Tombstones only for a session that exists on this device; stamps at edit time, behind the
  `state.deletedEntries` gate.** Same rules as the day highlights, for the same reasons (hard rule 7; the
  stamped-at-sync flaw in backlog 30).
- **Undo of sessions is a forward edit in stage 1** (`undoSessionsAsForwardEdits`), not a whole-snapshot
  restore: a restore brings back the old stamp (a ghost after an undone create; last-write-wins lost after an
  undone edit - the backlog 22 class). Guarded on ownership: a session another device last wrote is theirs. A
  snapshot taken before this feature has no `sessions` key; undoing onto it keeps the current sessions.
- **Category remaps.** `dedupeCategoriesByName` and `doDeleteCategory` (with a target) move block categories the
  way they move entries', and restamp a session they change. Delete without a target leaves dangling ids, as
  for entries; apply then treats a block whose category is gone as uncategorised.
- **Apply.** Any start date, past or future. One `snapshot()` for the whole apply = one undo step. Midnight:
  `sessionSegments` splits exactly as `putEntry` does (a block past 24:00 moves to the next date). Overlap with
  existing entries is ALLOWED with a preview (the app has always allowed overlap and shows it as double-booked;
  refusing would block pre-logging a day that already has something, overwriting would destroy data). Double
  submit: the first click takes the session id out of `sessApplyId` before doing anything and disables the
  button; the apply is synchronous so no flag can stay stuck (rule 9).
- **Dismissed suggestions and banner dismissals are device-local, capped, never synced.** A dismissal is a
  preference, not data. A suggestion's identity is a cluster whose centre moves as data grows, so a synced
  dismissal would need fuzzy matching inside a merge record, and one that wrongly suppresses a real pattern
  would be a silent loss. (Stages 2 and 3.)
- **Known cost, not fixed (open issue):** applying to a future date creates ordinary entries, so the current
  week's 168-hour bar, week totals and Export week count time that has not happened as logged. By instruction:
  no marker, no new field.
- **Known gap, same as the day highlights:** an already-open tab running pre-feature code has no `sessions` in
  memory; its next save rewrites the ledger without them. Connected devices recover them from Drive.

**Stage 2 - the optional schedule and the "Did this happen?" banner**
- **Shape.** `schedule = {weekdays:[0..6, Mon=0], start:minutes, since:"YYYY-MM-DD"}` inside the session record (so it
  syncs with it, and is in the content whitelist); anything malformed is null (the session stays, unscheduled).
- **The prompt is DERIVED, never stored.** An occurrence (session, date) prompts only when: the schedule names that weekday;
  date >= `since`; date is today or yesterday; the window (start .. start + the session's length) is over - strictly,
  `now > end`; NO entry overlaps the window by even a minute; and this device has not dismissed it. Why "any overlap
  silences it": someone who logged anything there has spoken for that time; asking again would be inferring. Why derived:
  logging by hand, applying ahead, or another device's apply arriving by sync all make it vanish with no flag to sync or to
  get stuck (rules 7 and 9). Cost: a neighbouring entry that ran one minute into the window silences it (the safe direction:
  no nag). Why strictly after the end: the question is about something that has finished.
- **Yes logs the session at its scheduled start on that date** as ordinary entries (one snapshot), and the toast says to
  adjust them if it ran differently. The click handler re-derives the prompt before acting, so a stale row (window filled
  since it rendered, e.g. by a sync) does nothing. No is a dismissal, not an edit: no snapshot.
- **Dismissals** live in their own device-local key (`hours-ledger-sessions-dismissed-v1`, capped at 50, newest kept), not in
  `state`, never pushed. Two devices can therefore ask the same question once each; if both press Yes before syncing, both
  sets of entries survive (double-booked, visible, undoable) - documented and tested, not prevented.
- **Declaring a schedule is an undoable edit** (`setSessionSchedule`, one snapshot, restamped). `since` is the day it is
  declared and that day counts (a question recorded in OVERNIGHT-STATUS.md).
- **Not tested because it cannot be under TEST_MODE:** the 60 s timer and the focus/visibility refresh (skipped there).

**Stage 3 - the first detector (REMOVED in R4, 2026-10-24).** One-block clusters with a fixed 12-date minimum, ranked by weekday concentration. Measured wrong
as the log grows (chance alone cleared a fixed 12 in 1.0% of scrambled logs at 88 days, 8.3% at 110, 75% at 150, always at 250), so it was replaced by the redesign
below; its code, tests and `tools/derive-min-dates.py` are gone (`tools/validate-noise-filter.py` replaces the tool). Its dismissal key format `category@start` still
hides a one-block package of that category.

**Stage 3 REDESIGN (decided 2026-10-23/24; R1-R5 built on `feature/sessions`, NOT merged, never seen on a real screen; status in OVERNIGHT-STATUS.md)**
- **Goal.** Detection exists to make logging as effortless as possible. Frequent habits are the best suggestions, daily ones included. Suggestions are
  PACKAGES (a sequence of blocks, e.g. get ready > bike > Muay Thai); accepting one creates a multi-block session (no schedule). Detection still only
  proposes creating a session and never logs entries. Weekly habits are found as well as daily ones. This replaces "rank by weekday concentration"
  and the fixed 12-date minimum.
- **Ranking: entries saved per week = recent weekly rate x number of blocks.** The rate counts full-package days in the last 56 days; the denominator is
  the shorter of 56 days and the time since the package first appeared (floored at one week). **The 56-day window is a DESIGN CONSTANT, not derived**
  (on the real export the top group of the ranking was stable across 84-, 56- and 28-day windows; 28 days was noisy). A habit that stops falls in rank as
  its rate falls and rises back to the top if it resumes. No minutes figure in the UI (the seconds-per-entry cost is unknown).
- **Noise filter, computed in the app from a closed form on each user's own log.** A first block qualifies if its distinct dates reach k_all (any-weekday
  test) OR its dates on one weekday reach k_wd (weekday-specific test); each test is held to 2.5% so the union is at most 5%. The closed form
  (per-category expected distinct dates in a 16-minute window, Poisson tail, one fitted constant c0 = 4.0) matched the time-scramble simulation within
  one on the real log and on synthetic logs of four densities. Measured combined false-positive rate at the thresholds: 1.6% (60 days), 1.9% (88), 0.9% (150),
  and, after the weekday constant was refitted (see "As built"), 0.7%-2.8% from 35 to 250 logged days. **There is NO bump above 150 logged days** (an earlier +1 patch was dropped 2026-10-24). **Thresholds above 150 logged days rest on resampled days (the simulation resamples the real 88 days) and are unvalidated until a real log of 150+ days exists.** Thresholds: 60 days 10/6, 88 days
  12/6, 150 days 16/8, 250 days 21/10. **Gate: no suggestions below 35 logged days**, the smallest log at which a once-a-week habit logged every single week
  can clear the weekday test. Claims are limited to this one real log (subsets from 14 days, bootstrap above 88) plus synthetic logs; a second real log is a
  human gate before any merge.
- **Decision D1 (2026-10-24): the filter stays as designed, so a habit dormant for months fades as the log grows. It is a chance filter, not a hide rule.**
  The threshold rises with the log, so a habit that stops keeps its old count and is eventually overtaken. Measured (closed form, 2.5% per test): the school
  package B1 (18 dates) fades at about 198 logged days (~16 weeks of no repeats, so a 7-week school break is safe); School 13:00 B4 (24 dates) at ~316
  (~33 weeks); the Muay Thai first block (14 dates, 7 of them Fridays) at roughly 150-200 logged days (60-100 days of no repeats; CORRECTED 2026-10-24 - the first figure, ~127 logged days / ~39 days, counted the any-weekday test alone, but the habit also survives on the weekday-specific test until its 7 Fridays fall below k_wd); a weekly habit with 7 Fridays at ~150 (~62 days). If it resumes it
  reappears as soon as its cumulative count clears the threshold again, and ranks high by recent rate. **Option (b), "never hide anything that ever passed", was rejected:**
  repeated chances to pass inflate the false-positive rate with log length (measured 16.7% at 150 days at 2.5% per test; ~0.5% per test is needed to hold 5%), and
  at 0.5% per test the Muay Thai weekday threshold at 88 days is 7 against 7 Fridays: zero margin.
- **Packages.** Midnight halves of one entry (same category AND same normalized label, next calendar day, total under 1,440 minutes) are folded into one block,
  so "Sleep" is the whole night; the evening date owns the occurrence; an unmatched evening half stays an ordinary block, and one on the log's last day is left out
  until the next day exists. A package starts at a qualified first block (densest 15-minute window per category, one occurrence per date) and extends while
  a later block, matched by category AND offset window (+/-15 min) so a short interposed entry does not break it, is present on at least 50% of the first
  block's days (**the 50% retention is label-calibrated, not derived from the null**: the lowest labelled-"yes" retention was 57-62%). Eligibility is tested per
  first-block cluster at the 16-minute-window threshold; qualified clusters with the same category sequence and first-block medians within 30 minutes (two
  adjacent windows) merge into one suggestion with median offsets and durations (B2+B5, B6+B9); a lower-ranked package whose first block has the same category within
  30 minutes of a block of a higher-ranked package is absorbed (this removes B14 and B15). A package that merely PREPENDS a block to a higher-ranked one is
  not absorbed (B6 over B2), which is why B11 ("Fix hair > Journal", labelled "no") is still suggested: no rule separates it from B6/B9 (the share of the base's days
  carrying the extra leading block was 18% for B11, 25% for B1, 40% for B6+B9, a three-point fit), so it stays showing with "Not now" and is pinned by a named test.
- **As built (R1-R3), including three things that differ from the plan and why.** (1) The weekday constant: the closed form that the app uses keeps the log's REAL weekday mix, and with the first constant (4.0) it gave k_wd = 7 at the real 88-day log
  where the simulation says 6 (zero margin for Muay Thai); refitted to **c0_wd = 3.25** (any value 3.0-3.5 matches the simulation at every size), c0_all stays 4.0; the combined false-positive rate at the shipped thresholds measured 0.7%-2.8% from 35 to 250 logged days.
  The +1 above 150 days was dropped (decision 2026-10-24). **Hold-out for the refit (RAN 2026-10-24; there was NO hold-out when the constant was first chosen):** constants fitted on sizes up to 150 only, then predicting 200 and 250: combined false-positive rate 4.0% at 200 and 4.5% at 250 (margin to 5% is thin); on 36 independent synthetic logs of different densities the worst was 3.0%. Caveats: sizes above 88 resample the real 88 days, and the independent logs use uniform times. (2) Later blocks are matched by category and a +/-15-minute window (`PKG_MATCH_WINDOW_MINUTES`, a DESIGN CONSTANT, not derived from the null) around the END of the previous matched block plus the usual gap,
  not an offset from the first block's start: the first version failed to form School > Walk and Girlfriend > Prep for bed > Sleep on the real log because an earlier block's length varies; a generated test with exact durations had missed it.
  (3) Eligibility is tested per first-block window BEFORE merging variants (the noise null is calibrated for a 16-minute window), so a habit split into two time variants that are each too thin to clear the filter alone is not found.
  On the real export (88 days) the detector lists 14 suggestions: all 12 "yes" habits, B11 (pinned), the three unlabelled candidates; B14 and B15 are absent.
- **As built (R4): the Sessions sheet.** `suggestPackages(state)` runs `detectPackages` as of TODAY, drops this device's dismissals and keeps the top 3
  (`SUGGEST_TOP`). A card shows the exact clock time of every step (anchor + offsets, a step past 24:00 marked "(next day)"), the full days (and how many days had the
  first step), the weekday evidence and "about N entries a week" (= effort). Below 35 logged days the sheet says suggestions start at 35 and how many there are.
  Accept (`createSessionFromPackage`) makes ONE session with every block, no schedule, logs nothing, one undo step; the first click takes the pending suggestion out
  (double-click guard, no async flag, rule 9); any malformed block creates nothing. "Not now" = `dismissSuggestion`: device-local key
  (`hours-ledger-sessions-dismissed-suggestions-v1`, capped at 50, never synced), remembered as `category sequence@anchor minute`, hides a package with the same
  sequence whose anchor is within 30 minutes. Mitigation 1: the "Did this happen?" button reads "Yes, log 06:00-07:40" and the toast repeats the times and says they
  are the session's stored times. Mitigation 2: a sentence appended to Export week's `definitions.logged` (key set unchanged). Not built: the device-local
  unedited-entries list.
- **Card layout (2026-10-25, after the owner's look at a real laptop screen).** The first card was a flex row (text column + non-shrinking buttons), which left the text a ~120 px column. Now a block that stacks: title; one `.sugg-step` row per step ("HH:MM-HH:MM  label  duration", category muted and shown only when it differs from the label); one meta line ("N full days of M, weekdays, about N entries a week"); two buttons in a row, at least 44 px tall. The "e.g. dates" line is gone. Layout and text only: detection, thresholds, ranking, memo unchanged. Tests RS17/RS17b (DOM order, no flex row, no repeated label, computed 44 px) and RS18 (a VISIBLE iframe of 390 px and 1000 px, measured Blink layout: widths, order, button row, no sideways scroll). They cannot prove it looks right, and not in WebKit or on a phone. **Polish (2026-10-25):** the title is short (the first step's label, plus the last one's when different: "Prep for bed, Sleep"; the full chain is only in the step rows) and the create button reads "Create session" so it stays on one line at 390 px (it wraps below about 350 px; measured at 320 px). Button-row tests now also require equal widths and at least 45% of the card each, so the stacked / not-stretched mutants fail at 390 px too.
- **Card polish, round 2 (2026-10-25).** Title = the first step's label only (round 1 had "first, last"; reversed on the owner's request). "Create session" is the primary (`.solid`, the same fill as Save session), "Not now" a plain `.ghost`, both 44 px tall, equal width, same padding. Meta line: "N of M days · about N entries a week". Weekday counts: a seven-cell strip M T W T F S S, each with its count, zero days muted (`--none`). Intro: "Proposals only. Nothing is logged." (one line). "Save logged time as a session" is a `<details id="sessSaveBox">` under one 44 px row; open by default only when there are no suggestions, set when the sheet OPENS (a redraw never folds it); Close sits outside the fold. "(next day)" is a small line under the time range, so it cannot widen the time column; the three columns of a card are shared by its rows (subgrid), so labels and durations line up. Tests RS17-RS19b; 20 mutants, the first run left two survivors (subgrid removed; strip cells not filling the strip), fixed with two new assertions and killed. Not verified: the owner's screen, phones, WebKit; subgrid needs a current browser (a fallback keeps per-row columns).
- **Cost and when it runs (R4, measured).** `suggestPackages` has NO cache. It runs when the Sessions sheet opens, after every action in the sheet, and on every
  `render()` WHILE THE SHEET IS OPEN (`renderSessionsIfOpen`); with the sheet closed `render()` does not touch it. On the real 88-day export (1,892 entries; real
  clock in the browser pane): `detectPackages` 31 ms first call / 19 ms median, `suggestPackages` 41 / 13 ms; `render()` 3 ms with the sheet closed, 10.7 ms median
  with it open. Generated logs (same clock): 365 days realistic 36 ms, 1,000 days realistic 188 ms, 1,000 days dense (80 entries a day, 8 categories) 742 ms, 1,000
  days in a 2-hour band 318 ms. **Decided 2026-10-24: memoized** (`suggestionKey` / `suggestCache`, one entry, memory only). The key is an exact string of the reference date, the raw dismissals, every category (id, name), the sessions (JSON) and every entry (date, id, start, end, category, label), so a change of any of them recomputes and nothing else does; the state is mutated in place all over the app, so identity could not be a version. Building the key is one linear pass over the entries. Tests RS16 (hit/miss counters). **Clock independence:** the detector reads no clock (its only default is `sessionNow()` in `suggestPackages`); RS15 runs the same fixtures with the page's `Date` replaced by a fixed instant and moved across midnight and expects identical results, except that a planted day leaving the 56-day window lowers the effort by exactly one day's worth.
- **Complexity (REASONED from the code; the growth numbers above were RAN).** Entry passes (thresholds, fold, grouping) are O(E log E) in the number of entries. The
  loop that grows fastest is the cluster extraction in `pkgClusters`: each pass is a sweep of one category's n occurrences, each pass removes at least the
  minimum number of dates (about 6-20), so the worst case is O(n^2 / minDates) per category (n = that category's entries); a single category with 100,000
  entries would be the slow case (not measured, not realistic). The second matching pass is O(first-block days x blocks x entries that day). Merge/absorb is
  O(P^2 x blocks) for P qualifying packages (95 found on the dense 1,000-day log). Measured growth from 365 to 1,000 days (2.7x) was 3.8x-5.2x: mildly super-linear.
- **Timing guard (RS14).** Seven generated logs (88/365/1,000 days; realistic, dense, tight), each call against a stated budget about 10x the measured time
  (200/500/2000/2000/7500/1000/3000 ms). **The headless run's clock is frozen during synchronous work** (a 4.4 s busy loop inside a timer read 0 ms, measured), so the
  guard calibrates its clock first: `performance.now()` if it sees a fixed busy loop, otherwise the Date header of a synchronous request to the serving
  `http.server` (real time, 1 s resolution, budget widened by 2 s), otherwise the rows FAIL. In the headless gate only a gross slowdown is therefore caught; for
  millisecond budgets run `selftest.html` in a normal browser. A loop that never returns cannot be caught from inside the page; the runner's own cap (NO SUMMARY after
  ~22 min) stops it. Slow mutant (clustering repeated 25x) turns 5 rows red in the headless run.
- **Window cap, RECOMMENDED NOT BUILT (2026-10-24):** scan only the last 250 calendar days before the reference date (the range the thresholds were tested on; 150 of it on real days). Measured (real clock): the real 88-day export gives the identical 14 packages with or without it; a 1,000-day generated log goes from 838 ms to 266 ms; a habit that stopped 600 days ago is still listed (effort 0, last) without the cap and gone with it; thresholds at 1,000 days are 35-42 / 13-15 without it and 15-17 / 7-8 with it. Cost of the cap: habits older than 250 days vanish and the fade of stopped habits changes from threshold-driven (D1) to window-driven. Needs a decision, its own tests and mutants.
- **UNEXPLAINED, NOT REPRODUCED, NOT RESOLVED (2026-10-24).** The first full run of the new block produced no output for 13+ minutes (an empty dump); bisecting by
  scenario (RS01-RS10, one run each) found no scenario that hung, the same code then completed, and a mutation run (m09) also ended with "NO SUMMARY" once. No input
  that makes `app.js` loop was found. Suspected harness (background Chrome processes), but that is a suspicion, not a finding. A second, smaller unexplained item: RS01 failed (no package shown although 60 days were eligible) in 2 of 4 runs of one mutant and in 0 of about 15 runs of the unmutated code or after; a diagnostic row now records why if it recurs.
- **Labels (2026-10-24).** Yes: B1, B2, B3, B4, B5, B6, B7, B8, B9, B10, B12, B13. No: B11, B14, B15. **STILL PENDING (must be filled before any merge):** Breakfast ~08:10 (30 min, 30 days),
  Girlfriend ~19:00 (118 min), School 08:25 (30 min) - the owner's answers were left as placeholders; their ground-truth specs are not in the R3 tests yet.
- **Rubber-stamp mitigations (decided):** exact times on the one-tap button and in the toast, and a sentence in Export week's `definitions.logged`; the device-local
  unedited-entries list is deferred.

**Log today (decided 2026-10-25, owner's answers A-D; built on `feature/sessions`, NOT merged, never seen on a real screen)**
- **Detection still never logs.** "Create session" (from a suggestion) and "Save logged time as a session" only SAVE a session. Entries are created only from a SAVED session: a primary button "Log today HH:MM-HH:MM" on each session row, showing the exact times it will log (mitigation 1), and the toast repeats them. Default date is today; a small "Other day" control opens a date field (starting at tomorrow, past days allowed) and the button then names that day. No date picker in the main path. A tap logs exactly the date and start the button showed (data attributes), never a recomputation; a button that says "today" refuses after midnight, refreshes, and asks for another tap.
- **`defaultStart`: one new optional field on the session record**, an integer 0..1439 (minutes from midnight) or null = unknown; a missing key reads as unknown. Set at creation (a suggestion: the package's median first-block start; Save logged time: where the first saved block starts, clipped to the range), editable later by one small "Start time" form on the row (one undo step; an empty field clears it; hidden for a session that has a schedule). Added to `SESSION_FIELDS` (so it is part of the record that last-write-wins compares), flattened as `null` never `undefined`, validated in `migrateSessions` and `unflattenSessions` (1440, -1, 600.5, "600", NaN, Infinity, true, objects, arrays all become null), carried through `setSession` when the argument is omitted (a rename or a schedule change must not drop it; an explicit null clears), and included in `sessionSig` (otherwise undoing a start-time edit would be a no-op). A remote record written before the field existed (no key) is read as null, so it is the same content as the local one and no conflict is decided.
- **Hard rule 1:** touches its letter (the saved shape gains an optional field inside a record) but it is the same class as the optional `sessions` and `dayHighlights` keys: nothing renamed, no version bump, no data rewritten, missing = unknown, and sessions have never been deployed, so no released code can drop the field. **Hard rule 7:** not broken. The sync unit stays the whole session record decided last-write-wins; an absent defaultStart is "unknown", never a deletion, and clearing it is an ordinary edit with a fresh stamp. Residual risk, said plainly: a device running code WITHOUT the field that edits a session would drop it (the same gap recorded for day highlights); no such code exists.
- **Precedence of the start:** a declared schedule's start, then `defaultStart`, then (today) the clock rounded to the nearest 5 minutes (at most 23:55), (any other day) `settings.startHour` (06:00 by default). A session without a stored start therefore logs "now, rounded" for today and the start of the displayed day for another day.
- **Overlap:** a log that overlaps entries already on those days does not log silently: the row shows "Overlaps N entries, M min." with Log anyway / Cancel; Log anyway is one undo step and takes the pending prompt out before logging (a second tap finds nothing). A second tap on Log today after logging cannot log silently again for the same reason (it now overlaps its own entries).
- **A session that runs past midnight** (bedtime 21:30 to 06:25) logs its second part on the next date, as `applySession` already did.
- **A night that spans a clock change logs as CLOCK minutes** (the app's day is always 1,440 minutes): on the night the clocks go back (25 Oct 2026 in Europe) a Sleep session logs 21:30-06:25 as 535 minutes, which is an hour SHORT of the real elapsed time; on the night they go forward it is an hour long. Accepted, not fixed (same limitation as the week view, Export week and the day sheet).
- The Export week sentence ("entries created from a saved session ... are not marked ...") stays. Tests: `runLogTodayTests` (LT01-LT14).

**Sessions sheet flow (decided 2026-10-25, owner's list; built on `feature/sessions`, NOT merged, never seen on a real screen)**
- **"Create session" on a suggestion saves the session at once.** The confirm step (the form with the name field and a second "Save session" button) is removed: it only asked for a name, the card title (the first step's label) is a sensible default, and a rename is one click on the saved row. It logs nothing (toast with Undo says so). The manual "Save logged time as a session" form stays. A fast double-tap creates exactly one session: the first tap re-renders the list, so the card under the finger changes; any `.sugg-create` tap within 700 ms of the last create is ignored (a timestamp compare, not a flag: it cannot stay set, hard rule 9). Not permanent: a tap 900 ms later creates the next one.
- **The old manual Apply panel and button are removed, with all their code** (`#sessApply`, `sessApplyPreview`, `closeSessApply`, the handlers). `applySession`, `sessionOverlap` and `sessionSegments` stay: Log today uses them. Reason: two ways to log a session (a date picker panel and Log today) is one too many, and Log today already covers a day other than today (Other day), the overlap warning, the exact-times toast and one undo step. The tests that covered Apply were NOT deleted; they moved onto the Log today path (mapping in OVERNIGHT-STATUS.md).
- **Log today closes the Sessions sheet** after a successful log (also Log anyway and Other day); it stays open on Cancel, while the overlap prompt is showing and on errors (not enough storage / could not log). The toast with Undo stays.
- **Delete is a small trash icon (16 px drawn, 44 x 44 px tap area) with an inline two-step confirm, no browser dialog.** First tap: the icon turns into "Delete?". Second tap deletes (still one undo step, toast with Undo). It resets by itself after 4 seconds (a timer: it cannot stay armed) or on any tap elsewhere (pointerdown, without rebuilding the row, which would swallow the click). Reason: a big Delete button next to Log today invites a wrong tap; the browser confirm dialog is blocking and ugly; undo already exists but a two-step arm makes the accident rarer.
- **Saved session rows show the same step list as a suggestion card** (square category dot, time range at the start Log today would use, label, duration), the session's start in the meta line (`starts 06:15`, `(now)` or `(day start)` when it is the fallback), a full-width dark Log today button, and under it the small controls: Other day, Start time (hidden when the session has a schedule), Schedule..., trash.
- **Rename in place:** click the name, Enter or leaving the field saves, Escape cancels, an empty name reverts; one snapshot, a fresh sync stamp, `defaultStart` and the schedule kept.
- **Suggestion cards:** the meta line says how often the PATTERN repeats ("about 6 nights a week", nights when a step runs past midnight, otherwise days), from the ranking's own 56-day rate; the weekday strip counts over the same 56 days and says so ("Weekdays, last 8 weeks"). A closed fold-out "How often each step" gives, per step, on how many of the last 56 days the log has an entry of that category within 15 minutes of that step's time. **That per-step count is computed in the UI from the log, not by the detector** (the detector keeps no per-step counts; adding them would have touched detection). Each step has a small SQUARE dot in its category colour (grey `--none` for no category or a deleted one); the category name stays on the line, colour is never the only signal.
- **The Sessions button is NOT moved to the masthead.** Measured (real layout, 390 px): the masthead already fills its row (prev, date, next, This week, Review = 350 of 350 px); a sixth control (93 px) wraps onto a second row. Options on record: (1) leave it where it is; (2) a deliberate second masthead row holding This week / Review / Sessions as three equal 44 px buttons (about 44 px more height on a phone, always); (3) shorten labels ("This week" to "Today"). Not decided.

**Masthead, card figures and fold-out (decided 2026-10-25, owner's list; built on `feature/sessions`, NOT merged, never seen on a real device)**
- **Sessions button moved into the masthead; the old Your-data button is REMOVED (one entry point, not two).** Why removed rather than kept: two buttons for one thing makes "which one" a question, the Your-data panel is about data in and out, and it sits at the bottom of the page on a phone, far from where the work is. The id `sessionsBtn` moved with it, so nothing else changed. In Review the whole masthead is hidden (as before), so Sessions is not reachable there; the Your-data panel is hidden in Review too, so nothing was lost.
- **Layout.** Wide (above 820 px): one row, Sessions to the right of Review, "Close out last week" between This week and Review when it shows. Phone (820 px and below, the app's own mobile breakpoint): row 1 previous / date / next; row 2 This week, Review, Sessions as three EQUAL buttons, each 44 px tall; "Close out last week" (only some weeks) gets its OWN full-width 44 px row UNDER the three, so the three never move when it appears. The four buttons sit in a wrapper `.navbtns` that is `display:contents` on wide screens (so the flex row is unchanged) and a 3-column grid on phones. No badge, count or dot. Measured (Blink, RS24) at 360, 390, 700, 820, 821, 1000 and 1360 px, with and without the close-out button.
- **Found while checking 360 px, not caused by this change:** the Your-data buttons were squeezed into ONE row with their words overlapping and the page scrolling sideways by 8 px (a leftover `.tools .ghost{min-width:0}` from the single-file days). Fixed with CSS only: the 118 px minimum applies on phones too, so they wrap two to a row and are 44 px tall. Recorded here because it is a visible change to a panel the owner did not ask about.
- **The card's "N of M days" and "about R a week" now describe the SAME window.** Found by running the real export: "33 of 33 days" beside "about 2 days a week", "42 of 44 days" beside "about 3.9 nights a week". The count was all-time and its "of M" was the days the FIRST STEP happened; the rate is the last 56 days. Now N = full-package days inside the rate's window, M = that window's length (the shorter of 56 days and the time since the habit's first full day, at least 7), R = N / M x 7; the weekday strip sums to N. The all-time numbers moved into the closed fold-out ("Whole sequence on 42 of the 44 days the first step happened (all time)"). The rate itself is unchanged (`recentRate` is now `rateWindow` plus a division, arithmetic identical; ranking identical, checked below).
- **The fold-out has no matching of its own that can drift.** `detectPackages` now also returns `stepDates` (per step, the dates on which its own chain reached that step, merged variants included; nothing found or ranked changes). The fold-out counts a step on a day if the detector's chain reached it OR an entry of the category starts within `PKG_MATCH_WINDOW_MINUTES` (the detector's own constant) of its usual time. Why both: the chain alone hides a step that still happened after an earlier step was skipped (the Bike was skipped, Muay Thai still happened; RS21 pins this), the usual-time test alone undercounted a package merged from two time variants and a step whose start moves with the length of the step before it (8 against the detector's 16 for Breakfast; 28 against 31 for Prep for bed, on the real export). The union is never below the detector's full-day count for any step. Option not taken: refactor the detector's matching into a shared function used per step independently; it would touch detection code for a display count.
- **Test harness fix (2026-10-26):** the RS01 "no categories" flake was a stale writer, not the detector. An earlier sandbox's 250-400 ms persist timer rewrote the shared test storage with a one-category state after the next scenario had wiped it (proven with a `setItem` spy). Inside the suggestion block `freshSandbox(true)` now removes every earlier sandbox (`isolateSandboxes`); older blocks keep frames alive and are untouched. H01/H01b pin it.
- **Sessions sheet as two sections (2026-10-26, owner's request; layout and text only):** `Your sessions (N)` and `Patterns in your log` are the same mono uppercase label (`.sess-sec-h`), each in its own `<section>`; a 2 px ink rule (`#sessSuggest` border-top) with 32 px above and 20 px below separates them, against the 1 px rule and 12 px padding between cards; the last saved session and the last card lose their bottom rule so the divider is one line. Both empty states show under their heading: "No sessions yet..." and "No patterns to suggest right now." / the 35-day note (also for an empty ledger, which used to show nothing: RS02 changed on purpose; RS17's "1 px under the card" now holds for a card with another card after it). The "Save logged time as a session" fold-out is unchanged and has no heading or divider (RS29h). RS29 + 23 mutants (u1-u24), all killed; the tests cannot show that it LOOKS clear.
- **Sparse categories (RS27, RS28):** thresholds and first-block candidates use the same set of known categories, so a log with no (or few) categories gets low thresholds only when there is nothing to apply them to; measured 0 suggestions in 90 generated logs (35/60/120 days; uncategorised, one, two categories). Regression guards, no code change.

**Staging skipped; direct merge with backups (decided 2026-10-27, Sebastian).** Staging skipped (2026-10-27). The app is mostly for the owner. Mitigation: backup of the Drive file and an export from each device before the merge, one device first, hard reload on every device before first use, revert plan with the exact command. Remaining unverified: real Drive with real tombstones, a real phone, thresholds validated on one real log only, three candidate labels (Breakfast, Girlfriend, School) unlabelled, the old 13-minute silent run unexplained, the 250-day scan cap undecided, the two-tab overwrite limitation.
- **Reasoning.** A staging site on the live host shares the live origin's storage, and any host with its own origin needs its own OAuth origin and a throwaway Google account to keep the real Drive file out of reach (the file is found by NAME under the `drive.file` scope, so the real account would open and overwrite it). That is real setup for an app with one main user. The merge itself, with a backup taken first, is the test.
- **This narrows the standing rule** "touch or mobile layout is verified on a real device BEFORE merging" (same kind of narrowing as Export week, backlog 28). Unlike Export week, this change WRITES state and syncs, so it is not a precedent for the read-only reasoning. The risk is accepted by the owner; the backups and the revert are what make it recoverable.
- **Old code against a file that has sessions (REASONED from `main`'s `app.js`, not run).** `main`'s two `driveWriteFile` calls (`connectDrive`, `runDriveSync`) PATCH the whole file with exactly five lists: categories, entries, verdicts, closeouts, dayHighlights. Any device still running pre-sessions code that syncs therefore replaces the file WITHOUT `sessions` (the session records, `defaultStart` inside them, and session tombstones). Its own local state keeps its unknown keys (`persist()` writes the whole state; the sync result is `Object.assign({}, localState, ...)`), and it ignores a `sessions` key on read. The new engine reads a missing `sessions` as `[]`, so the next new-code device re-pushes its local sessions (an absence is never a deletion, hard rule 7). Net: a session is not lost while any new-code device still holds it, but the file can lose it for a while, and a session DELETED on one device could briefly come back from another that still holds it live until the deleting device syncs its tombstone again. A tab left open on pre-merge code is the practical way this happens: it also rewrites its own local ledger without sessions created elsewhere.
- **Rollback.** `git revert -m 1 <merge-sha>` on `main`, then push. It does not remove `sessions` already written to the Drive file or local storage; they stay as unknown keys, and old code drops them from the file on its next push (above).

**Sessions: merged and live (2026-10-27).**
- **Merged 2026-10-27 as `49fe06d`.** Verified by the owner (reported by Sebastian, recorded on his word, not observed from this tool) on a real laptop and a real phone against the real Drive file: entry count matched the pre-merge backup (2019), sessions sync between devices, undo works, Sessions button visible on both.
- **Still unverified:** the three candidate labels (Breakfast ~08:10, Girlfriend ~19:00, School 08:25); a second person's log; thresholds above 150 logged days (resampled, unvalidated); the unexplained 13-minute silent run; the 250-day scan cap (recommended, not built); the two-tab overwrite limit.
- **Merge-day lessons:** a device running old code drops the `sessions` key on push; hard-reload every device after a release; bump `HL_ASSET_VERSION` and the `styles.css` link together (see Deploy).

**Label presets and focus after a click (decided 2026-10-27; ranking changed to a recency window the same day, see the last bullet)**
- **Presets replace "recents"** under the Activity field. `presetsForCategory(state.entries, catId, categoryName)` (pure, `app.js`) returns up to 5 labels for the selected category, ranked by use count, ties by most recent use, compared by `normLabel` (trim, case, whitespace), shown in the most common casing; empty labels and the category's own name are left out. Derived at render time from `state.entries`: nothing stored, no schema or key change. A preset only fills the label (never logs, never changes the category); `paintChips()` calls `paintPresets()` so the row always follows the selection; an empty list hides the row (`hidden`, no space). CSS class is `.labelpresets` (`.presets` is the colour picker's swatch row). Below 820px the chips are at least 40px tall.
- **Uncategorised shows NO presets (reverses the first build).** Reason: no category is the default selection of a fresh sheet, so chips would appear every single time, and the uncategorised "Break" entries the break feature creates would dominate them. Pinned by PS-07.
- **Midnight halves count once.** `putEntry` stores a crossing activity as an evening entry ending 1440 and a morning entry on the next date starting 0, same label and category, no link. Presets pair them (consecutive dates, same category, same normalized label, total under 1440) and count one use dated by the evening half. A half ending at 1439 is not a split half and is not paired.
- **A preset click returns focus to the label field on desktop (blurs on phones).** Reason: the chip is inside the modal, the page-level blur below skips modals, and the sheet's Enter-to-save ignores a BUTTON target, so Enter after tapping a chip pressed the chip again instead of saving (reproduced in a real browser, then fixed). On phones focusing the field would open the keyboard.
- **Focus bug.** Root cause: a pointer click leaves a `<button>` focused, and the global Enter shortcut deliberately ignores keypresses whose target is a BUTTON (so a Tab-focused button can be pressed with Enter), so Enter re-activated the focused button (next/previous week) instead of opening an entry. One document-level `click` listener blurs a button after a pointer click (`event.detail>0`; keyboard Enter/Space give `detail 0`), skipping buttons inside `.scrim` modals. Side effect: the Sessions and day-header buttons no longer keep focus behind their modals. It cannot be unit-tested: `selftest.html` runs in a hidden iframe that cannot hold focus, so such a test would pass either way. Checked by hand in a real browser.
- **Presets follow a recency window, not all-time (decided 2026-10-27; REVERSES the "all-time" ranking above).** `presetsForCategory(entries, catId, name, today, windowWeeks)`: only uses dated in the last `windowWeeks*7` days up to and including `today` count (`PRESET_WINDOW_WEEKS` = 8, so 56 days, first day = today minus 55). Always up to 5 chips; positions 6-8 only for a label with 3 or more in-window uses; hard maximum 8; NO filling from all-time, so a label not used in the window disappears. A midnight pair is counted once and dated by its evening (start) day; pairing is done over all dates first, so a morning half on the window's first day whose evening half is outside is not a use of its own. `today` and the window are parameters: the pure function never reads the clock and returns no chips without a valid `today` (`paintPresets` passes `iso(new Date())`). Still derived at render time: no stored state, no schema or key change. **Why:** the chips should follow current habits. **Rejected:** (1) preset editing (double-click, long-press) - it would rewrite entry history, or need a stored override map, which is new synced state (hard rules 1 and 7); (2) fuzzy matching of variants. Cleanup of variants (Talk / Talking, typos) stays a manual job by editing the entries. **Evidence for 8 weeks (read-only run on the 2026-10-26 export, 95 days):** across the 8-week windows ending 28 and 56 days earlier, the chip set kept only part of its labels (People 2 of 5 and 0 of 5, School 2 and 0, Training 5 and 1, Errands 4 and 1), so the chips do move with habits; but a category with little recent use shows thin chips (People: counts of 1 to 3), and 5 of 19 categories show fewer than 3. 8 weeks was kept as a design constant, not derived.
- **A chip needs at least 2 in-window uses to show at all (decided 2026-10-27; CHANGES "always up to 5" in the recency bullet above).** Slots 1-5 need 2 or more in-window uses (`PRESET_MIN`), slots 6-8 need 3 or more (`PRESET_EXTRA_MIN`), hard maximum 8; everything else is unchanged. Reason: a count-1 chip is just the old "recents" feature, which was never used; a thin category should show nothing rather than noise. Effect on the real export of 2026-10-26 (today 2026-10-27, 8 weeks; reported, nothing tuned): Journal, Transport and most of Meditate's chips go, Baking, People, Self-discovery and Leisure lose their count-1 tail; categories left with 0 or 1 chip: Work / income, Sleep, Journal, Reading, Prep for bed, Transport (0) and Meditate (1). Rows that relied on count-1 labels were adapted, not weakened: PS-09 (one night alone is now "ONE use, hidden" - a sharper form of the same fact), PR-07 (a second night added so a wrong count would show), the rest only gained a second use. New rows PM-01..PM-08. Mutants: min 2 to 1, min 2 to 3, slot-6 threshold 3 to 2, min applied only to slots 6-8, fill truncated: each fails a named row.
- **On touch widths (820px and below) a chip is capped at half the row minus half the gap, and ends in an ellipsis (decided 2026-10-27, CSS only).** Reason: 8 chips wrapped to 7 rows (316px) and pushed Save below the fold of a 375 x 812 viewport; with the cap two always fit per row (4 rows, 178px, Save fully visible without scrolling the sheet in the same fixture). Short chips are not stretched, so three short ones can still share a row. The cap is visual only: the click handler fills `data-label`, the full stored label (the chip's `title` carries it too); pinned by PM-08. Desktop is untouched (the rule is inside the `max-width:820px` query).
- **Ctrl/Cmd+Z (and redo) inside a text field is the browser's, not the app's (decided 2026-10-27).** The global handler returns when the event target is an `INPUT`, `TEXTAREA` or contenteditable element, the same field test the Enter handler uses; it used to `preventDefault()` and run `undo()` there, which blocked the browser's text undo and could roll back a real entry while a label was being typed. Any `INPUT` counts, not only text types (simple, and a checkbox has no text undo to protect either way). Redo (Ctrl+Y, Ctrl+Shift+Z) is guarded the same way. Cost: with focus in a field, the way to undo an entry is Escape or a click outside first. `runUndoKeyInFieldTests()` (UK-01..05) dispatches real KeyboardEvents from field elements; it proves the handler's decision, not what a browser's native undo then does.

Feature creep is the known failure mode of this project.
