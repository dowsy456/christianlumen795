param(
  [Parameter(Mandatory=$true)][string]$JavaHome,
  [Parameter(Mandatory=$true)][string]$BuildTools,
  [Parameter(Mandatory=$true)][string]$AndroidJar,
  [string]$WebSource = (Join-Path $PSScriptRoot '..'),
  [string]$SigningKey, [string]$SigningPasswordFile,
  [string]$KeyAlias = 'chatapp',
  [string]$Destination,
  [switch]$CompileOnly
)
# Build-time PowerShell 7. Generated code and staging files stay outside shared source.
$ErrorActionPreference = 'Stop'
if (!$CompileOnly -and (!$Destination -or !$SigningKey -or !$SigningPasswordFile)) {
  throw 'Provide a release destination, signing keystore and password file.'
}
$androidRoot = (Resolve-Path -LiteralPath $PSScriptRoot).Path
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$stage = [IO.Path]::GetFullPath((Join-Path $tempRoot ('chat-android-' + [Guid]::NewGuid().ToString('N'))))
if ([IO.Path]::GetDirectoryName($stage) -ne $tempRoot.TrimEnd('\','/')) { throw 'Unexpected staging directory.' }
New-Item -ItemType Directory "$stage/gen","$stage/classes","$stage/dex" -Force | Out-Null
function Assert-Tool { if ($LASTEXITCODE -ne 0) { throw "Build tool failed with exit code $LASTEXITCODE" } }
try {
  & "$BuildTools/aapt2.exe" compile --dir "$androidRoot/res" -o "$stage/resources.zip"
  Assert-Tool
  & "$BuildTools/aapt2.exe" link -o "$stage/unsigned.apk" -I $AndroidJar --manifest "$androidRoot/AndroidManifest.xml" --java "$stage/gen" "$stage/resources.zip"
  Assert-Tool
  $sources = @((Get-ChildItem "$androidRoot/src" -Recurse -Filter '*.java').FullName) + @((Get-ChildItem "$stage/gen" -Recurse -Filter '*.java').FullName)
  & "$JavaHome/bin/javac.exe" --release 8 -encoding UTF-8 -classpath $AndroidJar -d "$stage/classes" @sources
  Assert-Tool
  New-Item -ItemType Directory "$stage/qa" -Force | Out-Null
  $testSources = @((Get-ChildItem "$androidRoot/tests" -Recurse -Filter '*.java').FullName)
  $testClasses = "$stage/classes;$AndroidJar"
  & "$JavaHome/bin/javac.exe" --release 8 -encoding UTF-8 -classpath $testClasses -d "$stage/qa" @testSources
  Assert-Tool
  foreach ($testClass in @('UpdateSafetyTest', 'CaptureFormatTest')) {
    & "$JavaHome/bin/java.exe" -classpath "$stage/qa;$testClasses" "app.chat.mobile.$testClass"
    Assert-Tool
  }
  & "$JavaHome/bin/jar.exe" cf "$stage/classes.jar" -C "$stage/classes" .
  Assert-Tool
  & "$JavaHome/bin/java.exe" -cp "$BuildTools/lib/d8.jar" com.android.tools.r8.D8 --release --min-api 26 --lib $AndroidJar --output "$stage/dex" "$stage/classes.jar"
  Assert-Tool
  Get-FileHash "$stage/dex/classes.dex" -Algorithm SHA256
  if ($CompileOnly) { return }
  $webRoot = (Resolve-Path -LiteralPath $WebSource).Path
  $revision = Get-Content -LiteralPath (Join-Path $webRoot 'build-info.json') -Raw | ConvertFrom-Json
  if ($revision.nativeBridge -ne 1 -or !$revision.mobileRevision) { throw 'Missing mobile update metadata.' }
  $entries = [Collections.Generic.List[string]]::new()
  foreach ($folder in @('activities','activity-modules','assets','call-modules','css','js','music','vendor')) {
    foreach ($asset in (Get-ChildItem -File -Recurse -LiteralPath (Join-Path $webRoot $folder))) {
      $entries.Add([IO.Path]::GetRelativePath($webRoot, $asset.FullName).Replace('\','/'))
    }
  }
  foreach ($item in @('app.js','index.html','styles.css','call-config.js','music-range-worker.js','desktop-capabilities.json','build-info.json','_headers','.nojekyll','THIRD-PARTY.md','backend/functions/calendar-recurrence.js','desktop/assets/chat-app.png')) { $entries.Add($item) }
  $package = [IO.Compression.ZipFile]::Open("$stage/unsigned.apk",[IO.Compression.ZipArchiveMode]::Update)
  try {
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($package, "$stage/dex/classes.dex", 'classes.dex') | Out-Null
    foreach ($item in $entries) {
      [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($package,(Join-Path $webRoot $item),('assets/web/' + $item)) | Out-Null
    }
  } finally { $package.Dispose() }
  & "$BuildTools/zipalign.exe" -f -p 4 "$stage/unsigned.apk" "$stage/aligned.apk"
  Assert-Tool
  & "$JavaHome/bin/java.exe" -jar "$BuildTools/lib/apksigner.jar" sign --ks $SigningKey --ks-key-alias $KeyAlias --ks-pass "file:$SigningPasswordFile" --out "$stage/signed.apk" "$stage/aligned.apk"
  Assert-Tool
  $verified = & "$JavaHome/bin/java.exe" -jar "$BuildTools/lib/apksigner.jar" verify --verbose --print-certs "$stage/signed.apk"
  Assert-Tool
  if (!(($verified -join "`n").Contains('b8e800152855525118f25dab29042cdd3f0216378cef12716a980f7af4139be4'))) { throw 'The release certificate differs from the installed app.' }
  $verified
  & "$BuildTools/zipalign.exe" -c -p 4 "$stage/signed.apk"
  Assert-Tool
  & "$BuildTools/aapt.exe" dump badging "$stage/signed.apk" | Select-String '^package:'
  Assert-Tool
  $outFile = [IO.Path]::GetFullPath($Destination)
  New-Item -ItemType Directory -Force -Path ([IO.Path]::GetDirectoryName($outFile)) | Out-Null
  Copy-Item -LiteralPath "$stage/signed.apk" -Destination $outFile
  Get-FileHash -LiteralPath $outFile -Algorithm SHA256
} finally {
  if ([IO.Path]::GetDirectoryName($stage) -eq $tempRoot.TrimEnd('\','/') -and [IO.Path]::GetFileName($stage) -match '^chat-android-[0-9a-f]{32}$') {
    Remove-Item -LiteralPath $stage -Recurse -Force
  }
}
