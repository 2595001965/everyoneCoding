param([Parameter(Mandatory=$true)][string]$Apk,[Parameter(Mandatory=$true)][string]$Audit,[Parameter(Mandatory=$true)][string]$Output,[string]$DebugApk,[string]$PermissionOutput,[string]$Device='emulator-5554')
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$false
$adb=Join-Path $env:ANDROID_SDK_ROOT 'platform-tools/adb.exe'
$metadata=Get-Content -LiteralPath $Audit -Raw | ConvertFrom-Json
if($metadata.result -ne 'passed' -or !$metadata.release -or $metadata.debuggable -or $metadata.bridgeMatches.Count -ne 0){throw 'Expected an audited native release APK'}
$sha=(Get-FileHash -LiteralPath $Apk -Algorithm SHA256).Hash.ToLowerInvariant()
if($sha -ne $metadata.sha256){throw 'APK hash changed before device installation'}
$package=$metadata.packageName
$activity=[regex]::Match(($metadata.badging -join "`n"),"launchable-activity: name='([^']+)'").Groups[1].Value
if($package -notmatch '^[a-zA-Z][a-zA-Z0-9_.]+$' -or $activity -notmatch '^[a-zA-Z][a-zA-Z0-9_.$]+$'){throw 'Expected a real native launcher identity from aapt2'}
$commands=[Collections.Generic.List[object]]::new()
function Invoke-Device([string[]]$Arguments){
  $lines=@(& $adb -s $Device @Arguments 2>&1)
  $record=[pscustomobject]@{at=[DateTime]::UtcNow.ToString('o');argv=@('-s',$Device)+$Arguments;exitCode=$LASTEXITCODE;output=($lines -join "`n")}
  $commands.Add($record);return $record
}
function Install-Apk([string]$File){$r=Invoke-Device @('install','-r',$File);if($r.exitCode -ne 0 -or $r.output -notmatch '(?m)^Success\s*$'){throw ('Real APK install failed: '+$r.output)};return $r}
Write-Output ('Installing audited release '+$package)
$install=Install-Apk $Apk
$start=Invoke-Device @('shell','am','start','-W','-n',"$package/$activity")
if($start.exitCode -ne 0 -or $start.output -notmatch '(?m)^Status:\s*ok' -or $start.output -match '(?m)^Error:'){throw ('Native release launch failed: '+$start.output)}
$appPid=0
for($i=0;$i -lt 20;$i++){$p=Invoke-Device @('shell','pidof',$package);if($p.output -match '^\d+(?:\s+\d+)*$'){$appPid=[int](($p.output -split '\s+')[0]);break};Start-Sleep -Milliseconds 200}
if($appPid -le 0){throw 'No actual Android release process'}
$denied=Invoke-Device @('shell','run-as',$package,'pwd')
$runAsDenied=$denied.exitCode -ne 0 -and $denied.output -match 'not debuggable'
if(!$runAsDenied){throw 'Release unexpectedly grants Android debug access'}
& $adb -s $Device exec-out screencap -p > ([IO.Path]::ChangeExtension($Output,'.png'))
$stop=Invoke-Device @('shell','am','force-stop',$package)
if($stop.exitCode -ne 0){throw 'Could not stop own native acceptance application'}
if($DebugApk){
  if(!$PermissionOutput){throw 'Permission recovery output is required'}
  Write-Output 'Reinstalling instrumented debug APK for actual Android permission recovery'
  $debugInstall=Install-Apk $DebugApk
  $granted=Invoke-Device @('shell','run-as',$package,'pwd')
  if($granted.exitCode -ne 0 -or $granted.output -notmatch '/data/'){throw 'Debug Android permission did not recover'}
  $releaseRestore=Install-Apk $Apk
  $deniedAgain=Invoke-Device @('shell','run-as',$package,'pwd')
  $deniedAfter=$deniedAgain.exitCode -ne 0 -and $deniedAgain.output -match 'not debuggable'
  if(!$deniedAfter){throw 'Restored release unexpectedly grants debug access'}
  @{result='passed';at=[DateTime]::UtcNow.ToString('o');packageName=$package;releaseRunAsDeniedBefore=$runAsDenied;debugRunAsExitCode=$granted.exitCode;restoredReleaseRunAsDenied=$deniedAfter;debugApkSha256=(Get-FileHash -LiteralPath $DebugApk -Algorithm SHA256).Hash.ToLowerInvariant();commands=$commands.ToArray()} | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $PermissionOutput -Encoding utf8
}
@{result='passed';at=[DateTime]::UtcNow.ToString('o');device=$Device;packageName=$package;activity=$activity;apk=$Apk;apkSha256=$sha;installExitCode=$install.exitCode;startExitCode=$start.exitCode;appPid=$appPid;runAsDenied=$runAsDenied;commands=$commands.ToArray()} | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $Output -Encoding utf8
Write-Output ('Actual Android release install/launch/no-debug-privilege passed: '+$package)
