#Requires -Version 7.0
[CmdletBinding()]
param(
    [string]$AndroidRoot = 'D:\GitHub\HRTTracker',
    [string]$Java = 'C:\Program Files\JetBrains\CLion 2026.1\jbr\bin\java.exe',
    [string]$KotlinHome
)
$ErrorActionPreference = 'Stop'
$workspace = Split-Path -Parent $PSScriptRoot
if (-not $KotlinHome) { $KotlinHome = Join-Path $workspace 'artifacts/kotlin-2.1.20/kotlinc' }
$output = Join-Path $workspace 'artifacts/pk-reference'
& node (Join-Path $workspace 'tests/generate-pk-reference.cjs')
if ($LASTEXITCODE -ne 0) { throw 'Could not generate Kotlin reference runner' }
$package = Join-Path $AndroidRoot 'app/src/main/java/cn/naivetomcat/hrt_tracker/pk'
$files = @('DoseEvent.kt','Ester.kt','Route.kt','SublingualTier.kt','PKParameters.kt','PKParams.kt','ParameterResolver.kt','ThreeCompartmentModel.kt','SimulationEngine.kt') | ForEach-Object { Join-Path $package $_ }
$jar = Join-Path $output 'pk-reference.jar'
$arguments = @('-cp', (Join-Path $KotlinHome 'lib/*'), 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler', '-kotlin-home', $KotlinHome, '-jvm-target', '11', '-include-runtime', '-d', $jar) + $files + (Join-Path $output 'ReferenceMain.kt')
& $Java @arguments
if ($LASTEXITCODE -ne 0) { throw 'Original Kotlin PK sources did not compile' }
$reference = & $Java '-jar' $jar
if ($LASTEXITCODE -ne 0) { throw 'Original Kotlin PK reference failed' }
$reference | Set-Content -LiteralPath (Join-Path $output 'kotlin-results.json') -Encoding utf8
& node (Join-Path $workspace 'tests/generate-pk-reference.cjs') merge $AndroidRoot
if ($LASTEXITCODE -ne 0) { throw 'Could not assemble reference fixtures' }
