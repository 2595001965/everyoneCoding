$ErrorActionPreference = 'Stop'
$evidenceRoot = Join-Path $PSScriptRoot '../evidence'
$package = Get-Content -LiteralPath (Join-Path $PSScriptRoot '../package.json') -Raw | ConvertFrom-Json
$names = @($package.dependencies.PSObject.Properties) + @($package.devDependencies.PSObject.Properties)
$versions = foreach ($item in $names) {
  $source = 'https://registry.npmjs.org/' + $item.Name
  $metadata = Invoke-RestMethod -Uri $source
  $selected = $metadata.versions.($item.Value)
  if (-not $selected) { throw ('Unavailable exact version: ' + $item.Name + '@' + $item.Value) }
  [ordered]@{name=$item.Name;version=$selected.version;source=$source;published=$metadata.time.($item.Value);engines=$selected.engines;integrity=$selected.dist.integrity}
}
$flutterSource = 'https://storage.googleapis.com/flutter_infra_release/releases/releases_windows.json'
$archive = Invoke-RestMethod -Uri $flutterSource
$flutter = $archive.releases | Where-Object { $_.version -eq '3.47.7' -and $_.channel -eq 'stable' -and $_.dart_sdk_arch -eq 'x64' } | Select-Object -First 1
if (-not $flutter) { throw 'Pinned Flutter release not found' }
$harnessSource = 'https://api.github.com/repos/deepseek-ai/deepseek-harness/commits/d743267388641bc76f17c45ce8b4c231aed1d32c'
$harness = Invoke-RestMethod -Uri $harnessSource
$gradleSource = 'https://raw.githubusercontent.com/flutter/flutter/' + $flutter.hash + '/packages/flutter_tools/lib/src/android/gradle_utils.dart'
$gradle = (Invoke-WebRequest -Uri $gradleSource).Content
$iosSource = 'https://raw.githubusercontent.com/flutter/flutter/' + $flutter.hash + '/packages/flutter_tools/templates/app/ios.tmpl/Runner.xcodeproj/project.pbxproj.tmpl'
$jdkSource = 'https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=x64&image_type=jdk&os=windows&vendor=eclipse'
$jdk = Invoke-RestMethod -Uri $jdkSource | Select-Object -First 1
if ($jdk.version.openjdk_version -ne '21.0.12.1+1-LTS') { throw 'Latest JDK 21 changed; retrieve the pinned JDK build instead of silently changing ADR-0001.' }
[ordered]@{
  observedAt=(Get-Date).ToUniversalTime().ToString('o'); registry='https://registry.npmjs.org'; packages=$versions;
  flutter=[ordered]@{source=$flutterSource;release=$flutter;validation='official_metadata_only_sdk_not_installed'};
  mobileToolchain=[ordered]@{source=$gradleSource;defaults=@(($gradle -split "`n") | Where-Object { $_ -match '^const (templateDefaultGradleVersion|templateAndroidGradlePluginVersion |templateKotlinGradlePluginVersion|compileSdkVersionInt|minSdkVersionInt|targetSdkVersion |ndkVersion )' });iosSource=$iosSource;iosMinimum='15.0';jdkSource=$jdkSource;jdk=$jdk.version;jdkValidation='official_metadata_only_not_installed';appleSource='https://developer.apple.com/xcode/system-requirements';selectedMacOS='26.6';selectedXcode='27.0';validation='official_template_and_requirements_only_not_built'};
  deepseekHarness=[ordered]@{source=$harnessSource;sha=$harness.sha;date=$harness.commit.committer.date;url=$harness.html_url;validation='identity_and_commit_only_no_import_samples'};
  references=@(
    'https://www.electronjs.org/docs/latest/tutorial/security',
    'https://nodejs.org/docs/latest-v24.x/api/sqlite.html',
    'https://fastify.dev/docs/latest/Reference/LTS/',
    'https://www.sqlite.org/fts5.html',
    'https://docs.flutter.dev/install/archive',
    'https://docs.flutter.dev/deployment/ios',
    'https://www.postgresql.org/support/versioning/',
    'https://www.deepseek.com/harness/'
  )
} | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath (Join-Path $evidenceRoot 'sources.json') -Encoding utf8
Write-Output 'Saved evidence/sources.json (official versions and integrity)'
