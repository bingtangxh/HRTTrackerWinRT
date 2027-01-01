#Requires -Version 7.0
[CmdletBinding()]
param(
    [ValidateSet('probe', 'medication', 'pk', 'home', 'forecast', 'tiles')][string]$Scenario = 'probe',
    [ValidateSet('Debug', 'Release')][string]$Configuration = 'Debug',
    [string]$PackagePath,
    [switch]$KeepOpen
)

$ErrorActionPreference = 'Stop'
$workspace = Split-Path -Parent $PSScriptRoot
$artifacts = Join-Path $workspace 'tests/artifacts'
$prefix = switch ($Scenario) { 'medication' { 'medication' } 'pk' { 'pk' } 'home' { 'home' } 'forecast' { 'forecast' } 'tiles' { 'tiles' } default { 'sqlite' } }
$stage = Join-Path $artifacts ("$prefix-probe-x86-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
$suffix = if ($Configuration -eq 'Debug') { '_Debug' } else { '' }
[xml]$sourceManifest = Get-Content -Raw -LiteralPath (Join-Path $workspace 'HRTTrackerWinRT/HRTTrackerWinRT.Windows/package.appxmanifest')
$packageName = "HRTTrackerWinRT.Windows_$($sourceManifest.Package.Identity.Version)_x86$suffix"
if ($PackagePath) { $package = (Resolve-Path -LiteralPath $PackagePath).Path }
else {
    $candidates = @(
        (Join-Path $workspace "artifacts/packages/${packageName}_Test/$packageName.appx"),
        (Join-Path $workspace "HRTTrackerWinRT/HRTTrackerWinRT.Windows/AppPackages/${packageName}_Test/$packageName.appx")
    )
    $package = ($candidates | Where-Object { Test-Path -LiteralPath $_ } | Get-Item | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
    if (-not $package) { throw 'No standalone Windows x86 AppX found. Build with scripts/build.ps1 -Unbundled first.' }
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
# Exclude signatures and the block map from this unpackaged development copy.
$zip = [System.IO.Compression.ZipFile]::OpenRead($package)
try {
    foreach ($entry in $zip.Entries) {
        if ($entry.FullName -in @('AppxSignature.p7x', 'AppxBlockMap.xml', '[Content_Types].xml', 'AppxMetadata/CodeIntegrity.cat')) { continue }
        $target = [System.IO.Path]::GetFullPath((Join-Path $stage $entry.FullName))
        if (-not $target.StartsWith($stage + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid package path' }
        if (-not $entry.Name) { continue }
        [void][System.IO.Directory]::CreateDirectory((Split-Path -Parent $target))
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target)
    }
} finally { $zip.Dispose() }

$manifestPath = Join-Path $stage 'AppxManifest.xml'
[xml]$manifest = Get-Content -Raw -LiteralPath $manifestPath
$identity = switch ($Scenario) {
    'medication' { 'BingtangXH-HRTTrackerWinRT.MedicationTest' }
    'pk' { "BingtangXH-HRTTrackerWinRT.PK$Configuration" }
    'home' { "BingtangXH-HRTTrackerWinRT.Home$Configuration" }
    'forecast' { "BingtangXH-HRTTrackerWinRT.Forecast$Configuration" }
    'tiles' { "BingtangXH-HRTTrackerWinRT.TilesBackground$Configuration" }
    default { 'BingtangXH-HRTTrackerWinRT.SqliteProbe' }
}
$manifest.Package.Identity.Name = $identity
$now = Get-Date
$days = [int]([DateTime]$now.Date - [DateTime]'2020-01-01').TotalDays
$revision = [int][Math]::Floor($now.TimeOfDay.TotalSeconds / 2)
$manifest.Package.Identity.Version = "0.1.$days.$revision"
$displayName = switch ($Scenario) {
    'pk' { "HRT Tracker 药代验证 $Configuration" }
    'home' { "HRT Tracker 首页验证 $Configuration" }
    'forecast' { "HRT Tracker 图表验证 $Configuration" }
    'tiles' { "HRT Tracker 磁贴验证 $Configuration" }
    default { 'HRT Tracker SQLite 验证' }
}
$manifest.Package.Properties.DisplayName = $displayName
$visual = $manifest.SelectSingleNode('//*[local-name()="VisualElements"]')
$visual.SetAttribute('DisplayName', $displayName)
$manifest.Save($manifestPath)
$runtimeScript = switch ($Scenario) { 'medication' { 'MedicationRuntime.js' } 'pk' { 'PKRuntime.js' } 'home' { 'HomeRuntime.js' } 'forecast' { 'ForecastRuntime.js' } 'tiles' { 'TileRuntime.js' } default { 'SqliteRuntime.js' } }
Copy-Item -LiteralPath (Join-Path $workspace "tests/native/$runtimeScript") -Destination (Join-Path $stage 'sqlite-runtime.js')
if ($Scenario -eq 'pk') {
    Copy-Item -LiteralPath (Join-Path $workspace 'tests/fixtures/pk-reference.json') -Destination (Join-Path $stage 'pk-reference.json')
}
@'
<!DOCTYPE html><html><head><meta charset="utf-8">
<link href="//Microsoft.WinJS.2.0/css/ui-dark.css" rel="stylesheet">
<link href="/css/content.css" rel="stylesheet">
<script src="//Microsoft.WinJS.2.0/js/base.js"></script>
<script src="//Microsoft.WinJS.2.0/js/ui.js"></script>
<script src="/js/data.js"></script>
<script src="/js/pk.js"></script>
<script src="/js/forecast.js"></script>
<script src="/js/concentration-chart.js"></script>
<script src="/js/home.js"></script>
<script src="/js/tile-core.js"></script>
<script src="/js/tile-notifications.js"></script>
<script src="/js/tile-service.js"></script>
<script src="/js/native-probe.js"></script>
<script src="/js/medication-ui.js"></script>
<script src="/js/date-time-controls.js"></script>
<script src="/pages/editor/editor.js"></script>
<script src="/pages/hub/hub.js"></script>
<script src="/sqlite-runtime.js"></script>
</head><body>SQLite 原生读写验证</body></html>
'@ | Set-Content -LiteralPath (Join-Path $stage 'default.html') -Encoding utf8

$launcher = Join-Path $artifacts 'LaunchSqliteProbe.exe'
$csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
& $csc /nologo "/out:$launcher" (Join-Path $workspace 'tests/native/LaunchSqliteProbe.cs')
if ($LASTEXITCODE -ne 0) { throw 'Could not compile activation test harness' }
Add-AppxPackage -Register $manifestPath -ForceApplicationShutdown
$installed = Get-AppxPackage -Name $identity
if (-not $installed) { throw 'Test package was not registered' }
if ($installed.InstallLocation -ne $stage) { throw "Test package still points to an older build: $($installed.InstallLocation)" }
$local = Join-Path $env:LOCALAPPDATA "Packages/$($installed.PackageFamilyName)/LocalState"
$reports = @()
$phases = @(switch ($Scenario) { 'medication' { @('first', 'second', 'rollback', 'future') } 'pk' { @('first') } 'home' { @('first') } 'forecast' { @('first') } 'tiles' { @('first', 'second') } default { @('first', 'second') } })
$database = if ($Scenario -eq 'medication') { 'hrt-tracker.db' } else { 'sqlite-probe.db' }
foreach ($phase in $phases) {
    if ($Scenario -eq 'medication' -and $phase -in @('rollback', 'future')) {
        $mode = if ($phase -eq 'rollback') { 'inject-rollback' } else { 'verify-rollback-and-inject-version' }
        & node (Join-Path $workspace 'tests/native/MedicationDatabaseChecks.cjs') $mode (Join-Path $local $database)
        if ($LASTEXITCODE -ne 0) { throw "Independent database setup/check failed: $mode" }
    }
    $name = "$prefix-runtime-$phase.json"
    $reportPath = Join-Path $local $name
    if (Test-Path -LiteralPath $reportPath) { Remove-Item -LiteralPath $reportPath }
    $launchOutput = & $launcher "$($installed.PackageFamilyName)!App" $name
    $launchedId = 0
    if ($LASTEXITCODE -ne 0 -or -not [int]::TryParse([string]$launchOutput, [ref]$launchedId) -or $launchedId -le 0) {
        throw "Test application activation failed (exit $LASTEXITCODE): $launchOutput"
    }
    $deadline = [DateTime]::UtcNow.AddSeconds(90)
    try {
        do {
            Start-Sleep -Milliseconds 250
            if (Test-Path -LiteralPath $reportPath) {
                try { $report = Get-Content -Raw -LiteralPath $reportPath | ConvertFrom-Json; break } catch { }
            }
        } while ([DateTime]::UtcNow -lt $deadline)
        if (-not (Test-Path -LiteralPath $reportPath)) { throw "Timed out waiting for $name" }
        $report = Get-Content -Raw -LiteralPath $reportPath | ConvertFrom-Json
        Copy-Item -LiteralPath $reportPath -Destination (Join-Path $artifacts $name)
        if ($Scenario -eq 'pk') { Copy-Item -LiteralPath $reportPath -Destination (Join-Path $artifacts "pk-runtime-$Configuration.json") }
        if ($Scenario -eq 'home') { Copy-Item -LiteralPath $reportPath -Destination (Join-Path $artifacts "home-runtime-$Configuration.json") }
        if ($Scenario -eq 'forecast') { Copy-Item -LiteralPath $reportPath -Destination (Join-Path $artifacts "forecast-runtime-$Configuration.json") }
        if ($Scenario -eq 'tiles') { Copy-Item -LiteralPath $reportPath -Destination (Join-Path $artifacts "tiles-runtime-$Configuration-$phase.json") }
        if (-not $report.passed) { throw "$Scenario runtime failed: $($report.error)" }
        $reports += $report
    } finally {
        # Terminate only the process returned by activation of our test package.
        $launched = Get-Process -Id $launchedId -ErrorAction SilentlyContinue
        if ($launched -and -not ($KeepOpen -and $phase -eq $phases[-1])) { Stop-Process -Id $launchedId -Force }
    }
}
if ($Scenario -eq 'medication') {
    & node (Join-Path $workspace 'tests/native/MedicationDatabaseChecks.cjs') 'verify-final' (Join-Path $local $database)
    if ($LASTEXITCODE -ne 0) { throw 'Independent final database verification failed' }
} elseif ($Scenario -eq 'probe' -and $reports[1].results[0].previousCount -ne $reports[0].results[1].currentCount) { throw 'Counter did not persist across process restart' }
if ($Scenario -in @('probe', 'medication')) { Copy-Item -LiteralPath (Join-Path $local $database) -Destination (Join-Path $artifacts $database) }
$reports | ConvertTo-Json -Depth 6
Write-Output "PASS: $Scenario / $Configuration runtime integration checks."
