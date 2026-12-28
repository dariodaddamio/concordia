import { isSameOrInsideProjectPath } from "@concordia/shared/path";

/** Where the elevated script notes the folders Concordia added. Only an administrator can write there. */
const RECORD_KEY = String.raw`SOFTWARE\ConcordiaDefenderFolders`;

export const CHANGE_EXIT = { done: 40, refused: 41, incomplete: 42, declined: 43 } as const;

/** Windows allows 32,767 characters for a whole command line, and the script takes part of it. */
const MAX_DATA_LENGTH = 20_000;
const MAX_PATH_LENGTH = 240;

// Defender reads *, ? and %NAME% in an exclusion as patterns. ~1 is a short name, which hides the
// real one. The elevated script holds the same rules.
const UNSAFE_TEXT =
  /[\p{Cc}\p{Cf}\x22\x27\x60\u2018-\u201F*?<>|%/]|~\d|[. ](?:\\|$)|^[^:]*:[^:]*:|\\\\/u;
const DRIVE_FOLDER = /^[a-z]:\\[^\\]/i;
const PROGRAM_FILES = /^[a-z]:\\Program Files[^\\]*(?:\\|$)/i;

export type FolderProblem = "protected" | "path";

/** Why Concordia does not leave this folder out, or null. `path` must have its links resolved. */
export function defenderFolderProblem(
  path: string,
  locations: {
    /** Windows, programs and the like: refused with all that is in them and all that holds them. */
    readonly system: ReadonlyArray<string>;
    /** Refused themselves, and so is every folder that holds them. */
    readonly personal: ReadonlyArray<string>;
  },
): FolderProblem | null {
  if (!DRIVE_FOLDER.test(path) || UNSAFE_TEXT.test(path) || path.length > MAX_PATH_LENGTH) {
    return "path";
  }
  const isProtected =
    PROGRAM_FILES.test(path) ||
    locations.system.some(
      (root) => isSameOrInsideProjectPath(root, path) || isSameOrInsideProjectPath(path, root),
    ) ||
    locations.personal.some((folder) => isSameOrInsideProjectPath(path, folder));
  return isProtected ? "protected" : null;
}

const encodeFolders = (paths: ReadonlyArray<string>): string =>
  Buffer.from(paths.join("\n"), "utf8").toString("base64");

export const foldersFit = (paths: ReadonlyArray<string>): boolean =>
  encodeFolders(paths).length <= MAX_DATA_LENGTH;

// Runs as administrator, so it trusts nothing around it: programs of the same user control the
// environment variables and every file they can write. It loads one module by its full path and
// otherwise uses .NET. It holds no double quote, because the whole text is one quoted argument.
const CHANGE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$PSModuleAutoLoadingPreference = 'None'
$ignoreCase = [StringComparison]::OrdinalIgnoreCase
$folders = @([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($data)).Split([char]10))

