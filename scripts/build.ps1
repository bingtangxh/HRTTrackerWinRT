#Requires -Version 7.0
[CmdletBinding()]
param(
    [ValidateSet('Debug', 'Release')]
    [string]$Configuration = 'Debug',
    [ValidateSet('x86', 'ARM')]
    [string[]]$Architecture = @('x86', 'ARM'),
    [switch]$Rebuild,
    [switch]$Unbundled
)

$ErrorActionPreference = 'Stop'
$workspace = Split-Path -Parent $PSScriptRoot
$msbuild = Join-Path ${env:ProgramFiles(x86)} 'MSBuild\14.0\Bin\MSBuild.exe'
if (-not (Test-Path -LiteralPath $msbuild)) { throw "VS2015 MSBuild 14.0 was not found: $msbuild" }

# MSBuild 14 drives the build; the 8.1 components retain v120/v120_wp81.
# Cross-compilers also need the VC tools and IDE helper DLL directories.
$vcRoots = @()
foreach ($registryPath in @('HKLM:\SOFTWARE\WOW6432Node\Microsoft\VisualStudio\SxS\VC7', 'HKLM:\SOFTWARE\Microsoft\VisualStudio\SxS\VC7')) {
    if (Test-Path $registryPath) {
        $properties = Get-ItemProperty -LiteralPath $registryPath
        foreach ($version in @('12.0', '14.0')) {
            $root = $properties.$version
            if ($root -and (Test-Path -LiteralPath $root)) { $vcRoots += $root.TrimEnd('\') }
        }
    }
}
$toolDirectories = @()
foreach ($root in ($vcRoots | Select-Object -Unique)) {
    $toolDirectories += Join-Path $root 'bin'
    $toolDirectories += Join-Path (Split-Path -Parent $root) 'Common7\IDE'
}
if (-not $toolDirectories.Count) { throw 'Visual C++ installation directories were not found.' }

if (-not ('HRTBuild.ProcessErrorMode' -as [type])) {
    Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
namespace HRTBuild {
    public static class ProcessErrorMode {
        [DllImport("kernel32.dll")]
        public static extern uint SetErrorMode(uint mode);
    }
}
'@
}
$previousPath = $env:PATH
$previousErrorMode = [HRTBuild.ProcessErrorMode]::SetErrorMode(0x8003)
try {
    $env:PATH = ($toolDirectories -join ';') + ';' + $previousPath
    $logDirectory = Join-Path $workspace 'artifacts\build'
    [void][System.IO.Directory]::CreateDirectory($logDirectory)
    $target = if ($Rebuild) { 'Rebuild' } else { 'Build' }
    Write-Host "PowerShell $($PSVersionTable.PSVersion): $((Get-Process -Id $PID).Path)"
    Write-Host "Build driver: $msbuild"
    foreach ($platform in ($Architecture | Select-Object -Unique)) {
        $log = Join-Path $logDirectory "$Configuration-$platform.log"
        $arguments = @(
            (Join-Path $workspace 'HRTTrackerWinRT.sln'), "/t:$target",
            "/p:Configuration=$Configuration", "/p:Platform=$platform", '/p:VisualStudioVersion=14.0',
            '/verbosity:minimal', '/nologo', '/fl', "/flp:logfile=$log;verbosity=normal;encoding=UTF-8"
        )
        if ($Unbundled) {
            # Test packages are isolated from the user's Visual Studio bundle settings.
            $packageDirectory = Join-Path $workspace 'artifacts\packages\'
            $arguments += '/p:AppxBundle=Never'
            $arguments += "/p:AppxPackageDir=$packageDirectory"
        }
        & $msbuild @arguments
        if ($LASTEXITCODE -ne 0) { throw "Build failed for $Configuration/$platform (exit $LASTEXITCODE). See $log" }
    }
} finally {
    $env:PATH = $previousPath
    [void][HRTBuild.ProcessErrorMode]::SetErrorMode($previousErrorMode)
}
