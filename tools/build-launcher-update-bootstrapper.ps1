param(
  [string]$Version = "0.8.1",
  [string]$SetupPath
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$nsisScript = Join-Path $PSScriptRoot "windows-update-bootstrapper\Update.nsi"
$nsisRoot = Join-Path $env:LOCALAPPDATA "tauri\NSIS"
$nsis = Get-ChildItem -LiteralPath $nsisRoot -Recurse -File -Filter "makensis.exe" -ErrorAction Stop |
  Sort-Object LastWriteTimeUtc -Descending |
  Select-Object -First 1

if (-not $nsis) {
  throw "Tauri's NSIS compiler was not found under $nsisRoot."
}

if (-not $SetupPath) {
  $SetupPath = Join-Path $repoRoot "apps\desktop-loader\src-tauri\target\release\bundle\nsis\LumaTL Loader_${Version}_x64-setup.exe"
}
$setup = (Resolve-Path -LiteralPath $SetupPath).Path
$setupVersion = (Get-Item -LiteralPath $setup).VersionInfo.ProductVersion
if ($setupVersion -ne $Version) {
  throw "The NSIS setup version $setupVersion does not match requested version $Version."
}

$outputDirectory = Join-Path $repoRoot "downloads"
New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
$output = Join-Path $outputDirectory "LumaTL-Loader-$Version-update.exe"
if (Test-Path -LiteralPath $output) {
  Remove-Item -LiteralPath $output -Force
}

& $nsis.FullName "/DSETUP_PATH=$setup" "/DOUTPUT_PATH=$output" "/DLAUNCHER_VERSION=$Version" $nsisScript
if ($LASTEXITCODE -ne 0) {
  throw "Could not build the silent launcher update bootstrapper (exit code $LASTEXITCODE)."
}

$built = Get-Item -LiteralPath $output
if ($built.Length -le (Get-Item -LiteralPath $setup).Length) {
  throw "The update bootstrapper is unexpectedly smaller than its embedded setup."
}

[pscustomobject]@{
  Bootstrapper = $built.FullName
  Bytes = $built.Length
  SHA256 = (Get-FileHash -LiteralPath $built.FullName -Algorithm SHA256).Hash
  LauncherVersion = $Version
  InstallerProductVersion = $setupVersion
} | Format-List
