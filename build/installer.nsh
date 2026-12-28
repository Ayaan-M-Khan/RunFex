# What RunFex adds to electron-builder's installer script, which includes this file by itself.
#
# electron-builder calls the WinShell plug-in for the shortcuts. Its author never published a license for it, so these
# macros do the same through NSIS's own System plug-in and headers. scripts/installer-parts.mjs puts them in place of
# WinShell's calls before each build. A failure here never stops an install: the app sets its ID itself when it starts.

!include LogicLib.nsh
!include Win\COM.nsh
!include Win\Propkey.nsh

!define /ifndef STGM_READWRITE 2
!define /ifndef CLSID_ApplicationDestinations {86c14003-4d6b-4ef3-a7b4-0506663b2e68}
!define /ifndef IID_IApplicationDestinations {12337d35-94c6-48a0-bce7-6a9c69d4d600}

# Gives a shortcut the app's ID, so Windows shows notifications and the taskbar button as RunFex's.
!macro shortcutSetAppId link id
  System::Store S
  StrCpy $8 "${link}"
  StrCpy $9 "${id}"
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IPersistFile} r0 ""
  ${If} $0 P<> 0
    ${IPersistFile::Load} $0 '(r8, ${STGM_READWRITE}).r5'
    ${If} $5 = 0
      ${IUnknown::QueryInterface} $0 '("${IID_IPropertyStore}", .r1)'
      ${If} $1 P<> 0
        System::Call '*(&w256 r9)p.r4'
        System::Call '*${SYSSTRUCT_PROPERTYKEY}(${PKEY_AppUserModel_ID})p.r2'
        System::Call '*(&i2 ${VT_LPWSTR}, &i6 0, p r4, p 0)p.r3'
        ${IPropertyStore::SetValue} $1 '(r2, r3).r5'
        ${If} $5 = 0
          ${IPropertyStore::Commit} $1 '().r5'
        ${EndIf}
        ${If} $5 = 0
          ${IPersistFile::Save} $0 '(r8, 1)'
        ${EndIf}
        System::Free $2
        System::Free $3
        System::Free $4
        ${IUnknown::Release} $1 ""
      ${EndIf}
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
  System::Store L
  ClearErrors
!macroend

# Takes a shortcut that is about to go off the Start menu and the taskbar.
!macro shortcutUnpin link
  System::Store S
  StrCpy $8 "${link}"
  System::Call 'SHELL32::SHCreateItemFromParsingName(w r8, p 0, g "${IID_IShellItem}", *p 0 r1)i.r5'
  ${If} $5 = 0
  ${AndIf} $1 P<> 0
    !insertmacro ComHlpr_CreateInProcInstance ${CLSID_StartMenuPin} ${IID_IStartMenuPinnedList} r0 ""
    ${If} $0 P<> 0
      ${IStartMenuPinnedList::RemoveFromList} $0 '(r1)'
      ${IUnknown::Release} $0 ""
    ${EndIf}
    ${IUnknown::Release} $1 ""
  ${EndIf}
  System::Store L
  ClearErrors
!macroend

# Clears the app's recent items from the jump list Windows keeps for its ID.
!macro appIdForget id
  System::Store S
  StrCpy $9 "${id}"
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ApplicationDestinations} ${IID_IApplicationDestinations} r0 ""
  ${If} $0 P<> 0
    System::Call '$0->3(w r9)i.r5' # SetAppID
    ${If} $5 = 0
      System::Call '$0->5()i' # RemoveAllDestinations
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
  System::Store L
  ClearErrors
!macroend
