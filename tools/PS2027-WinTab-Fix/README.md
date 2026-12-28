# PS 2027 数位板无压感一键修复（高漫 M6 · WinTab）

**适用版本**

| 项目 | 说明 |
| --- | --- |
| 数位板 | **高漫（GAOMON）M6**（GaomonTablet 驱动 16.0.0.218） |
| Photoshop | **Adobe Photoshop 2027**，版本 `28.1.0 20261211.r.12 c1d27bf`，x64 (final, Release) |
| 现象 | 笔能画但**没有压感**（线条等粗）；画笔设置「形状动态 → 控制：钢笔压力」旁有黄色警告三角 |
| 驱动设置 | 高漫驱动面板里的「启用 Windows Ink」保持**关闭**即可，无需开 INK |

## 用法

双击 **`一键修复PS压感.cmd`**（英文名副本 `Fix-PSWinTab.cmd`），无需管理员权限。

脚本会自动：
1. 关闭正在运行的 PS（有未保存文档时会在 PS 里弹保存提示）；
2. 备份原设置（`*.bak_pswintab_<时间戳>`）；
3. 在 `PSUserConfig.txt` 写入 `UseSystemStylus 0`；
4. 把 `UIPrefs.psp` 里的隐藏偏好 `useWinTab` 改为 `1`（PS 2027 新增，默认 0；不开它 PS 2027 不加载 `WinTab32.dll`，只写 `UseSystemStylus 0` 没用）；
5. 重新打开 PS，并检查进程有没有加载 `WinTab32.dll`，打印 `[成功]` / `[注意]`。

之后用压感笔画几笔，线条有粗细变化即恢复。以后升级 / 重装 PS 或换电脑，再双击一次即可。

## 文件

| 文件 | 说明 |
| --- | --- |
| `一键修复PS压感.cmd` / `Fix-PSWinTab.cmd` | 双击运行（调用 `Fix-PSWinTab.ps1`） |
| `Fix-PSWinTab.ps1` | 实际干活的 PowerShell 脚本（UTF-8 带 BOM） |
| `说明.txt` | 详细说明与排查 |

只改 `%APPDATA%` 下 Photoshop 的设置文件，不动驱动、不动 PS 程序文件。
