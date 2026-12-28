# Puts the program that a shortcut starts into $R7, or nothing when it cannot be read.
!macro readShortcut LINK
  Push $0
  Push $1
  Push $2
  StrCpy $R7 ""
  # CLSID_ShellLink as IShellLinkW, then its IPersistFile
  System::Call 'ole32::CoCreateInstance(g "{00021401-0000-0000-c000-000000000046}", p 0, i 1, g "{000214f9-0000-0000-c000-000000000046}", *p .r0)i.r2'
  ${If} $2 == 0
    System::Call '$0->0(g "{0000010b-0000-0000-c000-000000000046}", *p .r1)i.r2'
    ${If} $2 == 0
      System::Call '$1->5(w "${LINK}", i 0)i.r2' # Load
      ${If} $2 == 0
        System::Call '$0->3(w .R7, i ${NSIS_MAX_STRLEN}, p 0, i 4)i.r2' # GetPath, SLGP_RAWPATH
      ${EndIf}
      System::Call '$1->2()'
    ${EndIf}
    System::Call '$0->2()'
  ${EndIf}
  Pop $2
  Pop $1
  Pop $0
!macroend

# Another program can be called Concordia too. Sets $R7 to 1 when a shortcut exists and starts
# something else than this app, else to 0.
!macro isForeignShortcut LINK
  ${If} ${FileExists} "${LINK}"
    !insertmacro readShortcut "${LINK}"
    ${GetFileName} "$R7" $R7
    ${If} $R7 == "${APP_EXECUTABLE_FILENAME}"
      StrCpy $R7 0
    ${Else}
      StrCpy $R7 1
    ${EndIf}
  ${Else}
    StrCpy $R7 0
  ${EndIf}
!macroend

!ifndef BUILD_UNINSTALLER
  Var shortcutName
  Var concordiaAppWasRunning
  Var canCancel
  Var closeRunningApp
  Var progressBar
  Var setupPid
  Var newDir ; the new version while it is unpacked
  Var asideDir ; the old version while the new one takes its place
  Var isCleaner
  Var finishOnly ; the cleaner writes only the shortcuts and the entry in the list of apps
  Var unpackedKB
  Var previousDir
  # The template leaves these two out when customCheckAppRunning exists.
  !include "getProcessInfo.nsh"
  Var pid
!endif

