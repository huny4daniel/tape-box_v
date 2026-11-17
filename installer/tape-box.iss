; 테이프 박스 PC 프로그램 설치 파일 (Inno Setup 6)
; - PyInstaller onedir 결과(dist\tape-box)를 담는다. CI가 /DAppVersion=X.Y.Z로 버전을 넘긴다
; - AppId를 바꾸지 않는 한 새 버전 설치 파일은 기존 설치 위치에 덮어쓴다 (제거 항목도 하나만 유지)
; - 관리자 권한 없이 사용자 폴더(%LOCALAPPDATA%\Programs)에 설치한다
; - 설정·쿠키(%APPDATA%\tape-player)는 제거할 때도 남긴다

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId={{C70B9E55-2000-4723-B44C-938988DE2410}
AppName=테이프 박스
AppVersion={#AppVersion}
AppVerName=테이프 박스 v{#AppVersion}
AppPublisher=huny4daniel
VersionInfoVersion={#AppVersion}
DefaultDirName={autopf}\tape-box
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
SetupIconFile=..\pc\assets\tape-box.ico
UninstallDisplayIcon={app}\tape-box.exe
UninstallDisplayName=테이프 박스
OutputDir=Output
OutputBaseFilename=tape-box_setup_v{#AppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "korean"; MessagesFile: "compiler:Languages\Korean.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

; 버전마다 PyInstaller 묶음 구성이 바뀔 수 있어 옛 파일이 남지 않게 먼저 지운다
[InstallDelete]
Type: filesandordirs; Name: "{app}\_internal"

[Files]
Source: "..\dist\tape-box\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\테이프 박스"; Filename: "{app}\tape-box.exe"
Name: "{autodesktop}\테이프 박스"; Filename: "{app}\tape-box.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\tape-box.exe"; Description: "{cm:LaunchProgram,테이프 박스}"; Flags: nowait postinstall skipifsilent
