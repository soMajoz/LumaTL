!macro NSIS_HOOK_POSTINSTALL
  SetShellVarContext current
  CreateDirectory "$SMPROGRAMS\LumaTL"
  CreateShortCut "$SMPROGRAMS\LumaTL\LumaTL.lnk" "$INSTDIR\lumatl-loader.exe" "" "$INSTDIR\lumatl-loader.exe" 0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  SetShellVarContext current
  Delete "$SMPROGRAMS\LumaTL\LumaTL.lnk"
  RMDir "$SMPROGRAMS\LumaTL"
!macroend
