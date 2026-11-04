param(
  [Parameter(Mandatory=$true)][ValidateSet('Flutter','Emulator')][string]$Mode,
  [Parameter(Mandatory=$true)][string]$SdkRoot,
  [Parameter(Mandatory=$true)][string]$AndroidRoot,
  [Parameter(Mandatory=$true)][string]$JavaRoot,
  [Parameter(Mandatory=$true)][string]$GitExe,
  [string]$AndroidUserRoot,
  [string]$EmulatorUserRoot,
  [string]$AvdRoot,
  [Parameter(Mandatory=$true)][string]$ArgumentsBase64
)
$ErrorActionPreference = 'Stop'
$toolArguments = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($ArgumentsBase64)) | ConvertFrom-Json
if ($toolArguments -isnot [array] -or @($toolArguments | Where-Object { $_ -isnot [string] }).Count) { throw 'Invalid tool arguments' }
$env:FLUTTER_ROOT = $SdkRoot
$env:ANDROID_SDK_ROOT = $AndroidRoot
$env:ANDROID_HOME = $AndroidRoot
if ($AndroidUserRoot) { $env:ANDROID_USER_HOME = $AndroidUserRoot }
if ($EmulatorUserRoot) { $env:ANDROID_EMULATOR_HOME = $EmulatorUserRoot }
elseif ($AndroidUserRoot) { $env:ANDROID_EMULATOR_HOME = $AndroidUserRoot }
if ($AvdRoot) { $env:ANDROID_AVD_HOME = $AvdRoot }
$env:JAVA_HOME = $JavaRoot
$env:USERPROFILE = [Environment]::GetFolderPath('UserProfile')
$env:APPDATA = [Environment]::GetFolderPath('ApplicationData')
$env:LOCALAPPDATA = [Environment]::GetFolderPath('LocalApplicationData')
$env:ComSpec = Join-Path $env:SystemRoot 'System32/cmd.exe'
$env:PATHEXT = '.COM;.EXE;.BAT;.CMD'
$env:PATH = (Join-Path $JavaRoot 'bin') + ';' + (Join-Path $AndroidRoot 'platform-tools') + ';' + (Split-Path -Parent $GitExe) + ';' + $env:PATH
$env:DASH__SUPPRESS_ANALYTICS = 'true'
$env:FLUTTER_SUPPRESS_ANALYTICS = 'true'
$env:CI = 'true'
$env:PUB_CACHE = Join-Path (Get-Location).Path '.dart_tool/pub-cache'
$LASTEXITCODE = $null
if ($Mode -eq 'Emulator') {
  & (Join-Path $AndroidRoot 'emulator/emulator.exe') @toolArguments
} else {
  $toolPackageConfig = Join-Path $SdkRoot 'packages/flutter_tools/.dart_tool/package_config.json'
  & (Join-Path $SdkRoot 'bin/cache/dart-sdk/bin/dart.exe') "--packages=$toolPackageConfig" (Join-Path $SdkRoot 'bin/cache/flutter_tools.snapshot') --suppress-analytics @toolArguments
}
if ($null -eq $LASTEXITCODE) { throw 'Tool did not provide an exit code' }
exit $LASTEXITCODE
