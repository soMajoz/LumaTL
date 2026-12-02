param(
  [Parameter(Mandatory = $true)][string]$Installer,
  [Parameter(Mandatory = $true)][string]$ExpectedVersion
)

$ErrorActionPreference = "Stop"
$previousLauncherPath = $null
$launcherExecutableName = "lumatl-loader.exe"

try {
  $scriptProcess = Get-CimInstance Win32_Process -Filter "ProcessId = $PID"
  $bootstrapper = Get-CimInstance Win32_Process -Filter "ProcessId = $($scriptProcess.ParentProcessId)"
  $parent = Get-CimInstance Win32_Process -Filter "ProcessId = $($bootstrapper.ParentProcessId)"

  if ($parent.Name -ieq $launcherExecutableName) {
    $previousLauncherPath = $parent.ExecutablePath
    $runningLauncher = Get-Process -Id $parent.ProcessId -ErrorAction SilentlyContinue
    if ($runningLauncher) {
      if ($runningLauncher.MainWindowHandle -ne [IntPtr]::Zero) {
        [void]$runningLauncher.CloseMainWindow()
      }
      if (-not $runningLauncher.WaitForExit(4000)) {
        $runningLauncher.Kill()
        $runningLauncher.WaitForExit()
      }
    }
  }
} catch {
  # A direct user launch has no launcher parent to close.
}

$installKey = "HKCU:\Software\lumatl\LumaTL Loader"
$installDirectory = $null
if (Test-Path -LiteralPath $installKey) {
  $installDirectory = (Get-Item -LiteralPath $installKey).GetValue("")
}
if ([string]::IsNullOrWhiteSpace($installDirectory)) {
  $installDirectory = Join-Path $env:LOCALAPPDATA "LumaTL Loader"
}
$targetLauncher = Join-Path $installDirectory $launcherExecutableName

try {
  $result = Start-Process -FilePath $Installer -ArgumentList "/S /UPDATE" -Wait -PassThru -WindowStyle Hidden
  if ($result.ExitCode -notin @(0, 3010) -or -not (Test-Path -LiteralPath $targetLauncher)) {
    throw "The silent launcher install failed."
  }

  $installedVersion = (Get-Item -LiteralPath $targetLauncher).VersionInfo.ProductVersion
  if ($installedVersion -ne $ExpectedVersion) {
    throw "The installed launcher version does not match the signed update."
  }

  $shortcutPath = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\LumaTL\LumaTL.lnk"
  if (-not (Test-Path -LiteralPath $shortcutPath)) {
    throw "The per-user launcher shortcut was not created."
  }
  $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcutPath)
  if ($shortcut.TargetPath -ine $targetLauncher) {
    throw "The per-user launcher shortcut does not target the installed launcher."
  }

  $updateStateDirectory = Join-Path $env:LOCALAPPDATA "LumaTL\updates"
  New-Item -ItemType Directory -Path $updateStateDirectory -Force | Out-Null
  $activeInstall = @{
    launcher_path = $targetLauncher
    version = $installedVersion
  } | ConvertTo-Json -Compress
  [System.IO.File]::WriteAllText(
    (Join-Path $updateStateDirectory "active-install.json"),
    $activeInstall,
    [System.Text.Encoding]::UTF8
  )

  $runningTarget = Get-Process -Name "lumatl-loader" -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -ieq $targetLauncher }
  if (-not $runningTarget) {
    Start-Process -FilePath $targetLauncher
  }
  exit 0
} catch {
  if ($previousLauncherPath -and (Test-Path -LiteralPath $previousLauncherPath)) {
    Start-Process -FilePath $previousLauncherPath
  }
  exit 1
}
