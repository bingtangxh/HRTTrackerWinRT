# Native component verification

The existing component template is suitable for Universal Windows 8.1:

- Windows: Windows Store 8.1, C++/CX, toolset `v120`.
- Phone: Windows Phone 8.1, C++/CX, toolset `v120_wp81`.
- Both import `HRTTrackerWinRT.Native.Shared.vcxitems`.

The solution now includes both component projects and the shared project. Each JavaScript project references its corresponding platform component. The JavaScript `x86` platform maps to the C++ `Win32` platform. The generated namespace remains the template's `HRTTrackerWinRT_Native`.

The supported solution configurations are now Debug/Release with x86 or ARM only. The x64 and Any CPU solution/application configurations were removed.

## Calling from JavaScript

```javascript
var probe = new HRTTrackerWinRT_Native.CalendarProbe();
var result = probe.isLeapYear(2024); // true; C++ method IsLeapYear
var implementation = probe.getImplementationName();
```

`CalendarProbe` accepts Gregorian years 1–9999. Out-of-range years throw a WinRT `InvalidArgumentException`. The leap-year rule lives in C++, with no JavaScript fallback.

The calendar verification UI and automatic leap-year self-test have been removed
from Settings on both platforms. `CalendarProbe` remains available for development
tools and its historical verification results below. Settings retains only the
independent SQLite verification action; opening Settings no longer constructs a
calendar component.

## Verification in this environment

- Debug and Release solution rebuilds and packaging passed for Windows and Phone, on both x86 and ARM (eight application packages).
- Both application packages contain the matching native DLL, `HRTTrackerWinRT_Native.winmd`, an in-process activation entry for `HRTTrackerWinRT_Native.CalendarProbe`, and the corresponding VC++ 12 debug runtime dependency.
- A separately named Windows x86 development copy, `HRT Tracker 原生验证`, was registered and actually launched. Its startup JavaScript created the real native component and checked years 1, 4, 100, 400, 1900, 2000, 2024, 2100 and 9999. All results matched; year 0 raised an exception as expected. The startup report is copied to `tests/artifacts/native-probe-runtime-result.json`.
- The initial runtime verification used a separate application identity because an installed neutral package conflicted with x86 registration. The user has since removed the old neutral application; that conflict no longer requires an isolated identity for future deployment.
- ARM compilation in the restricted execution sandbox fails to load helper DLLs (`0xC0000135`). The same supported toolsets successfully rebuild both components in the normal desktop execution context with the VC `bin` and `Common7/IDE` directories initialized. The build script only adjusts its own process environment and suppresses loader error dialogs; it does not change system PATH or installed tools. ARM device execution and Phone execution on a device/emulator have not been tested.
- Node tests exercise UI calls and error handling with fixtures; those tests are distinct from the real Windows runtime test above.

The test-only `tests/native/LaunchProbe.cs` activates the separately named development package. It is not part of either shipped application and does not add a C# dependency to the native component.

## Build driver and compiler toolsets

MSBuild 14.0 (VS2015) is the build driver. The Windows 8.1 component retains the `v120` compiler/runtime toolset and the Phone 8.1 component retains `v120_wp81`. These are separate choices.

The VS2015 `cl.exe` compiler was independently tested with `tests/native/ToolchainSmoke.cpp`: both x86 and ARM compilation succeeded and emitted COFF machine types `0x14C` and `0x1C4`. Directly overriding either 8.1 component to `PlatformToolset=v140` failed with MSB3774 because the targeted SDK cannot resolve `Microsoft.VCLibs, Version=14.0`. The installed VS2015 redirect rules also explicitly disable upgrading Phone 8.1 to v140. Consequently, the production projects have not been retargeted merely to use a newer compiler.

A follow-up recheck after the user installed Visual C++ confirmed that the VS2015 compiler (19.00.24215.1) and Store runtime import libraries are present. Both native projects were tested again with a command-line `v140` override on Win32 and ARM, in the normal desktop execution context. All four attempts still fail at SDK resolution with MSB3774 (`Microsoft.VCLibs, Version=14.0` not found), before compilation. The installed Windows 8.1 and Phone 8.1 extension SDK manifests found during this check remain version 12.0. Compiler/library installation and extension SDK installation are distinct. Per-target logs and the summary are in `artifacts/build/v140-recheck-*.log` and `artifacts/build/v140-recheck-results.json`; project defaults remain unchanged.

### Microsoft documentation confirms the platform/toolset distinction

Microsoft's [Setup Changes in Visual Studio 2015 Affecting C++ Developers](https://devblogs.microsoft.com/cppblog/setup-changes-in-visual-studio-2015-affecting-c-developers/) explicitly describes these separate installer features:

- Common Tools for Visual C++ 2015: "v140 Compiler Toolset, C++ desktop application project templates, and libraries."
- Windows 8.1 and Windows Phone 8.0/8.1 Tools: "Includes Visual C++ compiler toolsets (v120 and v110), libraries, and templates for building & maintaining Windows 8.1 and Windows Phone 8.0/8.1 applications."

Thus, the failed v140 override should not be treated merely as an incomplete installation that needs a VCLibs 14.0 SDK added. The supported target-specific toolsets for this application remain v120 (Windows Store 8.1) and v120_wp81 (Phone 8.1), driven by MSBuild 14.0. Installing the newer compiler does not retarget these older Store applications.

