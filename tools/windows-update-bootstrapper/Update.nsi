Unicode true
RequestExecutionLevel user
SilentInstall silent
AutoCloseWindow true
ShowInstDetails nevershow
SetCompressor /SOLID lzma

!ifndef SETUP_PATH
  !error "SETUP_PATH is required"
!endif
!ifndef OUTPUT_PATH
  !error "OUTPUT_PATH is required"
!endif
!ifndef LAUNCHER_VERSION
  !error "LAUNCHER_VERSION is required"
!endif

Name "LumaTL Loader update"
OutFile "${OUTPUT_PATH}"
InstallDir "$TEMP"

!include FileFunc.nsh

Section
  GetTempFileName $R0
  Delete "$R0"
  CreateDirectory "$R0"
  SetOutPath "$R0"

  File /oname=launcher-setup.exe "${SETUP_PATH}"
  File /oname=Install-LumaTL-Update.ps1 "Install-LumaTL-Update.ps1"

  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "$R0\Install-LumaTL-Update.ps1" -Installer "$R0\launcher-setup.exe" -ExpectedVersion "${LAUNCHER_VERSION}"' $R1

  RMDir /r "$R0"
  SetErrorLevel $R1
SectionEnd
