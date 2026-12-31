# Records and medication plans

Both Windows 8.1 and Windows Phone 8.1 use the shared JavaScript implementation.

- Records: add, edit, delete, choose actual local date/time, sort newest first.
- Medication plans: add, edit, delete, enable/disable; daily, selected weekdays or a positive integer day interval; multiple unique daily times.
- Add from a plan: only enabled plans are offered. The editor copies medication details and uses the current time for a new independent record. Saving, editing or deleting a plan does not change existing records.
- Input supports the Android route/ester combinations, antiandrogen types, sublingual tiers and patch dose/rate modes. The record editor also supports E2-equivalent dose entry using the Android molecular-weight factors. Antiandrogens remain records only and do not contribute to the estradiol concentration estimate.
- Time display: system / 12-hour / 24-hour. Stored timestamps remain absolute hours since Unix epoch; daily plan times remain `HH:mm` in local wall-clock time.
- New manual records and plans default to oral administration. Editing or copying an existing plan preserves its route. Plan drug types and schedule types use radio groups; available drugs follow the selected route.
- Desktop uses WinJS DatePicker/TimePicker. Microsoft.Phone.WinJS.2.1 does not contain those controls, so `js/date-time-controls.js` supplies year/month/day selectors and a time textbox when the constructors are absent. The textbox accepts `H:mm` or `HH:mm`, requires minutes 00–59, and uses hours 0–23 in 24-hour mode or 1–12 with AM/PM radios in 12-hour mode. Blur and save validate the text; invalid times block saving, show an inline message and receive focus on save. Valid time values survive clock changes; invalid input is preserved for correction. New phone plan times, including additional rows, default to the current local system time; existing values remain unchanged when editing.
- Enabled estrogen plans participate in future concentration predictions. Plan enablement does not schedule reminders or create actual records automatically. Custom intervals retain the original creation date as the scheduling anchor.

## Agreed scope

Theme/color customization and update checking are explicitly excluded from the
current port. Medication reminders and the Windows equivalent of the Android
widget remain separate planned platform work. Other outstanding Android parity
work is JSON file/clipboard import/export and remaining About/help content. Native ARM/Phone
execution and visual checks are validation work, separate from feature delivery.

## Storage

`ApplicationData.current.localFolder/hrt-tracker.db` is the medication database.
Shared `js/data.js` calls the C++/CX `MedicationStore` component asynchronously.
Its `dose_events` and `medication_plans` tables follow the Android Room entity
fields: UUID text IDs, route/ester names, numeric doses and timestamps, with
`extras`, daily times and weekdays encoded as JSON in individual TEXT columns.
Records are ordered by `timeH` descending; plans by `createdAt` descending.
Indexes support time-range and plan-order queries.

Both the JavaScript mutation queue and the native store serialize access.
The native worker opens a transaction, verifies the schema, executes bound SQL,
and reads/validates the resulting snapshot before committing. Exceptions close
the connection and roll back any active transaction. JavaScript updates its
cache and notifies subscribers only after successful commit. A failed command
does not poison subsequent writes. Suspension waits for the pending write queue.

The database uses WinRT schema version 1 (`PRAGMA user_version`), independent of
Android Room's version 2. Unknown versions and unreadable databases fail without
automatic reset. Per the pre-release development decision, existing
`medication-data.json` and backup files are ignored, not migrated or modified.
An app with no SQLite database starts with empty records and plans.

Simple settings remain in `localSettings` (`bodyWeightKg`, `timeFormat`). The
Settings SQLite integration probe uses its own `sqlite-probe.db`. It does not
change the medication database. There is no standalone JSON medication store or
JSON fallback. Importing Android database files is not implemented; matching
entity fields does not imply full Room file compatibility.

The native command bridge also implements the DAO queries for inclusive time
ranges, recent N events, events after an inclusive start time, enabled plans,
lookup by plan ID (null when absent), and deleting all records/plans separately.
Shared JavaScript exposes these via `getEventsByTimeRange`, `getRecentEvents`,
`getEventsAfter`, `getEnabledPlans`, `getPlanById`, `deleteAllRecords` and
`deleteAllPlans`. Existing `load`/`snapshot` and `subscribe` continue to support
the UI instead of Android-specific Room/Flow APIs.

## Verification

Run the platform-independent behavioral tests with Node:

```powershell
node --test tests/data.test.cjs tests/editor.test.cjs tests/lists.test.cjs tests/date-time-controls.test.cjs tests/native-probe.test.cjs tests/pk.test.cjs tests/home.test.cjs tests/forecast.test.cjs tests/chart.test.cjs
```

The 61 Node tests use a simulated native projection, DOM and controls. They
verify the JavaScript contract, queue/error behavior, old JSON being ignored,
validation and existing desktop/phone editor/list behavior. The phone fixture
intentionally omits WinJS DatePicker/TimePicker. These fixture tests do not prove
that SQLite runs on the target device.

The real Windows x86 integration test runs the shipped `data.js` with the real
native DLL in an isolated development application:

```powershell
.\scripts\build.ps1 -Configuration Debug -Architecture x86
.\scripts\test-sqlite-runtime.ps1 -Scenario medication
```

It covers CRUD/upsert, ordering and range queries, plan enablement, Unicode and
parameter serialization, record/plan independence, process restart, deliberate
SQL/snapshot failure with transaction rollback, cache/subscriber behavior,
retry after failure, and unknown schema rejection. A Node `node:sqlite` harness
(Node 22.13+ recommended) installs controlled test triggers and independently
checks the on-disk database while the test app is stopped. Reports are written
to `tests/artifacts/medication-runtime-*.json`, with a database copy at
`tests/artifacts/hrt-tracker.db`. Phone/ARM execution still needs a device or
emulator; rendering and AppBar transitions also need visual checks.

For native verification, create a plan with multiple times, add a record from it, edit the copied dose, restart the app, and confirm the plan is unchanged. Also check weekly/custom validation, 12-hour midnight/noon, cancellation, disabled-plan filtering and delete confirmation on both platforms.

The pharmacokinetic calculation core is now available through `HRT.PK.simulate`
and has been checked against the original Kotlin implementation. See
`PK_NOTES.md` for inputs, units and numeric test results. The homepage now reads
actual past records and weight, calculates current concentration, and displays
one decimal place with the calculation timestamp. See `HOME_NOTES.md` for
refresh, lifetime and actual UI integration checks. Plan-based future events and
interactive baseline/planned concentration curves are now connected; see
`FORECAST_NOTES.md` for date/conflict rules and chart behavior. Notifications,
tile updates and import/export remain unconnected.