function Test-Inside($path, $root) {
  return ($path.TrimEnd('\') + '\').StartsWith($root.TrimEnd('\') + '\', $ignoreCase)
}
function Get-Problem($path) {
  if ($path.Length -gt ${MAX_PATH_LENGTH} -or $path -notmatch '^[A-Za-z]:\\[^\\]') { return 'path' }
  if ($path -match '[\p{Cc}\p{Cf}\x22\x27\x60\u2018-\u201F*?<>|%/]|~\d|[. ](\\|$)|^[^:]*:[^:]*:|\\\\') { return 'path' }
  if ($path -match '^[A-Za-z]:\\Program Files[^\\]*(\\|$)') { return 'protected' }
  foreach ($name in 'Windows', 'ProgramFiles', 'ProgramFilesX86', 'CommonApplicationData') {
    $root = [Environment]::GetFolderPath($name)
    if (-not $root) { return 'protected' }
    if ((Test-Inside $path $root) -or (Test-Inside $root $path)) { return 'protected' }
  }
  $list = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList')
  $profiles = [string]$list.GetValue('ProfilesDirectory')
  if (-not $profiles -or (Test-Inside $profiles $path)) { return 'protected' }
  if ([IO.Path]::GetDirectoryName($path) -eq $profiles.TrimEnd('\')) { return 'protected' }
  foreach ($id in $list.GetSubKeyNames()) {
    $personal = [string]$list.OpenSubKey($id).GetValue('ProfileImagePath')
    if ($personal -and (Test-Inside $personal $path)) { return 'protected' }
  }
  if ([IO.DriveInfo]::new($path.Substring(0, 1)).DriveType -ne 'Fixed') { return 'path' }
  if (-not [IO.Directory]::Exists($path)) { return 'missing' }
  for ($part = $path; $part.Length -gt 3; $part = [IO.Path]::GetDirectoryName($part)) {
    if ([IO.File]::GetAttributes($part) -band [IO.FileAttributes]::ReparsePoint) { return 'link' }
  }
  return $null
}
function Get-Excluded {
  $paths = @((Defender\Get-MpPreference).ExclusionPath | Where-Object { $_ })
  foreach ($path in $paths) { if ($path.StartsWith('N/A')) { throw 'Windows hides the list.' } }
  return ,@($paths | ForEach-Object { $_.TrimEnd('\') })
}

if ($mode -ne 'remove') {
  $refused = $false
  foreach ($folder in $folders) {
    $problem = Get-Problem $folder
    if ($problem) { $refused = $true }
    if ($mode -eq 'check') { [Console]::WriteLine($(if ($problem) { $problem } else { 'ok' }) + ' ' + $folder) }
  }
  if ($refused) { exit ${CHANGE_EXIT.refused} }
}
if ($mode -eq 'check') { exit ${CHANGE_EXIT.done} }

$user = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $user.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { exit ${CHANGE_EXIT.refused} }
Import-Module ($PSHOME + '\Modules\Defender\Defender.psd1')
$before = Get-Excluded
$machine = [Microsoft.Win32.RegistryKey]::OpenBaseKey('LocalMachine', 'Registry64')
$record = $machine.CreateSubKey('${RECORD_KEY}')
foreach ($folder in $folders) {
  try {
    if ($mode -eq 'add' -and $before -notcontains $folder) {
      $record.SetValue($folder, 0, 'DWord')
      $record.Flush()
      Defender\Add-MpPreference -ExclusionPath $folder
    }
    if ($mode -eq 'remove' -and $record.GetValueNames() -contains $folder) {
      Defender\Remove-MpPreference -ExclusionPath $folder
    }
  } catch { }
}
$after = Get-Excluded
foreach ($name in $record.GetValueNames()) {
  if ($after -contains $name) { $record.SetValue($name, 1, 'DWord'); continue }
  # Never forget a folder that Defender may still take in late.
  if ($mode -eq 'add' -and $folders -contains $name) { Defender\Remove-MpPreference -ExclusionPath $name }
  $record.DeleteValue($name)
}
$left = $record.GetValueNames()
$record.Dispose()
if ($left.Count -eq 0) { $machine.DeleteSubKey('${RECORD_KEY}') }
foreach ($folder in $folders) {
  if ($mode -eq 'add' -and $after -notcontains $folder) { exit ${CHANGE_EXIT.incomplete} }
  if ($mode -eq 'remove' -and $left -contains $folder) { exit ${CHANGE_EXIT.incomplete} }
}
exit ${CHANGE_EXIT.done}
`.trim();

/**
 * The arguments of the elevated Windows PowerShell. The folders travel inside them, not in a file
 * or a pipe: Windows fixes a command line when it asks for permission, so no other program can swap
 * the folders between the check and the elevated read. Base64 holds no character that could end the
 * quoted text, so a path never becomes code. The script stays readable in the prompt's details.
 */
export const changeArguments = (
  mode: "check" | "add" | "remove",
  paths: ReadonlyArray<string>,
): string =>
  `-NoLogo -NoProfile -NonInteractive -Command "$mode = '${mode}'; $data = '${encodeFolders(paths)}'\n${CHANGE_SCRIPT}"`;

export const ARGUMENTS_VARIABLE = "CONCORDIA_DEFENDER_ARGUMENTS";

/** Asks Windows for permission and answers with the exit code of the elevated script. */
export const ELEVATE_SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
try {
  $start = [Diagnostics.ProcessStartInfo]::new($PSHOME + '\powershell.exe', $env:${ARGUMENTS_VARIABLE})
  $start.Verb = 'runas'
  $start.UseShellExecute = $true
  $start.WindowStyle = 'Hidden'
  $start.WorkingDirectory = $PSHOME
  $process = [Diagnostics.Process]::Start($start)
  $process.WaitForExit()
  exit $process.ExitCode
} catch {
  $problem = $_.Exception.GetBaseException()
  if ($problem -is [ComponentModel.Win32Exception] -and $problem.NativeErrorCode -eq 1223) { exit ${CHANGE_EXIT.declined} }
  exit 1
}`;

/** One line for each folder in the record: 1 when Windows confirmed it, and the path in base64. */
export const RECORD_SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
$record = [Microsoft.Win32.RegistryKey]::OpenBaseKey('LocalMachine', 'Registry64').OpenSubKey('${RECORD_KEY}')
if ($null -ne $record) {
  foreach ($name in $record.GetValueNames()) {
    [Console]::WriteLine([string]$record.GetValue($name) + ' ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($name)))
  }
}
[Console]::WriteLine('end')`;

export function parseRecord(
  output: string,
): ReadonlyArray<{ readonly path: string; readonly confirmed: boolean }> | null {
  const lines = output.trim().split(/\r?\n/);
  if (lines.pop() !== "end") return null;
  return lines.map((line) => ({
    path: Buffer.from(line.slice(2), "base64").toString("utf8"),
    confirmed: line.startsWith("1 "),
  }));
}
