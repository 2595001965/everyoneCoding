param([Parameter(Mandatory=$true)][string]$SdkRoot, [Parameter(Mandatory=$true)][string]$GitExe, [Parameter(Mandatory=$true)][string]$ArgumentsBase64)
$ErrorActionPreference = 'Stop'
$arguments = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($ArgumentsBase64)) | ConvertFrom-Json
if ($arguments -isnot [array] -or @($arguments | Where-Object { $_ -isnot [string] }).Count) { throw 'Invalid Flutter arguments' }
$env:FLUTTER_ROOT = $SdkRoot
$env:PATH = (Join-Path $SdkRoot 'bin') + ';' + (Split-Path -Parent $GitExe) + ';' + $env:PATH
$env:USERPROFILE = [Environment]::GetFolderPath('UserProfile')
$env:APPDATA = [Environment]::GetFolderPath('ApplicationData')
$env:LOCALAPPDATA = [Environment]::GetFolderPath('LocalApplicationData')
$env:CI = 'true'
& (Join-Path $SdkRoot 'bin/flutter.bat') @arguments
exit $LASTEXITCODE
