param([Parameter(Mandatory=$true)][string]$SdkRoot, [Parameter(Mandatory=$true)][string]$GitExe, [Parameter(Mandatory=$true)][string]$ArgumentsBase64)
$ErrorActionPreference = 'Stop'
$arguments = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($ArgumentsBase64)) | ConvertFrom-Json
if ($arguments -isnot [array] -or @($arguments | Where-Object { $_ -isnot [string] }).Count) { throw 'Invalid Flutter arguments' }
$env:FLUTTER_ROOT = $SdkRoot
$env:PATH = (Join-Path $SdkRoot 'bin') + ';' + (Split-Path -Parent $GitExe) + ';' + $env:PATH
$env:USERPROFILE = [Environment]::GetFolderPath('UserProfile')
$env:APPDATA = [Environment]::GetFolderPath('ApplicationData')
$env:LOCALAPPDATA = [Environment]::GetFolderPath('LocalApplicationData')
$env:PUB_CACHE = Join-Path (Get-Location).Path '.dart_tool/pub-cache'
# SDK subprocesses must not depend on an ambient temporary directory that this
# toolchain cannot write. Keep caches inside the approved project, and refuse
# redirected directories before any SDK process is started.
$taskToolDirectory = Join-Path (Get-Location).Path '.dart_tool'
$taskTemporaryDirectory = Join-Path $taskToolDirectory 'everyonecode-temp'
foreach ($taskDirectory in @($taskToolDirectory, $taskTemporaryDirectory)) {
  if (Test-Path -LiteralPath $taskDirectory) {
    $taskDirectoryInfo = Get-Item -LiteralPath $taskDirectory -Force
    if (-not $taskDirectoryInfo.PSIsContainer -or ($taskDirectoryInfo.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Flutter cache/temporary directory must be a normal project directory, not a file or link' }
  } else { New-Item -ItemType Directory -Path $taskDirectory | Out-Null }
}
$env:TEMP = $taskTemporaryDirectory
$env:TMP = $taskTemporaryDirectory
$env:DASH__SUPPRESS_ANALYTICS = 'true'
$env:FLUTTER_SUPPRESS_ANALYTICS = 'true'
$env:CI = 'true'
$env:ComSpec = Join-Path $env:SystemRoot 'System32/cmd.exe'
$env:PATHEXT = '.COM;.EXE;.BAT;.CMD'
# Match the pinned Flutter launcher's final native command. No batch-shell
# dependency or ambient credentials are needed in the restricted job environment.
$dartExe = Join-Path $SdkRoot 'bin/cache/dart-sdk/bin/dart.exe'
$packageConfig = Join-Path $SdkRoot 'packages/flutter_tools/.dart_tool/package_config.json'
$snapshot = Join-Path $SdkRoot 'bin/cache/flutter_tools.snapshot'
Write-Output ('Executing Flutter: ' + ($arguments -join ' '))
$LASTEXITCODE = $null
& $dartExe "--packages=$packageConfig" $snapshot --suppress-analytics @arguments
if ($null -eq $LASTEXITCODE) { throw 'Flutter process did not produce an exit code' }
if ($LASTEXITCODE -eq 0 -and $arguments[0] -eq 'pub' -and -not (Test-Path -LiteralPath '.dart_tool/package_config.json')) { throw 'Flutter pub returned without a package configuration; inspect logs' }
exit $LASTEXITCODE
