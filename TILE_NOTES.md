# Live tile and scheduled medication reminders

The Android widget is replaced by the primary live tile. Clicking it launches the
normal application. There are no quick-add actions or secondary tiles. Theme and
accent customization remain excluded. This development revision requires a clean
install: it intentionally contains no old scheduled-tile cleanup or migration.

## Data and lifetime

`js/tile-core.js` contains civil-date occurrence generation, one-to-one matching,
snapshot selection and 8.1 tile XML generation. It works in both WinJS documents
and the JavaScript background worker. Reminder occurrences include antiandrogen
plans; estradiol PK does not. Daily/weekly/custom schedules use local civil dates
and the original creation-date anchor. Occurrences before plan creation are
excluded. DST handling follows JavaScript Date, with duplicate instants removed.

A record matches the nearest unmatched occurrence within one hour before or after
its timestamp, using route, ester, dose and all extra parameters. Only records
whose actual timestamp has been reached are matched. One record cannot satisfy
multiple occurrences. Since records have no persistent plan-occurrence link,
matching remains a heuristic; identical overlapping plans can be ambiguous.
Matching controls which upcoming plan occurrence is displayed and which Toasts
remain pending. Tile text contains only the next plan name(s) and time, with no
dose, route, concentration, estimate timestamp or overdue summary. Simultaneous
next occurrences share the time and combine their plan names. Disabled/deleted
plans are not counted. No upcoming occurrence displays an explicit empty state.

`js/tile-service.js` loads committed SQLite state in the foreground and asks the
existing native PK component for 673 points over seven elapsed days (15-minute
spacing). Inputs contain only actual estrogen records at/before generation time,
including old patches and long-acting tails. Enabled future plans never count as
confirmed doses. No estrogen doses produces null estimates rather than a false
measured zero. More than the native event/work limit fails visibly.

`localFolder/tile-snapshot.json` stores values and matched occurrences, generation
time, validity, resolved clock preference, UTC offset and revision. A temporary
file is written and moved with replacement. Changes invalidate only the revision;
they never enumerate, remove, add or update system notifications in the foreground.
Stale async work cannot republish. A future-
dated actual record shortens validity to its timestamp so it cannot silently
enter an old simulation. Foreground refresh recomputes when that time is reached.
The foreground reuses unchanged inputs for up to six hours, then renews the
seven-day window. Start/resume/visibility and 15-minute foreground checks refresh;
record, plan, weight and time-format changes invalidate immediately. Snapshot work
is debounced for 750 ms and coalesced after edits. Its completion is not part of
activation, save/delete completion or suspension. Plan and clock-only changes
reuse the actual-dose PK series; an unchanged weight does not trigger refresh.
Only the test tooling explicitly drains this queue with `HRT.Tiles.flush()`.

The tile includes an estimate timestamp and expires no later than 30 minutes
after that sampled time, or cache validity. Expired/backwards-clock/different-zone
or mismatched-revision caches are not rendered. The worker clears obsolete current
content and pending Toasts after detecting invalidity. A timezone change while the foreground is
closed cannot be corrected until background execution or the next app launch.

## System integration

Only the background task publishes tile content. Each run constructs one current
`TileNotification` and makes one tile update (or clears invalid/disabled content).
There is no `ScheduledTileNotification` and no tile-schedule enumeration or cleanup.
The foreground notification publisher was removed after it caused severe Phone
UI stalls by rebuilding 671 scheduled updates after every mutation. Merely moving
those calls into Promises would not solve the volume of synchronous system calls.
Phone notifications contain only a 310x150 wide binding. Desktop notifications
contain the 310x150 wide binding and 310x310 large binding. Neither contains a
150x150 binding; medium/small tiles retain static artwork. Text is escaped before
XML parsing and notification queues are off.

Both manifests declare the JavaScript timer entry `js/tile-background.js`.
The desktop manifest also declares lock-screen support and a monochrome badge
asset, needed for Windows 8.1 background access. On every application startup,
the foreground checks for the named task. If it is missing, it invokes
`BackgroundExecutionManager.requestAccessAsync` automatically (desktop Windows may
show its permission dialog). Existing registrations do not request permission again.
Once access is allowed, register
`TimeTrigger(15, false)`, avoiding duplicate registrations. This is a requested
minimum interval, not a real-time guarantee. User settings, battery policy and
system scheduling can prevent execution.

