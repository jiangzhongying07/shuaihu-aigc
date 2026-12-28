# =====================================================================
#  修复 Photoshop 2027（v28+）数位板无压感 —— 强制走 WinTab 通道
#  原理（两项缺一不可）：
#    1) PSUserConfig.txt 里写  UseSystemStylus 0   → 让 PS 不用“系统触控笔/Windows Ink”通道
#    2) UIPrefs.psp 里的 useWinTab 布尔值改为 1    → PS 2027 新增的隐藏开关，默认是 0，
#       不开它的话 PS 2027 根本不会加载 WinTab32.dll（只写 UseSystemStylus 0 没用）
#  不开高漫驱动面板里的「启用 Windows Ink」也能有压感。
#  用法：双击同目录的「一键修复PS压感.cmd」即可（会自动关闭再重开 PS）。
# =====================================================================
param(
    [switch]$NoLaunch,           # 改完不自动打开 Photoshop
    [switch]$NoClose,            # 不自动关闭正在运行的 Photoshop（若有运行则直接退出）
    [string[]]$SettingsDirs      # 高级：手动指定设置目录（默认自动找已安装的 PS）
)

$ErrorActionPreference = 'Stop'

function Find-Bytes {
    param([byte[]]$Hay, [byte[]]$Needle)
    $limit = $Hay.Length - $Needle.Length
    for ($i = 0; $i -le $limit; $i++) {
        $ok = $true
        for ($j = 0; $j -lt $Needle.Length; $j++) {
            if ($Hay[$i + $j] -ne $Needle[$j]) { $ok = $false; break }
        }
        if ($ok) { return $i }
    }
    return -1
}

Write-Host "==============================================================="
Write-Host "  PS 2027 数位板压感修复 (WinTab: UseSystemStylus 0 + useWinTab=1)"
Write-Host "==============================================================="
Write-Host ""

$settings = @()
$launchExe = $null

if ($SettingsDirs) {
    $settings = @($SettingsDirs | Where-Object { Test-Path $_ })
} else {
    $installs = @()
    foreach ($base in @("$env:ProgramFiles\Adobe", "${env:ProgramFiles(x86)}\Adobe")) {
        if ($base -and (Test-Path $base)) {
            $installs += Get-ChildItem -LiteralPath $base -Directory -Filter 'Adobe Photoshop *' -ErrorAction SilentlyContinue |
                         Where-Object { Test-Path (Join-Path $_.FullName 'Photoshop.exe') }
        }
    }
    $installs = @($installs | Sort-Object Name -Unique)
    if ($installs.Count -eq 0) {
        Write-Host "[澶辫触] 没有在 Program Files\Adobe 下找到已安装的 Photoshop (Adobe Photoshop 20xx)。"
        Write-Host "  如果你装在别处，可用：Fix-PSWinTab.ps1 -SettingsDirs 'C:\...\Adobe Photoshop 2027 Settings'"
        exit 1
    }
    foreach ($ins in $installs) {
        $sd = Join-Path $env:APPDATA ("Adobe\" + $ins.Name + "\" + $ins.Name + " Settings")
        Write-Host ("发现已安装: " + $ins.Name + "  ->  " + $sd)
        if (Test-Path $sd) {
            $settings += $sd
        } else {
            Write-Host "  [跳过] 还没有设置目录（先启动一次 PS 让它生成，再运行本脚本）"
        }
    }
    $launchExe = ($installs | Sort-Object Name | Select-Object -Last 1).FullName
}

if ($settings.Count -eq 0) {
    Write-Host "[澶辫触] 没有可处理的 PS 设置目录。"
    exit 1
}

# ---- 1) Photoshop 在运行的话，先让它正常退出（设置文件只在启动时读取） ----
$procs = @(Get-Process -Name Photoshop -ErrorAction SilentlyContinue)
if ($procs.Count -gt 0 -and -not $SettingsDirs) {
    if ($NoClose) {
        Write-Host "[澶辫触] Photoshop 正在运行，但指定了 -NoClose。请先保存并完全退出 Photoshop 再运行。"
        exit 2
    }
    Write-Host ""
    Write-Host "检测到 Photoshop 正在运行，正在请它正常退出（如有未保存的文档请先在弹窗里保存）..."
    foreach ($p in $procs) { [void]$p.CloseMainWindow() }
    $deadline = (Get-Date).AddSeconds(25)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 500
        if (-not (Get-Process -Name Photoshop -ErrorAction SilentlyContinue)) { break }
    }
    if (Get-Process -Name Photoshop -ErrorAction SilentlyContinue) {
        Write-Host "[澶辫触] Photoshop 没能自动退出（多半是有未保存的文档弹窗）。"
        Write-Host "  请手动保存并完全退出 Photoshop，然后重新双击本脚本。"
        exit 2
    }
    Write-Host "  Photoshop 已退出  [OK]"
}

# ---- 2) 提示：驱动提供的 wintab32.dll ----
if (-not (Test-Path (Join-Path $env:WINDIR 'System32\wintab32.dll'))) {
    Write-Host "[娉ㄦ剰] 没找到 C:\Windows\System32\wintab32.dll —— 看起来高漫数位板驱动没装好。"
    Write-Host "  请先安装高漫驱动，并确保驱动面板里的「启用 Windows Ink」保持关闭。"
    Write-Host ""
}

