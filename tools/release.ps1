# Run from the repository root, after npm run package.
$ErrorActionPreference = 'Stop'
$target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { 'src-tauri/target' }
$version = (Get-Content -Raw package.json | ConvertFrom-Json).version
$name = "DiStrike_${version}_x64"
$exe = "$name-setup.exe"
New-Item -ItemType Directory -Force artifacts | Out-Null
Copy-Item -LiteralPath (Join-Path $target "release/bundle/nsis/$exe") -Destination "artifacts/$exe"
Copy-Item -LiteralPath docs/quick-start.txt -Destination artifacts/README.txt
$hash = (Get-FileHash -LiteralPath "artifacts/$exe" -Algorithm SHA256).Hash
"$hash  $exe" | Set-Content artifacts/SHA256.txt -Encoding ascii

# Bundle dependency notices next to the executable, including build tools listed in Cargo.
$licenses = [System.Text.StringBuilder]::new()
function Add-DiStrikeNotice ([string]$Root,[string]$Package,[string]$Spdx) {
    [void]$licenses.AppendLine("#### $Package ($Spdx)")
    $notices = Get-ChildItem -LiteralPath $Root -File | Where-Object { $_.Name -match '^(LICENSE|LICENCE|COPYING|NOTICE|OFL)' }
    foreach ($notice in $notices) {
        [void]$licenses.AppendLine([System.IO.File]::ReadAllText($notice.FullName))
    }
}
foreach ($id in @('react','react-dom','scheduler','@tauri-apps/api','lucide-react','tailwindcss','@fontsource-variable/inter','ws')) {
    $root = "node_modules/$id"
    $info = Get-Content -Raw "$root/package.json" | ConvertFrom-Json
    Add-DiStrikeNotice $root "$id $($info.version)" $info.license
}
$meta = cargo metadata --manifest-path src-tauri/Cargo.toml --locked --offline --format-version 1 --filter-platform x86_64-pc-windows-msvc | ConvertFrom-Json -AsHashtable
if ($LASTEXITCODE -ne 0) {throw 'Cannot read Rust dependency metadata'}
foreach ($item in $meta.packages) {
    if ($item.source) {
        Add-DiStrikeNotice (Split-Path -Parent $item.manifest_path) "$($item.name) $($item.version)" $item.license
    }
}
$licenses.ToString() | Set-Content artifacts/THIRD-PARTY-NOTICES.txt -Encoding utf8NoBOM
$files = @("artifacts/$exe",'artifacts/README.txt','artifacts/SHA256.txt','artifacts/THIRD-PARTY-NOTICES.txt')
Compress-Archive -LiteralPath $files -DestinationPath "artifacts/$name.zip" -Force
Get-FileHash -LiteralPath "artifacts/$exe","artifacts/$name.zip" | Format-List
Get-ChildItem artifacts | Select-Object Name,Length
