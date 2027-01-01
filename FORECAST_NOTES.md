# Future events and concentration chart

The Home page now combines the actual-record current estimate with a separate
30-day concentration view: 15 elapsed days before now through 15 days after now.
The default visible window is now minus 24 hours through now plus 12 hours.
Both baseline and planned future concentrations use the already-verified native
PK core. No new pharmacokinetic formula or dependency was introduced.

## Future event generation

`js/forecast.js` exposes `HRT.Forecast.generate(plans, fromDate, untilDate)`,
`filterConflicts(predictions, records, windowH)` and asynchronous
`simulate(snapshot, nowMS, bodyWeightKG)`.

- Only enabled estrogen plans participate; antiandrogens are excluded.
- DAILY expands each local calendar date and daily time; WEEKLY also checks the
  ISO weekday (Monday=1, Sunday=7).
- CUSTOM uses the plan's creation date as a local calendar anchor and takes dates
  with a nonnegative day difference divisible by `intervalDays`. The phase does
  not change when the app is refreshed on another day. This follows the existing
  WinRT editor contract, intentionally correcting the Android predictor's
  restart-from-today behavior for custom intervals.
- Iterate local civil dates using calendar operations, not 24-hour increments.
  Civil day differences are computed through UTC date ordinals to avoid DST drift.
  JavaScript Date resolves nonexistent DST times forward and repeated times to
  their first occurrence. Duplicate instants within one plan are removed.
- The range is strictly after `fromDate` and inclusive of `untilDate`. The
  homepage covers the whole upcoming 360 hours, including the final partial
  date; it is not limited to midnight on the 15th calendar date.
- Preserve the Android conflict rule: same route and ester, strictly later than
  an actual record but at most one hour after it. Dose and plan ID do not enter
  this original rule. A sorted lookup avoids scanning every actual record for
  every prediction.
- Each generated event has a stable derived ID, plan metadata, a cloned extras
  object and `isPredicted: true`. They remain memory-only: no database mutations,
  record notifications or automatic administration confirmations are performed.

## Concentration calculation and refresh

The baseline contains all actual past estrogen records. The planned calculation
contains those same records plus future virtual events. Both lists are sorted
chronologically for correct patch-removal matching. The baseline describes the
future behavior of existing recorded doses, including any patch still being worn.
It does not add doses from enabled plans.

The normal grid has 8641 points, five minutes apart, with now exactly at its
center. For large histories, lower the point count to an odd count within the
native 25-million event/point work bound, without dropping history. The chart
states the actual sampling interval. More than 10000 combined events is rejected
with a visible chart error. Without predictions, the baseline result is reused.
Plan-only inputs may produce a future graph while the current-value card remains
empty. The current value is still computed independently at exactly now.

Full curves are cached for up to 15 minutes. Effective past records, plans, weight,
the local UTC offset, a backwards clock jump or reaching the first predicted
event invalidate that cache. The visible current marker and current-value card
still update each minute. A newly reached future-dated actual record also
invalidates the chart cache. Errors in the future curve do not erase an otherwise
valid current estimate. Generation guards prevent stale work from overwriting
newer data; dispose removes subscriptions, timer, resize and pointer listeners.

## SVG chart

`js/concentration-chart.js` renders SVG using the platform DOM, without external
chart libraries, remote assets or HTML injection. Existing records use a solid
pink line; their future baseline uses a pink dashed line. From the first future
event onward, the plan-inclusive curve is blue and dashed. The page explains
these assumptions. Current time and actual/predicted event markers are drawn.

Pointer selection reports timestamp, baseline and (in the future) planned
concentration. Wheel or pinch zooms horizontally; dragging the bottom axis pans.
Buttons provide previous/next, zoom, current-neighborhood reset and all 30 days.
The SVG is keyboard-focusable: arrows pan, plus/minus zoom, Home resets.
The chart responds to resize and remains usable at 320 CSS pixels. Visible y-axis
limits consider both curves. Pixel buckets keep first/min/max/last samples so
full-range rendering reduces point counts while preserving narrow peaks.

## Verification

61 Node tests include calendar boundaries, weekly/custom intervals, conflict
edges, DST, isolated virtual objects, native request construction, work limits,
no persistence, caching, SVG paths, controls, pointer readout and cleanup.

Real Windows x86 Debug and Release tests call native baseline/planned simulations
and render the production Home PageControl through WinJS. They verify that the
current concentrations agree before any planned dose, future concentrations
diverge after a planned dose, no records are created, chart paths contain finite
coordinates, viewport buttons and pointer selection work, resizing to 320 pixels
works, and disabling a plan removes its future events without changing records.
The actual Debug window was also inspected with the computer-use skill.

```powershell
.\scripts\build.ps1 -Configuration Debug -Unbundled
.\scripts\build.ps1 -Configuration Release -Unbundled
.\scripts\verify-packages.ps1 -PackageRoot .\artifacts\packages
.\scripts\test-sqlite-runtime.ps1 -Scenario forecast -Configuration Debug
.\scripts\test-sqlite-runtime.ps1 -Scenario forecast -Configuration Release
```

Reports are `tests/artifacts/forecast-runtime-Debug.json` and
`forecast-runtime-Release.json`. The existing homepage Release integration test
also passes. All eight Windows/Phone x86/ARM Debug/Release packages build and
contain the new controllers. Phone/ARM execution and device gesture behavior
still require hardware/emulator checks. Existing APPX1621 image-scale warnings
remain outside this change. Reminders and tiles are now implemented separately;
see `TILE_NOTES.md`. Import/export remains outstanding.