# ---- 3) 逐个设置目录打补丁 ----
$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$ascii = [System.Text.Encoding]::ASCII

foreach ($sd in $settings) {
    Write-Host ""
    Write-Host ("== 处理: " + $sd)

    # ---- 3a) PSUserConfig.txt -> UseSystemStylus 0 ----
    $cfgPath = Join-Path $sd 'PSUserConfig.txt'
    $nl = "`r`n"
    if (Test-Path -LiteralPath $cfgPath) {
        $cfgText = [System.IO.File]::ReadAllText($cfgPath)
        $lines = @([regex]::Split($cfgText, "\r\n|\n|\r"))
        $foundLine = $false
        $needFix = $false
        for ($k = 0; $k -lt $lines.Count; $k++) {
            if ($lines[$k] -match '^\s*UseSystemStylus\b') {
                $foundLine = $true
                $val = ($lines[$k] -replace '^\s*UseSystemStylus\b', '').Trim()
                if ($val -ne '0') { $lines[$k] = 'UseSystemStylus 0'; $needFix = $true }
            }
        }
        if ($foundLine -and -not $needFix) {
            Write-Host "  PSUserConfig.txt : 已有 UseSystemStylus 0 [OK]"
        } else {
            Copy-Item -LiteralPath $cfgPath -Destination ($cfgPath + '.bak_pswintab_' + $stamp) -Force
            if (-not $foundLine) {
                $list = New-Object System.Collections.ArrayList
                foreach ($ln in $lines) { [void]$list.Add($ln) }
                if ($list.Count -gt 0 -and $list[$list.Count - 1] -eq '') { $list.RemoveAt($list.Count - 1) }
                [void]$list.Add('UseSystemStylus 0')
                $newText = ($list -join $nl) + $nl
                Write-Host "  PSUserConfig.txt : 已追加 UseSystemStylus 0 [OK]（原文件已备份）"
            } else {
                $newText = ($lines -join $nl)
                Write-Host "  PSUserConfig.txt : UseSystemStylus 已改为 0 [OK]（原文件已备份）"
            }
            [System.IO.File]::WriteAllText($cfgPath, $newText, (New-Object System.Text.UTF8Encoding($false)))
        }
    } else {
        [System.IO.File]::WriteAllText($cfgPath, "# Use WinTab`r`nUseSystemStylus 0`r`n", $ascii)
        Write-Host "  PSUserConfig.txt : 已新建并写入 UseSystemStylus 0 [OK]"
    }

    # ---- 3b) UIPrefs.psp -> useWinTab = true (1) ----
    $uiPath = Join-Path $sd 'UIPrefs.psp'
    if (Test-Path -LiteralPath $uiPath) {
        $bytes = [System.IO.File]::ReadAllBytes($uiPath)
        $needle = [System.Text.Encoding]::ASCII.GetBytes('useWinTabbool')
        $idx = Find-Bytes -Hay $bytes -Needle $needle
        if ($idx -lt 0) {
            Write-Host "  UIPrefs.psp      : 没找到 useWinTab 开关（旧版本 PS 不需要这一步），跳过"
        } else {
            $v = $idx + $needle.Length
            $cur = [System.BitConverter]::ToUInt32($bytes, $v)
            if ($cur -eq 1) {
                Write-Host "  UIPrefs.psp      : useWinTab 已经是 1  [OK]"
            } else {
                Copy-Item -LiteralPath $uiPath -Destination ($uiPath + '.bak_pswintab_' + $stamp) -Force
                $bytes[$v] = 1; $bytes[$v + 1] = 0; $bytes[$v + 2] = 0; $bytes[$v + 3] = 0
                [System.IO.File]::WriteAllBytes($uiPath, $bytes)
                Write-Host "  UIPrefs.psp      : useWinTab 已由 0 改为 1  [OK]（原文件已备份）"
            }
        }
    } else {
        Write-Host "  UIPrefs.psp      : 还不存在 —— 先启动一次 PS 让它生成，然后重新运行本脚本"
    }
}

Write-Host ""

# ---- 4) 重新打开 Photoshop 并验证 WinTab32.dll 是否加载 ----
if (-not $NoLaunch -and $launchExe) {
    Write-Host ("正在重新打开 Photoshop: " + $launchExe)
    Start-Process -FilePath $launchExe
    $ok = $false
    $mod = $null
    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Seconds 2
        $p = Get-Process -Name Photoshop -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($p) {
            try {
                $mod = $p.Modules | Where-Object { $_.ModuleName -match 'wintab' } | Select-Object -First 1
            } catch { $mod = $null }
            if ($mod) { $ok = $true; break }
        }
    }
    if ($ok) {
        Write-Host ""
        Write-Host ("[鎴愬姛] 成功：Photoshop 已加载 " + $mod.ModuleName + "（WinTab 压感通道已启用）。")
        Write-Host "   现在用压感笔画几笔试试，笔刷设置里「形状动态 -> 控制: 钢笔压力」应该不再有警告三角。"
    } else {
        Write-Host ""
        Write-Host "[娉ㄦ剰] Photoshop 已打开，但这次没检测到 wintab32.dll。"
        Write-Host "  请把 Photoshop 完全退出后再启动一次；若仍无压感，把本窗口的提示文字发给我。"
    }
} else {
    Write-Host "已完成修改。请启动 Photoshop 后试笔（或重新运行不带 -NoLaunch 的本脚本自动验证）。"
}
Write-Host ""
