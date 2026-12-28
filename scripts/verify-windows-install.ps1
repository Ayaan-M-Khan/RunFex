param([Parameter(Mandatory)][ValidateSet('fresh','upgrade','upgrade-default','upgrade-interrupted','runfex-upgrade','reinstall','public-update')][string]$Scenario)
$ErrorActionPreference = 'Stop'
# This script intentionally exercises the production installer identity. Never run it on a host install.
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
  throw 'Use only a disposable GitHub-hosted Windows runner.'
}
# For the published-update check at the end only: the installed app must not inherit it.
$releaseToken = $env:RELEASE_API_TOKEN
Remove-Item -LiteralPath 'Env:RELEASE_API_TOKEN' -ErrorAction SilentlyContinue
# From 1.33.5 the profile lives under the RunFex name; earlier versions keep it under Meridian, which the new version
# renames, whole, at its first start.
$profilePath = Join-Path $env:APPDATA 'RunFex'
$legacyProfile = Join-Path $env:APPDATA 'Meridian'
$movedProfileSince = [version]'1.33.5'
$transitional = $false
$key = 'HKCU:\Software\142f0647-14b0-5c03-a7de-b9cdb5cd6a52'
$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\142f0647-14b0-5c03-a7de-b9cdb5cd6a52'
if ((Test-Path -LiteralPath $profilePath) -or (Test-Path -LiteralPath $key) -or (Test-Path -LiteralPath $legacyProfile)) {
  throw 'Expected a clean runner with no app install or profile.'
}
$root = Join-Path $env:RUNNER_TEMP "runfex-$Scenario"
$install = Join-Path $root 'AI Command Center'
$exe = Join-Path $install 'Meridian.exe'
New-Item -ItemType Directory -Path $root | Out-Null
$version = (Get-Content 'package.json' -Raw | ConvertFrom-Json).version
if ($Scenario -ne 'public-update') {
  $candidate = (Resolve-Path "dist/RunFex-Setup-$version.exe").Path
}
function Install-Checked([string]$File, [string]$Arguments, [switch]$LearnDefault) {
  $p = Start-Process -FilePath $File -ArgumentList $Arguments -WindowStyle Hidden -PassThru
  if (!$p.WaitForExit(120000)) { throw "Installer did not exit: $File" }
  if ($p.ExitCode -ne 0) { throw "Installer failed ($($p.ExitCode)): $File" }
  $registered = Get-ItemPropertyValue -LiteralPath $key -Name InstallLocation
  if ($LearnDefault) {
    # Take the default install path from the installer registration.
    $prefix = [IO.Path]::GetFullPath($env:LOCALAPPDATA) + [IO.Path]::DirectorySeparatorChar
    if (!([IO.Path]::GetFullPath($registered).StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase))) {
      throw "Default per-user install escaped LOCALAPPDATA: $registered"
    }
    $script:install = $registered
    $script:exe = Join-Path $registered 'Meridian.exe'
  }
  if ($registered -ne $install -or !(Test-Path -LiteralPath $exe)) {
    throw "Installed app did not stay at the expected location: $install (registered $registered)"
  }
}
# The shortcuts must carry the app's ID, or Windows shows notifications and the taskbar button under another name.
# Called before RunFex first starts for a new install, so it's the installer's work that is checked.
function Assert-ShortcutId {
  $shell = New-Object -ComObject Shell.Application
  foreach ($location in @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'))) {
    $item = $shell.NameSpace($location).ParseName('RunFex.lnk')
    if (!$item) { throw "No RunFex shortcut in $location" }
    $id = $item.ExtendedProperty('System.AppUserModel.ID')
    if ($id -cne 'com.aicommandcenter.desktop') { throw "The shortcut in $location has the wrong app ID: '$id'" }
  }
  Write-Host 'Both shortcuts carry the app ID from the installer.'
}
# WinShell has no license, so neither the installer nor the uninstaller may hold it.
function Assert-NoWinShell([string]$File) {
  $list = & 7z l $File | Out-String
  if ($LASTEXITCODE -ne 0 -or $list -notmatch 'System\.dll') { throw "Could not list what $File holds." }
  if ($list -match 'WinShell') { throw "$File holds WinShell.dll." }
  Write-Host "No WinShell in $([IO.Path]::GetFileName($File))."
}
# An older version, built from its tag by scripts/older-version.mjs. Nothing here downloads a published installer.
function Get-OlderInstaller([string]$Name) {
  $file = (Resolve-Path "older-versions/$Name").Path
  Assert-NoWinShell $file
  return $file
}
# Windows keeps a pinned program as a shortcut here. This stands in for a pin made with the older version: Windows has no
# supported way to pin from a script, so the taskbar itself is checked by hand (docs/runfex-windows-release-check.md).
$pin = Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\Meridian.lnk'
function New-Pin {
  $menu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
  $from = @('Meridian.lnk', 'RunFex.lnk') | ForEach-Object { Join-Path $menu $_ } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if (!$from) { throw 'The older version left no Start menu shortcut.' }
  New-Item -ItemType Directory -Path (Split-Path $pin) -Force | Out-Null
  Copy-Item -LiteralPath $from -Destination $pin
}
function Assert-Pin {
  if (!(Test-Path -LiteralPath $pin)) { throw 'The upgrade removed the pinned shortcut.' }
  $target = (New-Object -ComObject WScript.Shell).CreateShortcut($pin).TargetPath
  if ($target -ne $exe) { throw "The pinned shortcut opens $target, not $exe." }
  $item = (New-Object -ComObject Shell.Application).NameSpace((Split-Path $pin)).ParseName('Meridian.lnk')
  $id = $item.ExtendedProperty('System.AppUserModel.ID')
  if ($id -cne 'com.aicommandcenter.desktop') { throw "The pinned shortcut has the wrong app ID: '$id'" }
  Write-Host 'The pinned shortcut still opens RunFex, with its app ID.'
}
# Windows can hold a file for a moment after the program that used it was stopped. Waits until each data file can be read.
function Wait-DataFree {
  $deadline = (Get-Date).AddSeconds(30)
  foreach ($file in Get-ChildItem -LiteralPath (Join-Path $profilePath 'data') -File -Recurse -Force) {
    while ($true) {
      try { [IO.File]::Open($file.FullName, 'Open', 'Read', 'Read').Dispose(); break }
      catch [IO.FileNotFoundException] { break } # a journal that went with the program
      catch {
        if ((Get-Date) -gt $deadline) {
          $left = @(Get-Process -Name 'Meridian' -ErrorAction SilentlyContinue).Count
          throw "$($file.Name) was still in use 30 seconds after RunFex was stopped ($left RunFex processes left): $($_.Exception.Message)"
        }
        Start-Sleep -Milliseconds 250
      }
    }
  }
}
# Uninstalling must take the program and its shortcuts away and leave every file of the user's data as it was.
function Uninstall-KeepingData {
  Wait-DataFree
  $before = Get-DataFiles
  if (!($before -match '^acc\.db ')) { throw 'There is no database to keep.' }
  Uninstall-Checked
  foreach ($location in @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'))) {
    foreach ($name in @('RunFex.lnk', 'Meridian.lnk')) {
      if (Test-Path -LiteralPath (Join-Path $location $name)) { throw "Uninstalling left $name in $location" }
    }
  }
  $after = if (Test-Path -LiteralPath (Join-Path $profilePath 'data')) { Get-DataFiles } else { @() }
  if (($before -join "`n") -ne ($after -join "`n")) { throw "Uninstalling changed the user's data. Before: $($before -join '; ') After: $($after -join '; ')" }
  if (!(Test-Path -LiteralPath (Join-Path $profilePath 'Local Storage'))) { throw 'Uninstalling removed the browser session data.' }
  Write-Host "Uninstalled from $install; all $($before.Count) data files are unchanged."
}
# Every file of the user's data with its hash, to compare before and after.
function Get-DataFiles {
  $data = Join-Path $profilePath 'data'
  @(Get-ChildItem -LiteralPath $data -File -Recurse -Force | Sort-Object FullName |
    ForEach-Object { '{0} {1}' -f [IO.Path]::GetRelativePath($data, $_.FullName), (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash })
}
# Removes the app the way Windows' Installed apps list does, with the command the installer registered there.
function Uninstall-Checked {
  $command = Get-ItemPropertyValue -LiteralPath $uninstallKey -Name QuietUninstallString
  if ($command -notmatch '^"([^"]+)"\s*(.*)$') { throw "Unexpected uninstall command: $command" }
  $file = $Matches[1]
  $arguments = $Matches[2]
  if ([IO.Path]::GetDirectoryName($file) -ne $install) { throw "The uninstaller is not in the install folder: $file" }
  $p = Start-Process -FilePath $file -ArgumentList $arguments -WindowStyle Hidden -PassThru
  if (!$p.WaitForExit(120000)) { throw 'Uninstaller did not exit.' }
  # The uninstaller goes on in a copy of itself in the temporary folder, so wait for what it does.
  $deadline = (Get-Date).AddSeconds(90)
  while ((Test-Path -LiteralPath $exe) -or (Test-Path -LiteralPath $key) -or (Test-Path -LiteralPath $uninstallKey)) {
    if ((Get-Date) -gt $deadline) { throw 'The app or its registration was still there after uninstalling.' }
    Start-Sleep -Milliseconds 500
  }
}
function Wait-App([string]$Version, [hashtable]$Headers = @{}) {
  $deadline = (Get-Date).AddSeconds(70)
  do {
    try {
      $s = Invoke-RestMethod 'http://127.0.0.1:4317/api/auth/status' -Headers $Headers -TimeoutSec 3
      if ($s.version -eq $Version) { return $s }
    } catch {}
    Start-Sleep -Milliseconds 350
  } until ((Get-Date) -gt $deadline)
  throw "App version $Version did not answer at its loopback endpoint."
}
function Stop-FixtureApp {
  Get-Process -Name 'Meridian' -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -eq $exe } |
    Stop-Process -Force -PassThru | Wait-Process -Timeout 15 -ErrorAction SilentlyContinue
}
try {
  $headers = @{}
  $sourceVersion = '1.33.0'
  $upgrading = $Scenario -in @('upgrade', 'upgrade-default', 'upgrade-interrupted', 'runfex-upgrade')
  if ($Scenario -eq 'fresh') {
    Assert-NoWinShell $candidate
    Install-Checked $candidate '/S' -LearnDefault
    Assert-NoWinShell (Join-Path $install 'Uninstall Meridian.exe')
    Assert-ShortcutId
  } else {
    if ($Scenario -eq 'public-update') {
      $fixtureInstaller = (Resolve-Path 'dist-update-fixture/RunFex-Setup-1.33.0.exe').Path
      Install-Checked $fixtureInstaller '/S' -LearnDefault
      if ((Get-Item -LiteralPath $exe).VersionInfo.ProductName -cne 'RunFex') { throw 'The update fixture must be RunFex.' }
    } elseif ($Scenario -eq 'reinstall') {
      $sourceVersion = $version
      if ($install -notmatch ' ') { throw 'This scenario needs an install path with spaces.' }
      Install-Checked $candidate "/S /D=$install"
    } elseif ($Scenario -eq 'runfex-upgrade') {
      $sourceVersion = '1.35.0'
      # Between releases the candidate still has the last release's number.
      if ([version]$version -lt [version]$sourceVersion) { throw 'The RunFex candidate must not be older than the source release.' }
      $previous = Get-OlderInstaller "RunFex-Setup-$sourceVersion.exe"
      Install-Checked $previous '/S' -LearnDefault
    } else {
      $legacy = Get-OlderInstaller "Meridian-Setup-$sourceVersion.exe"
      if ($Scenario -eq 'upgrade-default') {
        Install-Checked $legacy '/S' -LearnDefault
      } else {
        Install-Checked $legacy "/S /D=$install"
      }
    }
    Start-Process -FilePath $exe -ArgumentList '--hidden' -WindowStyle Hidden | Out-Null
    if (!(Wait-App $sourceVersion).setupRequired) { throw 'The source installation unexpectedly has an account.' }
    Stop-FixtureApp
    # The public-update fixture is built from the candidate code, so it has already moved its profile, and so has a
    # release that came with the move.
    $sourceProfile = if ($Scenario -eq 'public-update' -or [version]$sourceVersion -ge $movedProfileSince) { $profilePath } else { $legacyProfile }
    $db = Join-Path $sourceProfile 'data\acc.db'
    if (!(Test-Path -LiteralPath $db)) { throw "Source profile database not found: $db" }
    $fixture = @'
const { createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.argv[2]);
const token = process.argv[3];
const t = Date.now();
const username = 'runfex-ci-fixture';
const id = db.prepare('INSERT INTO users(username,pass_hash,created_at) VALUES(?,?,?)').run(username,'not-a-login-password',new Date(t).toISOString()).lastInsertRowid;
db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at,created_at,last_seen,user_agent,method,persistent) VALUES(?,?,?,?,?,?,?,?)')
  .run(createHash('sha256').update(token).digest('hex'),id,t+3600000,t,t,'RunFex CI fixture','password',1);
const row = db.prepare("SELECT value FROM settings WHERE key='settings'").get();
const settings = { ...(row ? JSON.parse(row.value) : {}), monthly_ceiling_usd: 123.45, desktop: { check_updates: false } };
db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run('settings',JSON.stringify(settings));
db.prepare('INSERT INTO assistant_threads(title,messages,created_at,updated_at) VALUES(?,?,?,?)')
  .run('RunFex CI saved conversation','[]',new Date(t).toISOString(),new Date(t).toISOString());
db.close();
'@
    $fixturePath = Join-Path $root 'seed.cjs'
    Set-Content -LiteralPath $fixturePath -Value $fixture -Encoding utf8
    $token = [guid]::NewGuid().ToString('N')
    node $fixturePath $db $token
    if ($LASTEXITCODE -ne 0) { throw 'Could not seed the disposable legacy profile.' }
    if ($upgrading) { New-Pin }
    if ($Scenario -eq 'upgrade-interrupted') {
      # As in the app: the old copy is still running when the updater starts the installer. This first attempt is
      # stopped part-way (as a crash, sign-out or power loss would), and must leave the profile untouched.
      Start-Process -FilePath $exe -ArgumentList '--hidden' -WindowStyle Hidden | Out-Null
      Wait-App '1.33.0' @{ Cookie = "acc_session=$token" } | Out-Null
      $first = Start-Process -FilePath $candidate -ArgumentList '/S --updated --force-run' -WindowStyle Hidden -PassThru
      Start-Sleep -Seconds 4
      if ($first.HasExited) { Write-Host "First attempt already finished ($($first.ExitCode)); the retry still has to succeed." }
      else {
        taskkill /PID $first.Id /T /F | Out-Null
        # taskkill reports an error when a child process ends before its turn. What counts is that the installer stopped.
        if (!$first.WaitForExit(15000)) { throw 'The first installer attempt could not be stopped.' }
        $global:LASTEXITCODE = 0
        Write-Host 'Stopped the first installer attempt part-way.'
      }
      Stop-FixtureApp
      # The new version may already have started and moved the profile; either way it must be whole, in one folder.
      $whole = @(@($legacyProfile, $profilePath) | Where-Object {
        (Test-Path -LiteralPath (Join-Path $_ 'data\acc.db')) -and (Test-Path -LiteralPath (Join-Path $_ 'Local Storage'))
      })
      if ($whole.Count -ne 1) { throw 'An interrupted update removed or split the profile data.' }
      Write-Host "After the interrupted attempt the profile is whole in $($whole[0])."
    }
    $headers = @{ Cookie = "acc_session=$token"; 'X-Acc-Request' = '1' }
    if ($Scenario -eq 'public-update') {
      Start-Process -FilePath $exe -ArgumentList '--hidden' -WindowStyle Hidden | Out-Null
      $null = Wait-App '1.33.0' $headers
      $waits = @(5, 15, 30, 60, 90)
      for ($attempt = 0; $attempt -le $waits.Count; $attempt++) {
        $update = Invoke-RestMethod 'http://127.0.0.1:4317/api/update/check' -Method Post -Headers $headers -TimeoutSec 40
        if (!$update.error -or $attempt -eq $waits.Count) { break }
        # Public GitHub discovery can fail transiently on shared runner addresses.
        # Retry only a failed check; never bypass size/digest or installed-copy checks.
        Write-Host "$($update.error) Trying again in $($waits[$attempt]) seconds."
        Start-Sleep -Seconds $waits[$attempt]
      }
      if (!$update.available -or !$update.can_install) {
        $diagnostic = $update | Select-Object current, latest, available, can_install, error | ConvertTo-Json -Compress
        throw "The installed RunFex fixture could not find a verified public update: $diagnostic"
      }
      $started = Invoke-RestMethod 'http://127.0.0.1:4317/api/update/install' -Method Post -Headers $headers -TimeoutSec 180
      if (!$started.ok -or $started.version -ne $update.latest) { throw 'RunFex did not confirm that Setup started.' }
      $version = $started.version
      Write-Host "RunFex confirmed Setup launch for $version; waiting for automatic relaunch."
    } elseif ($Scenario -eq 'reinstall') {
      Uninstall-KeepingData
      Install-Checked $candidate "/S /D=$install"
      Assert-ShortcutId
      Start-Process -FilePath $exe -ArgumentList '--hidden' -WindowStyle Hidden | Out-Null
    } else {
      if ($Scenario -eq 'runfex-upgrade') {
        Start-Process -FilePath $exe -ArgumentList '--hidden' -WindowStyle Hidden | Out-Null
        $null = Wait-App $sourceVersion $headers
      }
      # The installer must relaunch without a separate manual app start.
      Install-Checked $candidate '/S --updated --force-run'
      Assert-NoWinShell (Join-Path $install 'Uninstall Meridian.exe')
    }
    # Until a release with the profile move is public, the public-update target only knows the Meridian folder, so it
    # starts at first-run setup. Check it installed and started, and that the moved profile was left untouched.
    $transitional = $Scenario -eq 'public-update' -and [version]$version -lt $movedProfileSince
    if ($transitional) {
      $status = Wait-App $version $headers
      if (!$status.setupRequired) { throw "Public release $version unexpectedly found an account." }
      foreach ($f in @('data\acc.db', 'Local Storage')) {
        if (!(Test-Path -LiteralPath (Join-Path $profilePath $f))) { throw "The moved profile lost $f when $version was installed." }
      }
      Write-Host "Public release $version predates the RunFex profile folder: it installed and started, and the moved profile is intact."
    }
  }
  if ($Scenario -ne 'fresh' -and !$transitional) {
    $user = (Wait-App $version $headers).user
    if ($user.username -ne 'runfex-ci-fixture') { throw 'The existing login session did not survive.' }
    $state = Invoke-RestMethod 'http://127.0.0.1:4317/api/state' -Headers $headers
    if ($state.settings.monthly_ceiling_usd -ne 123.45) { throw 'The existing settings did not survive.' }
    $threads = Invoke-RestMethod 'http://127.0.0.1:4317/api/assistant/threads' -Headers $headers
    if (-not ($threads | Where-Object { $_.title -eq 'RunFex CI saved conversation' })) { throw 'The saved conversation did not survive.' }
    # The whole profile, browser session included, is now under the RunFex name, and none of it is left under Meridian.
    foreach ($f in @('data\acc.db', 'Local Storage')) {
      if (!(Test-Path -LiteralPath (Join-Path $profilePath $f))) { throw "The profile did not move to $profilePath ($f missing)." }
    }
    if (Test-Path -LiteralPath $legacyProfile) {
      $left = @(Get-ChildItem -LiteralPath $legacyProfile -File -Recurse -Force |
        ForEach-Object { [IO.Path]::GetRelativePath($legacyProfile, $_.FullName) })
      Write-Host ("Files left under the Meridian name: " + ($left -join ', '))
      foreach ($relative in $left) {
        if ($relative -match '(^|[\\/])(acc\.db(?:-wal|-shm)?|Cookies(?:-journal)?|Local Storage|Session Storage)([\\/]|$)') {
          throw "User or browser-session data was left under the Meridian name: $relative"
        }
      }
    }
    Write-Host "The profile moved whole to $profilePath."
  }
  if ((Get-Item -LiteralPath $exe).VersionInfo.ProductName -cne 'RunFex') { throw 'Executable metadata is not RunFex.' }
  $locations = @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'))
  $wsh = New-Object -ComObject WScript.Shell
  foreach ($location in $locations) {
    $link = Join-Path $location 'RunFex.lnk'
    if (!(Test-Path -LiteralPath $link) -or $wsh.CreateShortcut($link).TargetPath -ne $exe) { throw "Invalid RunFex shortcut: $link" }
    $old = Join-Path $location 'Meridian.lnk'
    if ((Test-Path -LiteralPath $old) -and $wsh.CreateShortcut($old).TargetPath -ne $exe) {
      throw "Legacy shortcut targets a different installation: $old"
    }
    Stop-FixtureApp
    Start-Process -FilePath $link -WindowStyle Hidden | Out-Null
    $status = Wait-App $version $headers
    if ($Scenario -eq 'fresh' -or $transitional) {
      if (!$status.setupRequired) { throw "First-run setup was missing after launching $link" }
    } elseif ($status.user.username -ne 'runfex-ci-fixture') {
      throw "The existing login session did not survive launching $link"
    }
    Write-Host "Verified RunFex launch and account state from $link"
  }
  if ($upgrading) {
    Assert-ShortcutId
    Assert-Pin
    # What an upgrade leaves behind must uninstall as cleanly as a fresh install.
    Stop-FixtureApp
    Uninstall-KeepingData
  }
  if ($Scenario -eq 'fresh') {
    # Sign in with Google: offered on the first run when there is a client, gone when it's switched off, and never needed.
    # The client is made up, and Google's page isn't opened.
    if (!$status.desktop) { throw 'The installed app does not know it is the desktop app, so it cannot open the browser to sign in.' }
    foreach ($mode in @('on', 'off')) {
      Stop-FixtureApp
      $env:ACC_GOOGLE_CLIENT_ID = 'made-up-for-this-check.apps.googleusercontent.com'
      $env:ACC_GOOGLE_SIGNIN = $mode
      try { Start-Process -FilePath $exe -WindowStyle Hidden | Out-Null } finally { Remove-Item -LiteralPath 'Env:ACC_GOOGLE_CLIENT_ID', 'Env:ACC_GOOGLE_SIGNIN' }
      $status = Wait-App $version $headers
      if (!$status.setupRequired) { throw 'First-run setup was missing.' }
      if ($status.google -ne ($mode -eq 'on')) { throw "Continue with Google was wrong with sign-in $mode." }
    }
    Write-Host 'Verified that Google sign-in is offered with a client and can be switched off.'
    if (!(Test-Path -LiteralPath (Join-Path $profilePath 'data\acc.db'))) { throw "A fresh install did not keep its profile in $profilePath." }
    if (Test-Path -LiteralPath $legacyProfile) { throw 'A fresh install created a Meridian profile folder.' }
    $env:RELEASE_API_TOKEN = $releaseToken
    try { node scripts/verify-published-update.mjs } finally { Remove-Item -LiteralPath 'Env:RELEASE_API_TOKEN' -ErrorAction SilentlyContinue }
    if ($LASTEXITCODE -ne 0) { throw 'The RunFex updater could not verify the published download.' }
  }
  Write-Host "RunFex $Scenario install, live endpoint, executable metadata and shortcut launches passed."
} finally {
  Stop-FixtureApp
}
