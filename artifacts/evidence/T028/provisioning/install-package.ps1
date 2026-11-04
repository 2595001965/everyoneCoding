param([Parameter(Mandatory=$true)][string]$Package)
$ErrorActionPreference='Stop'
$repoRoot='F:\code\program\everyonecode'
$evidenceRoot=Join-Path $repoRoot 'artifacts/evidence/T028/provisioning'
$toolsRoot=Join-Path $repoRoot 'artifacts/tools'
$androidRoot=Join-Path $toolsRoot 'android-sdk'
$slug=$Package.Replace(';','-')
$isImage=$Package.StartsWith('system-images;')
[xml]$repository=Get-Content (Join-Path $evidenceRoot $(if($isImage){'system-images.xml'}else{'repository2-1.xml'}))
$remote=@($repository.DocumentElement.remotePackage | Where-Object { $_.path -eq $Package -and $_.channelRef.ref -eq 'channel-0' }) | Select-Object -Last 1
if (!$remote) { throw "No official stable package $Package" }
$archive=@($remote.archives.archive | Where-Object { !$_.'host-os' -or $_.'host-os' -eq 'windows' })[0]
$url='https://dl.google.com/android/repository/'+$(if($isImage){'sys-img/android/'}else{''})+$archive.complete.url
$zip=Join-Path $toolsRoot ('downloads/android/'+$archive.complete.url)
$expected=[string]$archive.complete.checksum
if (!(Test-Path -LiteralPath $zip) -or (Get-FileHash -LiteralPath $zip -Algorithm SHA1).Hash -ne $expected) {
  & curl.exe --fail --location --retry 3 --connect-timeout 30 --max-time 3600 --silent --show-error --output $zip $url
  if($LASTEXITCODE -ne 0){throw 'Download failed'}
}
if((Get-FileHash -LiteralPath $zip -Algorithm SHA1).Hash -ne $expected){throw 'Official archive SHA1 mismatch'}
$staging=Join-Path $toolsRoot ('android-staging/'+$slug)
New-Item -ItemType Directory -Force -Path $staging | Out-Null
Write-Output "Verified archive $slug; extracting"
Expand-Archive -LiteralPath $zip -DestinationPath $staging -Force
$folder=@(Get-ChildItem -LiteralPath $staging -Directory)[0]
$destination=Join-Path $androidRoot $Package.Replace(';','/')
if(Test-Path -LiteralPath $destination){throw "Target already exists: $destination"}
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destination) | Out-Null
Move-Item -LiteralPath $folder.FullName -Destination $destination
[pscustomobject]@{package=$Package;revision=$remote.revision.InnerText;source=$url;officialSHA1=$expected;actualSHA1=(Get-FileHash -LiteralPath $zip -Algorithm SHA1).Hash.ToLowerInvariant();sha256=(Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant();bytes=(Get-Item -LiteralPath $zip).Length;destination=$destination;recordedAt=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content (Join-Path $evidenceRoot ($slug+'.json')) -Encoding utf8
Write-Output "Installed $Package"
