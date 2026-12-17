!macro customInit
  ${If} ${Silent}
  ${AndIf} ${isUpdated}
    InitPluginsDir
    !tempfile progressExe
    !system '"$%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /codepage:65001 /optimize+ /out:"${progressExe}" "${PROJECT_DIR}\scripts\UpdateProgress.cs"' = 0
    File /oname=$PLUGINSDIR\progress.exe "${progressExe}"
    !delfile "${progressExe}"
    !undef progressExe
    FileOpen $0 "$PLUGINSDIR\updating" w
    FileClose $0
    System::Call 'kernel32::GetCurrentProcessId() i.r0'
    Exec '"$PLUGINSDIR\progress.exe" $0'
    ClearErrors
  ${EndIf}
  ; The assisted directory page has already been compiled. Allow the later
  ; installSection to use its normal KeepShortcuts + existing EXE checks
  ; even for manual installs without the auto-updater's --updated flag.
  !ifdef allowToChangeInstallationDirectory
    !undef allowToChangeInstallationDirectory
  !endif
  Var /GLOBAL previousLauncherDir
  StrCpy $previousLauncherDir ""
  ${If} ${FileExists} "$INSTDIR\Swayin Launcher.exe"
    StrCpy $previousLauncherDir "$INSTDIR"
  ${EndIf}
!macroend

!macro swayinLink link
  ${If} ${FileExists} "${link}"
    CreateShortcut "${link}" "$INSTDIR\Swayin Launcher.exe" "" "$INSTDIR\Swayin Launcher.exe" 0 "" "" "${APP_DESCRIPTION}"
    WinShell::SetLnkAUMI "${link}" "${APP_ID}"
  ${EndIf}
!macroend

!macro customUnInstall
  ReadRegStr $0 SHCTX "Software\Classes\swayin\shell\open\command" ""
  ${If} $0 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
    DeleteRegKey SHCTX "Software\Classes\swayin"
  ${EndIf}
!macroend

!macro customInstall
  WriteRegStr SHCTX "Software\Classes\swayin" "" "URL:Swayin"
  WriteRegStr SHCTX "Software\Classes\swayin" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\swayin\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  ${If} ${Silent}
  ${AndIf} ${isUpdated}
    Delete "$PLUGINSDIR\updating"
    ; Give the indicator time to release its executable before NSIS cleans up.
    StrCpy $0 10
    ${Do}
      ClearErrors
      Delete "$PLUGINSDIR\progress.exe"
      ${IfNot} ${Errors}
        ${ExitDo}
      ${EndIf}
      Sleep 25
      IntOp $0 $0 - 1
    ${LoopUntil} $0 == 0
    ClearErrors
  ${EndIf}
  ; Redirect only links created by NSIS or carried over from pre-launcher
  ; builds. Subsequent in-place upgrades must leave the .lnk files intact.
  ${If} $keepShortcuts == "false"
  ${OrIf} $previousLauncherDir != "$INSTDIR"
    !insertmacro swayinLink "$newStartMenuLink"
    ${IfNot} ${isNoDesktopShortcut}
      !insertmacro swayinLink "$newDesktopLink"
    ${EndIf}
  ${EndIf}
!macroend
