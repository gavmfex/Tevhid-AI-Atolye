; Kurulum Ustası (2026-10-23): the setup's own words on the welcome and finish pages, in place of the
; Turkish "Kurulum sihirbazı" texts of NSIS. Tauri includes this file before the pages are declared.
; Saved as UTF-8 with a BOM so NSIS reads the Turkish letters.
!define MUI_WELCOMEPAGE_TITLE "$(^NameDA) Kurulum Ustasına hoş geldiniz"
!define MUI_WELCOMEPAGE_TEXT "Kurulum Ustası, $(^NameDA) kurulumunda size adım adım yol gösterecek.$\r$\n$\r$\nBaşlamadan önce açık olan diğer programları kapatmanızı öneririz.$\r$\n$\r$\n$_CLICK"
!define MUI_FINISHPAGE_TITLE "$(^NameDA) kuruldu"
!define MUI_FINISHPAGE_TEXT "Kurulum Ustası işini bitirdi: $(^NameDA) bilgisayarınıza kuruldu.$\r$\n$\r$\n$(^NameDA) ilk açılışta Bağlantılar ve kurulum ekranıyla açılır.$\r$\n$\r$\nKapatmak için Bitir'e basın."

; The Workshop window's Start Menu shortcut is made by the app (window_identity.rs), not by the setup.
!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$SMPROGRAMS\${PRODUCTNAME} — Atölye.lnk"
!macroend

; The program was mrmak-workspace.exe until 2026-10-23; an update leaves no copy of it behind.

; Migrate only shortcuts that point to this installation. Preserve their arguments and AppUserModel ID.
!macro RenameStudioShortcut ROOT SUFFIX
  !insertmacro IsShortcutTarget "${ROOT}\${INSTALL_IDENTITY}${SUFFIX}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $0
  ${If} $0 = 1
    ClearErrors
    Rename "${ROOT}\${INSTALL_IDENTITY}${SUFFIX}.lnk" "${ROOT}\${PRODUCTNAME}${SUFFIX}.lnk"
    ${If} ${Errors}
      !insertmacro IsShortcutTarget "${ROOT}\${PRODUCTNAME}${SUFFIX}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      Pop $0
      ${If} $0 = 1
        Delete "${ROOT}\${INSTALL_IDENTITY}${SUFFIX}.lnk"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  Delete "$INSTDIR\mrmak-workspace.exe"
  !insertmacro RenameStudioShortcut "$SMPROGRAMS" ""
  !insertmacro RenameStudioShortcut "$SMPROGRAMS" " — Atölye"
  !insertmacro RenameStudioShortcut "$DESKTOP" ""
!macroend