!ifndef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_ABORT cancelInstall
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW prepareWindow

  # Every size below is in pixels at 96 dpi.
  !macro moveControl HANDLE X Y WIDTH HEIGHT
    IntOp $4 ${X} * $R9
    IntOp $4 $4 / 96
    IntOp $5 ${Y} * $R9
    IntOp $5 $5 / 96
    IntOp $6 ${WIDTH} * $R9
    IntOp $6 $6 / 96
    IntOp $7 ${HEIGHT} * $R9
    IntOp $7 $7 / 96
    # 0x14 = SWP_NOZORDER | SWP_NOACTIVATE
    System::Call 'user32::SetWindowPos(p ${HANDLE}, p 0, i r4, i r5, i r6, i r7, i 0x14)'
  !macroend

  # SpiderBanner puts the icon beside one line of small text. This lines up the icon with the name
  # and the status, and makes room for the Cancel button of the NSIS window behind the banner.
  !macro arrangeWindow
    System::Call 'user32::GetDC(p $HWNDPARENT)p.r0'
    System::Call 'gdi32::GetDeviceCaps(p r0, i 88)i.R9' # LOGPIXELSX
    System::Call 'user32::ReleaseDC(p $HWNDPARENT, p r0)'
    # The sizes are for the inside of the window; its frame and title bar come on top.
    System::Call '*(i, i, i, i)p.r0'
    System::Call 'user32::GetWindowRect(p $HWNDPARENT, p r0)'
    System::Call '*$0(i.r4, i.r5, i.r6, i.r7)'
    System::Call 'user32::GetClientRect(p $HWNDPARENT, p r0)'
    System::Call '*$0(i, i, i.r2, i.r3)'
    System::Free $0
    IntOp $6 $6 - $4
    IntOp $6 $6 - $2
    IntOp $7 $7 - $5
    IntOp $7 $7 - $3
    IntOp $2 440 * $R9
    IntOp $2 $2 / 96
    IntOp $2 $2 + $6
    IntOp $3 160 * $R9
    IntOp $3 $3 / 96
    IntOp $3 $3 + $7
    System::Call 'user32::GetSystemMetrics(i 0)i.r0'
    IntOp $0 $0 - $2
    IntOp $0 $0 / 2
    System::Call 'user32::GetSystemMetrics(i 1)i.r1'
    IntOp $1 $1 - $3
    IntOp $1 $1 / 2
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r0, i r1, i r2, i r3, i 0x14)'

    # The page comes first, then the banner over it.
    FindWindow $R0 "#32770" "" $HWNDPARENT
    FindWindow $R0 "#32770" "" $HWNDPARENT $R0
    !insertmacro moveControl $R0 0 0 440 108

    GetDlgItem $R1 $R0 1000
    CreateFont $0 "Segoe UI" 9
    SendMessage $R1 ${WM_SETFONT} $0 1
    !insertmacro moveControl $R1 80 45 336 20

    # An empty line of the banner that would paint over the icon.
    GetDlgItem $0 $R0 1002
    ShowWindow $0 ${SW_HIDE}

    GetDlgItem $R2 $R0 1025
    # The window's own icon, sharp at this size: 103 is the icon id NSIS uses, 0x172 is STM_SETIMAGE.
    IntOp $4 40 * $R9
    IntOp $4 $4 / 96
    System::Call 'kernel32::GetModuleHandle(p 0)p.r0'
    System::Call 'user32::LoadImage(p r0, p 103, i 1, i r4, i r4, i 0)p.r0'
    SendMessage $R2 0x172 1 $0
    !insertmacro moveControl $R2 24 24 40 40

    # The banner's other empty line shows the name. A window made here would belong to the thread
    # that copies the files, and then neither it nor Cancel would answer while that is busy.
    GetDlgItem $R3 $R0 1003
    SendMessage $R3 ${WM_SETTEXT} 0 "STR:${PRODUCT_NAME}"
    CreateFont $0 "Segoe UI" 11 600
    SendMessage $R3 ${WM_SETFONT} $0 1
    !insertmacro moveControl $R3 80 22 336 23

    # The banner's bar follows the steps of the script, and unpacking is only one of them. Its log
    # lines would go over the name, if it still found that by its id. -12 = GWL_ID
    GetDlgItem $R4 $R0 1001
    ShowWindow $R4 ${SW_HIDE}
    System::Call 'user32::SetWindowLong(p R3, i -12, i 2003)'
    System::Call 'user32::SetParent(p $progressBar, p R0)'
    !insertmacro moveControl $progressBar 24 82 392 6
    ShowWindow $progressBar ${SW_SHOW}

    GetDlgItem $R5 $HWNDPARENT 2
    CreateFont $0 "Segoe UI" 9
    SendMessage $R5 ${WM_SETFONT} $0 1
    !insertmacro moveControl $R5 320 112 96 28
    ShowWindow $R5 ${SW_SHOW}
    System::Call 'user32::InvalidateRect(p $HWNDPARENT, p 0, i 1)'
  !macroend

  # The template knows only "Installing, please wait...". It stays the status in the languages that
  # Concordia itself does not speak. $R0 is a number of megabytes.
  !macro setupMessages LANG UNPACKING REPLACING FINISHING IN_USE NO_SPACE FAILED
    LangString setupUnpacking ${LANG_${LANG}} "${UNPACKING}"
    LangString setupReplacing ${LANG_${LANG}} "${REPLACING}"
    LangString setupFinishing ${LANG_${LANG}} "${FINISHING}"
    LangString setupInUse ${LANG_${LANG}} "${IN_USE}"
    LangString setupNoSpace ${LANG_${LANG}} "${NO_SPACE}"
    LangString setupFailed ${LANG_${LANG}} "${FAILED}"
  !macroend

  !macro setupMessagesInEnglish LANG
    !insertmacro setupMessages ${LANG} "$(installing)" "$(installing)" "$(installing)" "${IN_USE_EN}" "${NO_SPACE_EN}" "${FAILED_EN}"
  !macroend

  !macro addSetupMessages
    !define IN_USE_EN "Windows cannot replace the folder of ${PRODUCT_NAME}, because a program is using it. Close that program and choose Retry.$\r$\n$\r$\nCancel keeps the version you have."
    !define NO_SPACE_EN "There is not enough free disk space. Free up $R0 MB more, then start the setup again.$\r$\n$\r$\nNothing was changed."
    !define FAILED_EN "The new version could not be installed. The disk may be full, or another program blocked the files.$\r$\n$\r$\nNothing was changed. Start the setup again to retry."

    !insertmacro setupMessages ENGLISH "Unpacking the new version..." "Replacing the old version..." "Finishing..." "${IN_USE_EN}" "${NO_SPACE_EN}" "${FAILED_EN}"
    !insertmacro setupMessages GERMAN "Neue Version wird entpackt..." "Alte Version wird ersetzt..." "Wird abgeschlossen..." "Windows kann den Ordner von ${PRODUCT_NAME} nicht ersetzen, weil ein Programm ihn benutzt. Schließe das Programm und wähle Wiederholen.$\r$\n$\r$\nAbbrechen behält die bisherige Version." "Es ist nicht genug Speicherplatz frei. Gib noch $R0 MB frei und starte das Setup dann erneut.$\r$\n$\r$\nEs wurde nichts geändert." "Die neue Version konnte nicht installiert werden. Vielleicht ist der Datenträger voll, oder ein anderes Programm hat die Dateien blockiert.$\r$\n$\r$\nEs wurde nichts geändert. Starte das Setup erneut, um es noch einmal zu versuchen."
    !insertmacro setupMessages SPANISHINTERNATIONAL "Descomprimiendo la nueva versión..." "Reemplazando la versión anterior..." "Finalizando..." "Windows no puede reemplazar la carpeta de ${PRODUCT_NAME} porque un programa la está usando. Cierra ese programa y elige Reintentar.$\r$\n$\r$\nCancelar conserva la versión que tienes." "No hay suficiente espacio libre en el disco. Libera $R0 MB más y vuelve a iniciar el instalador.$\r$\n$\r$\nNo se ha cambiado nada." "No se pudo instalar la nueva versión. Puede que el disco esté lleno o que otro programa haya bloqueado los archivos.$\r$\n$\r$\nNo se ha cambiado nada. Vuelve a iniciar el instalador para reintentarlo."
    !insertmacro setupMessages FRENCH "Décompression de la nouvelle version..." "Remplacement de l’ancienne version..." "Finalisation..." "Windows ne peut pas remplacer le dossier de ${PRODUCT_NAME}, car un programme l’utilise. Fermez ce programme et choisissez Réessayer.$\r$\n$\r$\nAnnuler conserve la version actuelle." "L’espace disque est insuffisant. Libérez encore $R0 Mo, puis relancez l’installation.$\r$\n$\r$\nRien n’a été modifié." "La nouvelle version n’a pas pu être installée. Le disque est peut-être plein, ou un autre programme a bloqué les fichiers.$\r$\n$\r$\nRien n’a été modifié. Relancez l’installation pour réessayer."
    !insertmacro setupMessages JAPANESE "新しいバージョンを展開しています..." "古いバージョンを置き換えています..." "仕上げています..." "別のプログラムが使用しているため、${PRODUCT_NAME} のフォルダーを置き換えられません。そのプログラムを閉じて [再試行] を選んでください。$\r$\n$\r$\n[キャンセル] を選ぶと、今のバージョンがそのまま残ります。" "ディスクの空き容量が足りません。あと $R0 MB 空けてから、もう一度セットアップを開始してください。$\r$\n$\r$\n何も変更されていません。" "新しいバージョンをインストールできませんでした。ディスクがいっぱいか、別のプログラムがファイルをブロックした可能性があります。$\r$\n$\r$\n何も変更されていません。もう一度セットアップを開始してください。"
    !insertmacro setupMessages KOREAN "새 버전의 압축을 푸는 중..." "이전 버전을 바꾸는 중..." "마무리하는 중..." "다른 프로그램이 사용 중이어서 ${PRODUCT_NAME} 폴더를 바꿀 수 없습니다. 해당 프로그램을 닫고 다시 시도를 선택하세요.$\r$\n$\r$\n취소하면 지금 버전이 그대로 유지됩니다." "디스크 여유 공간이 부족합니다. $R0 MB를 더 확보한 다음 설치를 다시 시작하세요.$\r$\n$\r$\n변경된 내용은 없습니다." "새 버전을 설치하지 못했습니다. 디스크가 가득 찼거나 다른 프로그램이 파일을 차단했을 수 있습니다.$\r$\n$\r$\n변경된 내용은 없습니다. 설치를 다시 시작해 보세요."
    !insertmacro setupMessages POLISH "Rozpakowywanie nowej wersji..." "Zastępowanie starej wersji..." "Kończenie..." "System Windows nie może zastąpić folderu ${PRODUCT_NAME}, ponieważ używa go inny program. Zamknij ten program i wybierz Ponów próbę.$\r$\n$\r$\nAnuluj zachowuje obecną wersję." "Za mało wolnego miejsca na dysku. Zwolnij jeszcze $R0 MB i uruchom instalator ponownie.$\r$\n$\r$\nNic nie zostało zmienione." "Nie udało się zainstalować nowej wersji. Dysk może być pełny albo inny program zablokował pliki.$\r$\n$\r$\nNic nie zostało zmienione. Uruchom instalator ponownie, aby spróbować jeszcze raz."
    !insertmacro setupMessages PORTUGUESEBR "Descompactando a nova versão..." "Substituindo a versão antiga..." "Finalizando..." "O Windows não consegue substituir a pasta do ${PRODUCT_NAME} porque um programa está usando essa pasta. Feche o programa e escolha Repetir.$\r$\n$\r$\nCancelar mantém a versão que você tem." "Não há espaço livre suficiente no disco. Libere mais $R0 MB e inicie o instalador novamente.$\r$\n$\r$\nNada foi alterado." "Não foi possível instalar a nova versão. O disco pode estar cheio ou outro programa bloqueou os arquivos.$\r$\n$\r$\nNada foi alterado. Inicie o instalador novamente para tentar de novo."
    !insertmacro setupMessages RUSSIAN "Распаковка новой версии..." "Замена старой версии..." "Завершение..." "Windows не может заменить папку ${PRODUCT_NAME}, потому что её использует другая программа. Закройте эту программу и нажмите «Повтор».$\r$\n$\r$\n«Отмена» оставит текущую версию." "Недостаточно места на диске. Освободите ещё $R0 МБ и запустите установку снова.$\r$\n$\r$\nНичего не изменено." "Не удалось установить новую версию. Возможно, диск заполнен или другая программа заблокировала файлы.$\r$\n$\r$\nНичего не изменено. Запустите установку снова, чтобы повторить попытку."
    !insertmacro setupMessages SWEDISH "Packar upp den nya versionen..." "Ersätter den gamla versionen..." "Slutför..." "Windows kan inte ersätta mappen för ${PRODUCT_NAME} eftersom ett program använder den. Stäng programmet och välj Försök igen.$\r$\n$\r$\nAvbryt behåller versionen du har." "Det finns inte tillräckligt med ledigt diskutrymme. Frigör $R0 MB till och starta installationen igen.$\r$\n$\r$\nInget har ändrats." "Den nya versionen kunde inte installeras. Disken kan vara full eller så har ett annat program blockerat filerna.$\r$\n$\r$\nInget har ändrats. Starta installationen igen för att försöka på nytt."
    !insertmacro setupMessages SIMPCHINESE "正在解压新版本..." "正在替换旧版本..." "即将完成..." "有程序正在使用 ${PRODUCT_NAME} 的文件夹，Windows 无法替换它。请关闭该程序，然后选择“重试”。$\r$\n$\r$\n选择“取消”会保留现有版本。" "磁盘可用空间不足。请再释放 $R0 MB，然后重新启动安装程序。$\r$\n$\r$\n未做任何更改。" "无法安装新版本。磁盘可能已满，或者其他程序阻止了文件。$\r$\n$\r$\n未做任何更改。请重新启动安装程序再试一次。"
    !insertmacro setupMessagesInEnglish TRADCHINESE
    !insertmacro setupMessagesInEnglish ITALIAN
    !insertmacro setupMessagesInEnglish DUTCH
    !insertmacro setupMessagesInEnglish DANISH
    !insertmacro setupMessagesInEnglish NORWEGIAN
    !insertmacro setupMessagesInEnglish FINNISH
    !insertmacro setupMessagesInEnglish PORTUGUESE
    !insertmacro setupMessagesInEnglish UKRAINIAN
    !insertmacro setupMessagesInEnglish CZECH
    !insertmacro setupMessagesInEnglish SLOVAK
    !insertmacro setupMessagesInEnglish HUNGARIAN
    !insertmacro setupMessagesInEnglish ARABIC
    !insertmacro setupMessagesInEnglish TURKISH
    !insertmacro setupMessagesInEnglish THAI
    !insertmacro setupMessagesInEnglish VIETNAMESE
  !macroend

  # Folders beside $INSTDIR, each with the process id of the setup that made it. They decide what
  # happens after a cancel, a crash or a power cut:
  #   .setup-new-    may be incomplete: delete it
  #   .setup-old-    the old version, complete: rename it back when $INSTDIR is missing
  #   .setup-keep-   the same, but with files that are not from Concordia: they move into $INSTDIR
  #   .setup-trash-  delete it
  # $INSTDIR itself is only ever renamed as a whole, so whenever it exists it is complete.
  # This file is in it until the shortcuts and the entry in the list of apps are written too.
  !define UNFINISHED_MARK ".setup-unfinished"
  !define RUN_ONCE_KEY "Software\Microsoft\Windows\CurrentVersion\RunOnce"

  !macro setStatus TEXT
    ${IfNot} ${Silent}
      Push $0
      FindWindow $0 "#32770" "" $HWNDPARENT
      FindWindow $0 "#32770" "" $HWNDPARENT $0
      GetDlgItem $0 $0 1000
      SendMessage $0 ${WM_SETTEXT} 0 "STR:${TEXT}"
      Pop $0
    ${EndIf}
  !macroend

  !macro setProgress PERCENT
    ${IfNot} ${Silent}
      SendMessage $progressBar ${PBM_SETPOS} ${PERCENT} 0
    ${EndIf}
  !macroend

  # EnableWindow answers only after the window's own thread took the message. So once Cancel is off,
  # no earlier click can still be on its way to end this process.
  !macro setCancel ON
    StrCpy $canCancel ${ON}
    ${IfNot} ${Silent}
      Push $0
      GetDlgItem $0 $HWNDPARENT 2
      EnableWindow $0 ${ON}
      System::Call 'user32::GetSystemMenu(p $HWNDPARENT, i 0)p.r0'
      # 0xF060 = SC_CLOSE, the X of the window. The last value is 1 for grey.
      !if ${ON} == 1
        System::Call 'user32::EnableMenuItem(p r0, i 0xF060, i 0)'
      !else
        System::Call 'user32::EnableMenuItem(p r0, i 0xF060, i 1)'
      !endif
      Pop $0
    ${EndIf}
  !macroend

  # A setup that is stopped cannot tidy up after itself. A second, unseen one waits for it to end
  # and does that.
  !macro startCleaner
    InitPluginsDir
    System::Call 'kernel32::GetCurrentProcessId()i.s'
    Pop $setupPid
    System::Call 'kernel32::SetEnvironmentVariable(t "CONCORDIA_SETUP_PID", t "$setupPid")'
    System::Call 'kernel32::SetEnvironmentVariable(t "CONCORDIA_SETUP_TEMP", t "$PLUGINSDIR")'
    System::Call 'kernel32::SetEnvironmentVariable(t "CONCORDIA_SETUP_DIR", t "$INSTDIR")'
    Exec '"$EXEPATH" /NCRC /S --clean-up-after-setup'
    ClearErrors
    # The app starts from here later and must not inherit them.
    System::Call 'kernel32::SetEnvironmentVariable(t "CONCORDIA_SETUP_PID", p 0)'
    System::Call 'kernel32::SetEnvironmentVariable(t "CONCORDIA_SETUP_TEMP", p 0)'
    System::Call 'kernel32::SetEnvironmentVariable(t "CONCORDIA_SETUP_DIR", p 0)'
  !macroend

  !macro customCheckAppRunning
    ${If} $finishOnly != 1
      ${If} ${Silent}
        !insertmacro startCleaner
      ${Else}
        !insertmacro arrangeWindow
      ${EndIf}
      Call recoverInterruptedSetup
      !insertmacro IS_POWERSHELL_AVAILABLE
      # The functions here are read before the template declares the variables that this macro uses.
      # So it stays in the section and they call it by its address.
      GetLabelAddress $closeRunningApp closeRunningApp
      Call $closeRunningApp
      Goto appIsClosed
      closeRunningApp:
        !insertmacro _CHECK_APP_RUNNING
        Return
      appIsClosed:
    ${EndIf}
  !macroend

  # Takes the place of the template's steps that remove the old version and then copy the new one.
  !macro customInstallFiles
    ${If} $finishOnly == 1
      ReadINIStr $keepShortcuts "$INSTDIR\${UNFINISHED_MARK}" setup keepShortcuts
      ReadINIStr $previousDir "$INSTDIR\${UNFINISHED_MARK}" setup previousDir
    ${Else}
      !insertmacro setStatus "$(setupUnpacking)"
      StrCpy $newDir "$INSTDIR.setup-new-$setupPid"
      Var /GLOBAL packageArch
      !insertmacro identify_package
      !ifdef APP_64
        StrCpy $unpackedKB ${APP_64_UNPACKED_SIZE}
      !endif
      !ifdef APP_ARM64
        ${If} $packageArch == "ARM64"
          StrCpy $unpackedKB ${APP_ARM64_UNPACKED_SIZE}
        ${EndIf}
      !endif
      Call checkFreeSpace
      ClearErrors
      CreateDirectory "$newDir"
      ${If} ${Errors}
        !insertmacro stopSetup "$(setupFailed)"
      ${EndIf}

      # The setup file holds the packed app as it is, so it can be unpacked from there without a
      # copy of 180 MB in the temporary folder. The copy is only the second try.
      SetOutPath "$newDir"
      GetFunctionAddress $R5 onUnpackProgress
      Nsis7z::ExtractWithCallback "$EXEPATH" $R5
      Call compareUnpackedSize
      ${If} $R0 != 1
        !ifdef COMPRESS
          SetCompress off
        !endif
        !insertmacro compute_files_for_current_arch
        !ifdef COMPRESS
          SetCompress "${COMPRESS}"
        !endif
        Nsis7z::ExtractWithCallback "$PLUGINSDIR\app-$packageArch.7z" $R5
        Delete "$PLUGINSDIR\app-$packageArch.7z"
        Call compareUnpackedSize
        ${If} $R0 != 1
          !insertmacro stopSetup "$(setupFailed)"
        ${EndIf}
      ${EndIf}
      !insertmacro custom_files_post_decompression
      ClearErrors
      File "/oname=${UNINSTALL_FILENAME}" "${UNINSTALLER_OUT_FILE}"
      !ifdef UNINSTALLER_ICON
        File /oname=uninstallerIcon.ico "${UNINSTALLER_ICON}"
      !endif
      Call findPreviousDir
      FileOpen $0 "$newDir\${UNFINISHED_MARK}" w
      FileWriteUTF16LE /BOM $0 ""
      FileClose $0
      WriteINIStr "$newDir\${UNFINISHED_MARK}" setup keepShortcuts "$keepShortcuts"
      WriteINIStr "$newDir\${UNFINISHED_MARK}" setup previousDir "$previousDir"
      ${If} ${Errors}
        !insertmacro stopSetup "$(setupFailed)"
      ${EndIf}
      # Windows writes files later than it says. Without this, a power cut soon after the old
      # version is deleted could leave a new one with empty files.
      Push "$newDir"
      Call flushFiles
      !insertmacro setProgress 95

      # A folder that is somebody's current folder cannot be renamed.
      SetOutPath "$PLUGINSDIR"
      Call swapFolders
    ${EndIf}

    # The shortcuts get this as the folder to start in.
    SetOutPath "$INSTDIR"
    Call chooseShortcutName
    !insertmacro moveShortcut $oldDesktopLink $newDesktopLink
    !insertmacro moveShortcut $oldStartMenuLink $newStartMenuLink
    ClearErrors
  !macroend

  # Renames, because UninstShortcut also takes the app off the taskbar. Sets OLD to NEW so that the
  # template, which does not check whose shortcut has the new name, has nothing left to do.
  !macro moveShortcut OLD NEW
    ${If} ${OLD} != ${NEW}
    ${AndIf} ${FileExists} "${OLD}"
      !insertmacro isForeignShortcut "${OLD}"
      ${If} $R7 == 0
        ${If} $keepShortcuts == "false"
          WinShell::UninstShortcut "${OLD}"
          Delete "${OLD}"
        ${ElseIf} ${FileExists} "${NEW}"
          Delete "${OLD}"
        ${Else}
          Rename "${OLD}" "${NEW}"
          WinShell::SetLnkAUMI "${NEW}" "${APP_ID}"
        ${EndIf}
      ${EndIf}
    ${EndIf}
    StrCpy ${OLD} ${NEW}
  !macroend

  # Nothing of the old version is touched when this is used. The cleaner deletes what is there of
  # the new one.
  !macro stopSetup TEXT
    MessageBox MB_OK|MB_ICONEXCLAMATION "${TEXT}" /SD IDOK
    SetErrorLevel 2
    Quit
  !macroend

  !macro customHeader
    ManifestDPIAware true
    !insertmacro addSetupMessages
    # The template's functions that run the old uninstaller are not used any more.
    !pragma warning disable 6010

    # Runs in the thread of the window, before the section starts. A bar made by the section would
    # stand still whenever that is busy.
    Function prepareWindow
      SetDetailsPrint none
      !insertmacro startCleaner
      !insertmacro setCancel 1
      # 0x40000000 = WS_CHILD
      System::Call 'user32::CreateWindowEx(i 0, t "msctls_progress32", p 0, i 0x40000000, i 0, i 0, i 0, i 0, p $HWNDPARENT, p 0, p 0, p 0)p.s'
      Pop $progressBar
      SendMessage $progressBar ${PBM_SETRANGE32} 0 100
    FunctionEnd

    # Cancel, X or Escape. Ends the process at once, or it would go on behind the closed window and
    # start the app; the cleaner does the rest.
    Function cancelInstall
      ${If} $canCancel == 1
        System::Call 'kernel32::TerminateProcess(p -1, i 1)'
      ${EndIf}
      Abort
    FunctionEnd

    # The shortcut of another program called Concordia stays as it is, and ours gets a longer name
    # until that one is gone.
    Function chooseShortcutName
      StrCpy $shortcutName "${SHORTCUT_NAME}"
      !insertmacro isForeignShortcut "$newDesktopLink"
      StrCpy $R6 $R7
      !insertmacro isForeignShortcut "$newStartMenuLink"
      ${If} $R6 == 1
      ${OrIf} $R7 == 1
        StrCpy $shortcutName "${SHORTCUT_NAME} for coding agents"
        ${GetParent} "$newDesktopLink" $R6
        StrCpy $newDesktopLink "$R6\$shortcutName.lnk"
        ${GetParent} "$newStartMenuLink" $R6
        StrCpy $newStartMenuLink "$R6\$shortcutName.lnk"
      ${EndIf}
      ClearErrors
    FunctionEnd

    Function onUnpackProgress
      Exch $R8 ; bytes done
      Exch
      Exch $R9 ; bytes in all
      IntOp $R9 $R9 / 90
      ${If} $R9 > 0
        IntOp $R8 $R8 / $R9
        !insertmacro setProgress $R8
      ${EndIf}
      Pop $R9
      Pop $R8
    FunctionEnd

    Function checkFreeSpace
      ${GetParent} "$INSTDIR" $1
      System::Call 'kernel32::GetDiskFreeSpaceEx(t "$1", *l .r2, p 0, p 0)i.r3'
      ${If} $3 == 0
        # The folder above does not exist yet.
        StrCpy $1 $INSTDIR 3
        System::Call 'kernel32::GetDiskFreeSpaceEx(t "$1", *l .r2, p 0, p 0)i.r3'
      ${EndIf}
      ${If} $3 != 0
        # 100 MB more than the files leaves Windows some air.
        IntOp $4 $unpackedKB / 1024
        IntOp $4 $4 + 100
        System::Int64Op $2 / 1048576
        Pop $2
        ${If} $2 < $4
          IntOp $4 $4 - $2
          StrCpy $R0 $4
          !insertmacro stopSetup "$(setupNoSpace)"
        ${EndIf}
      ${EndIf}
    FunctionEnd

    # The unpacker says nothing when a file could not be written, for example on a full disk.
    Function compareUnpackedSize
      ${GetSize} "$newDir" "/S=0K" $0 $1 $2
      # The size was rounded up.
      IntOp $3 $unpackedKB - 1
      StrCpy $R0 0
      ${If} $0 >= $3
        StrCpy $R0 1
      ${EndIf}
    FunctionEnd

    Function flushFiles
      Exch $0
      Push $1
      Push $2
      Push $3
      FindFirst $1 $2 "$0\*.*"
      ${DoWhile} $2 != ""
        ${If} $2 != "."
        ${AndIf} $2 != ".."
          ${If} ${FileExists} "$0\$2\*.*"
            Push "$0\$2"
            Call flushFiles
          ${Else}
            # GENERIC_WRITE, share all, OPEN_EXISTING
            System::Call 'kernel32::CreateFile(t "$0\$2", i 0x40000000, i 7, p 0, i 3, i 0, p 0)p.r3'
            ${If} $3 != -1
              System::Call 'kernel32::FlushFileBuffers(p r3)'
              System::Call 'kernel32::CloseHandle(p r3)'
            ${EndIf}
          ${EndIf}
        ${EndIf}
        FindNext $1 $2
      ${Loop}
      FindClose $1
      Pop $3
      Pop $2
      Pop $1
      Pop $0
    FunctionEnd

    # Set only when an older version is in another folder than the new one.
    Function findPreviousDir
      StrCpy $previousDir ""
      ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${If} $0 != ""
      ${AndIf} $0 != $INSTDIR
      ${AndIf} ${FileExists} "$0\resources\app.asar"
        StrCpy $previousDir $0
      ${EndIf}
      ClearErrors
    FunctionEnd

    # The one moment without Cancel: two renames, or the way back.
    Function swapFolders
      # It may have been started again while the files were unpacked.
      Call $closeRunningApp
      !insertmacro setCancel 0
      StrCpy $asideDir ""
      ${If} ${FileExists} "$INSTDIR\*.*"
        !insertmacro setStatus "$(setupReplacing)"
        ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
        ${If} $0 == $INSTDIR
          StrCpy $asideDir "$INSTDIR.setup-old-$setupPid"
          StrCpy $4 "rd /s /q"
        ${Else}
          StrCpy $asideDir "$INSTDIR.setup-keep-$setupPid"
          StrCpy $4 "rem"
        ${EndIf}

        # For a power cut: the next sign-in puts the old version back when the new one is not in
        # place yet, and otherwise deletes it.
        ${GetParent} "$INSTDIR" $1
        ${GetFileName} "$INSTDIR" $2
        ${GetFileName} "$asideDir" $3
        WriteRegStr HKCU "${RUN_ONCE_KEY}" "${APP_GUID}" 'cmd.exe /d /c cd /d "$1" && if exist "$2" ($4 "$3") else ren "$3" "$2"'
        System::Call 'advapi32::RegFlushKey(p 0x80000001)'

        ${Do}
          Push "$INSTDIR"
          Push "$asideDir"
          Call renameFolder
          Pop $0
          ${If} $0 == 1
            ${Break}
          ${EndIf}
          !insertmacro setCancel 1
          MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(setupInUse)" /SD IDCANCEL IDRETRY again
          Call forgetRunOnce
          SetErrorLevel 2
          Quit
          again:
          Call $closeRunningApp
          !insertmacro setCancel 0
        ${Loop}
      ${EndIf}

      Push "$newDir"
      Push "$INSTDIR"
      Call renameFolder
      Pop $0
      ${If} $0 != 1
        ${If} $asideDir != ""
          Push "$asideDir"
          Push "$INSTDIR"
          Call renameFolder
          Pop $0
          ${If} $0 == 1
            Call forgetRunOnce
          ${EndIf}
        ${EndIf}
        !insertmacro stopSetup "$(setupFailed)"
      ${EndIf}
      !insertmacro setProgress 97
      !insertmacro setStatus "$(setupFinishing)"
    FunctionEnd

    # Virus scanners can hold a new file for a moment.
    Function renameFolder
      Exch $1
      Exch
      Exch $0
      Push $2
      Push $3
      StrCpy $3 0
      ${For} $2 1 20
        ClearErrors
        Rename "$0" "$1"
        ${IfNot} ${Errors}
          StrCpy $3 1
          ${Break}
        ${EndIf}
        Sleep 250
      ${Next}
      ClearErrors
      StrCpy $0 $3
      Pop $3
      Pop $2
      Exch
      Pop $1
      Exch $0
    FunctionEnd

    Function forgetRunOnce
      DeleteRegValue HKCU "${RUN_ONCE_KEY}" "${APP_GUID}"
      ClearErrors
    FunctionEnd

    # Moves what only the folder on the stack has into the same place in $INSTDIR.
    Function keepOtherFiles
      Exch $0 ; path below the two folders, with a leading backslash or empty
      Push $1
      Push $2
      FindFirst $1 $2 "$asideDir$0\*.*"
      ${DoWhile} $2 != ""
        ${If} $2 != "."
        ${AndIf} $2 != ".."
          ${IfNot} ${FileExists} "$INSTDIR$0\$2"
            Rename "$asideDir$0\$2" "$INSTDIR$0\$2"
          ${ElseIf} ${FileExists} "$asideDir$0\$2\*.*"
            Push "$0\$2"
            Call keepOtherFiles
          ${EndIf}
        ${EndIf}
        FindNext $1 $2
      ${Loop}
      FindClose $1
      Pop $2
      Pop $1
      Pop $0
    FunctionEnd

    # The last step of an installation, also of one that the cleaner finishes.
    Function removeOldVersion
      ${If} $previousDir != ""
        ${If} $finishOnly != 1
          Push $INSTDIR
          StrCpy $INSTDIR $previousDir
          Call $closeRunningApp
          Pop $INSTDIR
        ${EndIf}
        RMDir /r "$previousDir"
      ${EndIf}
      Call recoverInterruptedSetup
      # A copy of the installer that older versions kept for updates.
      Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
      ${GetParent} "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}" $0
      RMDir "$0"
      Delete "$INSTDIR\${UNFINISHED_MARK}"
      ClearErrors
    FunctionEnd

    # Acts on the folders beside $INSTDIR, see above. The cleaner looks only at those of the setup
    # it waited for, because the person may already have started the next one.
    Function recoverInterruptedSetup
      ${GetParent} "$INSTDIR" $2
      ${GetFileName} "$INSTDIR" $3
      StrLen $4 "$3.setup-"
      ${If} $isCleaner == 1
        FindFirst $R1 $R2 "$INSTDIR.setup-*-$setupPid"
      ${Else}
        FindFirst $R1 $R2 "$INSTDIR.setup-*"
      ${EndIf}
      ${DoWhile} $R2 != ""
        StrCpy $asideDir "$2\$R2"
        StrCpy $5 $R2 4 $4
        ${If} $5 != "old-"
        ${AndIf} $5 != "keep"
          RMDir /r "$asideDir"
        ${ElseIf} ${FileExists} "$INSTDIR\*.*"
          ${If} $5 == "keep"
            Push ""
            Call keepOtherFiles
          ${EndIf}
          # Another name first: a folder with files missing must never look like an old version
          # that can be put back.
          Push "$asideDir"
          Push "$INSTDIR.setup-trash-$setupPid"
          Call renameFolder
          Pop $0
          ${If} $0 == 1
            RMDir /r "$INSTDIR.setup-trash-$setupPid"
          ${EndIf}
        ${Else}
          Push "$asideDir"
          Push "$INSTDIR"
          Call renameFolder
          Pop $0
        ${EndIf}
        FindNext $R1 $R2
      ${Loop}
      FindClose $R1
      ${If} ${FileExists} "$INSTDIR\*.*"
        Call forgetRunOnce
      ${EndIf}
      ClearErrors
    FunctionEnd

    Function cleanUpAfterSetup
      ReadEnvStr $setupPid CONCORDIA_SETUP_PID
      ReadEnvStr $R3 CONCORDIA_SETUP_TEMP
      ReadEnvStr $INSTDIR CONCORDIA_SETUP_DIR
      ${If} $setupPid == ""
      ${OrIf} $R3 == ""
      ${OrIf} $INSTDIR == ""
        Return
      ${EndIf}
      StrCpy $isCleaner 1
      # SYNCHRONIZE. It fails when that setup has already ended.
      System::Call 'kernel32::OpenProcess(i 0x100000, i 0, i $setupPid)p.r1'
      ${If} $1 != 0
        System::Call 'kernel32::WaitForSingleObject(p r1, i -1)'
        System::Call 'kernel32::CloseHandle(p r1)'
      ${EndIf}

      Call recoverInterruptedSetup
      # Virus scanners can hold a new file for a moment.
      ${For} $R4 1 20
        RMDir /r "$INSTDIR.setup-new-$setupPid"
        RMDir /r "$R3"
        ${IfNot} ${FileExists} "$INSTDIR.setup-new-$setupPid"
        ${AndIfNot} ${FileExists} "$R3"
          ${Break}
        ${EndIf}
        Sleep 250
      ${Next}

      # Stopped after the new version took its place. The section does what was left.
      ${If} ${FileExists} "$INSTDIR\${UNFINISHED_MARK}"
        StrCpy $finishOnly 1
      ${EndIf}
    FunctionEnd
  !macroend

  # Before the check for a second installer, which would stop the cleaner.
  !macro preInit
    Push $0
    Push $1
    ${GetParameters} $0
    ClearErrors
    ${GetOptions} $0 "--clean-up-after-setup" $1
    ${IfNot} ${Errors}
      Call cleanUpAfterSetup
      ${If} $finishOnly != 1
        !insertmacro quitSuccess
      ${EndIf}
    ${EndIf}
    ClearErrors
    Pop $1
    Pop $0
  !macroend

  !macro customInit
    ${If} $finishOnly == 1
      ReadEnvStr $INSTDIR CONCORDIA_SETUP_DIR
    ${EndIf}
    # With /D the template has already made this folder and stands in it. Then it could not be
    # renamed, and a cancelled first installation would leave it behind.
    SetOutPath "$TEMP"
    RMDir "$INSTDIR"
    ClearErrors
    # /D can end in a backslash or name a whole drive.
    ${Do}
      StrCpy $0 $INSTDIR 1 -1
      ${If} $0 != "\"
        ${Break}
      ${EndIf}
      StrCpy $INSTDIR $INSTDIR -1
    ${Loop}
    StrLen $0 $INSTDIR
    ${If} $0 == 2
      StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
    ${EndIf}
  !macroend
