# Homepage concentration

The shared Home PageControl now calls `HRT.Home` in `js/home.js`. It loads the
SQLite-backed `HRT.Data` snapshot, reads `bodyWeightKg` (default 55 kg), and calls
the existing asynchronous native PK component. Both Windows and Phone use this
implementation. Future event generation and the chart are now connected through
`HRT.Forecast` and `HRT.ConcentrationChart`; see `FORECAST_NOTES.md`. Tile and
notification integration is implemented separately in `TILE_NOTES.md`.

## Inputs and display

- Until a valid weight has been saved, Home shows a yellow prompt to set body
  weight in Settings. Saving a valid weight hides the prompt on the next refresh.
  The existing 55 kg calculation fallback is unchanged.
- Include actual records whose timestamps have been reached; omit antiandrogens.
- Sort by ascending time, so the model finds the earliest subsequent patch removal.
- Retain all past records, including old patch applications and long-acting
  injection tails. Unlike Android's repository heuristic, do not truncate to
  30 days or the latest 20 records. The model itself is unchanged.
- Pass doses through unchanged; request two native points beginning exactly at
  the current time and ending one second later. Display the first point directly.
  This computes the current value without building a long chart or interpolating.
- Show one decimal place, pg/mL, the applied weight and calculation timestamp.
  No usable past estrogen dose means an em dash and an empty-state message;
  a successful calculation of zero is shown as `0.0`.
- An enabled medication plan is not proof of administration and is not used for
  the current-value card. It is used for the separate future curve. Future-dated
  records start contributing to the current value only after their timestamp.

The homepage refresh button works on desktop and the Phone AppBar. Successful
record mutations and valid Settings weight edits trigger recalculation. While
the application document is visible, a minute timer updates the estimate.
Visibility changes and WinRT resume trigger immediate refresh. The timestamp
describes the actual computation time, rather than promising continuous updates.

Loading and calculation failures clear the previous value and timestamp, display
the error and expose a retry button. In-flight work is coalesced, and a generation
check prevents an older result from overwriting changed inputs. Disposing the
PageControl removes the timer, subscription and visibility/resume handlers and
ignores late native results. Activity is tracked separately from the promise
because WinJS 2 can execute fulfilled continuations synchronously.

## Verification

The 61 Node tests include homepage tests for empty/zero states, past-event
selection, chronological patch handling, weight changes, record changes,
clock/visibility refresh, future-dated records, failures/retry, stale results,
disposal and synchronous WinJS continuation behavior. A fixture is not treated
as evidence of real native execution.

The actual Windows x86 test renders the production Home and Settings PageControls
using WinJS, writes real SQLite records, and invokes the real native PK DLL.
Displayed oral concentrations are checked against an independent analytical
calculation, including halving after a weight change and dose edits. It also
checks that plans/future records do not affect the current value, that failures
clear stale values, that retry succeeds, and that deletion returns to empty state.
Debug and Release both pass; reports are in `tests/artifacts/home-runtime-*.json`.
Phone and ARM execution still require a device/emulator.

```powershell
.\scripts\build.ps1 -Configuration Debug -Unbundled
.\scripts\build.ps1 -Configuration Release -Unbundled
.\scripts\verify-packages.ps1 -PackageRoot .\artifacts\packages
.\scripts\test-sqlite-runtime.ps1 -Scenario home -Configuration Debug
.\scripts\test-sqlite-runtime.ps1 -Scenario home -Configuration Release
```

`-Unbundled` overrides AppX bundling only for that build invocation and writes
standalone test packages into `artifacts/packages`. It preserves Visual Studio
project and asset settings. The runtime harness chooses the newest matching
standalone package, or accepts an explicit `-PackagePath`. The current Windows
asset set emits APPX1621 mixed-scale/target-size warnings for Square30x30Logo;
those image assets are outside this homepage change.

## Tile dependency discussion only

A tile showing the latest current estimate needs actual records plus the PK
core, not future events. Showing the next scheduled dose needs a next-occurrence
calculation for enabled plans; it need not materialize a complete 15-day forecast.
Showing a planned future concentration curve requires future event generation.
Any of these also needs its own Windows tile update/lifetime strategy. Foreground
minute updates do not imply background or tile updates. Android widget buttons
also require a Windows-appropriate interaction design.
