$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot/..").Path
$evidenceRoot = Join-Path $root 'evidence'
$results = [System.Collections.Generic.List[object]]::new()
$flutter = Get-Command flutter -ErrorAction SilentlyContinue
if (-not $flutter) {
  foreach ($name in @('flutter-analyze','flutter-test','android-build','android-run','ios-build','ios-run')) {
    $results.Add([ordered]@{name=$name;result='not_run';reason='Flutter/Dart SDK unavailable; Android toolchain and remote Apple environment also not configured';exitCode=$null})
  }
} else {
  $versionJson = & $flutter.Source --version --machine | Out-String
  if ($LASTEXITCODE -ne 0) { throw 'Flutter version probe failed' }
  $version = $versionJson | ConvertFrom-Json
  if ($version.frameworkVersion -ne '3.47.7' -or $version.dartSdkVersion -notlike '3.13.5*') { throw 'Expected Flutter 3.47.7 / Dart 3.13.5. Do not silently upgrade the baseline.' }
  $generated = Join-Path $root 'flutter-probe/generated'
  # The scaffold is created once in this spike; never overwrite an existing project.
  if (Test-Path -LiteralPath $generated) { throw 'flutter-probe/generated already exists; inspect it or select a fresh spike directory before retrying.' }
  & $flutter.Source create --empty --platforms android,ios --project-name everyonecode_t000_flutter_probe $generated
  if ($LASTEXITCODE -ne 0) { throw 'Flutter scaffold failed' }
  foreach ($path in @('pubspec.yaml','analysis_options.yaml','lib','test')) {
    Copy-Item -LiteralPath (Join-Path $root "flutter-probe/$path") -Destination $generated -Recurse -Force
  }
  Push-Location $generated
  try {
    $steps = @(
      @{name='flutter-pub-get';args=@('pub','get')},
      @{name='flutter-analyze';args=@('analyze')},
      @{name='flutter-test';args=@('test')},
      @{name='android-build';args=@('build','apk','--debug')}
    )
    foreach ($step in $steps) {
      $arguments = $step.args
      & $flutter.Source @arguments 2>&1 | Tee-Object -FilePath (Join-Path $evidenceRoot ($step.name + '.log'))
      $code = $LASTEXITCODE
      $results.Add([ordered]@{name=$step.name;command=@($flutter.Source)+$arguments;result=$(if ($code -eq 0) {'passed'} else {'failed'});exitCode=$code})
      if ($code -ne 0) { break }
    }
    $results.Add([ordered]@{name='android-run';result='not_run';reason='Requires a selected adb device/emulator and recorded interaction';exitCode=$null})
    $results.Add([ordered]@{name='ios-build';result='not_run';reason='Run flutter build ios --simulator --debug on the enrolled macOS/Xcode Runner, not on Windows';exitCode=$null})
    $results.Add([ordered]@{name='ios-run';result='not_run';reason='Requires authenticated remote Runner and simulator/device';exitCode=$null})
  } finally { Pop-Location }
}
[ordered]@{observedAt=(Get-Date).ToUniversalTime().ToString('o');selectedFlutter='3.47.7';selectedDart='3.13.5';results=@($results)} | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $evidenceRoot 'mobile.json') -Encoding utf8
$results | ForEach-Object { Write-Output ($_.name + ': ' + $_.result) }
if (@($results | Where-Object { $_.result -eq 'failed' }).Count -gt 0) { exit 1 }
