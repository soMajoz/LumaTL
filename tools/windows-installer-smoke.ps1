$ErrorActionPreference = "Stop"

$updateKeyVariable = "LUMATL_LOADER_UPDATE_PUBLIC_KEY_PEM"
$adapterDigestVariable = "LUMATL_RENPY_ADAPTER_RELEASE_SHA256"
$previousUpdateKey = [Environment]::GetEnvironmentVariable($updateKeyVariable, "Process")
$previousAdapterDigest = [Environment]::GetEnvironmentVariable($adapterDigestVariable, "Process")
$keyPair = [System.Security.Cryptography.RSA]::Create(2048)
$buildStartedAt = [DateTime]::UtcNow.AddSeconds(-10)
$nsisDirectory = Join-Path $PSScriptRoot "..\apps\desktop-loader\src-tauri\target\release\bundle\nsis"

try {
  $publicKeyBase64 = [Convert]::ToBase64String($keyPair.ExportSubjectPublicKeyInfo())
  $publicKeyLines = @(
    for ($offset = 0; $offset -lt $publicKeyBase64.Length; $offset += 64) {
      $length = [Math]::Min(64, $publicKeyBase64.Length - $offset)
      $publicKeyBase64.Substring($offset, $length)
    }
  )
  $publicKeyPem = "-----BEGIN PUBLIC KEY-----`n" +
    [string]::Join("`n", $publicKeyLines) +
    "`n-----END PUBLIC KEY-----"
  [Environment]::SetEnvironmentVariable($updateKeyVariable, $publicKeyPem, "Process")

  $bootstrapPath = Join-Path $PSScriptRoot "..\packages\renpy-adapter\bootstrap\lumatl_bootstrap.rpy"
  $adapterDigest = (Get-FileHash -LiteralPath $bootstrapPath -Algorithm SHA256).Hash
  [Environment]::SetEnvironmentVariable($adapterDigestVariable, $adapterDigest, "Process")

  Write-Host "Building an unsigned local-QA per-user NSIS installer with an in-memory ephemeral update key."
  Write-Host "The bootstrap source digest is only a packaging-test pin, not a signed adapter release."
  & pnpm --filter @lumatl/desktop-loader tauri:build
  if ($LASTEXITCODE -ne 0) {
    throw "Tauri installer build failed with exit code $LASTEXITCODE."
  }

  $nsis = Get-ChildItem -LiteralPath $nsisDirectory -File -Filter "*-setup.exe" |
    Where-Object { $_.LastWriteTimeUtc -ge $buildStartedAt } |
    Sort-Object LastWriteTimeUtc -Descending |
    Select-Object -First 1

  if ($null -eq $nsis -or $nsis.Length -le 0) {
    throw "A fresh non-empty NSIS installer was not produced in $nsisDirectory."
  }

  $configPath = Join-Path $PSScriptRoot "..\apps\desktop-loader\src-tauri\tauri.conf.json"
  $config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
  if ($config.bundle.targets.Count -ne 1 -or $config.bundle.targets[0] -ne "nsis" -or $config.bundle.windows.nsis.installMode -ne "currentUser") {
    throw "The launcher must build only a current-user NSIS installer."
  }

  $bootstrapperScript = Join-Path $PSScriptRoot "build-launcher-update-bootstrapper.ps1"
  & $bootstrapperScript -Version $config.version -SetupPath $nsis.FullName
  if ($LASTEXITCODE -ne 0) {
    throw "Could not build the silent update bootstrapper (exit code $LASTEXITCODE)."
  }

  $signature = Get-AuthenticodeSignature -LiteralPath $nsis.FullName
  $hash = Get-FileHash -LiteralPath $nsis.FullName -Algorithm SHA256
  [pscustomobject]@{
    Installer = $nsis.FullName
    Bytes = $nsis.Length
    SHA256 = $hash.Hash
    AuthenticodeStatus = $signature.Status.ToString()
    InstallMode = $config.bundle.windows.nsis.installMode
  } | Format-List

  Write-Host "Silent NSIS install smoke test: /S /UPDATE. This installs under the current user's LocalAppData."
  $install = Start-Process -FilePath $nsis.FullName -ArgumentList "/S /UPDATE" -Wait -PassThru -WindowStyle Hidden
  if ($install.ExitCode -notin @(0, 3010)) {
    throw "Silent NSIS install failed with exit code $($install.ExitCode)."
  }
  $installedPath = Join-Path $env:LOCALAPPDATA "LumaTL Loader\lumatl-loader.exe"
  if (-not (Test-Path -LiteralPath $installedPath)) {
    throw "The silent install did not create the per-user launcher at $installedPath."
  }
  $installedVersion = (Get-Item -LiteralPath $installedPath).VersionInfo.ProductVersion
  if ($installedVersion -ne $config.version) {
    throw "The installed launcher version $installedVersion does not match $($config.version)."
  }
  [pscustomobject]@{ InstalledPath = $installedPath; InstalledVersion = $installedVersion } | Format-List
}
finally {
  [Environment]::SetEnvironmentVariable($updateKeyVariable, $previousUpdateKey, "Process")
  [Environment]::SetEnvironmentVariable($adapterDigestVariable, $previousAdapterDigest, "Process")
  $keyPair.Dispose()
}
