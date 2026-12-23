# Compiles the REAL android/.../EpsonL3210RasterJob.kt on this laptop (no Android SDK) and runs it to write L3210 print jobs to files.
#   powershell -ExecutionPolicy Bypass -File compile-and-run.ps1 [-Out <folder>]
# Writes <Out>\jobs\sim_{glossy,matte}_{std,high}.prn  (chart of the 729 nodes of the colour table)
#        <Out>\jobs\simr_{glossy,matte}_{std,high}.prn (chart of 729 pseudo-random colours between the nodes)
# Needs: a JDK (java + javac) and a Kotlin compiler. The Kotlin compiler jars are taken from a Gradle distribution already on the laptop
# (~\.gradle\wrapper\dists\...\lib, Gradle 8.x ships kotlin-compiler-embeddable). KtcWrap.java sets java.version in code because that
# Kotlin version cannot parse a four-part JDK version such as 25.0.5.1.
param([string]$Out = (Join-Path $env:TEMP 'pb4u-jvm-sim'))
# Windows PowerShell 5.1 turns any stderr line of a native program (the JVM prints harmless warnings) into an error under 'Stop', so the
# native steps below are checked by hand (exit code / output files) instead.
$ErrorActionPreference = 'Continue'
$engine = Join-Path $PSScriptRoot '..\..\..\android\app\src\main\java\com\photobooth4u\booth\EpsonL3210RasterJob.kt'
if (-not (Test-Path $engine)) { throw "Engine not found: $engine" }
$comp = Get-ChildItem (Join-Path $env:USERPROFILE '.gradle\wrapper\dists') -Recurse -Filter 'kotlin-compiler-embeddable-*.jar' -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $comp) { throw 'No Kotlin compiler found under ~\.gradle\wrapper\dists. Install Gradle 8.x (or point this script at a kotlinc).' }
$lib = $comp.DirectoryName
$pick = { param($p) (Get-ChildItem $lib -Filter $p | Select-Object -First 1).FullName }
$stdlib = & $pick 'kotlin-stdlib-1.*.jar'
$cp = @($comp.FullName, $stdlib, (& $pick 'kotlin-script-runtime-*.jar'), (& $pick 'kotlin-reflect-*.jar'), (& $pick 'kotlin-daemon-embeddable-*.jar'), (& $pick 'trove4j-*.jar'), (& $pick 'annotations-*.jar')) -join ';'
New-Item -ItemType Directory -Force (Join-Path $Out 'wrap'), (Join-Path $Out 'classes'), (Join-Path $Out 'jobs') | Out-Null
& javac -cp $cp -d (Join-Path $Out 'wrap') (Join-Path $PSScriptRoot 'KtcWrap.java')
if ($LASTEXITCODE -or -not (Test-Path (Join-Path $Out 'wrap\KtcWrap.class'))) { throw 'javac failed' }
Remove-Item (Join-Path $Out 'classes\*') -Recurse -Force -ErrorAction SilentlyContinue
& java -Xss16m -cp ((Join-Path $Out 'wrap') + ';' + $cp) KtcWrap -no-stdlib -nowarn -cp $stdlib -d (Join-Path $Out 'classes') (Join-Path $PSScriptRoot 'Stubs.kt') (Join-Path $PSScriptRoot 'Sim.kt') (Join-Path $PSScriptRoot 'PlacementTest.kt') $engine 2>&1 | Where-Object { $_ -notmatch '^WARNING' }
if (-not (Test-Path (Join-Path $Out 'classes\com'))) { throw 'Kotlin compile failed' }
$run = (Join-Path $Out 'classes') + ';' + $stdlib
& java -Xss16m -Xmx3g -cp $run com.photobooth4u.booth.PlacementTest
if ($LASTEXITCODE) { throw 'PlacementTest failed' }
& java -Xss16m -Xmx3g -cp $run com.photobooth4u.booth.SimKt (Join-Path $Out 'jobs')
& java -Xss16m -Xmx3g -cp $run com.photobooth4u.booth.SimKt (Join-Path $Out 'jobs') rand
