param([Parameter(Mandatory=$true)][ValidateSet('Pricing','ApiNativeHost','Debug','Agents')][string]$Mode)
$ErrorActionPreference='Stop'
$TaskProxyState=Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
if($TaskProxyState.ProxyEnable -ne 1 -or -not $TaskProxyState.ProxyServer){throw 'Existing enabled system proxy required; no system settings will be changed'}
$TaskProxyEntry=($TaskProxyState.ProxyServer -split ';'|Where-Object{$_ -like 'https=*'}|Select-Object -First 1)
if($TaskProxyEntry){$TaskProxyEntry=$TaskProxyEntry.Substring(6)}else{$TaskProxyEntry=$TaskProxyState.ProxyServer}
if($TaskProxyEntry -notmatch '^https?://'){$TaskProxyEntry='http://'+$TaskProxyEntry}
$TaskProxyUri=[uri]$TaskProxyEntry
if($TaskProxyUri.UserInfo -or $TaskProxyUri.Host -notin @('127.0.0.1','localhost','::1')){throw 'Only the existing local proxy without embedded credentials is used by this isolated verifier'}
$env:HTTP_PROXY=$TaskProxyEntry
$env:HTTPS_PROXY=$TaskProxyEntry
$env:NODE_USE_ENV_PROXY='1'
$env:NODE_USE_SYSTEM_CA='1'
if($Mode -eq 'Pricing'){node --use-system-ca --use-env-proxy tooling/verify-release.mjs full --check=T053.ui}
elseif($Mode -eq 'ApiNativeHost'){node --use-system-ca --use-env-proxy artifacts/evidence/current/joint-installed-20261029/generate-api-native-host.mjs}
elseif($Mode -eq 'Debug'){node --use-system-ca --use-env-proxy tooling/authorized-provider.mjs verify debug.model gpt-6-luna gpt-6-luna}
else{node --use-system-ca --use-env-proxy tooling/authorized-provider.mjs verify agents.real gpt-6-luna gpt-6-luna}
exit $LASTEXITCODE