The worker imports the pure tile core and `js/tile-notifications.js`, reads the saved snapshot and selects
the elapsed 15-minute sample. It loads neither SQLite nor the native PK DLL.
Success/error/cancellation closes the worker. It cannot extend a seven-day cache:
open the app to renew. At worker entry, `tileBackgroundLastRun` records the trigger
time and `tileBackgroundRunStatus` starts as `running`. Completion records `success`,
`stale` (obsolete snapshot cleared), `failed`, or `canceled`; `tileBackgroundError`
stores failure details. A forced termination can leave `running` in the record.
Settings shows this persisted trigger time and outcome, including system-blocked
Toast status, instead of a registration button or registration-success message.
Background permission is mandatory for live
tile updates and reminder maintenance; there is no prearranged tile fallback.
Changes, including turning notifications off or deleting plans, take effect in
Windows only on the next successful background run. They are not immediate and
15 minutes is not a delivery deadline. Opening and quickly suspending before a
new snapshot is written can leave no valid snapshot; opening again renews it.

Phone settings enables live tiles by default; medication Toasts require opt-in.
Desktop removes both app switches and enables both features at startup, including
existing installations; Windows controls whether tiles and Toasts may be displayed.
Scheduled
Toast notifications cover enabled plans, grouping simultaneous plans into one
notification. In the background, stable timestamp IDs and normalized XML content
are compared against existing pending Toasts. Unchanged entries are retained;
only removed/changed entries are canceled and missing entries added. Weight-only
edits cause zero Toast replacements. There is a rolling 64-notification cap;
unusually dense plans may have a shorter reminder
coverage than seven days. The 8.1 ScheduledToastNotification interface has no
expiration property or modern notification action buttons. Delivery/display
depends on Windows notification settings; actual timed display is a device check.
The app and tests never inject predicted events into actual medication records.

## Validation

```powershell
node --test tests/*.test.cjs
.\scripts\build.ps1 -Configuration Debug -Unbundled
.\scripts\build.ps1 -Configuration Release -Unbundled
.\scripts\verify-packages.ps1 -PackageRoot .\artifacts\packages
.\scripts\test-sqlite-runtime.ps1 -Scenario tiles -Configuration Debug
.\scripts\test-sqlite-runtime.ps1 -Scenario tiles -Configuration Release
```

The Node tests cover matching, antiandrogens, custom anchoring, XML escaping,
cache rejection, native request selection, invalidation/races, registration denial,
duplicate prevention, background differential Toast maintenance and the actual
worker source with projected APIs. The fixture throws on any foreground access
to notification APIs, and on any tile-schedule operation. It verifies 20 bursty
plan saves cause no synchronous PK work, preserve the native series and perform
zero notification operations. The WinJS namespace is read-only like real WinJS.

The isolated Windows x86 integration scenario uses real SQLite/native PK and
real notification APIs: native values agree with an exact-time query, wide-only
Phone and wide/large desktop XML are checked and accepted by the background publisher, zero future tile updates
are scheduled, disabling plans cancels Toasts on background application, weight
changes preserve pending Toast objects, and data/Toasts survive process restart.
Reports are `tests/artifacts/tiles-runtime-{Configuration}-{first|second}.json`.
All 73 Node tests pass, including repeated Hub/editor navigation with a shared
native-command-bar model, Phone AppBar lifecycle, platform-specific choice
controls, shared time hints and the retained SQLite-only verification UI.
Build/package and isolated runtime results should be
verified for each revision; both Debug/Release x86 scenarios pass with the new
background-only publisher, zero tile schedules and no Toast replacement after
weight changes. Reports from the previous 671-update design do not validate this
architecture. The runtime scenario verifies system API
acceptance, not Start-screen rendering, actual 15-minute
OS worker activation, delayed Toast delivery or Phone/ARM execution. Those still
need a target device/emulator. All test packages use independent data and cancel
their scheduled content at the end of the second launch.
