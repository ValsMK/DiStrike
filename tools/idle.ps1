param([int]$Warmup = 300, [int]$Sample = 30)
$ErrorActionPreference = 'Stop'
$target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { 'src-tauri/target' }
$tag = [Guid]::NewGuid().ToString()
$settings = [System.Diagnostics.ProcessStartInfo]::new((Resolve-Path (Join-Path $target 'release/distrike.exe')).Path)
$settings.UseShellExecute = $false
$settings.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
$settings.Environment['DISTRIKE_TEST_PROFILE'] = $tag
$settings.Environment['WEBVIEW2_USER_DATA_FOLDER'] = Join-Path ([System.IO.Path]::GetTempPath()) "DiStrike-tests/$tag/webview"
$app = [System.Diagnostics.Process]::Start($settings)
function Get-DiStrikeSample {
    $items = Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property IDProcess,CreatingProcessID,WorkingSetPrivate,PercentProcessorTime
    $ids = @($app.Id)
    do {
        $more = @($items | Where-Object { $_.CreatingProcessID -in $ids -and $_.IDProcess -notin $ids } | Select-Object -ExpandProperty IDProcess)
        $ids += $more
    } while ($more.Count -gt 0)
    $items | Where-Object { $_.IDProcess -in $ids }
}
try {
    Start-Sleep -Seconds $Warmup
    $a = @(Get-DiStrikeSample)
    $watch = [Diagnostics.Stopwatch]::StartNew()
    Start-Sleep -Seconds $Sample
    $b = @(Get-DiStrikeSample)
    $watch.Stop()
    $common = @($b | Where-Object { $_.IDProcess -in $a.IDProcess })
    if ($app.HasExited -or $common.Count -lt 2) { throw 'Application or WebView2 not running' }
    $start = ($a | Where-Object { $_.IDProcess -in $common.IDProcess } | Measure-Object PercentProcessorTime -Sum).Sum
    $end = ($common | Measure-Object PercentProcessorTime -Sum).Sum
    [pscustomobject]@{
        WarmupSeconds = $Warmup
        SampleSeconds = $Sample
        Processes = $b.Count
        StableProcesses = $common.Count
        PrivateWorkingSetMiB = [Math]::Round(($b | Measure-Object WorkingSetPrivate -Sum).Sum / 1MB, 1)
        CPUPercentOfOneCore = [Math]::Round(($end - $start) / $watch.Elapsed.Ticks * 100, 2)
    }
} finally {
    if (!$app.HasExited) { $app.Kill($true) }
    $app.Dispose()
}
