$ErrorActionPreference='Stop'
$evidenceRoot='F:\code\program\everyonecode\artifacts\evidence\T028\provisioning'
$cacheRoot=Join-Path $env:LOCALAPPDATA 'EveryoneCode/Development/Android/T028-20261020'
$downloadRoot=Join-Path $cacheRoot 'downloads'
$sdkRoot=Join-Path $cacheRoot 'sdk'
New-Item -ItemType Directory -Force -Path $downloadRoot,$sdkRoot | Out-Null
[xml]$repository=Get-Content (Join-Path $evidenceRoot 'repository2-1.xml')
[xml]$images=Get-Content (Join-Path $evidenceRoot 'system-images.xml')
$temurin=@(Get-Content (Join-Path $evidenceRoot 'temurin-assets.json') -Raw | ConvertFrom-Json)[0]
$packages=@([pscustomobject]@{name='temurin';file=$temurin.binary.package.name;url=$temurin.binary.package.link;algorithm='SHA256';checksum=$temurin.binary.package.checksum;destination=(Join-Path $cacheRoot 'jdk');whole=$true})
foreach($packageName in @('cmdline-tools;latest','platform-tools','emulator','platforms;android-36','build-tools;36.0.0','ndk;28.2.13676358','system-images;android-36;default;x86_64')) {
  $isImage=$packageName.StartsWith('system-images;')
  $document=if($isImage){$images}else{$repository}
  $remote=@($document.DocumentElement.remotePackage | Where-Object { $_.path -eq $packageName -and $_.channelRef.ref -eq 'channel-0' }) | Select-Object -Last 1
  $archive=@($remote.archives.archive | Where-Object { !$_.'host-os' -or $_.'host-os' -eq 'windows' })[0]
  $packages += [pscustomobject]@{name=$packageName;file=[string]$archive.complete.url;url=('https://dl.google.com/android/repository/'+$(if($isImage){'sys-img/android/'}else{''})+$archive.complete.url);algorithm='SHA1';checksum=[string]$archive.complete.checksum;destination=(Join-Path $sdkRoot $packageName.Replace(';','/'));whole=$false}
}
$receipts=@()
foreach($package in $packages){
  $zip=Join-Path $downloadRoot $package.file
  if(!(Test-Path -LiteralPath $zip)){
    $existing=Join-Path 'F:\code\program\everyonecode\artifacts\tools\downloads\android' $package.file
    if((Test-Path -LiteralPath $existing) -and (Get-FileHash -LiteralPath $existing -Algorithm $package.algorithm).Hash -eq $package.checksum){Copy-Item -LiteralPath $existing -Destination $zip}
    else{Write-Output ('Downloading '+$package.name); & curl.exe --fail --location --retry 3 --connect-timeout 30 --max-time 3600 --silent --show-error --output $zip $package.url; if($LASTEXITCODE -ne 0){throw 'Download failed'}}
  }
  if((Get-FileHash -LiteralPath $zip -Algorithm $package.algorithm).Hash -ne $package.checksum){throw ('Official checksum mismatch: '+$package.name)}
  Write-Output ('Verified '+$package.name)
  if(!(Test-Path -LiteralPath $package.destination)){
    $stage=Join-Path $cacheRoot ('staging/'+$package.name.Replace(';','-'))
    New-Item -ItemType Directory -Force -Path $stage | Out-Null
    [System.IO.Compression.ZipFile]::ExtractToDirectory($zip,$stage,$true)
    $directory=if($package.whole){$stage}else{@(Get-ChildItem -LiteralPath $stage -Directory)[0].FullName}
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $package.destination) | Out-Null
    Move-Item -LiteralPath $directory -Destination $package.destination
  }
  $receipts += [pscustomobject]@{package=$package.name;source=$package.url;officialAlgorithm=$package.algorithm;officialChecksum=$package.checksum;sha256=(Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant();destination=$package.destination;bytes=(Get-Item -LiteralPath $zip).Length}
  $receipts | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $evidenceRoot 'local-cache-downloads.json') -Encoding utf8
  Write-Output ('Installed '+$package.name)
}
$jdk=@(Get-ChildItem (Join-Path $cacheRoot 'jdk') -Directory)[0].FullName
$userRoot=Join-Path $cacheRoot 'android-user'
$avdRoot=Join-Path $cacheRoot 'avds'
New-Item -ItemType Directory -Force -Path $userRoot,$avdRoot | Out-Null
$environment=@{ANDROID_HOME=$sdkRoot;ANDROID_SDK_ROOT=$sdkRoot;JAVA_HOME=$jdk;ANDROID_USER_HOME=$userRoot;ANDROID_AVD_HOME=$avdRoot;EVERYONECODE_FLUTTER_SDK='F:\code\program\everyonecode\artifacts\tools\flutter-3.47.7\flutter'}
$environment | ConvertTo-Json | Set-Content (Join-Path $evidenceRoot 'installed-environment.json') -Encoding utf8
$lines=$environment.GetEnumerator() | ForEach-Object { '$env:'+ $_.Key+"='"+$_.Value.Replace("'","''")+"'" }
$lines | Set-Content (Join-Path $cacheRoot 'environment.ps1') -Encoding utf8
Write-Output ('Environment script: '+(Join-Path $cacheRoot 'environment.ps1'))