!endif

!macro customAppRunningMessages
  !ifndef BUILD_UNINSTALLER
    StrCpy $concordiaAppWasRunning 1
  !endif
!macroend

!macro customInstall
  # The next update and the uninstaller look for the shortcuts under this name.
  WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" ShortcutName "$shortcutName"

  !ifndef DO_NOT_CREATE_START_MENU_SHORTCUT
    ${IfNot} ${FileExists} "$newStartMenuLink"
      !insertmacro createMenuDirectory
      CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      ClearErrors
      WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
    ${EndIf}
  !endif

  # electron-builder writes `protocols` for macOS and Linux only.
  WriteRegStr SHELL_CONTEXT "Software\Classes\concordia" "" "URL:Concordia"
  WriteRegStr SHELL_CONTEXT "Software\Classes\concordia" "URL Protocol" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\concordia\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\concordia\shell\open\command" "" '"$appExe" "%1"'

  Call removeOldVersion
  !insertmacro setProgress 100

  # The template relaunches after a silent install only with --force-run, which WinGet does not pass.
  ${If} ${Silent}
  ${AndIfNot} ${isForceRun}
  ${AndIf} $concordiaAppWasRunning == 1
    HideWindow
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
  ${EndIf}
!macroend

!macro customUnInstall
  # Another program may have replaced a shortcut with its own since. That one stays.
  !insertmacro isForeignShortcut "$oldDesktopLink"
  ${If} $R7 == 1
    StrCpy $oldDesktopLink "$INSTDIR\none.lnk"
  ${EndIf}
  !insertmacro isForeignShortcut "$oldStartMenuLink"
  ${If} $R7 == 1
    StrCpy $oldStartMenuLink "$INSTDIR\none.lnk"
  ${EndIf}

  # Another Concordia install may have taken the links over since.
  ReadRegStr $0 SHELL_CONTEXT "Software\Classes\concordia\shell\open\command" ""
  ${If} $0 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
    DeleteRegKey SHELL_CONTEXT "Software\Classes\concordia"
  ${EndIf}
!macroend
