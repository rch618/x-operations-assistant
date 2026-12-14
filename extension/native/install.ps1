param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-p]{32}$')][string]$ExtensionId,
  [switch]$Unregister
)
$ErrorActionPreference = 'Stop'
$name = 'io.github.xops.assistant_agy'
$folder = Join-Path $env:LOCALAPPDATA 'XOpsCommunity\Antigravity'
$manifest = Join-Path $folder 'host.json'
$keys = @("HKCU:\Software\Google\Chrome\NativeMessagingHosts\$name","HKCU:\Software\Chromium\NativeMessagingHosts\$name")
foreach ($key in $keys) {
  if ((Test-Path -LiteralPath $key) -and (Get-Item -LiteralPath $key).GetValue('') -ne $manifest) {
    throw "Existing native host points to a different installation."
  }
}
if (Test-Path -LiteralPath $manifest) {
  $previous = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($previous.allowed_origins -notcontains "chrome-extension://$ExtensionId/") {
    throw "Unregister the previously configured extension ID first."
  }
}
if ($Unregister) {
  foreach ($key in $keys) {
    if (Test-Path -LiteralPath $key) { Remove-Item -LiteralPath $key }
  }
  return
}
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
if (-not (Test-Path -LiteralPath "$env:LOCALAPPDATA\agy\bin\agy.exe")) {throw "Antigravity CLI was not found."}
[void](New-Item -ItemType Directory -Path $folder -Force)
$launcher = Join-Path $folder 'xops.cmd'
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'agy.cjs') -Destination (Join-Path $folder 'agy.cjs') -Force
$utf8 = [Text.UTF8Encoding]::new($false)
[IO.File]::WriteAllText($launcher,('@echo off' + [Environment]::NewLine + '"' + $node + '" "%~dp0agy.cjs" "%~1"' + [Environment]::NewLine),$utf8)
$settings = @{ name=$name;description='X Operations - Antigravity text';path=$launcher;type='stdio';allowed_origins=@("chrome-extension://$ExtensionId/") }
[IO.File]::WriteAllText($manifest,($settings | ConvertTo-Json),$utf8)
foreach ($key in $keys) {
  if (-not (Test-Path -LiteralPath $key)) {[void](New-Item -Path $key -Force)}
  Set-Item -LiteralPath $key -Value $manifest
}
Write-Output "Registered $name for $ExtensionId"
