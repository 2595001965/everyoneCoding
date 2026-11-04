param([Parameter(Mandatory=$true)][string]$Apk,[Parameter(Mandatory=$true)][string]$Output,[switch]$Release)
$ErrorActionPreference='Stop'
if (!(Test-Path -LiteralPath $Apk -PathType Leaf)){throw 'APK does not exist'}
$aapt=Join-Path $env:ANDROID_SDK_ROOT 'build-tools/36.0.0/aapt2.exe'
$badging=@(& $aapt dump badging $Apk)
$toolCode=$LASTEXITCODE
if($toolCode -ne 0){throw "aapt2 rejected APK: $toolCode"}
$packageLine=$badging | Where-Object { $_ -match "^package: name='([^']+)'" } | Select-Object -First 1
$packageName=[regex]::Match($packageLine,"^package: name='([^']+)'").Groups[1].Value
$debuggable=@($badging | Where-Object { $_ -match '^application-debuggable\s*$' }).Count -gt 0
$entries=@(); $bridgeMatches=@()
$archive=[System.IO.Compression.ZipFile]::OpenRead($Apk)
try{
  foreach($entry in $archive.Entries){
    if($entry.FullName -notmatch '^(assets/flutter_assets/kernel_blob.bin|lib/[^/]+/libapp.so|classes[0-9]*.dex|AndroidManifest.xml)$'){continue}
    $stream=$entry.Open(); $memory=[IO.MemoryStream]::new()
    try{$stream.CopyTo($memory);$bytes=$memory.ToArray()}finally{$stream.Dispose();$memory.Dispose()}
    $sha=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
    $text=[Text.Encoding]::UTF8.GetString($bytes)
    $matches=@('ext.everyonecode.version','installEveryoneCodeDebugBridge') | Where-Object { $text.Contains($_) }
    if($matches.Count){$bridgeMatches += [pscustomobject]@{entry=$entry.FullName;names=$matches}}
    $entries += [pscustomobject]@{path=$entry.FullName;bytes=$bytes.Length;sha256=$sha}
  }
}finally{$archive.Dispose()}
if(!$packageName){throw 'Package identity is not available'}
$passed=if($Release){!$debuggable -and $bridgeMatches.Count -eq 0 -and @($entries | Where-Object path -Match '^lib/.+/libapp.so$').Count -gt 0}else{$debuggable -and $bridgeMatches.Count -gt 0}
$result=[pscustomobject]@{recordedAt=[DateTime]::UtcNow.ToString('o');result=$(if($passed){'passed'}else{'failed'});release=[bool]$Release;apk=$Apk;sha256=(Get-FileHash -LiteralPath $Apk -Algorithm SHA256).Hash.ToLowerInvariant();bytes=(Get-Item -LiteralPath $Apk).Length;packageName=$packageName;debuggable=$debuggable;bridgeMatches=$bridgeMatches;entries=$entries;nativeTool=$aapt;toolSha256=(Get-FileHash -LiteralPath $aapt -Algorithm SHA256).Hash.ToLowerInvariant();command=@('dump','badging',$Apk);exitCode=$toolCode;badging=$badging}
$result | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $Output -Encoding utf8
if(!$passed){throw 'APK debug/release isolation assertion failed'}
Write-Output ('APK audit passed: '+$packageName+' release='+[bool]$Release)
