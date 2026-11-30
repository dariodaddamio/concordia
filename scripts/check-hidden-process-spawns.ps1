param()

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$sources = @(
    (Join-Path $root 'crates\concordia\src'),
    (Join-Path $root 'crates\concordia-core\src')
)
$violations = @()

Get-ChildItem $sources -Recurse -Filter '*.rs' | ForEach-Object {
    $path = $_.FullName
    $relative = $path.Substring($root.Length + 1).Replace('\', '/')
    $lineNumber = 0
    Get-Content -LiteralPath $path | ForEach-Object {
        $lineNumber++
        if ($_ -match 'Command::new\s*\(') {
            $allowed = $relative -in @('crates/concordia/src/process_ui.rs', 'crates/concordia-core/src/process_ui.rs') -or
                ($_ -match '//\s*visible-spawn:\s*\S')
            if (-not $allowed) {
                $violations += "${relative}:${lineNumber}: $_"
            }
        }
    }
}

if ($violations.Count -gt 0) {
    Write-Error ("Unrouted child process constructors found:`n" + ($violations -join "`n"))
}
Write-Host 'hidden-process-spawn gate PASS'
