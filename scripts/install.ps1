# Installs or updates Concordia for your Windows account. It needs no administrator.
#
#   irm https://github.com/dariodaddamio/concordia/releases/latest/download/install.ps1 | iex
#
# For new versions that are still being tried out, first run:  $env:CONCORDIA_CHANNEL = 'early'
# It downloads the installer from GitHub, compares its checksum and starts it. Nothing else.
# Works in Windows PowerShell 5.1 and in PowerShell 7.

& {
  $ErrorActionPreference = 'Stop'
  # Windows PowerShell downloads many times slower while it draws its progress bar.
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $releases = 'https://github.com/dariodaddamio/concordia/releases'
  $early = $env:CONCORDIA_CHANNEL -eq 'early'

  if ($env:OS -ne 'Windows_NT') {
    Write-Host 'This command is for Windows. For Linux see https://github.com/dariodaddamio/concordia#readme. There is no version for the Mac yet.'
    return
  }
  if ("$env:PROCESSOR_ARCHITEW6432 $env:PROCESSOR_ARCHITECTURE" -notmatch 'AMD64') {
    Write-Host 'Concordia needs a 64-bit Intel or AMD processor. There is no version for ARM computers yet.'
    return
  }

  # 0.3.0-alpha.2 becomes 00000.00003.00000.00002, and 0.3.0 sorts after all of its alphas.
  function Get-VersionKey([string]$version) {
    if ($version -notmatch '^v?(\d+)\.(\d+)\.(\d+)(?:-alpha\.(\d+))?$') { return '' }
    $alpha = 99999
    if ($Matches[4]) { $alpha = [int]$Matches[4] }
    '{0:D5}.{1:D5}.{2:D5}.{3:D5}' -f [int]$Matches[1], [int]$Matches[2], [int]$Matches[3], $alpha
  }

  function Get-Installed {
    Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
      Where-Object { $_.DisplayName -match '^Concordia\b' -and $_.UninstallString -match '^"(.+)\\Uninstall Concordia[^\\]*\.exe"' } |
      Select-Object -First 1 DisplayName, DisplayVersion, @{ Name = 'Folder'; Expression = { ($_.UninstallString -split '"')[1] | Split-Path } }
  }

  # The installer closes a running Concordia, which would cut off the chats in it.
  function Test-Running($installed) {
    if (-not $installed) { return $false }
    $folder = $installed.Folder + '\'
    [bool](Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($folder, [StringComparison]::OrdinalIgnoreCase) })
  }
  $leftAlone = 'Concordia is open, so nothing was changed and your chats keep running. Close it and run this command again, or update inside Concordia under Settings > Advanced > About.'

  $temp = Join-Path ([IO.Path]::GetTempPath()) ('concordia-' + [Guid]::NewGuid())
  try {
    $from = "$releases/latest/download"
    if ($early) {
      $list = Invoke-RestMethod 'https://api.github.com/repos/dariodaddamio/concordia/releases?per_page=100' -UseBasicParsing
      $newest = $list | Where-Object { Get-VersionKey $_.tag_name } | Sort-Object { Get-VersionKey $_.tag_name } | Select-Object -Last 1
      if (-not $newest) { throw 'There is no version to download yet.' }
      $from = "$releases/download/$($newest.tag_name)"
    }

    New-Item -ItemType Directory $temp | Out-Null
    $sums = Join-Path $temp 'SHA256SUMS'
    Invoke-WebRequest "$from/SHA256SUMS" -OutFile $sums -UseBasicParsing
    $line = Get-Content $sums | Where-Object { $_ -match '^[0-9a-f]{64} [ *]Concordia-[0-9a-z.-]+-x64\.exe$' } | Select-Object -First 1
    if (-not $line) { throw 'This release has no installer for Windows.' }
    $expected = $line.Substring(0, 64)
    $name = $line.Substring(66)
    $version = $name -replace '^Concordia-(.+)-x64\.exe$', '$1'

    $installed = Get-Installed
    if ($installed -and -not (Get-VersionKey $installed.DisplayVersion)) {
      Write-Host "Concordia $($installed.DisplayVersion) is installed. This command cannot tell whether $version is newer, so nothing was changed. Update inside Concordia under Settings > Advanced > About."
      return
    }
    if ($installed -and (Get-VersionKey $installed.DisplayVersion) -ge (Get-VersionKey $version)) {
      Write-Host "Concordia $($installed.DisplayVersion) is installed already. The newest version here is $version, so there is nothing to do."
      return
    }
    if (Test-Running $installed) { Write-Host $leftAlone; return }

    Write-Host "Downloading Concordia $version from GitHub, about 190 MB..."
    $setup = Join-Path $temp $name
    Invoke-WebRequest "$from/$name" -OutFile $setup -UseBasicParsing
    if ((Get-FileHash $setup -Algorithm SHA256).Hash -ne $expected) {
      throw 'The download is damaged or was changed on the way: its checksum is wrong. It was deleted and nothing was installed. Please try again.'
    }
    if (Test-Running $installed) { Write-Host $leftAlone; return }

    # The app reads its channel from here. A choice made in the app is never overwritten.
    if ($early) {
      $base = $env:CONCORDIA_HOME
      if (-not $base) { $base = Join-Path $env:USERPROFILE '.concordia' }
      $settings = Join-Path (Join-Path $base 'userdata') 'desktop-settings.json'
      if (Test-Path $settings) {
        Write-Host 'To keep getting early versions, choose Early under Settings > Advanced > About > Update channel.'
      } else {
        New-Item -ItemType Directory (Split-Path $settings) -Force | Out-Null
        Set-Content $settings '{"updateChannel":"nightly","updateChannelConfiguredByUser":true}' -Encoding Ascii
      }
    }

    Write-Host 'The checksum is right. Starting the installer...'
    $process = Start-Process $setup -PassThru
    # Without this line, Windows PowerShell forgets the exit code. -Wait would also wait for the app.
    $null = $process.Handle
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) { throw "The installer stopped with code $($process.ExitCode)." }

    $installed = Get-Installed
    Write-Host "$($installed.DisplayName) is installed in $($installed.Folder), for your account only. You find it in the Start menu."
    Write-Host 'To remove it: Windows Settings > Apps > Installed apps. Your chats stay in the folder .concordia in your user folder.'
  } catch {
    Write-Host "Concordia was not installed. $($_.Exception.Message)" -ForegroundColor Red
    $global:LASTEXITCODE = 1
  } finally {
    # The installer's own clean-up still runs from this folder for a moment.
    for ($try = 0; $try -lt 20 -and (Test-Path $temp); $try++) {
      Remove-Item $temp -Recurse -Force -ErrorAction SilentlyContinue
      if (Test-Path $temp) { Start-Sleep -Milliseconds 500 }
    }
  }
}
