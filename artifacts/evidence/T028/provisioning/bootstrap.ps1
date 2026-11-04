$ErrorActionPreference = 'Stop'
$repoRoot = 'F:\code\program\everyonecode'
$evidenceRoot = Join-Path $repoRoot 'artifacts/evidence/T028/provisioning'
$toolsRoot = Join-Path $repoRoot 'artifacts/tools'
$downloadRoot = Join-Path $toolsRoot 'downloads/android'
$androidRoot = Join-Path $toolsRoot 'android-sdk'
New-Item -ItemType Directory -Force -Path $downloadRoot,$androidRoot | Out-Null
$temurin = @(Get-Content (Join-Path $evidenceRoot 'temurin-assets.json') -Raw | ConvertFrom-Json)[0]
[xml]$repository = Get-Content (Join-Path $evidenceRoot 'repository2-1.xml')
$packages = @([pscustomobject]@{name='temurin';url=$temurin.binary.package.link;file=$temurin.binary.package.name;algorithm='SHA256';checksum=$temurin.binary.package.checksum;destination=(Join-Path $toolsRoot 'temurin-21.0.12.1')})
foreach ($packageName in @('cmdline-tools;latest','platform-tools','emulator')) {
  $package = $repository.'sdk-repository'.remotePackage | Where-Object { $_.path -eq $packageName -and $_.channelRef.ref -eq 'channel-0' }
  $archive = $package.archives.archive | Where-Object { $_.'host-os' -eq 'windows' }
  $packages += [pscustomobject]@{name=$packageName;url=('https://dl.google.com/android/repository/'+$archive.complete.url);file=[string]$archive.complete.url;algorithm='SHA1';checksum=[string]$archive.complete.checksum;destination= $(if ($packageName -eq 'cmdline-tools;latest') { Join-Path $androidRoot 'cmdline-tools/bootstrap' } else { $androidRoot })}
}
$records = @()
foreach ($package in $packages) {
  $archivePath = Join-Path $downloadRoot $package.file
  if (!(Test-Path -LiteralPath $archivePath) -or (Get-FileHash -LiteralPath $archivePath -Algorithm $package.algorithm).Hash -ne $package.checksum) {
    Write-Output ('Downloading '+$package.file)
    & curl.exe --fail --location --retry 3 --silent --show-error --output $archivePath $package.url
    if ($LASTEXITCODE -ne 0) { throw ('Download failed: '+$package.name) }
  }
  $actual = (Get-FileHash -LiteralPath $archivePath -Algorithm $package.algorithm).Hash.ToLowerInvariant()
  if ($actual -ne $package.checksum) { throw ('Official checksum mismatch: '+$package.name) }
  Write-Output ('Verified '+$package.file)
  New-Item -ItemType Directory -Force -Path $package.destination | Out-Null
  Expand-Archive -LiteralPath $archivePath -DestinationPath $package.destination -Force
  $records += [pscustomobject]@{name=$package.name;source=$package.url;officialAlgorithm=$package.algorithm;officialChecksum=$package.checksum;actualChecksum=$actual;sha256=(Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant();destination=$package.destination;bytes=(Get-Item -LiteralPath $archivePath).Length}
  $records | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $evidenceRoot 'downloads.json') -Encoding utf8
  Write-Output ('Extracted '+$package.name)
}
$cmdlinePath = Join-Path $androidRoot 'cmdline-tools/latest'
if (!(Test-Path -LiteralPath $cmdlinePath)) { Move-Item -LiteralPath (Join-Path $androidRoot 'cmdline-tools/bootstrap/cmdline-tools') -Destination $cmdlinePath }
Write-Output 'Bootstrap complete'
