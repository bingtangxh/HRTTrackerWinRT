# Pharmacokinetic calculation core

The Android `pk` package has been ported into the existing native components.
It is a collection of parameter tables, analytical amount functions and a
sampling loop, rather than a separate framework or service. It needs neither
an Android runtime nor a JVM in the shipped application.

## Implementation

- `PKModel.h/.cpp`: ordinary C++ model and parameters, with no WinRT, storage,
  clock, scheduling or UI dependencies. Compiled without C++/CX and without PCH.
- `Pharmacokinetics.h/.cpp`: C++/CX asynchronous JSON bridge. Calculation runs
  on a background task; each invocation owns its inputs and result.
- Shared `js/pk.js`: `HRT.PK.simulate(request)` and concentration interpolation.
  Model calculation always calls the native component. There is no JavaScript
  model fallback; JavaScript interpolation only reads the returned time series.

The port covers Android's `ParameterResolver`, `PKParameters`,
`ThreeCompartmentModel`, `PrecomputedEventModel`, `SimulationEngine` and
`SimulationResult.concentration` behavior. It includes injection depot branches,
oral/gel Bateman absorption, E2 sublingual dual absorption, EV sublingual mixed
absorption/hydrolysis, rate-based and legacy patches, removal, superposition,
trapezoidal AUC and linear interpolation. Antiandrogens contribute zero.

The homepage now uses this core to show concentration from actual past records,
with refresh and record/weight-driven recalculation. See `HOME_NOTES.md`.
Plan-based future event generation, dual baseline/planned simulations and
interactive charts are now connected; see `FORECAST_NOTES.md`. Scheduled reminders
and precomputed live tile values are implemented separately; see `TILE_NOTES.md`.

## JavaScript interface

```javascript
HRT.PK.simulate({
    events: records,             // Existing record objects; IDs are ignored.
    bodyWeightKG: 55,
    startTimeH: startHour,       // Absolute hours since Unix epoch.
    endTimeH: endHour,
    numberOfSteps: 1000,         // Number of points, including both endpoints.
    sampleHours: [currentHour]  // Optional native interpolation queries.
}).then(function (result) {
    // result.timeH: hours; result.concPGmL: pg/mL.
    // result.auc: pg*h/mL; result.samples: requested interpolation values.
    var current = HRT.PK.concentration(result, currentHour);
});
```

`doseMG` is passed through exactly as stored, without an extra E2-equivalent
conversion at this boundary. Model-specific conversion remains in parameter
resolution, matching the Kotlin implementation. Patch release rates retain
their stored micrograms/day units and are converted to mg/hour by the model.

Omitting both start/end selects Android's convenience mode: stable-sort events
by time and calculate from the first event minus 24 hours through the last
event plus 14 days. `numberOfSteps` defaults to 1000. Empty events in auto mode
return empty arrays and zero AUC; an explicit valid range with no events returns
a zero concentration series. Reversed/equal ranges return empty results.

Interpolation uses endpoint values outside the sampled interval and null for
empty results, matching Android. These are the original interpolation semantics,
not an extrapolation model.

The bridge returns `{ok: true, data: result}` or `{ok: false, error, hresult?}`.
The JavaScript wrapper returns `data` and converts errors to rejected promises.
It rejects missing components and does not silently replace native results.

Boundary validation requires finite values, positive body weight up to 300 kg,
nonnegative doses, known route/ester names, and either both time bounds or
neither. Requests allow 2–100000 points, up to 10000 events, and up to 25 million
event/point pairs. Optional interpolation queries are limited to 100000. These
are API/resource limits; invalid requests are rejected before model execution.

## Fidelity details retained from Android

- Executable constants take precedence over source comments: for example,
  `VD_PER_KG` is 2.0, despite a comment mentioning 10–15 L/kg.
- The current gel formula ignores `AREA_CM2` and uses fixed absorption and
  bioavailability for positive doses.
- Explicit sublingual theta overrides the tier and is clamped to [0,1]. Tier
  conversion follows Kotlin's truncation behavior and defaults to STANDARD.
- Three-compartment rates closer than 1e-9 retain the original zero fallback;
  Bateman equal-rate inputs retain the original limiting form.
- An applied patch uses the first later removal in the supplied event order,
  matching Kotlin's `firstOrNull`. Explicit-range calls preserve that order;
  auto mode stable-sorts it. Callers that require chronological removal matching
  should supply chronological events.
- No new physiological model, parameter calibration or automatic dose adjustment
  is introduced by this port. Numerical agreement is a software parity check.

## Verification and reproduction

`tests/fixtures/pk-reference.json` contains 48 deterministic cases generated by
compiling and running the original Android Kotlin sources unchanged. It records
their SHA-256 hashes. The reference runner imports those sources directly;
expected results are not computed by a second translated implementation.

To regenerate with a Kotlin compiler distribution and a Java runtime:

```powershell
.\scripts\generate-pk-reference.ps1 -AndroidRoot D:\GitHub\HRTTracker `
    -Java 'C:\path\to\java.exe' -KotlinHome 'C:\path\to\kotlinc'
```

This environment used Kotlin 2.1.20 and JetBrains JBR 25.0.2. The compiler,
JVM, generated runner/JAR and reference fixtures are test tooling only and are
not included in the application packages. Test artifacts reside in `artifacts/`.

Run actual Windows x86 packaged tests with:

```powershell
.\scripts\test-sqlite-runtime.ps1 -Scenario pk -Configuration Debug
.\scripts\test-sqlite-runtime.ps1 -Scenario pk -Configuration Release
```

Despite the shared harness's historical filename, `pk` mode does not use SQLite.
It registers an isolated development copy, runs the shipped `js/pk.js` and real
native DLL, compares times/concentrations/AUC/native and JS interpolation against
the Kotlin reference, and checks 14 invalid requests. Each configuration compares
29126 numeric values with tolerance `1e-8 + 1e-9*abs(expected)`. Reports are saved
to `tests/artifacts/pk-runtime-Debug.json` and `pk-runtime-Release.json`.

Both actual x86 configurations passed. All eight Windows/Phone, x86/ARM,
Debug/Release packages build and contain the new component activation metadata.
Phone and ARM runtime behavior still needs a device/emulator check. The 61 Node
tests verify existing UI/data behavior and the JS wrapper contract; they are
separate from actual native numeric tests.
