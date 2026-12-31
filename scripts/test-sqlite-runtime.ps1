#Requires -Version 7.0
[CmdletBinding()]
param(
    [ValidateSet('probe', 'medication', 'pk')][string]$Scenario = 'probe',
    [ValidateSet('Debug', 'Release')][string]$Configuration = 'Debug'
)

$ErrorActionPreference = 'Stop'
$workspace = Split-Path -Parent $PSScriptRoot
$artifacts = Join-Path $workspace 'tests/artifacts'
$prefix = switch ($Scenario) { 'medication' { 'medication' } 'pk' { 'pk' } default { 'sqlite' } }
$stage = Join-Path $artifacts ("$prefix-probe-x86-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
$suffix = if ($Configuration -eq 'Debug') { '_Debug' } else { '' }
$packageName = "HRTTrackerWinRT.Windows_0.0.0.0_x86$suffix"
$package = Join-Path $workspace "HRTTrackerWinRT/HRTTrackerWinRT.Windows/AppPackages/${packageName}_Test/$packageName.appx"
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
    default { 'BingtangXH-HRTTrackerWinRT.SqliteProbe' }
}
$manifest.Package.Identity.Name = $identity
$now = Get-Date
$days = [int]([DateTime]$now.Date - [DateTime]'2020-01-01').TotalDays
$revision = [int][Math]::Floor($now.TimeOfDay.TotalSeconds / 2)
$manifest.Package.Identity.Version = "0.1.$days.$revision"
$displayName = if ($Scenario -eq 'pk') { "HRT Tracker 药代验证 $Configuration" } else { 'HRT Tracker SQLite 验证' }
$manifest.Package.Properties.DisplayName = $displayName
$visual = $manifest.SelectSingleNode('//*[local-name()="VisualElements"]')
$visual.SetAttribute('DisplayName', $displayName)
$manifest.Save($manifestPath)
$runtimeScript = switch ($Scenario) { 'medication' { 'MedicationRuntime.js' } 'pk' { 'PKRuntime.js' } default { 'SqliteRuntime.js' } }
Copy-Item -LiteralPath (Join-Path $workspace "tests/native/$runtimeScript") -Destination (Join-Path $stage 'sqlite-runtime.js')
if ($Scenario -eq 'pk') {
    Copy-Item -LiteralPath (Join-Path $workspace 'tests/fixtures/pk-reference.json') -Destination (Join-Path $stage 'pk-reference.json')
}
@'
<!DOCTYPE html><html><head><meta charset="utf-8">
<script src="//Microsoft.WinJS.2.0/js/base.js"></script>
<script src="/js/data.js"></script>
<script src="/js/pk.js"></script>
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
$phases = switch ($Scenario) { 'medication' { @('first', 'second', 'rollback', 'future') } 'pk' { @('first') } default { @('first', 'second') } }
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
    $launchedId = [int](& $launcher "$($installed.PackageFamilyName)!App" $name)
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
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
        if (-not $report.passed) { throw "Native SQLite failed: $($report.error)" }
        $reports += $report
    } finally {
        # Terminate only the process returned by activation of our test package.
        $launched = Get-Process -Id $launchedId -ErrorAction SilentlyContinue
        if ($launched) { Stop-Process -Id $launchedId -Force }
    }
}
if ($Scenario -eq 'medication') {
    & node (Join-Path $workspace 'tests/native/MedicationDatabaseChecks.cjs') 'verify-final' (Join-Path $local $database)
    if ($LASTEXITCODE -ne 0) { throw 'Independent final database verification failed' }
} elseif ($Scenario -eq 'probe' -and $reports[1].results[0].previousCount -ne $reports[0].results[1].currentCount) { throw 'Counter did not persist across process restart' }
if ($Scenario -ne 'pk') { Copy-Item -LiteralPath (Join-Path $local $database) -Destination (Join-Path $artifacts $database) }
$reports | ConvertTo-Json -Depth 6
Write-Output "PASS: $Scenario / $Configuration runtime integration checks."
