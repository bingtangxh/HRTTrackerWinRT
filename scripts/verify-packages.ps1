#Requires -Version 7.0
[CmdletBinding()]
param([string]$PackageRoot)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$workspace = Split-Path -Parent $PSScriptRoot
$results = @()
foreach ($platform in @('Windows', 'WindowsPhone')) {
    $projectName = "HRTTrackerWinRT.$platform"
    $projectDirectory = Join-Path $workspace "HRTTrackerWinRT\$projectName"
    [xml]$project = Get-Content -Raw -LiteralPath (Join-Path $projectDirectory "$projectName.jsproj")
    $declaredPackageDirectory = @($project.Project.PropertyGroup.AppxPackageDir | Where-Object { $_ }) | Select-Object -Last 1
    $packageDirectory = Join-Path $projectDirectory 'AppPackages'
    if ($declaredPackageDirectory) {
        $packageDirectory = [string]$declaredPackageDirectory
        if (-not [System.IO.Path]::IsPathRooted($packageDirectory)) { $packageDirectory = Join-Path $projectDirectory $packageDirectory }
    }
    if ($PackageRoot) { $packageDirectory = (Resolve-Path -LiteralPath $PackageRoot).Path }
    [xml]$sourceManifest = Get-Content -Raw -LiteralPath (Join-Path $projectDirectory 'package.appxmanifest')
    $version = $sourceManifest.Package.Identity.Version
    foreach ($configuration in @('Debug', 'Release')) {
        foreach ($architecture in @('x86', 'ARM')) {
            $suffix = if ($configuration -eq 'Debug') { '_Debug' } else { '' }
            $name = "${projectName}_${version}_${architecture}${suffix}"
            $package = Join-Path $packageDirectory "${name}_Test\${name}.appx"
            if (-not (Test-Path -LiteralPath $package)) { throw "Missing package: $package" }
            $archive = [System.IO.Compression.ZipFile]::OpenRead($package)
            try {
                $reader = [System.IO.StreamReader]::new($archive.GetEntry('AppxManifest.xml').Open())
                try { [xml]$manifest = $reader.ReadToEnd() } finally { $reader.Dispose() }
                if ($manifest.Package.Identity.ProcessorArchitecture -ne $architecture.ToLowerInvariant()) { throw "Wrong manifest architecture: $package" }
                if ($manifest.Package.Prerequisites.OSMinVersion -notlike '6.3*') { throw "Wrong target OS: $package" }
                $dllName = "HRTTrackerWinRT.Native.$platform.dll"
                $dll = $archive.GetEntry($dllName)
                if (-not $dll -or -not $archive.GetEntry('HRTTrackerWinRT_Native.winmd')) { throw "Native DLL or metadata missing: $package" }
                $stream = $dll.Open(); $memory = [System.IO.MemoryStream]::new()
                try { $stream.CopyTo($memory); $bytes = $memory.ToArray() } finally { $stream.Dispose(); $memory.Dispose() }
                $peOffset = [BitConverter]::ToInt32($bytes, 0x3c)
                $machine = [BitConverter]::ToUInt16($bytes, $peOffset + 4)
                $expected = if ($architecture -eq 'ARM') { 0x1c4 } else { 0x14c }
                if ($machine -ne $expected) { throw "Native DLL has wrong machine type: $package" }
                foreach ($className in @('CalendarProbe', 'SqliteProbe', 'MedicationStore', 'Pharmacokinetics')) {
                    $classes = @($manifest.SelectNodes('//*[local-name()="ActivatableClass"]') | Where-Object { $_.GetAttribute('ActivatableClassId') -eq "HRTTrackerWinRT_Native.$className" })
                    if ($classes.Count -ne 1 -or $classes[0].ParentNode.Path -ne $dllName) { throw "Native activation registration missing or incorrect for ${className}: $package" }
                }
                if (-not [System.Text.Encoding]::ASCII.GetString($bytes).Contains('SQLite format 3')) { throw "Embedded SQLite engine missing: $package" }
                if ($archive.GetEntry('sqlite3.dll')) { throw "Unexpected separate sqlite3.dll: $package" }
                if (-not $archive.GetEntry('js/home.js')) { throw "Homepage calculation controller missing: $package" }
                foreach ($tileFile in @('js/tile-core.js', 'js/tile-service.js', 'js/tile-notifications.js', 'js/tile-background.js')) {
                    if (-not $archive.GetEntry($tileFile)) { throw "Tile implementation missing ${tileFile}: $package" }
                }
                $background = @($manifest.SelectNodes('//*[local-name()="Extension" and @Category="windows.backgroundTasks"]') | Where-Object { $_.GetAttribute('StartPage') -eq 'js\tile-background.js' })
                if ($background.Count -ne 1 -or -not $background[0].SelectSingleNode('*[local-name()="BackgroundTasks"]/*[local-name()="Task" and @Type="timer"]')) { throw "Tile timer declaration missing: $package" }
                if (-not $archive.GetEntry('js/forecast.js') -or -not $archive.GetEntry('js/concentration-chart.js')) { throw "Forecast or chart controller missing: $package" }
                $dependencies = @($manifest.Package.Dependencies.PackageDependency | ForEach-Object Name)
                if (-not ($dependencies -match '^Microsoft\.VCLibs\.120\.00')) { throw "Compatible VC++ 12 runtime dependency missing: $package" }
                $results += [pscustomobject]@{ Platform = $platform; Configuration = $configuration; Architecture = $architecture; NativeMachine = ('0x{0:X}' -f $machine); NativeBytes = $bytes.Length; Result = 'PASS' }
            } finally { $archive.Dispose() }
        }
    }
}
$results | Format-Table -AutoSize
Write-Output "PASS: $($results.Count) packages contain embedded SQLite, matching native code, metadata, activation registration and runtime dependencies."
