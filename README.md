# 帅虎AIGC 工作台 · Photoshop 插件

Photoshop 里的 AI 修图 / 生图工作台：插件面板 + 桌面浮窗（胶囊）+ 本地后台三件套，支持 **豆包网页免费生图** 和 **API 模型**，修图结果直接贴回 PS 图层。


> 下载页（国内加速）：<https://ps.20082020.xyz/> · 直链：<https://ps.20082020.xyz/shuaihu-mac.zip>（反代本仓库 Release 的最新包）

## 功能一览

- **豆包区（免费网页生图）**：扫码登录豆包账号 → 上传主图 + 提示词 → 后台 Chrome 静默跑图（全程不弹窗）→ 结果图直接回 PS；多账号池、额度用完自动换号、人机验证自动换干净对话页重试。
- **API 模型区**：支持 OpenAI 兼容中转站 / 阿里云百炼等接口，提示词增强、洗图、文生图、打光、扩图等。
- **本地功能（整套整合包 / 本地+豆包版）**：颜色恢复（羽境同款匹配模型，新建图层继承透明度/混合模式/蒙版）、移去、换背景、放大、打光、液化等；接本地 ComfyUI。
- **PS 插件面板 + 桌面浮窗**：浮窗跟 PS 走（PS 开才显示、PS 退一起退）；选区浮条贴边收起成「创成条」；批量（批｜选区）一组按钮；候选缩略图、历史记录、Prompt 库。
- **账号**：插件内注册 / 登录，一账号同时只能一台电脑在线。

## 版本说明（四个分包）

| 版本 | 适用 | 包含 |
| --- | --- | --- |
| **豆包 + API 版**（`api_doubao`） | Windows / Mac，网络好、不装本地模型 | 豆包网页 + API 模型 |
| **整套整合包**（`all`） | Windows，完整功能 | 豆包 + API + 本地模型（ComfyUI 等） |
| **本地 + 豆包版**（`local_doubao`） | Windows，只用本地 + 豆包 | 本地模型 + 豆包网页 |
| **Mac 豆包 + API 版** | macOS（Apple 芯片 / Intel 通用） | 豆包网页 + API 模型 |

## Mac 版安装（当前 Release：`shuaihu-mac.zip`）

打开「终端」，整段复制粘贴，回车：

```bash
cd ~/Downloads && curl -L -sS -o shuaihu-mac.zip "https://ps.20082020.xyz/shuaihu-mac.zip" && ditto -x -k shuaihu-mac.zip . && bash *AIGC*/*安装*.command
```

它会自动：下载最新安装包 → 解压 → 装 PS 插件（UXP）→ 在「应用程序」生成带 SH 图标的 **帅虎AIGC启动**（程序本体自动搬到 `~/Library/Application Support/SHUAIHU/App`，下载文件夹里的包之后可删）。

装完：**⌘Q 完全退出 Photoshop 再打开** → 增效工具 → 帅虎AIGC；再从「应用程序」双击 **帅虎AIGC启动**，登录账号即可。

手动安装 / 常见问题（Gatekeeper 拦截：右键 ① →「打开」→「仍要打开」）见下方「Mac 使用说明」。

## 系统要求

- Adobe Photoshop 2024 及以上（UXP 插件）
- macOS（Apple 芯片 / Intel）或 Windows 10/11
- Google Chrome（豆包网页跑图用）

## 附：修复工具 —— PS 2027 数位板无压感（高漫 M6）

> 独立小工具，不改插件本体，只改 Photoshop 自己的两个笔压设置；不装插件也能单独使用。

| 项目 | 说明 |
| --- | --- |
| 数位板 | **高漫（GAOMON）M6**（GaomonTablet 驱动 16.0.0.218） |
| Photoshop | **Adobe Photoshop 2027**，版本 `28.1.0 20261211.r.12 c1d27bf`，x64 (final, Release) |
| 现象 | 旧版 PS（如 2026 v27）压感正常；PS 2027 里笔能画但**没有压感**（线条等粗），画笔设置「形状动态 → 控制：钢笔压力」旁有黄色警告三角 |
| 驱动设置 | 高漫驱动面板里的「启用 Windows Ink」保持**关闭**即可，无需开 INK |

**使用方法（一键）**

1. 打开本仓库 [`tools/PS2027-WinTab-Fix/`](tools/PS2027-WinTab-Fix/)；
2. 双击 **`一键修复PS压感.cmd`**（英文名副本 `Fix-PSWinTab.cmd`），不需要管理员权限；
3. 脚本会自动：关闭正在运行的 PS（有未保存文档时会在 PS 里弹保存提示）→ 备份原设置 → 改好两个开关 → 重新打开 PS 并检查进程有没有加载 `WinTab32.dll`，看到 `[成功]` 后用压感笔画几笔，线条有粗细变化即恢复。

**修了什么（两项缺一不可）**

1. `%APPDATA%\Adobe\Adobe Photoshop 2027\Adobe Photoshop 2027 Settings\PSUserConfig.txt` 写入 `UseSystemStylus 0` —— 让 PS 走 WinTab 通道（不用系统触控笔 / Windows Ink 通道）。PS 2026 v27 及更早只需要这一条；
2. 同目录 `UIPrefs.psp` 里的隐藏偏好 `useWinTab` 改为 `1` —— PS 2027 新增，默认 `0`；**不开它 PS 2027 不会加载 `WinTab32.dll`，所以只写 `UseSystemStylus 0` 没效果**。

改前自动备份为 `*.bak_pswintab_<时间戳>`；只改 `%APPDATA%` 下 PS 的设置文件，不动驱动、不动 PS 程序。以后升级 / 重装 PS 或换电脑，双击同一脚本即可。详细说明见 [`tools/PS2027-WinTab-Fix/说明.txt`](tools/PS2027-WinTab-Fix/说明.txt)。

## 更新记录

- **v0.1.0（2026-12-24）**：首个公开 Mac 包。登录界面 `SHUAIHU AIGC` 字样（压图底部居中）；启动 app 修复（包自动搬到 Application Support 避开 TCC、nohup 拉起、退出后不再自动重启）；豆包后台 Chrome 全程最小化不弹窗（参照羽境流程）；浮窗长时间空闲卡死修复（关遮挡检测 + 看门狗自愈 + 唤醒重绘）；候选缩略图/历史记录修复。