Microsoft's [Developing for Windows 10 with Visual C++ 2015](https://devblogs.microsoft.com/cppblog/developing-for-windows-10-with-visual-c-2015/) describes the Windows 10 Universal app platform and separately notes that VS2015 desktop applications default to the Windows 8.1 SDK. A desktop application's SDK version 8.1 does not establish support for building a Windows Store 8.1 AppX with v140. [Visual Studio 2015 Platform Targeting and Compatibility](https://learn.microsoft.com/en-us/visualstudio/releases/2015/vs2015-compatibility-vs) confirms that VS2015 itself can open and develop the older Windows Store/Phone 8.1 projects.

The setup article also notes that the older platforms' XAML compilation depends on Common Tools for Visual C++ 2015. That dependency is compatible with retaining the old target compiler toolsets.

To rebuild both architectures from an ordinary PowerShell 7 desktop session:

```powershell
.\scripts\build.ps1 -Configuration Debug -Rebuild
.\scripts\build.ps1 -Configuration Release -Rebuild
.\scripts\verify-packages.ps1
```

For a single architecture, add `-Architecture x86` or `-Architecture ARM`. Build logs are written to `artifacts/build`. Running inside Codex's restricted sandbox may require executing the build outside that sandbox; an administrator PowerShell session is not inherently required.

## Embedded SQLite probe

SQLite 3.51.1 is now compiled from `third_party/sqlite/sqlite3.c` into both native
component DLLs. The projects still use v120 / v120_wp81, and no separate SQLite
DLL is packaged. Source provenance, build definitions and two local API guards
are documented in `third_party/sqlite/README.md`.

`new HRTTrackerWinRT_Native.SqliteProbe().runAsync()` performs the actual work
on a background task and returns JSON. Success includes `passed`, `version`,
`databasePath`, `previousCount`, `currentCount`, `sample` and `integrity`.
Failure returns `passed: false`, `phase` and `error`; activation/task failures
can also reject the operation. This is an integration probe, not the medication
repository API.

The shared Settings section has a **验证 SQLite** button. Each run opens
`LocalFolder/sqlite-probe.db`, creates the `probe_runs` table if needed, updates
a persistent counter using a bound Unicode text parameter, commits, verifies a
second transaction can roll back, closes and reopens the database, checks the
counter/text, and runs `PRAGMA integrity_check`. Only this separate probe database
is touched. Medication records and plans now use a separate `hrt-tracker.db`
through `MedicationStore` (see the following section).

The integration test can be repeated from PowerShell 7:

```powershell
.\scripts\build.ps1 -Configuration Debug -Architecture x86
.\scripts\test-sqlite-runtime.ps1
```

The second script registers an isolated Windows x86 development application
named `HRT Tracker SQLite 验证`. It uses a fresh package version and verifies the
registered path, so Windows cannot silently reuse an earlier test DLL. It makes
two real native calls, terminates the activated test process, starts it again,
makes two more calls, and asserts that the counter continues across restart.
JSON reports and a database copy are saved in `tests/artifacts/`. The C# launcher
is test tooling only and is not included in application packages.

Actual Windows x86 execution passed Unicode (including an apostrophe and emoji),
commit, rollback, close/reopen, integrity and application restart checks. ARM and
Phone execution still require a device/emulator; successful builds do not prove
device execution. Pharmacokinetic computation is now available through the
separate `Pharmacokinetics` component; see `PK_NOTES.md`.

All eight Debug/Release, x86/ARM, Windows/Phone packages passed the updated
package verifier: matching PE architecture, embedded SQLite signature, all four
WinRT activation registrations, WinMD and VC++ runtime dependency. The current
Phone project explicitly outputs to `C:\AppPackages`; the verifier now follows
that project setting. The 61 JavaScript behavioral tests also pass.

## Medication store

`MedicationStore.h/.cpp` implements the Android Room entity/DAO behavior using
SQLite C APIs. Room itself and Kotlin coroutines are not linked into this app.
The shared UI uses `HRT.Data`, which sends named JSON commands through
`new HRTTrackerWinRT_Native.MedicationStore().executeAsync(requestJson)`.
The component accepts no caller-supplied SQL or database path.

Successful commands return `{ok: true, data: ...}`; native failures return
`{ok: false, error, hresult?}`. Activation/runtime failures may reject the
operation. The wrapper converts failures into rejected promises for existing
editor/list error handling. All database work runs on a background task;
the native mutex is shared across projected component instances.

The real medication-store test is:

```powershell
.\scripts\test-sqlite-runtime.ps1 -Scenario medication
```

This registers a separate `BingtangXH-HRTTrackerWinRT.MedicationTest` development
package. Four launches test normal writes, persistence after restart, transaction
rollback after SQL succeeds but snapshot validation fails, and rejection of a
future schema. Independent `node:sqlite` checks verify disk contents and install
the temporary failure trigger. The test restores the test database's version
after checking it was not reset. No test code or C# launcher is shipped.

The application intentionally does not migrate its old JSON test data. The
WinRT schema starts at version 1 and is not a Room database import format.
See `IMPLEMENTATION_NOTES.md` for schema, API and state-update behavior.
