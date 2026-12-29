/* SHUAIHU 工作台 · 无框浮动面板（桌面端主进程）
   职责：
     1) 开一个「无框 + 透明 + 圆角 + 置顶 + 可拖动」的窗口，UI 由 ui.html 提供；
     2) 起一个 WebSocket 服务（默认 9528），PS 插件（UXP）作为客户端连上来；
     3) 在「窗口(渲染进程) ↔ PS 插件」之间转发 JSON 指令（图片走二进制帧）。
   协议与 Vplugins 同款：{ id, type: 'command'|'response'|'event', action, params }

   v1.5.7 变更：
     · 浮窗可任意拖动摆放，并记住上次位置（_panel_pos.json）；
     · 结果画廊改成「紧凑缩略图 + 透明底」：缩略图只占左侧，右侧空处透明（对照飞鱼/SD-PPP）；
     · 新增独立设置窗口（desktop/settings.html），走插件的 request/response 通道读写配置。 */
const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, dialog, webUtils, clipboard, shell, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const http = require('http');
const { WebSocketServer } = require('ws');
const { execFileSync, spawn } = require('child_process');

/* v1.8.32：右下角托盘图标——SH 字标（青色渐变字 + 深色圆角底板），不依赖外部文件 */
const TRAY_ICON_DATA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAATAUlEQVR4nM1bC5AcxXn+umf2cbt7j72XTidxehAQYB1gcIVHDAIjQQiP4DjELoxDbJI4NoRUUVB2XEkUUkkKQpkykMSkVIIApmxQDIUSHpalYEFVIIYQQIIgCWRh0CFO99rbx+3OTHen/p7Z3Zmdmb2VLCdsaTQ3M93T/f3v/+8ehugfw8aNDLfdJulixSnnns4ZvwxcnS8l1iophhljJhQ91f8h+JfvTvhmqLUKtYnp1LgdOaYDYJIztpsBz9sST03se/k199FGDtymol7MwqPoxhr42Pg5FxnKuElIsV4qlZGOgJQSSoXfFbgKIwq3DJ7igUeAjryiG4zB4BwGN8E5q3CDb3ekumdi78s7WrHFEOBqA9giukdPGhgaGLxDKHW9bdtwbJtACRqBMd2HfezA10fX3KGDGaZpIpEwYXC2eWa+9I3ixNvTAAwAIoIAGzV1Vq45dw0SbIsj5LhVXZAAU4wx6vTx5Hqb8ZQkpimWTHVx0zB2CUtdPXHglT1+SWBuB/fG6pPPP0EacptlWSttq+ZwbpitQwdBxwCIAB5pH2Iv29iVDgntbyWldMxE0kwlEweU41x8cP9r+wBwekT/MWwkfR/PS0M8rsHblge+qesBrdcXkTbF38D9FwLf0i/84qhW3osWGa/erOUZ58wUds0hbNw0Hu8dG8+DQIOshkeJlZ84d7MQ6ivV6oLDOffA/xI5Hrj1C3I8csxwP5KEdCptmga///19r15P2LUKrFz76XVKyp8sLFREXd+PFvgx0/FjCDwwNyVFV1eXwWBc8ME7r+x0VUCpW22H3GgU1zsTdd8p+CyieduWHYp6WL1i5hlQV/e5bWust2oVWLX206cKYf9ntVpLk48LTORjZtWPnOPRLclTptPpKjfYWaZS6kqpkFZQ5PL4Lwf4sbfsi4/ZZjxykFKmlTKu5ApynSMoLmCd690Rc/1oLDs69ySRY8bM03uZcAS5gHUUz58ihSD4EWFxy8t8b2Ocuz4kprmKmLLbXEEJGQmcVJBzMksKUlLYHT+XONCGwbUgS0nv8L3ANx7Fs4JCeshTTCnFsPeQLaZ3Og7mHNJxYFUqkLbTyAtY4xVuPxYxZWrDDA4zl3E9sG9SBLxmVVGpLIAzjlw2B8bJPjc0tw0tlJ4b3SrMF+E4DtLpLnR1pTUhI+jGAGKCHDYZmNmJnnPDgFOzUCuXkenrwbLTTkJ+xTIkuzNQnEyHAtGU2kvlnYnGDUmXUIyhMnEYky/8lyYAMwyahAZfLpcwNnYczj/v1zBfKGD7vz+PmmUhmTB9RPBPMcBRkBoTxy+9ZD1Gl4/ipZd+irfefBu5XFbPJ/wC4gYzw+CDjG+AX5groHd0GBf+8bU46dJ1yK9eBp5Jw6HBoSCUhKOU/lufFd1TsJXUZ31P0qAmDjz2Y7z+rTvByBsbBkqlMj515hl48IF/wMjIsI7Mdjz/Ir7y5a+hWrO0WLs5ToQkeAQn8Pfc/Xe45neu0plOuVjC1268BVu3Po2enh4IQa7Ph02RdAFs7KRfVdVaLQq/B56jMlvAJ6/agMs3/gl6x0axYFVAfWwhGkAbIAkwJeeqSRThEUVKBik5EvkB/PQPvomPfvwCUr09KBbm8diWB7HhwvMwOW9r6VjebeLmP/tr3HvvfejvH4Bw7Cg51cyZnyvgiisuwQ8e3oTDZQmyaX09Cezdsx8b1l+u1YBrdaqDd8/pdEoTO9bScoOhPFvABX90Da7bfDsyS/owPzeNWrUGYibIYJH4k13QZ0ZWyD3TNf1tuM/ADYAnIB0FaSt0LVuqbYgjJHK5HJaOLkVFKiRMEyZnqEmJVatWQUkZME6t9p+TBDoWVq5aqZlAQCgFXrAU+gcGMTiY1zbBjff8Zsd9kxkG7oE3DZRnCjjrC5fht/7mVhRLc7CVAmmNJM46DgRjkGR8yJ5pnWee3ntnBfe5pjqHkgxmthvSEph++TUYqaS2Aa7tVBpMXQy1sW14i1af4hNXD4CS9f5Nu6Af6AJOK/DmzwwLFQ3OYFWqWHL8Clz1VzejUi1DuG4AjpRa51J9vbAcGwvFshZ7v967NqF5loK5xJAMtanDePs7m1B44y2kenshKAYh1xXic/NW5xFj669O/Gjw9AukvPUfYxz2QhUXfv2LyA30Y64wo8WZdJrE20il8OrDT2DXvzyN0qHD2kA19Eu/wOOZ5w3I4HgvRnVyGs5cCam+Pu0ZFvuFQppOwuXIZxGeRAUkwPMMnMFeqGFw5TKs/Y11KFdLWq9J7EmsYZrYetNteGXzFiQzGfBEAm6VLGIS9TnXoywF8GQC6f5+rduNuKFdwkXBQ7Se+oB1HsE2b3k2AC1tSHeI+yvOXIvc0CCKxTltxMjPJvp6sfOuTXh502PIrxjz5q6OKFnR0lKP0BrKyY5o/h2mQxHdwv3MkG+lGElJjJx0vA5cpOfGkDBRmprBf3/vSeSGhrTRURRl+d7W0bTUYjoe1T76RoN+i1EgaAgCb+GtWlaPijNDeQ2cIAqhwBIm5iYOoTJVgJFINsHHJitRk2gB4Bmpzn5NpOEcqg0VfGOGFUa5KhDlYnQy4bkyxVxrThMm9+QGAR1yPcICR7q02F/LlDsF3naEZvWGB9/n3VUKxckpHce7wAHbspBbPoLcyCCERdEab5WdmHn7ONfSSvM/1sC1vC6S650BD83T15WH3k4BCec4uHsvHOloCy4Y4NgOEn05jF/3WVTni9pbUGanz5Qa+w/mM/uR060Dbw+CvIv7Pq7n5B6UMrtps/9wA59FyBDBJzNkHCgczXTh56+8gdmDh5Ac6IWwHB3uLhSKWPt7n8XMexN4/bvf13E4RYwBhDrlpZzH1C5Sj6kLLvXnQRmIUwh6QqtSolRGuSsDR+cCYZCmaUCUS7Asqw34OGOqWuIAPT8JM5VA4f0PsWvrdpx9w3WoVA5DJUxdoBALNZzzlzdg+KxxvPP4dpQ/mvK5QzeydSoLsKZnUZ2edQfJZTUXA4SImqT3t05vFTA0PIAzzzoDmd68TnCi+lE2WS7MYtmyZbpPQBLq9G3jSdjyE85sZoMN98QgahZS+Sy+vO1BJPI9qFICxN1QmA7endH2gRIjnQFS3UFxCMEhqg6q00XMvbkXh559Dod/8gKkbcPMZgNEoLlSGmsaHM9u24pfWXMCFhb0Qob3nMyujBbvOgavrqI9ihdxEjMMk6E0P48NF2zAwYmPkEolA5EndU+n6tlgq4uRCmY6jfkPJvHMLX8LRp0NNxiiMYgQ1fkSFuZLWkwdW+gsT9gK0pGAkUBqZAlGLtmAU799O07/p++iZ+1a2IWCWwRp69J8GBXFIQYcycOH8g7JISnRqofbkYwOm8L6JffriH8iUjjIDuSx51+fw9M3bgRPJ2FQAcSytTjqLI8Tf6ivS30isJ60AGTVQa1QgjVXRO+pp+G0+zZh+LLL4RRmNRE6sIF1Kmhv0e6IfZHfENclpcU78XrwE+XSKB3NDg1h90NP4onP3YCZfQeQHMyDZ6kMxiAEFR+km+ML5aqBJwWUydIeCqoB2MWyJsqJG+9A/4UX+yQhxKoWn+8VW8QiB2WcUUTw2b84F2pG9vBdUgU3OzSMgy+8iicuvR7H//YlGPvN9eheswpGT7cGSbovBQeX3pkl4NQcWMWKfqYLITaJhY3Vt96G0t63YR+eBKd6QMPmh2eSSDB0me3cW/NnSaBqhd8UXBTqMB1u1R8Ke7v68xCWhbc2/RBvP/QksmMjyIwtRSKb9dZT6iUnjtSSYQx/Zj3ynzob9vyCVg3yjaJaQ2JgBKPXfhX7b/9T8HTav1eh8SPDmOviePbZHXjkgU1IdOXc4kjEPA1uwKqWcPFlV+B3v/RFFKtRRjMeoxl1MyrAJUlgZgKZJcNQwkZ1YhqVA4d8Vp18kPeXcPDeAw9j5e9/FatvvBmyVIUkI8VNOMUS8uf9OtKPbII99SHlx6G5EQGSjGP/u/vxxJbHYOaG3DggAgPtAnHKhzGyfCWS11Ffco2eF2mXZ3qiYQaBB8GHxqPykpfHJzIZIOs5kVBrMoQO3vn7u2H0DeK4a/8QYrYAxRIQtoDRN4TuT56Dqa2PgOdSupgWxYdkKgUjO4SBASJAsKpbb0UEmFIMmUy2s+DYZwyUltcOYvaQi/AiRuI+cds9yBXWD0cHPun+IXzwyAOoHp4EzJQuibnegqPrhHFvK0/8tLURpNqjEC0H3aOCqoDjCN2GUvhFgbeA97nBxWL2wE1fyzhf7toNI5mCPTOD8rvvgiXTWo20m3QkzPwSwDRcQka9Pna8epktWmoj+7UA91+Z8cDbTSSuWUsnLyeSlg2lDL0mQNzX0RQ33PR6UQA4Zulw1FzN0IO2mxPimkX3IXthpDNIDi9zU2jSOG0rOZz5ea067aphoRE64niwT6x8ew944KpdRKVTXNeuEufc65ZnvoMnkrBnZ9B79jqkV5wIsWBR3OVGiwCqP98HSHfBYjE8nYv7YuQIi4LZTsd19YeqQo67whrgQhvjRSFhbWYKuU+chhU3fguyRuA9AwgTTtVC6Y3/gGEmtWepsyFyzosBb4Sy7STXB77lmRnXiQodlNbSL9nXE28HI0IHI5vFkqs+j9EvfR08m4ejuW/qkJmlsyjtehnl/3nVDXC0W42jQAuA0KMObUBYz9uHwoxz2JUF5NeeiLXfvB5dy0e91R3XiNESFxk093Ddmrvw6f7NMr0w+4bglKua24oqJDpdJvXgmHz0XsCxAJ6jhGNxAJHAg1A6sdlRGY8ZakUlMNtGqr8P59z3F8iuHkNtrgJJHBSUejIoUQdsuIQhouhagPtMOAr2XEH3oRBYt7EFzHwehx7dhPkXn0Gyb3BR8IvtC2jrgdpQwh/2mK0uhnEDTrmMkc+cha7jlqJyaEaHq1LaPo7XgcuAFAgihJYUA4oyQbpPSRBMmP15TD3zQ0zc9+cwu2lZrLn/pzEfP2fJg+g1w/ggxg+OAi//lpj6eoubFjQDvFYKmI3Gvp5U7LTm5l2LzwwohxZEKdPzyuR0lm7crdNhUg1B64OUHrsTcfElwXI9QM3CxD/fhQ8fuB1GqsutB+jVVjR2h8zPziHJGYq2pVUlyU18dOhQswQfw3Fd5SG1+vAQEpxDKEdXn3LJJCrlEmZn53TdMM6TmFERnJntwuGXXsPPtvwIq675HOwK7QUyIOrcl1QLcO0BnRtSQWqhr0kNAGt2DoUXn8SHj/0jKm+8hETPgLt/wANP4xEBKM7/zl1346GHNmG4t0tz5dU39+B7Dz2MTHdOh79xvpwY0N3Tjaf+7Rn86LkXcOmF54EKfMT4e759F6anZ9Cbz+tdYVGyw5auGrertVrQGNKSmE2VHxvLLr8IPSev0Rx343jPnTWqQMEzSYVTKmHh/QMo73kd1ffegUGbHrrzOuxtiltzMuRxinMFnHHGqbjiqisxNz2NH3z/UUxNF5DJ1T2Fr09rwMkYarUq0kkDX/j81Rg7/nhs37YNzz33PLq7e70hw+DT6ZTDlq4eP1it1ka9Fs3IlOITKWCRMaNkx092HQOF4we/vumSeboLPJ3VkZ+7lBZvqGhzQ6lYhF0p6TA5092DZDodBN/G1Gu3bTsoF+Z0HMJSafT09MYlSRphVyo1YXLG3jIMc9RxbMXcvWtNnJTRDQ6Gxa/NRPxqpo2a3o8Xlcr6u7klrVx3N1hvr76mfXx6i1vseMGbbh3ARN/QsLfhhMplMV5GScUNk/apvWUqxXYanK+n3R1Rq7VuwaMlhm4zkY5j9ojVWgLd3B3ZLguNHo9WMwVVpaMHbLZTZIoMUp2d3FFiK23cqIdjqt2SUiioCLrQ1oprLPA26WlgzKi5+K86Ga/ua4M85IyxqlRqK5/82e5dnPMdhpkgMRSLraXFTgTHAngHhD5K4PWWhJGMssH5jsmDe3fpbEdKeSdtLVtc1I9iIkcNPDiJwFDRE2wZM+61Su8+lZB30gURgB86sHsn47g/lUoZMmjyoycSE1SEusQC9/VbRMrCNO6M2FGtCFsylTIYZ/dPffDOTm+nI7XbyCs2bjG5sTthJkwldaIenkgIeJuJtAJoBfd/Bty9o5RwzETCTHBztzVfu8Wzeapej9EfTi1bffIJUpnbml+O0cdTR7AxYZF4Pb57RL9ORL3FWEZKmPexFDE2mUweUBAXTx3c3/hsjvl66BsDK9esSfHEFtsR47Vqte2Hk8cafOPqGIFXZNSVYslkmpumsUsq++rpiQN76lgRsW6gPyvt7h4dyA4N3KGEdD+d1ZsT6p/OenWxCOBxE4nGcqyBK9+nszoi8z6dTVBUunlybuIbKBbbfTrb+DWoMzw2fpFhqJuEEOulVBmhv+LwByv/v9ymc3Cfmbt1hj6g5gavmNzYriTumZzYu6MVW7MHIn8M2Mjq39cOrTjldIOzyyDV+QpYCykp3tQV5aMBf0R63vIoXsKUw8AmGeO7odTzCnjq8MQ+7/N51+BFDfS/pZLXdSLgIocAAAAASUVORK5CYII=';
let tray = null;

/* 透明/无框窗口在部分 GPU 环境下渲染异常（整窗透明/不显示）→ 关闭硬件加速 */
app.disableHardwareAcceleration();
/* v0.1.0 卡死修复：关闭 Chromium 的「原生窗口遮挡检测」(CalculateNativeWinOcclusion)。
   浮窗长时间被别的窗口盖住 / 锁屏 / 休眠后，这个检测会把窗口判成 occluded 并停掉合成器重绘，
   解锁或露出后画面停在旧帧、点击也没反应 —— 就是用户说的「时间长不使用就卡死在这」。
   关掉之后合成器一直正常画，窗口永远保持可点可刷新。 */
try { app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion'); } catch (e) { }
/* v0.1.0 卡死自愈看门狗：主进程每 15 秒探活一次渲染层（executeJavaScript），连续两次没回应 → 自动重载页面；
   窗口重新露出/获得焦点/锁屏解锁/休眠恢复时，强制 invalidate 重绘一次，避免停在旧帧。 */
function __shTypingHold() { try { return Date.now() < (global.__typingHoldUntil || 0); } catch (e) { return false; } }
function __shNudge(w) {
  try {
    if (!w || w.isDestroyed()) return;
    if (!w.isVisible()) return;
    try { w.webContents.invalidate(); } catch (e0) { }
    /* 2026-12-28 光标修复：用户正在浮窗输入框打字时，show 事件的 moveTop/setAlwaysOnTop
       抖动可能让窗口瞬时失焦、光标消失。打字期间只重绘，不动 z 序/置顶层。 */
    /* 2026-12-29 右击菜单修复：nudge 只重绘，绝不再 moveTop/setAlwaysOnTop 抖 z 序——
       跑图后画廊/浮条周期性 moveTop 会把资源管理器右击菜单顶掉（菜单还没点就消失）。 */
    if (__shTypingHold()) return;
    /* 2026-12-28：菜单与浮窗同为 screen-saver 置顶层，谁后 moveTop 谁在前；
       浮窗被 nudge 顶起时若功能菜单正开着，必须把菜单再顶回浮窗前面（否则菜单下半截被浮窗盖住） */
    try { if (typeof menuWin !== 'undefined' && menuWin && !menuWin.isDestroyed() && menuWin.isVisible() && menuWin !== w) { menuWin.setAlwaysOnTop(true, 'screen-saver'); menuWin.moveTop(); } } catch (e3) { }
  } catch (e) { }
}
function __shHardReload(w, tag) {
  try {
    if (!w || w.isDestroyed()) return;
    console.log('[Watchdog] ' + tag + ' 渲染层无响应 → 自动重载自愈');
    try { w.webContents.forcefullyCrashRenderer(); } catch (e0) { }
    setTimeout(() => { try { if (w && !w.isDestroyed()) w.webContents.reloadIgnoringCache(); } catch (e1) { } }, 400);
  } catch (e) { }
}
function startRendererWatchdog(w, tag) {
  if (!w || w.isDestroyed()) return;
  let fails = 0, probing = false;
  w.__shProbeFails = 0;
  const timer = setInterval(async () => {
    try {
      if (!w || w.isDestroyed()) { clearInterval(timer); return; }
      if (!w.isVisible() || probing || w.__shReloading) return;
      probing = true;
      let alive = false;
      try {
        const r = await Promise.race([
          w.webContents.executeJavaScript('(window.__shAlive=(window.__shAlive||0)+1, window.__shAlive)', true),
          new Promise(res => setTimeout(() => res('__timeout__'), 5000))
        ]);
        alive = (typeof r === 'number');
      } catch (e) { alive = false; }
      probing = false;
      if (alive) { fails = 0; w.__shProbeFails = 0; return; }
      fails++; w.__shProbeFails = fails;
      if (fails >= 2) {
        fails = 0; w.__shProbeFails = 0;
        w.__shReloading = true;
        __shHardReload(w, tag);
        setTimeout(() => { try { if (w && !w.isDestroyed()) w.__shReloading = false; } catch (e) { } }, 6000);
      }
    } catch (e) { probing = false; }
  }, 15000);
  try { if (timer.unref) timer.unref(); } catch (e) { }
}

/* v0.1.0：单实例锁 —— 插件在桥断开的那一瞬间会再拉起一个桌面端，以前两个浮窗/浮条叠在一起互相挡点击
   （表现就是浮窗和浮条「老卡死、拖不动、点不了」）。第二个实例直接退出；已运行的实例把窗口唤到最前。 */
let __singleLockOk = true;
try { __singleLockOk = app.requestSingleInstanceLock(); } catch (e) { __singleLockOk = true; }
if (!__singleLockOk) { try { app.exit(0); } catch (e) { } try { process.exit(0); } catch (e) { } }
/* 2026-12-27 zombie fix: unified quit, force-exit 1.5s after app.quit so no windowless zombie blocks next launch */
function quitFloat() {
  try { app.isQuitting = true; } catch (e) { }
  try { app.quit(); } catch (e) { }
  setTimeout(() => { try { app.exit(0); } catch (e) { } try { process.exit(0); } catch (e) { } }, 1500);
}
try {
  app.on('second-instance', () => {
    try { if (app.isQuitting) { app.exit(0); return; } } catch (e) { }
    try {
      if (!win || win.isDestroyed()) { if (typeof createWindow === 'function') createWindow(); }
      else if (!collapsed && !ballMode && !__shTypingHold() && !win.isVisible()) { win.showInactive(); win.moveTop(); }
    } catch (e) { }
    /* 2026-12-29：浮条已显示不再 moveTop，避免抖 z 序顶掉系统右击菜单 */
  });
} catch (e) { }

/* v0.1.0：版本标识（edition.json）——不同分包按版本隐藏不支持的功能区/标签 */
const EDITION_FILE = path.join(__dirname, 'edition.json');
let APP_EDITION = 'all';
try { const __ed = JSON.parse(fs.readFileSync(EDITION_FILE, 'utf8')); if (__ed && typeof __ed.edition === 'string' && __ed.edition) APP_EDITION = __ed.edition; } catch (e) { }
ipcMain.on('get-edition-sync', (e) => { try { e.returnValue = APP_EDITION; } catch (err) { } });

const WS_PORT = Number(process.env.SHUAIHU_PANEL_PORT || 9528);
/* v0.1.0：浮窗跟着 Photoshop 走 —— 启动时先隐藏，等 PS 插件连上才显示；PS 进程退出后浮窗退出。 */
function psProcessRunning() {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq Photoshop.exe', '/NH'], { encoding: 'utf8', timeout: 3000, windowsHide: true });
      return /Photoshop\.exe/i.test(String(out || ''));
    }
    /* v0.1.0：macOS 上精确匹配 Photoshop 主程序（Contents/MacOS/Adobe Photoshop），避免 Creative Cloud 等带 "Adobe Photoshop" 字样的进程误判为还在运行 */
    if (process.platform === 'darwin') {
      try { execFileSync('pgrep', ['-f', 'Contents/MacOS/Adobe Photoshop'], { timeout: 3000, stdio: 'ignore' }); return true; } catch (e1) { return false; }
    }
    execFileSync('pgrep', ['-f', 'Adobe Photoshop'], { timeout: 3000, stdio: 'ignore' });
    return true;
  } catch (e) { return false; }
}
let psConnected = false;
let psEverConnected = false;
const WINDOW_W = 660;  /* v0.1.0：面板收窄（扩图/批量改图标按钮 + 长占位文案缩短），窗口从 700 收到 660，所有区同一宽度 */
const WINDOW_H = 172;          /* v1.6.6：绿色跑图键 58px + 四键行 32 + 功能行 32 + 状态行；窗口加高 14px */
const REFROW_H = 58;           /* v1.6.8：参考图行高度（激活时追加，含 4px 间距） */
let refRowOpen = false;        /* v1.6.8：参考图行是否展开（决定窗口是否加高） */
/* v1.7.4：恢复「浮窗面板上方三张候选效果图」——v1.6.6 把结果缩略图挪到独立画廊窗、
   主浮窗不再显示；用户要求面板上也要有（和历史窗一致）。加独立高度，不挤压下方功能行。 */
const CANDROW_H = 68;   /* v0.1.0：候选条做小一点（64px 条 + 4px 间隙，独立一条、不压面板；窗口不留多余空白） */
let candRowOpen = false;
let candRowShift = 0;          /* v0.1.0：结果缩略图行展开时窗口 y 的上移量（负值），收起时据此回到原位 */
/* v1.8.84：跑图进度明细行（当前节点 + 步数 + 节点列表 + 实时预览），跑图时展开 */
const PROGROW_H = 122;
let progRowOpen = false;
/* v1.9.65：SD 皮肤修图专属参数行（大模型/采样器/CFG/重绘幅度/尺寸迭代/步数/质量），只在 SD 区展开 */
const SDROW_H = 48;
let sdRowOpen = false;
/* v1.9.110：API·打光预设的参考图宫格（集成进浮窗）展开时额外加高 */
const LIGHTROW_H = 250;
let lightRowOpen = false;
/* v1.9.116：图像放大（Kandinsky）的独立参数行（创意/长边/颜色开关/方法/透明通道），进入该区展开 */
const UPROW_H = 40;
let upRowOpen = false;
/* v0.1.0：豆包扫码弹窗打开时临时加高窗口，完整显示扫码卡片（刷新二维码 / 显示浏览器窗口 / ＋添加账号 / 底部退出） */
const QRROW_H = 190;
let qrRowOpen = false;
/* v1.6.9：贴边收缩隐藏——拖到屏幕左/右边缘时缩成竖向小标签条，点标签展开 */
const COLLAPSE_W = 38;         /* 收缩后的窄条宽度 */
let collapsed = false;         /* 是否处于收缩态 */
let collapseEdge = 'left';     /* 贴的是左边缘还是右边缘 */
let collapseAnchorY = 0;       /* 收缩前窗口的 y，展开时回原位 */
/* v1.8.31：右键运行键 → 收成 LOGO 悬浮球（点球/右键球还原） */
const BALL_SIZE = 72;          /* 球的窗口边长（CSS 内容 64 + 圆角留白） */
/* v1.8.90：球模式跑图时横向扩成信息胶囊（左球右信息），高度不变 */
const BALL_RUN_W = 232;
const BALL_RUN_H = 72;
let ballRunWide = false;       /* 当前球窗口是否处于加宽信息态 */
let ballMode = false;
let ballPrevBounds = null;     /* 收球前的窗口位置尺寸，展开时原样恢复 */
const GALLERY_MAX_W = 560;
const GALLERY_MIN_W = 120;
const GALLERY_H = 96;           /* v1.5.7：画廊压扁一点，缩略图更紧凑 */
const POS_FILE = path.join(__dirname, '_panel_pos.json');
const ALPHA_FILE = path.join(__dirname, '_panel_alpha.json');   /* v1.6.3：浮窗底色不透明度 */
/* v1.7.1：历史任务窗口的贴边收缩（用户真正要贴边的是「历史任务」窗口，不是主浮窗） */
const HIST_POS_FILE = path.join(__dirname, '_history_pos.json');
const HIST_COLLAPSE_W = 32;      /* v1.9.70：历史窗口收缩后的竖条宽度（只比文字大一圈） */
const HIST_COLLAPSE_H = 116;     /* v1.9.70：左右贴边收缩后的竖条高度（刚好放下「≪ 任务列表」） */
let histCollapsed = false;
let histCollapseEdge = 'left';
let histRestoreBounds = null;    /* 收缩前的位置尺寸，展开时原样恢复 */
function loadAlpha() { try { return Math.max(20, Math.min(100, Number(JSON.parse(fs.readFileSync(ALPHA_FILE, 'utf8')).alpha) || 100)); } catch (e) { return 100; } }
function applyAlpha() {
  const a = loadAlpha() / 100;
  for (const w of [win, galleryWin]) {
    if (w && !w.isDestroyed()) w.webContents.send('panel-alpha', a);
  }
}

/* ── v1.6.7：面板缩放（对照竞品「软件设置→显示比例 70%~125%」）── */
const ZOOM_FILE = path.join(__dirname, '_panel_zoom.json');
function loadZoom() { try { const v = Number(JSON.parse(fs.readFileSync(ZOOM_FILE, 'utf8')).zoom); return (v >= 70 && v <= 125) ? v : 100; } catch (e) { return 100; } }
function applyZoom() {
  const z = loadZoom() / 100;
  for (const w of [win, galleryWin, menuWin, libWin]) {
    if (w && !w.isDestroyed()) { try { w.webContents.send('panel-zoom', z); } catch (e) { } }
  }
}

/* ── v1.9.113：「选区常显 · 不抢 PS 焦点」──────────────────────────────────
   根因：Electron 浮窗一旦被点击激活，Photoshop 就退到后台；PS 只在自己是前台
   窗口时才绘制选区虚线（蚂蚁线），所以「一点浮窗选区就看不见了」。羽境/飞鱼是
   UXP 面板长在 PS 进程里，不存在这个问题。
   做法：用 Electron 的 setFocusable(false)（Windows 上即 WS_EX_NOACTIVATE）。
   窗口照常显示、照常接收鼠标点击，但点击不会激活窗口 → PS 保持前台 → 虚线选区
   一直在。只有点到输入框/下拉框（需要键盘）时，渲染层发 panel-focusable=true，
   主进程临时 setFocusable(true)+focus()；输入框失焦或窗口失焦时发 false，
   Windows 会把前台交还给上一个窗口（Photoshop），虚线随之恢复。
   浮窗顶栏「选区常显」按钮可开关（存 _panel_nofocus.json），关掉=旧行为。 */
const NOFOCUS_FILE = path.join(__dirname, '_panel_nofocus.json');
function loadNoFocus() { try { return JSON.parse(fs.readFileSync(NOFOCUS_FILE, 'utf8')).on !== false; } catch (e) { return true; } }
let NO_FOCUS = loadNoFocus();
function saveNoFocus() { try { fs.writeFileSync(NOFOCUS_FILE, JSON.stringify({ on: !!NO_FOCUS })); } catch (e) { } }
function applyNoFocusTo(w, focusable) {
  if (!w || w.isDestroyed()) return;
  try { w.setFocusable(!!focusable); } catch (e) { }
  /* v0.1.0：窗口被临时激活后 Windows 会把任务栏按钮加回来，每次切换焦点都重新跳过任务栏 */
  try { w.setSkipTaskbar(true); } catch (e) { }
}
/* v1.9.118：把前台还给 Photoshop —— 浮窗点输入框/下拉框打字时会临时激活浮窗（PS 退后台、蚂蚁线消失），
   打完失焦后只 setFocusable(false) 并不会让 Windows 自动激活 PS，所以调用 bin/psfocus.exe 显式
   SetForegroundWindow(PS 主窗口)。实测：前台为其它程序时调用后前台立刻回到 Photoshop。 */
const PSFOCUS_EXE = path.join(__dirname, 'bin', 'psfocus.exe');
function refocusPhotoshop() {
  try {
    if (!fs.existsSync(PSFOCUS_EXE)) return;
    const cp = spawn(PSFOCUS_EXE, [], { detached: true, stdio: 'ignore', windowsHide: true });
    cp.on('error', () => { }); cp.unref();
  } catch (e) { }
}
function applyNoFocusAll() { applyNoFocusTo(win, !NO_FOCUS); applyNoFocusTo(barWin, !NO_FOCUS); }
/* ── v1.9.78：设置页「显示桌面浮窗」开关（_panel_visible.json，默认开）。
   关：立即隐藏浮窗，启动 / 插件唤起时也不再自动弹出，只留选区浮条；托盘图标仍可手动临时显示。── */
const FLOAT_VIS_FILE = path.join(__dirname, '_panel_visible.json');
function loadFloatVisible() { try { return JSON.parse(fs.readFileSync(FLOAT_VIS_FILE, 'utf8')).visible !== false; } catch (e) { return true; } }
let floatVisible = loadFloatVisible();
function saveFloatVisible() { try { fs.writeFileSync(FLOAT_VIS_FILE, JSON.stringify({ visible: !!floatVisible })); } catch (e) { } }
function showFloatWindow(activate) {
  if (!accountLogged) { try { enterGateMode(); } catch (e) { } return; }
  if (!win || win.isDestroyed()) { createWindow(); return; }
  try { win.setAlwaysOnTop(true, 'screen-saver'); } catch (e) { }
  if (activate && !NO_FOCUS) { win.show(); win.focus(); win.moveTop(); }
  else { win.showInactive(); win.moveTop(); }
  try { win.setSkipTaskbar(true); } catch (e) { }
}
ipcMain.on('get-float-visible', (e) => { e.returnValue = !!floatVisible; });
ipcMain.on('set-float-visible', (_e, on) => {
  floatVisible = !(on === false || on === '0' || on === 0);
  saveFloatVisible();
  if (!floatVisible) { try { if (win && !win.isDestroyed()) win.hide(); } catch (e) { } }
  else { showFloatWindow(false); }
});
/* v1.9.118：托盘显示/隐藏浮窗——选区常显开启时不激活浮窗（PS 保持前台） */
function toggleFloatVisible() {
  if (!accountLogged) { try { enterGateMode(); } catch (e) { } return; }
  if (!win || win.isDestroyed()) { createWindow(); return; }
  if (win.isVisible()) { win.hide(); return; }
  try { win.setAlwaysOnTop(true, 'screen-saver'); } catch (e) { }
  if (NO_FOCUS) { win.showInactive(); win.moveTop(); } else { win.show(); win.focus(); win.moveTop(); }
  try { win.setSkipTaskbar(true); } catch (e) { }
}
ipcMain.handle('nofocus-get', () => ({ on: !!NO_FOCUS }));
ipcMain.on('nofocus-set', (_e, on) => {
  NO_FOCUS = !!on; saveNoFocus();
  applyNoFocusAll();
  /* 打开选区常显时若浮窗正拿着焦点，立刻把前台还给 PS */
  if (NO_FOCUS) { try { if (win && !win.isDestroyed() && win.isFocused()) setTimeout(refocusPhotoshop, 20); } catch (e) { } }
  for (const w of [win, barWin, settingsWin]) {
    if (w && !w.isDestroyed()) { try { w.webContents.send('nofocus-state', { on: !!NO_FOCUS }); } catch (e) { } }
  }
});
ipcMain.on('nofocus-get-sync', (e) => { e.returnValue = !!NO_FOCUS; });
/* v0.1.0：渲染层「正在输入框里打字」心跳（每 350ms 一次）→ 记下打字保护截止时间；期间忽略一切 focusable=false / 还焦点给 PS 的请求 */
ipcMain.on('panel-typing', (_e, t) => { try { global.__typingHoldUntil = Math.max(global.__typingHoldUntil || 0, Date.now() + 2500); } catch (e) { } }); /* 2026-12-28: 1.5s->2.5s, covers a transient blur/refocus so a stale focusable(false) cannot kill the caret mid-typing */
ipcMain.on('panel-focusable', (e, need) => {
  if (!NO_FOCUS) return;
  const w = (barWin && !barWin.isDestroyed() && e.sender === barWin.webContents) ? barWin
    : ((win && !win.isDestroyed() && e.sender === win.webContents) ? win : null);
  if (!w) return;
  try {
    if (need) {
      /* v0.1.0 修复打字光标老消失：记住最近一次「点输入框要焦点」的时间，紧随其后的 false（渲染层旧定时器/抖动）直接忽略 */
      global.__panelFocusW = w; global.__panelFocusAt = Date.now();
      global.__panelFocusGen = (global.__panelFocusGen || 0) + 1;
      const gen = global.__panelFocusGen;
      w.setFocusable(true);
      try { w.setSkipTaskbar(true); } catch (e0) { }
      try { if (!w.isFocused()) w.focus(); } catch (e0) { }
      try { w.setSkipTaskbar(true); } catch (e0) { }
      /* 2026-12-28 光标修复：点输入框后 focus() 偶尔没落地（前台锁/时序），150ms 后补一次；
         只补这一次且生成号未变（期间没收到 false）才补，用户点去 PS 后不会再抢。 */
      setTimeout(() => {
        try {
          if (global.__panelFocusGen !== gen) return;
          if (w && !w.isDestroyed() && w.isVisible() && !w.isFocused() && Date.now() - (global.__panelFocusAt || 0) < 1200) w.focus();
        } catch (e0) { }
      }, 150);
    } else {
      if (Date.now() < (global.__typingHoldUntil || 0)) return;   /* 用户正在输入框里打字：绝不还焦点给 PS，别把光标弹走 */
      if (global.__panelFocusW === w && Date.now() - (global.__panelFocusAt || 0) < 700) return;  /* 刚点完输入框的抖动，别抢走焦点 */
      global.__panelFocusGen = (global.__panelFocusGen || 0) + 1;
      const gen = global.__panelFocusGen;
      const wasFocused = w.isFocused();
      w.setFocusable(false);
      /* 失焦/点非输入控件时，若浮窗原本拿着焦点，立刻把前台还给 PS（选区蚂蚁线恢复显示）。
         v0.1.0：延后 40ms 再确认浮窗此刻仍在前台才抢焦点——若用户其实点到 PS 里（如 UXP 插件输入框），
         绝不调用 psfocus.exe，否则会把 PS 内输入框的光标打掉。
         2026-12-28 光标修复：延迟触发时必须复检——期间用户又点回输入框（生成号变了）
         或正在打字（typingHold）就绝不 psfocus，旧逻辑只看 isFocused 会把刚回来的光标再打掉。 */
      /* 2026-12-29 输入法修复：不再调用 psfocus.exe 主动把前台切回 PS。
         Windows 输入法的中/英文状态按前台窗口线程分别记忆，浮窗里是英文、
         PS 线程记着中文时，代码主动 SetForegroundWindow(PS) 就会把任务栏
         输入法从英文翻成中文（跑图后最明显）。现在只 setFocusable(false)，
         不主动切换前台窗口，输入法状态保持用户当前的样子；用户点回 PS 时
         由系统自然激活。代价：打完字点浮窗按钮后选区蚂蚁线要等点回 PS 才恢复。 */
      void wasFocused; void gen;
    }
  } catch (err) { }
});

/* ── v1.6.7：功能视图顺序/显隐（对照竞品「功能展示」可拖拽排序+勾选）── */
const FNS_FILE = path.join(__dirname, '_panel_fns.json');
const DEFAULT_FN_ORDER = ['removebg','layersplit','generate','upscale','h3restore','aiupscale','mossxitu','yifu','qwenall','ronghe','apiedit2']; /* 2026-12-28：重绘/移除、指令改图、移除三区已退役 */
function loadFns() {
  try {
    const o = JSON.parse(fs.readFileSync(FNS_FILE, 'utf8'));
    /* v1.8.8：老用户已有的 _panel_fns.json 不含新入口，这里补齐，保证功能菜单能看到新项。 */
    if (o && Array.isArray(o.order) && o.order.length) {
      /* v1.8.69：老「API编辑」已移除，清掉本地顺序文件里的残留，避免菜单又冒出来 */
      o.order = o.order.filter(k => k !== 'apiedit');
      /* 2026-12-28：重绘/移除(locedit)、指令改图(edit)、移除(removeobject)已移除，清掉顺序/隐藏残留防复活 */
      o.order = o.order.filter(k => k !== 'locedit' && k !== 'edit' && k !== 'removeobject');
      o.order = o.order.filter(k => k !== 'expand');   /* v1.9.69：扩图已并入重绘/移除面板，不再出现在功能菜单 */
      o.order = o.order.filter(k => k !== 'apigen');   /* v1.9.112：API·局部改图已移除，统一用 API编辑（新） */
      if (!o.order.includes('apiedit2')) o.order.push('apiedit2');
      /* v1.8.80：已移除「重绘·提示词」，清掉老用户顺序文件里的残留，避免菜单又冒出来 */
      o.order = o.order.filter(k => k !== 'redrawprompt');
      /* v1.9.0：图像拆层插到「移除背景」后面，老用户升级后也能在菜单看到 */
      if (!o.order.includes('layersplit')) {
        const li = o.order.indexOf('removebg');
        if (li >= 0) o.order.splice(li + 1, 0, 'layersplit'); else o.order.push('layersplit');
      }
      /* v1.8.77：H3 高清修复插到「高清放大」后面，老用户升级后也能在菜单看到 */
      if (!o.order.includes('h3restore')) {
        const i = o.order.indexOf('upscale');
        if (i >= 0) o.order.splice(i + 1, 0, 'h3restore'); else o.order.push('h3restore');
      }
      /* v1.9.123：颜色恢复不再作为独立功能区出现在功能菜单（改用每区都有的「颜色恢复」快捷按钮） */
      o.order = o.order.filter(k => k !== 'colorrestore');
      /* Qwen全能编辑插到「精修衣服」后面，老用户升级后也能在菜单看到 */
      if (!o.order.includes('qwenall')) {
        const i = o.order.indexOf('yifu');
        if (i >= 0) o.order.splice(i + 1, 0, 'qwenall'); else o.order.push('qwenall');
      }
      for (const k of DEFAULT_FN_ORDER) if (!o.order.includes(k)) o.order.push(k);
      if (!Array.isArray(o.hidden)) o.hidden = [];
      o.hidden = o.hidden.filter(k => k !== 'apiedit' && k !== 'locedit' && k !== 'edit' && k !== 'removeobject');
      return o;
    }
  } catch (e) { }
  return { order: DEFAULT_FN_ORDER.slice(), hidden: [] };
}
function saveFns(cfg) { try { fs.writeFileSync(FNS_FILE, JSON.stringify(cfg)); } catch (e) { } }
function applyFns() {
  const cfg = loadFns();
  for (const w of [win, galleryWin]) {
    if (w && !w.isDestroyed()) { try { w.webContents.send('panel-fns', cfg); } catch (e) { } }
  }
}

/* ── v1.6.7：跑图日志缓冲（对照竞品「命令行日志」面板）── */
/* v1.8.30：日志缓冲从 200 加到 1400 行 —— 接入 ComfyUI 引擎日志后一次跑图
   就有上百行（模型加载 / 节点执行 / 采样进度），200 行会被冲掉。
   推送改成 120ms 防抖：引擎日志一秒可能来几十行，逐行 send 整表会卡住设置窗。 */
const LOG_MAX = 1400;
let runLogs = [];                 /* {t, kind, text} */
let logNotifyTimer = null;
function nowStamp() {
  const t = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}`;
}
function notifyLog() {
  if (logNotifyTimer) return;
  logNotifyTimer = setTimeout(() => {
    logNotifyTimer = null;
    if (settingsWin && !settingsWin.isDestroyed()) {
      try { settingsWin.webContents.send('run-log', runLogs); } catch (e) { }
    }
  }, 120);
}
function pushLog(kind, text, at) {
  runLogs.push({ t: at || nowStamp(), kind: kind || 'info', text: String(text || '') });
  if (runLogs.length > LOG_MAX) runLogs = runLogs.slice(runLogs.length - LOG_MAX);
  notifyLog();
}

/* ── v1.8.30：ComfyUI 引擎日志 ───────────────────────────────────────
   用户要「像 ComfyUI 控制台那样」的详细信息（模型加载 8262MB、[WARNING]、
   0%/50%/100% 采样进度、Prompt executed in 52.33 seconds）。
   这些行是 ComfyUI 自己的 stdout/stderr，工作台启动器把它们逐行落进
   <工作台>/logs/engine.log 与 engine-error.log（行首带 [HH:MM:SS]）。
   8177 后端没有日志接口，所以这里直接对这两个文件做增量 tail：
   记住字节偏移、只读新增部分、进度行原地替换，不重复也不丢。 */
const ENGINE_TAILS = [
  { name: 'engine-error.log', firstCap: 96 * 1024 },
  { name: 'engine.log', firstCap: 48 * 1024 }
];
let engineRoot = '';
let engineTails = null;
let engineTimer = null;
let engineRetryAt = 0;

const PANEL_CONF_FILE = path.join(__dirname, '_panel_conf.json');
let panelConf = (() => { try { return JSON.parse(fs.readFileSync(PANEL_CONF_FILE, 'utf8')) || {}; } catch (e) { return {}; } })();
function savePanelConf() { try { fs.writeFileSync(PANEL_CONF_FILE, JSON.stringify(panelConf, null, 1), 'utf8'); } catch (e) { } }

const PS_EXE = 'power' + 'shell.exe';
function psQuery(command) {
  if (process.platform !== 'win32') return '';
  try {
    return String(execFileSync(PS_EXE,
      ['-NoProfile', '-NonInteractive', '-Command', command],
      { windowsHide: true, encoding: 'utf8', timeout: 8000 })).trim();
  } catch (e) { return ''; }
}

/* 8177 后端是谁在跑？拿到 PID 才能顺出 node.exe 的位置 */
function findBackendPid() {
  if (process.platform !== 'win32') return 0;
  try {
    const out = execFileSync('netstat', ['-ano', '-p', 'tcp'], { windowsHide: true, encoding: 'utf8', timeout: 6000 });
    for (const line of String(out).split(/\r?\n/)) {
      if (!/:8177\s/.test(line) || !/LISTENING/i.test(line)) continue;
      const cols = line.trim().split(/\s+/);
      const pid = Number(cols[cols.length - 1]);
      if (pid > 0) return pid;
    }
  } catch (e) { }
  return 0;
}

/* 工作台根目录：<root>\runtime\node\node.exe 在跑 backend\src\server.js */
function resolveEngineRoot() {
  if (process.platform !== 'win32') { try { return WORKBENCH_DIR || ''; } catch (e) { return ''; } }
  const pid = findBackendPid();
  if (!pid) return '';
  const exePath = psQuery(`(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).Path`);
  if (exePath) {
    const dir = path.dirname(exePath);
    if (/[\\/]runtime[\\/]node$/i.test(dir)) return path.dirname(path.dirname(dir));
  }
  const cmdline = psQuery(`(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`);
  const m = cmdline.match(/([A-Za-z]:\\[^"]*?)[\\/]backend[\\/]src[\\/]server\.js/i);
  if (m) return m[1];
  return '';
}

function engineLogDir() {
  if (panelConf.engineLogDir) return panelConf.engineLogDir;
  return engineRoot ? path.join(engineRoot, 'logs') : '';
}

/* 只读新增字节；首次只读尾部 firstCap，避免把几 MB 历史全灌进来 */
function readNewLines(full, st, firstCap) {
  let stat;
  try { stat = fs.statSync(full); } catch (e) { return []; }
  let start = st.offset;
  let first = false;
  if (!st.inited) { st.inited = true; first = true; start = Math.max(0, stat.size - firstCap); }
  else if (stat.size < st.offset) { start = 0; st.pending = ''; }
  if (stat.size <= start) { st.offset = stat.size; st.firstBatch = false; return []; }
  const len = Math.min(stat.size - start, 512 * 1024);
  const buf = Buffer.allocUnsafe(len);
  let fd = null;
  try {
    fd = fs.openSync(full, 'r');
    fs.readSync(fd, buf, 0, len, start);
  } catch (e) { return []; }
  finally { try { if (fd !== null) fs.closeSync(fd); } catch (e) { } }
  st.offset = start + len;
  const text = st.pending + buf.toString('utf8');
  const parts = text.split(/\r\n|\r|\n/);
  st.pending = parts.pop() || '';
  if (st.pending.length > 8000) st.pending = st.pending.slice(-2000);
  if (first && start > 0) parts.shift();   /* 从文件中间切开，第一行是半截 */
  st.firstBatch = first;
  const lines = parts.filter(Boolean);
  /* 首读只带回尾部：几 MB 历史对用户没用，还会把设置窗刷爆 */
  return first ? lines.slice(-160) : lines;
}

/* 引擎日志一行 → {t, kind, text}；启动噪音（几百行节点清单）直接丢掉 */
function parseEngineLine(raw) {
  /* 引擎日志带 ANSI 颜色码（\u001b[32m[INFO]\u001b[0m），不剥掉在 HTML 里就是乱码 */
  let text = String(raw || '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/\s+$/, '');
  if (!text.trim()) return null;
  /* 启动器加一层 [HH:MM:SS]，ComfyUI 自己的 logger 有时再加一层，剥到干净为止 */
  let t = '';
  for (let i = 0; i < 3; i++) {
    const m = text.match(/^\[(\d{1,2}:\d{2}:\d{2})\]\s*/);
    if (!m) break;
    if (!t) t = m[1];
    text = text.slice(m[0].length);
  }
  if (!text.trim()) return null;
  /* 启动噪音：节点清单、模块加载、python 库路径，一次几百行，对排查没帮助 */
  if (/-\s+TE /.test(text)) return null;
  if (/成功加载节点模块|Already imported|Import times for custom nodes/i.test(text)) return null;
  if (/^\[llama-cpp-python\]/.test(text)) return null;
  if (/^[-•]\s+\S+ \([A-Za-z0-9_]+\)\s*$/.test(text)) return null;
  if (/^Total VRAM|^Set vram state/i.test(text)) return null;
  if (/^\[?VHS_/.test(text)) return null;
  if (/^\[INFO\] Adding extra search path/.test(text)) return null;
  if (/^Prestartup times for custom nodes/.test(text)) return null;
  if (/^\[INFO\]\s+\d+(\.\d+)? seconds:/.test(text)) return null;
  if (/^\[INFO\] Found comfy_kitchen backend/.test(text)) return null;
  if (/^warnings\.warn\(/.test(text)) return null;
  if (/^\[INFO\]\s*$/.test(text)) return null;
  if (text.length > 700) text = text.slice(0, 700) + '…';

  let kind = 'eng';
  if (/\d+%\s*\|/.test(text) || /\|\s*\d+\/\d+\s*\[/.test(text)) kind = 'prog';
  else if (/\b(ERROR|CRITICAL)\b|\bTraceback\b|\bException\b|\bFAILED\b/.test(text)) kind = 'err';
  else if (/\bWARNING\b|\bWARN\b|⚠/.test(text)) kind = 'warn';
  return { t: t, kind: kind, text: text };
}

/* 同一次运行内时间单调递增；从末尾往前遇到时间倒退，说明前面是上一次启动的旧日志 */
function trimToLastRun(items) {
  let start = 0;
  for (let i = items.length - 2; i >= 0; i--) {
    const a = items[i].t, b = items[i + 1].t;
    if (a && b && a > b) { start = i + 1; break; }
  }
  return items.slice(start);
}

/* 采样进度是一行一行刷的，原地替换上一条，别把日志刷成 100 行进度 */
function pushEngineItem(item) {
  if (item.kind === 'prog') {
    const last = runLogs[runLogs.length - 1];
    if (last && last.kind === 'prog') {
      last.text = item.text;
      if (item.t) last.t = item.t;
      notifyLog();
      return;
    }
  }
  pushLog(item.kind, item.text, item.t || undefined);
}

/* v1.8.32：把引擎最新一行推给浮窗底部信息行（只需一条，用户要的是「现在在干嘛」）。
   设置窗仍然拿整份 runLogs；这里单独开一条轻量通道，避免每 900ms 重发上千行。 */
let lastEngineLive = null;
function broadcastEngineLive(item) {
  if (!item || !item.text) return;
  lastEngineLive = { t: item.t || nowStamp(), kind: item.kind || 'eng', text: item.text };
  for (const w of [win, galleryWin]) {
    if (!w || w.isDestroyed()) continue;
    try { w.webContents.send('engine-live', lastEngineLive); } catch (e) { }
  }
}

function pollEngineLogs() {
  const dir = engineLogDir();
  if (!dir) {
    if (Date.now() < engineRetryAt) return;
    engineRetryAt = Date.now() + 60000;
    engineRoot = resolveEngineRoot();
    if (engineRoot) { panelConf.engineRoot = engineRoot; savePanelConf(); }
    return;
  }
  if (!engineTails) {
    engineTails = new Map();
    for (const item of ENGINE_TAILS) engineTails.set(item.name, { offset: 0, inited: false, pending: '', firstBatch: false });
  }
  let batch = [];
  for (const item of ENGINE_TAILS) {
    const st = engineTails.get(item.name);
    const lines = readNewLines(path.join(dir, item.name), st, item.firstCap);
    let parsed = lines.map(parseEngineLine).filter(Boolean);
    if (st.firstBatch) parsed = trimToLastRun(parsed);
    batch = batch.concat(parsed);
  }
  /* stdout 与 stderr 分别落在两个文件里，交错读出来会让日志页乱序 —— 统一按时间排 */
  batch.sort((a, b) => String(a.t || '00:00:00').localeCompare(String(b.t || '00:00:00')));
  for (const it of batch) { pushEngineItem(it); broadcastEngineLive(it); }
}

function startEngineTail() {
  if (engineTimer) return;
  if (panelConf.engineRoot && !engineRoot) engineRoot = panelConf.engineRoot;
  pollEngineLogs();
  engineTimer = setInterval(() => { try { pollEngineLogs(); } catch (e) { } }, 900);
  if (engineTimer.unref) engineTimer.unref();
}
ipcMain.on('engine-log-info', (e) => {
  e.returnValue = { dir: engineLogDir(), root: engineRoot, ok: !!engineLogDir() };
});
ipcMain.on('engine-log-dir', (_e, dir) => {
  panelConf.engineLogDir = String(dir || '');
  savePanelConf();
  engineTails = null;
  engineRetryAt = 0;
});

/* ── v1.6.7：历史跑图结果（对照羽境「任务列表」+ runninghub 深色科技风）──
   每次生成完成（busy true→false 且产出候选图）时保存一条记录，持久化到磁盘。 */
const HISTORY_FILE = path.join(__dirname, '_panel_history.json');
const HISTORY_MAX = 50;
/* v0.1.0：历史缩略图瘦身 —— 旧版把整张结果图（每张 3~12MB 的 base64）直接塞进 _panel_history.json，
   50 条记录让文件涨到 150MB+：每次跑完 saveHistory 都在主进程同步 JSON.stringify + writeFileSync，
   整窗卡死、拖不动点不了。现在：原图存到 _hist_images/ 文件，内存/JSON 里只留 ≤420px 的 JPEG 缩略图；
   预览/回填时再按文件还原原图。 */
const HIST_IMG_DIR = path.join(__dirname, '_hist_images');
const HIST_THUMB_MAX = 420;
const HIST_THUMB_KEEP_CHARS = 40000;   /* dataUrl 超过约 30KB 就视为「整图」→ 迁移时瘦身 */
let runHistory = loadHistory0();
let __histMigrating = false, __histSaveT = null, __histSaving = false, __histDirty = false;
function loadHistory0() {
  try { const a = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8')); if (Array.isArray(a)) return a; } catch (e) { }
  return [];
}
function histMimeExt(mime) { return /png/i.test(mime) ? 'png' : /webp/i.test(mime) ? 'webp' : 'jpg'; }
function histThumbFromDataUrl(dataUrl) {
  try {
    const img = nativeImage.createFromDataURL(dataUrl);
    if (!img || img.isEmpty()) return '';
    const sz = img.getSize();
    if (!sz || !sz.width) return '';
    /* 统一转 JPEG（体积约为同尺寸 PNG 的 1/8），整图原样另存在 _hist_images/ 下 */
    const small = sz.width > HIST_THUMB_MAX ? img.resize({ width: HIST_THUMB_MAX, quality: 'good' }) : img;
    if (sz.width <= HIST_THUMB_MAX && /^data:image\/jpe?g/i.test(dataUrl)) return dataUrl;
    const jpg = small.toJPEG(82);
    return jpg && jpg.length ? ('data:image/jpeg;base64,' + jpg.toString('base64')) : (small.toDataURL() || '');
  } catch (e) { return ''; }
}
function histSaveFullImage(dataUrl, name) {
  try {
    const m = /^data:image\/([a-z0-9.+-]+);base64,(.*)$/i.exec(String(dataUrl || ''));
    if (!m) return '';
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length) return '';
    try { fs.mkdirSync(HIST_IMG_DIR, { recursive: true }); } catch (e0) { }
    const file = String(name || ('h' + Date.now() + '_' + Math.floor(Math.random() * 1e6))) + '.' + histMimeExt(m[1]);
    fs.writeFileSync(path.join(HIST_IMG_DIR, file), buf);
    return file;
  } catch (e) { return ''; }
}
function histFullDataUrlOf(thumb) {
  try {
    if (!thumb) return '';
    if (thumb.file) {
      const p = path.join(HIST_IMG_DIR, path.basename(String(thumb.file)));
      if (fs.existsSync(p)) {
        const b = fs.readFileSync(p);
        const ext = path.extname(p).slice(1).toLowerCase();
        const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
        return 'data:' + mime + ';base64,' + b.toString('base64');
      }
    }
    return thumb.dataUrl || '';
  } catch (e) { return (thumb && thumb.dataUrl) || ''; }
}
/* 历史窗/预览窗手里只有小缩略图 dataUrl 时，按它反查 _hist_images/ 下的整图并还原（回填/另存/复制用） */
function histRestoreDataUrl(dataUrl) {
  try {
    const u = String(dataUrl || '');
    if (!u || u.length > HIST_THUMB_KEEP_CHARS) return u;   /* 本身已是整图 */
    for (const h of (runHistory || [])) {
      for (const t of (h.thumbs || [])) {
        if (t && t.file && t.dataUrl === u) { const f = histFullDataUrlOf(t); if (f) return f; }
      }
    }
  } catch (e) { }
  return dataUrl;
}
function histShrinkThumb(t, id, idx) {
  try {
    if (!t || !t.dataUrl) return false;
    if (String(t.dataUrl).length <= HIST_THUMB_KEEP_CHARS) return false;
    const file = histSaveFullImage(t.dataUrl, (id || 'h') + '_' + idx);
    const small = histThumbFromDataUrl(t.dataUrl);
    if (!small) return false;
    if (file) t.file = file;
    t.dataUrl = small;
    return true;
  } catch (e) { return false; }
}
/* 异步落盘（防抖 + 先写临时文件再改名），绝不再同步阻塞主进程 */
function saveHistory() {
  __histDirty = true;
  if (__histMigrating) return;
  if (__histSaveT) return;
  __histSaveT = setTimeout(() => { __histSaveT = null; flushHistorySave(); }, 350);
}
function flushHistorySave() {
  if (__histSaving || !__histDirty || __histMigrating) return;
  __histDirty = false; __histSaving = true;
  let json = '';
  try { json = JSON.stringify(runHistory); } catch (e) { json = ''; }
  const tmp = HISTORY_FILE + '.tmp';
  const done = () => {
    __histSaving = false;
    if (__histDirty && !__histMigrating && !__histSaveT) __histSaveT = setTimeout(() => { __histSaveT = null; flushHistorySave(); }, 200);
  };
  if (!json) { done(); return; }
  fs.promises.writeFile(tmp, json, 'utf8')
    .then(() => fs.promises.rename(tmp, HISTORY_FILE))
    .then(done, () => { try { fs.writeFileSync(HISTORY_FILE, json); } catch (e) { } done(); });
}
/* 启动后（延迟 1.5s）分批把旧历史里的整图搬去 _hist_images/ 并缩成小图，每批只占主线程 ≤60ms */
function migrateHistoryHeavyThumbs() {
  try {
    if (!Array.isArray(runHistory) || !runHistory.length) return;
    const jobs = [];
    runHistory.forEach((h) => (h.thumbs || []).forEach((t, ti) => { if (t && t.dataUrl && String(t.dataUrl).length > HIST_THUMB_KEEP_CHARS) jobs.push({ h: h, t: t, ti: ti }); }));
    if (!jobs.length) return;
    __histMigrating = true;
    let changed = false;
    const step = () => {
      const t0 = Date.now();
      while (jobs.length && Date.now() - t0 < 60) {
        const j = jobs.shift();
        try { if (histShrinkThumb(j.t, j.h.id, j.ti)) changed = true; } catch (e) { }
      }
      if (jobs.length) { setTimeout(step, 20); return; }
      __histMigrating = false;
      if (changed) {
        __histDirty = true;
        if (historyWin && !historyWin.isDestroyed()) { try { historyWin.webContents.send('history-data', runHistory); } catch (e) { } }
      }
      flushHistorySave();
    };
    setTimeout(step, 1500);
  } catch (e) { __histMigrating = false; }
}

/* v1.7.3：候选图签名跟踪——修复「历史缩略图总是显示最旧的同一张」。
   根因：PS 端 loceditVariants / vgroup.items 会跨轮次累积候选图，
   旧代码 saveHistoryEntry 固定取 cands.slice(0,4)（数组头部 = 最旧图），
   导致不同时间的多条历史缩略图完全相同，且不是本次跑出的成片。
   修复：记录已入历史的图签名，每次只取「本次新增」的候选图作为缩略图。 */
function candSig(c) {
  const u = (c && c.dataUrl) || '';
  return u.length + ':' + u.slice(0, 256);
}
let __savedCandSigs = [];

/* v1.7.3：一次性迁移旧历史——启动时把「反复存同一张旧缩略图」的记录
   修正为「该轮真正新增的图」。按时间正序扫描，全局见过就跳过，
   无新图的重复条目直接丢弃。只运行一次（迁完写回磁盘）。 */
function migrateHistoryThumbs() {
  try {
    if (!Array.isArray(runHistory) || !runHistory.length) return;
    const seen = new Set();
    const kept = [];
    let changed = false;
    const sorted = runHistory.slice().sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
    sorted.forEach(h => {
      const fresh = [];
      const allSigs = [];
      (h.thumbs || []).forEach(t => {
        const s = candSig(t);
        allSigs.push(s);
        if (!seen.has(s)) { fresh.push(t); seen.add(s); }
      });
      if (!fresh.length) { changed = true; return; }   /* 全是旧图：重复条目，丢弃 */
      if (fresh.length !== (h.thumbs || []).length) changed = true;
      const freshSigs = fresh.map(candSig);
      h.thumbs = fresh;
      h.count = fresh.length;
      h._allSigs = allSigs;
      h._sig = freshSigs.join('|') + '#' + fresh.length;
      kept.push(h);
    });
    if (changed) {
      runHistory = kept.reverse();   /* 数组约定：最新在前 */
      saveHistory();
    }
  } catch (e) { }
}
migrateHistoryThumbs();
migrateHistoryHeavyThumbs();

function initSavedCandSigs() {
  const set = new Set();
  try {
    (runHistory || []).forEach(h => {
      (h._allSigs || []).forEach(s => set.add(s));
      (h.thumbs || []).forEach(t => set.add(candSig(t)));
    });
  } catch (e) { }
  __savedCandSigs = Array.from(set);
}
initSavedCandSigs();
function pushHistory(entry) {
  runHistory.unshift(entry);
  if (runHistory.length > HISTORY_MAX) runHistory = runHistory.slice(0, HISTORY_MAX);
  saveHistory();
  if (historyWin && !historyWin.isDestroyed()) {
    try { historyWin.webContents.send('history-data', runHistory); } catch (e) { }
  }
}

/* v1.6.7：根据 PS 推送的状态变化采集日志，去重，避免状态轮询刷屏；
   同时抓取跑图历史快照（busy 翻转时记录 prompt/view/耗时/候选图）。 */
let __prevBusy = null;
let __prevCand = -1;
let __prevLog = '';
let __runStartPrompt = '';
let __runStartView = '';
let __runStartAt = 0;
let __runCandPeak = 0;       /* v1.7.0：本轮候选图峰值，busy 结束兜底补存历史用 */
let __runLastCands = [];     /* v1.7.0：本轮最后一次拿到的候选图数组（含 dataUrl） */
function trackRunLog(st) {
  const busy = !!st.busy;
  if (busy !== __prevBusy) {
    __prevBusy = busy;
    if (busy) {
      __runStartPrompt = (typeof st.prompt === 'string') ? st.prompt : '';
      __runStartView = (typeof st.view === 'string') ? st.view : '';
      __runStartAt = Date.now();
      __runCandPeak = 0; __runLastCands = [];
      pushLog('busy', '开始生成任务…');
    } else {
      pushLog('ok', '生成完成');
      /* v1.7.0：busy 结束时若候选图峰值 >0 但还没存过历史（轻量/完整推送时序错位导致
         cand 分支漏触发），这里兜底补存一次，确保「贴回失败也不丢历史」。 */
      if (__runCandPeak > 0) saveHistoryEntry(__runLastCands, __runCandPeak);
    }
  }
  const cand = Array.isArray(st.candidates) ? st.candidates.length : -1;
  if (cand > 0) {
    if (cand > __runCandPeak) { __runCandPeak = cand; __runLastCands = st.candidates; }
    if (cand !== __prevCand) {
      __prevCand = cand;
      pushLog('info', `已产出 ${cand} 张候选结果图`);
      saveHistoryEntry(st.candidates, cand);
    }
  } else if (cand !== __prevCand) {
    __prevCand = cand;
  }
  if (st.log && st.log !== __prevLog) {
    __prevLog = st.log;
    /* v1.9.69：词库同步/整体替换提示不进浮窗状态行，也不记进运行日志 */
    if (!/^词库已(整体替换为|从工作台目录合并恢复)/.test(String(st.log))) pushLog(st.logBad ? 'err' : 'info', st.log);
  }
}
/* v1.7.0：抽出「存一条历史」为独立函数，cand 出现 / busy 结束两处共用；
   修复 v1.6.9 的 _sig 去重 bug——旧版用 dataUrl.slice(0,64)，PNG 的 base64 头
   （data:image/png;base64,）对所有图都一样，去重会误杀不同批次的结果。 */
function saveHistoryEntry(cands, count) {
  try {
    if (!Array.isArray(cands) || !cands.length) return;
    const sec = __runStartAt ? Math.max(1, Math.round((Date.now() - __runStartAt) / 1000)) : 0;
    const t = new Date();
    const pad = n => String(n).padStart(2, '0');
    const fn = (k) => ({ removebg:'移除背景', layersplit:'图像拆层', removeobject:'移除', locedit:'重绘', edit:'指令改图', generate:'文生图', expand:'扩图', upscale:'高清放大', h3restore:'H3高清修复', aiupscale:'图像放大（Kandinsky）', mossxitu:'MOSS洗图', yifu:'精修衣服', qwenall:'Qwen全能编辑', ronghe:'融图', apiedit2:'API编辑（新）', apigen:'API编辑（通用）' })[k] || k;
    const view = __runStartView || '';
    const prompt = __runStartPrompt || '';

    /* v1.7.3：只取「本次新增」的候选图做缩略图。
       PS 端候选数组跨轮次累积，旧版固定 slice(0,4) 取到的是最旧的同一批图。 */
    const allSigs = cands.map(candSig);
    const fresh = [];
    const freshSigs = [];
    cands.forEach((c, i) => {
      if (__savedCandSigs.indexOf(allSigs[i]) < 0) {
        fresh.push(c); freshSigs.push(allSigs[i]);
      }
    });
    if (!fresh.length) return;  /* 本轮没有新图：已存过，直接跳过（含 busy 结束兜底调用） */
    freshSigs.forEach(s => { if (__savedCandSigs.indexOf(s) < 0) __savedCandSigs.push(s); });
    if (__savedCandSigs.length > 400) __savedCandSigs = __savedCandSigs.slice(-400);

    const entryId = 'h' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    const entry = {
      id: entryId,
      time: `${t.getFullYear()}/${pad(t.getMonth() + 1)}/${pad(t.getDate())} ${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}`,
      view: view,
      viewLabel: fn(view),
      prompt: prompt,
      elapsed: sec,
      count: fresh.length,
      /* v1.8.62：历史缩略图带上所属文档后四位，回填失败时可在历史窗对上原文档手动回填 */
      docSuffix: (fresh[0] && fresh[0].docSuffix) || '',
      /* v1.8.70：再记下来源文档 id 与目标框，「填回本文档」才能精确贴回原文档 */
      docId: (fresh[0] && fresh[0].docId) || null,
      docTitle: (fresh[0] && fresh[0].docTitle) || '',
      target: (fresh[0] && fresh[0].target) || null,
      /* v0.1.0：thumbs 只存 ≤420px 的小缩略图（dataUrl）+ 原图文件名（file，在 _hist_images/ 下）；
         原图整段 base64 不再进内存/JSON，避免每次跑完写 150MB 卡死整窗 */
      thumbs: fresh.slice(0, 4).map((c, i) => {
        const full = (c && c.dataUrl) || '';
        const file = full ? histSaveFullImage(full, entryId + '_' + i) : '';
        const small = full ? (histThumbFromDataUrl(full) || full) : '';
        const o = { dataUrl: small, name: (c && c.name) || '', docSuffix: (c && c.docSuffix) || '', docId: (c && c.docId) || null, docTitle: (c && c.docTitle) || '', target: (c && c.target) || null };
        if (file) o.file = file;
        return o;
      }),
      _allSigs: allSigs
    };
    /* 去重签名：用本轮新增图的签名（长度 + 前 256 字符），避免 base64 头相同误杀 */
    const sig = freshSigs.join('|') + '#' + fresh.length;
    if (!runHistory.some(h => h._sig === sig)) {
      entry._sig = sig;
      runHistory.unshift(entry);
      if (runHistory.length > HISTORY_MAX) runHistory = runHistory.slice(0, HISTORY_MAX);
      saveHistory();
      if (historyWin && !historyWin.isDestroyed()) {
        try { historyWin.webContents.send('history-data', runHistory); } catch (e) { }
      }
    }
  } catch (e) { }
}

let win = null;
let galleryWin = null;         /* v1.5.3：结果画廊独立小窗 */
let settingsWin = null;        /* v1.5.7：独立设置窗口 */
let menuWin = null;            /* v1.6.2：功能菜单独立小窗（可超出浮窗边界、智能上下弹） */
let menuGuardUntil = 0;        /* v1.8.49：菜单重开保护窗口（毫秒时间戳） */
let libWin = null;             /* v1.6.4：词库独立窗（带编辑/分类/添加/删除） */
let auxWin = null;             /* v1.9.75：辅助功能独立窗（双曲线 / 完美皮肤 / 智能填充 / 黑白观察 / 色相统一） */
let dr5Win = null;
let glowWin = null;            /* v1.9.76：辉光编辑大窗口（载入当前 PS 文档 → 预览调参 → 确定置入「辉光」图层） */
let liquifyWin = null;         /* v0.1.0：智能液化窗口（人脸 478 点 + 人体 33 点；五官/身形滑块 + 一键智能比例 → 置入「智能液化」图层） */
let historyWin = null;         /* v1.6.7：历史跑图结果独立窗（羽境任务列表样式） */
let previewWin = null;         /* v1.7.2：作品大图预览独立窗（历史缩略图点开） */
const MENU_W = 300;
const LIB_W = 360;
const LIB_H = 470;
/* v1.8.26：词库窗可拖动/可缩放 → 记住尺寸和位置；同时抹平无框窗 show() 每次撑大 1~2px 的问题 */
const LIB_POS_FILE = path.join(__dirname, '_lib_pos.json');
/* v1.8.64：词库窗打开诊断日志（排查「点了没反应」；仅在 desktop 目录，不进 ccx 包） */
const LIB_DBG_FILE = path.join(__dirname, '_lib_debug.log');
/* v1.8.54：提示词库「常用」——点过的词条记「次数 + 最近时间」，词库窗默认开这一页。
   存在 desktop 目录（和 _lib_pos.json 一起），不碰插件里的词库本体。 */
/* v1.8.61：提示词库落盘到工作台目录——重装插件/换 PS 账号不再丢词。
   v2.0.0：工作台根目录不再写死。浮动面板固定在 <工作台>/desktop 下，
   所以它的父目录就是工作台根目录；整合包挪到任何盘、任何文件夹都能自动找到。 */
const WORKBENCH_DIR = path.dirname(__dirname);
const PROMPT_LIB_FILE = (function () {
  try { if (fs.existsSync(WORKBENCH_DIR) && fs.statSync(WORKBENCH_DIR).isDirectory())
    return path.join(WORKBENCH_DIR, '提示词库.json'); } catch (e) { }
  return path.join(__dirname, '_提示词库.json');
})();
const PROMPT_LIB_FILE_REF = path.join(WORKBENCH_DIR, '提示词库.json');
/* v1.8.82：词库文件可以换——_lib_source.json 记住用户选的那个文件。
   不选就用默认的 提示词库.json；「↩ 默认词库」把它删掉即可切回。 */
const LIB_SOURCE_FILE = path.join(__dirname, '_lib_source.json');
/* v1.9.77：提示词库窗贴边收缩（与历史跑图结果窗同款） */
const LIB_COLLAPSE_W = 32, LIB_COLLAPSE_H = 112, LIB_COLLAPSE_TOP_W = 116, LIB_COLLAPSE_TOP_H = 28;
let libCollapsed = false, libCollapseEdge = 'left', libRestoreBounds = null, libIgnoreMovedUntil = 0, libLeaveT = null;
function loadLibSource() {
  try {
    const d = JSON.parse(fs.readFileSync(LIB_SOURCE_FILE, 'utf8'));
    if (d && typeof d.path === 'string' && d.path && fs.existsSync(d.path)) return { path: d.path, replace: d.replace !== false };
  } catch (e) { }
  return null;
}
function currentLibFile() { const s = loadLibSource(); return s ? s.path : PROMPT_LIB_FILE; }
/* 兼容三种写法：{items:[...], categories:[...]} / 纯数组 / {prompts:[...]} */
function parseLibText(text) {
  let d = null;
  try { d = JSON.parse(text); } catch (e) { return null; }
  let items = [], categories = [];
  if (Array.isArray(d)) items = d;
  else if (d && typeof d === 'object') {
    if (Array.isArray(d.items)) items = d.items;
    else if (Array.isArray(d.prompts)) items = d.prompts;
    else if (Array.isArray(d.list)) items = d.list;
    if (Array.isArray(d.categories)) categories = d.categories;
  }
  items = items.filter(it => it && typeof it === 'object' && typeof it.text === 'string' && it.text.trim())
    .map(it => ({ id: String(it.id || ''), name: String(it.name || ''), text: it.text, cat: String(it.cat || it.category || '') }));
  categories = categories.map(x => String(x || '').trim()).filter(Boolean);
  if (!items.length) return null;
  return { items, categories };
}
function readLibFile(file) {
  try { return parseLibText(fs.readFileSync(file || currentLibFile(), 'utf8')); } catch (e) { return null; }
}
function readPromptLibFile() { const f = readLibFile(); return f ? f.items : []; }
function writePromptLibFile(items, categories) {
  try {
    const list = Array.isArray(items) ? items : [];
    const file = currentLibFile();
    /* 分类：调用方没给就用「文件原有分类 + 词条里出现的分类」，保证写回去不丢分类 */
    let cats = Array.isArray(categories) ? categories.map(x => String(x || '').trim()).filter(Boolean) : null;
    if (!cats || !cats.length) {
      const old = readLibFile();
      cats = old ? old.categories.slice() : [];
      for (const it of list) { const c = String(it && it.cat || '').trim(); if (c && cats.indexOf(c) < 0) cats.push(c); }
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    const body = JSON.stringify({ version: 1, updatedAt: Date.now(), categories: cats, items: list }, null, 2);
    fs.writeFileSync(tmp, body, 'utf8');
    try { fs.renameSync(tmp, file); }
    catch (e) { fs.writeFileSync(file, body, 'utf8'); try { fs.unlinkSync(tmp); } catch (x) { } }
    return true;
  } catch (e) { console.log('[Panel] 词库写盘失败: ' + ((e && e.message) || e)); return false; }
}
const LIB_USAGE_FILE = path.join(__dirname, '_lib_usage.json');
function readLibUsage() {
  try {
    const d = JSON.parse(fs.readFileSync(LIB_USAGE_FILE, 'utf8'));
    return (d && typeof d === 'object' && !Array.isArray(d)) ? d : {};
  } catch (e) { return {}; }
}
function writeLibUsage(u) {
  try {
    const keys = Object.keys(u).sort((a, b) => ((u[b] && u[b].t) || 0) - ((u[a] && u[a].t) || 0)).slice(0, 300);
    const out = {};
    for (const k of keys) out[k] = u[k];
    fs.writeFileSync(LIB_USAGE_FILE, JSON.stringify(out));
  } catch (e) { }
}
const LIB_MIN_W = 300, LIB_MIN_H = 360, LIB_MAX_W = 780, LIB_MAX_H = 980;
let libSize = null;            /* 已知正确的内容尺寸 {width,height} */
let psClient = null;      // PS 插件的 WS 连接
const pending = new Map(); // 插件请求的 id -> 等待窗口回包
const psPending = new Map(); // 桌面端请求插件的 id -> {resolve,reject,timer}
let seq = 0;

/* ── v1.5.7：记住浮窗上次的位置（用户要「摆放到想放的地方」）── */
function loadPos() {
  try { return JSON.parse(fs.readFileSync(POS_FILE, 'utf8')); } catch (e) { return null; }
}
function savePos() {
  try {
    if (!win || win.isDestroyed()) return;
    const b = win.getBounds();
    /* v0.1.0：结果缩略图行展开时窗口是向上长的（y 已上移、height 加高），记住位置要还原成
       「收起缩略图行时」的左上角，否则下次启动浮窗会偏上一截 */
    if (candRowOpen && !ballMode && candRowShift) { b.y = Math.round(b.y - candRowShift); }
    fs.writeFileSync(POS_FILE, JSON.stringify(b));
  } catch (e) { }
}
function onScreen(b) {
  try {
    return screen.getAllDisplays().some(d => {
      const a = d.workArea;
      return b.x + b.width > a.x + 40 && b.x < a.x + a.width - 40 && b.y + 40 > a.y && b.y < a.y + a.height - 40;
    });
  } catch (e) { return false; }
}

/* ── v1.8.56：锁死「网页缩放」 ──────────────────────────────────────────────
   Ctrl+- / Ctrl+= / Ctrl+0（以及 Ctrl+滚轮）触发的是 Electron 自带的网页缩放，
   和面板自己的「显示比例 70%~125%」（CSS zoom）是两套东西。网页缩放只缩内容、
   不改窗口，于是面板里留一大片空白，看起来像坏了。
   这里四道保险：① 去掉默认菜单（快捷键的来源）② 拦 Ctrl 组合键
   ③ 拦 Ctrl+滚轮的 zoom-changed ④ 每次页面加载完把 zoom 归到 100%。 */
function hardenZoom(wc) {
  /* web-contents-created 阶段 frame 可能还没建好，setVisualZoomLevelLimits 会异步 reject；
     统一吞掉，等 did-finish-load 再设一次。 */
  const pinchLock = () => {
    try { const p = wc.setVisualZoomLevelLimits(1, 1); if (p && typeof p.catch === 'function') p.catch(() => { }); } catch (e) { }
  };
  pinchLock();
  try {
    wc.on('before-input-event', (event, input) => {
      if (!(input.control || input.meta)) return;
      const k = String(input.key || '').toLowerCase();
      if (k === '-' || k === '=' || k === '+' || k === '_' || k === '0'
        || k === 'add' || k === 'subtract' || k === 'numadd' || k === 'numsub') {
        event.preventDefault();
      }
    });
  } catch (e) { }
  try {
    wc.on('zoom-changed', (event) => {
      try { event.preventDefault(); } catch (e) { }
      try { wc.setZoomLevel(0); } catch (e) { }
    });
  } catch (e) { }
  try { wc.on('did-finish-load', () => { pinchLock(); try { wc.setZoomLevel(0); } catch (e) { } }); } catch (e) { }
}
app.on('web-contents-created', (_e, wc) => hardenZoom(wc));

/* ── 窗口：无框 / 透明 / 圆角 / 置顶 / 可拖动 ── */
function createWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  const saved = loadPos();
  const { w, h } = currentWinSize();
  const bounds = (saved && onScreen(saved))
    ? { x: saved.x, y: saved.y, width: w, height: h }
    : { width: w, height: h, x: Math.max(20, Math.round(area.x + area.width - w - 40)), y: Math.max(20, Math.round(area.y + 60)) };
  win = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    frame: false,
    /* v1.5.8：窗口透明 → 只剩圆角卡片，没有方形边框（对照飞鱼） */
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,          /* v1.6.2：固定尺寸，对齐竞品（ galleries 仍是独立可变量窗） */
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,          /* v1.5.9：不在任务栏显示，只在右下角托盘 */
    alwaysOnTop: true,
    hasShadow: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      backgroundThrottling: false
    }
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  applyNoFocusTo(win, !NO_FOCUS);
  try { win.on('focus', () => { try { win.setSkipTaskbar(true); } catch (e) { } }); } catch (e) { }
  /* v0.1.0 卡死自愈：窗口露出/抓焦时重绘一次；渲染层无响应或被系统回收时自动重载；主进程定时探活 */
  try { win.on('show', () => __shNudge(win)); } catch (e) { }
  try { win.on('focus', () => { try { win.webContents.invalidate(); } catch (e0) { } }); } catch (e) { }
  try { win.webContents.on('unresponsive', () => { console.log('[Watchdog] 浮窗渲染层无响应 → 2 秒后重载'); setTimeout(() => { if (win && !win.isDestroyed()) { try { win.webContents.forcefullyCrashRenderer(); } catch (e0) { } setTimeout(() => { try { if (win && !win.isDestroyed()) win.webContents.reloadIgnoringCache(); } catch (e1) { } }, 300); } }, 2000); }); } catch (e) { }
  try { win.webContents.on('render-process-gone', (_ev, det) => { console.log('[Watchdog] 浮窗渲染进程退出 reason=' + (det && det.reason)); if (det && det.reason !== 'clean-exit') setTimeout(() => { try { if (win && !win.isDestroyed()) win.webContents.reload(); } catch (e0) { } }, 800); }); } catch (e) { }
  try { startRendererWatchdog(win, '浮窗'); } catch (e) { }
  win.loadFile(path.join(__dirname, 'ui.html'));
  /* v1.7.2：阻止把外部拖入的文件/URL 当成导航（Electron 默认行为会显示「禁止」图标并尝试打开新窗）。
     参考图的拖入由渲染层 ui.html 的 refrow drop 事件接管，这里只拦掉默认导航。 */
  win.webContents.on('will-navigate', (e, url) => {
    if (/^file:/i.test(url) || /^data:/i.test(url)) { e.preventDefault(); return; }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('console-message', (_e, _lvl, message) => console.log('[UI]', message));
  win.webContents.on('did-finish-load', () => {
    try { win.webContents.send('panel-alpha', loadAlpha() / 100); } catch (e) { }
    try { win.webContents.send('panel-zoom', loadZoom() / 100); } catch (e) { }
    try { win.webContents.send('panel-fns', loadFns()); } catch (e) { }
    /* 2026-12-28：页面刚加载完就重播真实连接态+最近 state，补回加载期间被丢弃的 bridge_ready */
    try { replayPsConnTo(win); } catch (e) { }
    /* v1.9.118：选区常显开启时不再 win.focus()（否则启动即抢走 PS 前台，蚂蚁线消失）；只不激活地显示 */
    /* v1.9.78：设置里「显示桌面浮窗」关闭时，启动不自动弹出浮窗（只留选区浮条） */
    /* v0.1.0：用户手动点「帅虎AIGC启动.app」时即使 PS 还没开、插件还没连上，浮窗也要先显示出来（以前要等插件连上才显示，点了像没反应） */
    if (floatVisible && accountLogged) { if (NO_FOCUS) { win.showInactive(); win.moveTop(); } else { win.show(); win.focus(); win.moveTop(); } }
    const b = win.getBounds();
    console.log('[Panel] 窗口已加载 bounds=' + JSON.stringify(b) + ' visible=' + win.isVisible() + ' focused=' + win.isFocused());
    setTimeout(async () => {
      try {
        const img = await win.capturePage();
        const out = path.join(__dirname, '_panel_selfshot.png');
        fs.writeFileSync(out, img.toPNG());
        console.log('[Panel] 自截图已保存 ' + out + ' size=' + JSON.stringify(img.getSize()));
      } catch (e) {
        console.log('[Panel] 自截图失败: ' + (e && e.message || e));
      }
    }, 1500);
  });
  /* v1.5.7：拖动后记住位置 */
  win.on('move', () => {
    closeMenuWin();
    /* v1.8.31：球模式下拖动的是球，不要把球的位置记成面板位置 */
    if (ballMode) return;
    clearTimeout(win._saveT); win._saveT = setTimeout(savePos, 400);
    /* v1.7.1：主浮窗不再自动贴边收缩——贴边功能已改到「历史任务窗口」，
       主面板恢复到任何时候都是完整可点的正常状态。 */
  });
  win.on('resize', () => { closeMenuWin(); if (ballMode) return; clearTimeout(win._saveT); win._saveT = setTimeout(savePos, 400); });
  /* 2026-12-28：菜单是浮窗子窗口，浮窗隐藏（收托盘/登录门）时先关菜单，防浮窗再显示时旧菜单跟着冒出来 */
  win.on('hide', () => { try { closeMenuWin(); } catch (e) { } });
  /* v1.5.9：点 X 不再退出整个程序，而是隐藏到托盘 */
  win.on('close', (e) => {
    if (!ballMode) savePos();
    if (!app.isQuitting) { e.preventDefault(); if (win) win.hide(); }
  });
  win.on('closed', () => { win = null; });
}

/* ── v1.5.9：右下角托盘（任务栏不显示，只在托盘常驻）── */
function createTray() {
  if (tray) return tray;
  let icon = nativeImage.createFromDataURL(TRAY_ICON_DATA);
  try { icon = icon.resize({ width: 16, height: 16 }); } catch (e) { }
  tray = new Tray(icon);
  tray.setToolTip('帅虎AIGC 浮动面板');
  const menu = Menu.buildFromTemplate([
    { label: '显示 / 隐藏面板', click: () => {
      if (!win || win.isDestroyed()) { createWindow(); return; }
      toggleFloatVisible();
    } },
    { type: 'separator' },
    { label: '退出浮动面板', click: () => { quitFloat(); } }
  ]);
  tray.setContextMenu(menu);
  tray.on('click', () => {
    if (!win || win.isDestroyed()) { createWindow(); return; }
    toggleFloatVisible();
  });
  return tray;
}

/* ── v1.5.3：结果画廊独立小窗（浮在主胶囊上方），对照飞鱼/SD-PPP 的效果
   v1.5.7：改成透明底 + 尺寸跟着缩略图数量走 → 只占左侧，右边空处透明不挡画布 ── */
function createGalleryWindow() {
  if (galleryWin && !galleryWin.isDestroyed()) return galleryWin;
  galleryWin = new BrowserWindow({
    width: GALLERY_MIN_W, height: GALLERY_H, frame: false,
    transparent: true, backgroundColor: '#00000000',
    resizable: false, skipTaskbar: true, show: false,
    alwaysOnTop: true, hasShadow: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
  });
  galleryWin.setAlwaysOnTop(true, 'screen-saver');
  galleryWin.webContents.on('did-finish-load', () => {
    try { galleryWin.webContents.send('panel-alpha', loadAlpha() / 100); } catch (e) { }
    try { galleryWin.webContents.send('panel-zoom', loadZoom() / 100); } catch (e) { }
    try { galleryWin.webContents.send('panel-fns', loadFns()); } catch (e) { }
  });
  galleryWin.loadFile(path.join(__dirname, 'ui.html'), { search: '?gallery=1' });
  galleryWin.on('closed', () => { galleryWin = null; });
  return galleryWin;
}
function placeGallery() {
  if (!galleryWin || galleryWin.isDestroyed() || !win || win.isDestroyed()) return;
  const b = win.getBounds();
  const g = galleryWin.getBounds();
  const gap = 8;
  const x = Math.max(0, Math.min(b.x + b.width - g.width, Math.round(b.x)));
  /* v1.6.4：图库不再挤占浮窗。优先贴在浮窗正上方；上方空间不足（浮窗已在顶部）
     就改放浮窗正下方，保证两个窗口永不重叠、浮窗按钮行完整可见。 */
  let y = b.y - g.height - gap;
  if (y < 4) y = b.y + b.height + gap;
  const area = screen.getPrimaryDisplay().workArea;
  if (y + g.height > area.y + area.height) y = Math.max(4, area.y + area.height - g.height - 4);
  /* 2026-12-29：位置没变就不 setPosition、更不 moveTop。state 每 1.2 秒推一次，
     旧逻辑每次都 setPosition+moveTop，跑图后候选图常驻 → 每 1.2 秒抖一次窗口，
     资源管理器右击菜单被顶掉。画廊创建时已是 screen-saver 置顶，无需反复 moveTop。 */
  if (Math.abs(g.x - Math.round(x)) > 1 || Math.abs(g.y - Math.round(y)) > 1) {
    galleryWin.setPosition(Math.round(x), Math.round(y));
  }
}
const histImgTried = new Set();   /* v0.1.0：已向插件取过整图的候选 id（避免每次状态推送重复拉图） */
let __gallerySig = '';
function pushGallery(images) {
  if (!images || !images.length) {
    /* v1.6.3：轻量状态推送里的 candidates 恒为空数组，旧版据此 hide 画廊，
       导致三张结果闪一下只剩一张（用户实测「只生效一张」）。清空只走 gallery-close。 */
    return;
  }
  /* 2026-12-29 右击菜单修复（主因）：插件每 1.2 秒推 state，跑图后 candidates 常驻，
     旧逻辑每次都 setFocusable+send+placeGallery(setPosition+moveTop)，周期性抖窗口
     把资源管理器右击菜单顶掉。候选签名没变且画廊已显示 → 什么都不做。 */
  const sig = images.map(c => String((c && c.id) || '') + ':' + String(((c && (c.thumbDataUrl || c.dataUrl)) || '').length)).join(',');
  const g = createGalleryWindow();
  if (sig === __gallerySig && g.isVisible()) return;
  __gallerySig = sig;
  if (!g.isVisible()) { try { g.setFocusable(false); } catch (e) { } g.showInactive(); }
  g.webContents.send('gallery-candidates', { images });
  placeGallery();
}
/* v1.5.7：画廊渲染完自己量宽度 → 窗口跟着缩，缩略图只占左边，右侧透明 */
ipcMain.on('gallery-size', (_e, d) => {
  if (!galleryWin || galleryWin.isDestroyed()) return;
  const w = Math.max(GALLERY_MIN_W, Math.min(GALLERY_MAX_W, Math.round(Number(d && d.w) || 0)));
  const h = Math.max(60, Math.min(240, Math.round(Number(d && d.h) || 0)));
  const g = galleryWin.getBounds();
  if (Math.abs(g.width - w) > 2 || Math.abs(g.height - h) > 2) {
    galleryWin.setBounds({ x: g.x, y: g.y, width: w, height: h });
    placeGallery();
  }
});
/* v1.6.1：结果画廊 ✕ —— 立即隐藏画廊，同时让 PS 侧清空候选（画布图层不动） */
ipcMain.on('gallery-close', () => {
  __gallerySig = ''; /* 2026-12-29：关画廊后清签名，下次同批候选也要能重新显示 */
  if (galleryWin && !galleryWin.isDestroyed()) galleryWin.hide();
  if (win && !win.isDestroyed()) win.webContents.send('gallery-clear');
  if (psClient && psClient.readyState === 1) {
    try {
      psClient.send(JSON.stringify({ id: 'gclr_' + (++seq) + '_' + Date.now(), type: 'command', action: 'clearCandidates', params: {} }));
    } catch (e) { }
  }
});

/* ── v1.9.30：PS 选区长条（在 PS 里画了选区就浮出来：移去 / 按当前文字生成 / 批量处理已打开选区 / 羽化 / 取消选择） ── */
/* v1.9.64：加宽到 632 以容纳新增的「词库」按钮；显示开关存 _selbar_enabled.json（默认开） */
const BAR_W = 790, BAR_H = 44;   /* v1.9.92：加宽容纳 本地/API模型/豆包 引擎选择与 API 模型下拉 */
const BAR_POS_FILE = path.join(__dirname, '_selbar_pos.json');
const BAR_ENABLED_FILE = path.join(__dirname, '_selbar_enabled.json');
let barWin = null, barSuppressed = false, barHasSelection = false, barRefsCount = 0, barExpandOpen = false, barLayoutIgnore = 0, barProgramResize = false, barSlim = false;
const BAR_SLIM_W = 28, BAR_SLIM_H = 62;   /* 靠左/右：竖排小标签 */
const BAR_SLIM_TOP_W = 76, BAR_SLIM_TOP_H = 30;   /* 靠顶：横排小标签 */
let barSlimEdge = 'top';
let barWantW = BAR_W;   /* v0.1.0：浮条渲染层按内容算出的目标宽度（applyBarLayout 统一应用） */
function loadBarEnabled() {
  try { const d = JSON.parse(fs.readFileSync(BAR_ENABLED_FILE, 'utf8')); return d.enabled !== false; } catch (e) { return true; }
}
let barEnabled = loadBarEnabled();
function saveBarEnabled() { try { fs.writeFileSync(BAR_ENABLED_FILE, JSON.stringify({ enabled: !!barEnabled })); } catch (e) { } }
function loadBarPos() { try { return JSON.parse(fs.readFileSync(BAR_POS_FILE, 'utf8')); } catch (e) { return null; } }
function saveBarPos() { try { if (barWin && !barWin.isDestroyed()) fs.writeFileSync(BAR_POS_FILE, JSON.stringify(barWin.getBounds())); } catch (e) { } }
function barDefaultPos() {
  const area = screen.getPrimaryDisplay().workArea;
  return { x: Math.round(area.x + (area.width - BAR_W) / 2), y: area.y + 10 };
}
function createBarWindow() {
  if (barWin && !barWin.isDestroyed()) return barWin;
  const area = screen.getPrimaryDisplay().workArea;
  let pos = loadBarPos() || barDefaultPos();
  try {
    const on = screen.getAllDisplays().some(d => { const a = d.workArea; return pos.x + BAR_W > a.x + 40 && pos.x < a.x + a.width - 40 && pos.y + BAR_H > a.y && pos.y < a.y + a.height - 20; });
    if (!on) pos = barDefaultPos();
  } catch (e) { }
  barWin = new BrowserWindow({
    width: BAR_W, height: BAR_H, x: Math.round(pos.x), y: Math.round(pos.y),
    frame: false, transparent: true, backgroundColor: '#00000000', resizable: true, maximizable: false, minimizable: false,
    fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, show: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
  });
  barWin.setAlwaysOnTop(true, 'screen-saver');
  try { barWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) { }
  applyNoFocusTo(barWin, !NO_FOCUS);
  try { barWin.on('focus', () => { try { barWin.setSkipTaskbar(true); } catch (e) { } }); } catch (e) { }
  /* v0.1.0 卡死自愈：浮条同样加露出重绘 + 探活看门狗 */
  try { barWin.on('show', () => __shNudge(barWin)); } catch (e) { }
  try { barWin.webContents.on('unresponsive', () => { console.log('[Watchdog] 浮条渲染层无响应 → 2 秒后重载'); setTimeout(() => { if (barWin && !barWin.isDestroyed()) { try { barWin.webContents.forcefullyCrashRenderer(); } catch (e0) { } setTimeout(() => { try { if (barWin && !barWin.isDestroyed()) barWin.webContents.reloadIgnoringCache(); } catch (e1) { } }, 300); } }, 2000); }); } catch (e) { }
  try { barWin.webContents.on('render-process-gone', (_ev, det) => { console.log('[Watchdog] 浮条渲染进程退出 reason=' + (det && det.reason)); if (det && det.reason !== 'clean-exit') setTimeout(() => { try { if (barWin && !barWin.isDestroyed()) barWin.webContents.reload(); } catch (e0) { } }, 800); }); } catch (e) { }
  try { startRendererWatchdog(barWin, '浮条'); } catch (e) { }
  barWin.loadFile(path.join(__dirname, 'selectionbar.html'));
  /* v1.9.102：禁止用户拖边改变浮条大小，只由程序按内容自动伸缩 */
  try { barWin.on('will-resize', (e) => { if (!barProgramResize) e.preventDefault(); }); } catch (e) { }
  barWin.webContents.on('will-navigate', (e) => e.preventDefault());
  let saveT = null;
  barWin.on('move', () => { repositionBarToast(); try { hideSelGrow(); } catch (e0) { } if (Date.now() < barLayoutIgnore) return; clearTimeout(saveT); saveT = setTimeout(saveBarPos, 350); });
  barWin.on('close', (e) => { if (!app.isQuitting) { e.preventDefault(); barWin.hide(); } });
  barWin.on('closed', () => { barWin = null; barAbovePx = 0; });
  return barWin;
}
function showSelectionBar() {
  if (!accountLogged) return;   /* v0.1.0：未登录不显示选区浮条 */
  if (barSuppressed || !barEnabled) return;
  const w = createBarWindow();
  /* 2026-12-28 光标修复：已显示就别再 showInactive/moveTop（选区事件会反复触发，
     用户在浮窗打字时这种 z 序抖动可能让浮窗瞬时失焦）；打字期间更不动它。 */
  try {
    /* 2026-12-29：已显示就完全不动（旧逻辑每次 selbar 事件都 moveTop，抖 z 序顶掉右击菜单） */
    if (!w.isVisible()) { w.showInactive(); if (!__shTypingHold()) w.moveTop(); }
  } catch (e) { }
}
function hideSelectionBar(suppress) {
  hideSelMenu();
  hideSelGrow();
  hideBarToast();
  if (suppress) barSuppressed = true;
  if (barWin && !barWin.isDestroyed()) { try { barWin.hide(); } catch (e) { } }
}
ipcMain.on('selbar-hide', () => { hideSelectionBar(true); });
/* v0.1.0：浮条收起成小标签「创成条」/ 鼠标靠近自动唤出（selectionbar.html 发来） */
let barPreSlim = null;   /* v0.1.0：收起前浮条原来的位置（鼠标靠近展开时还原） */
ipcMain.on('selbar-slim', (_e, on) => {
  const v = !!on;
  if (v === barSlim) { try { applyBarLayout(); } catch (eA) { } return; }
  try {
    if (!barWin || barWin.isDestroyed()) return;
    const b = barWin.getBounds();
    barLayoutIgnore = Date.now() + 600;
    if (v) {
      /* v0.1.0：收起时收到最近的一条边（顶 / 左 / 右）并贴边停靠，不再停在屏幕中间 */
      barPreSlim = { x: b.x, y: b.y };
      const d = screen.getDisplayMatching(b) || screen.getPrimaryDisplay();
      const a = d.workArea;
      const dTop = b.y - a.y, dLeft = b.x - a.x, dRight = (a.x + a.width) - (b.x + b.width);
      const m = Math.min(dTop, dLeft, dRight);
      let nx = b.x, ny = b.y, edge = 'top';
      if (m === dTop) { edge = 'top'; ny = a.y; }
      else if (m === dLeft) { edge = 'left'; nx = a.x; }
      else { edge = 'right'; nx = a.x + a.width - BAR_SLIM_W; }
      barSlimEdge = edge;
      const sw = (edge === 'top') ? BAR_SLIM_TOP_W : BAR_SLIM_W, sh = (edge === 'top') ? BAR_SLIM_TOP_H : BAR_SLIM_H;
      barSlim = true; barAbovePx = 0;
      barWin.setResizable(true); barProgramResize = true;
      barWin.setBounds({ x: Math.round(nx), y: Math.round(ny), width: sw, height: sh }, false);
      try { barWin.webContents.send('selbar-slim-edge', edge); } catch (eE) { }
      setTimeout(() => { barProgramResize = false; }, 120);
    } else {
      barSlim = false;
      if (barPreSlim) {
        barWin.setBounds({ x: Math.round(barPreSlim.x), y: Math.round(barPreSlim.y), width: b.width, height: BAR_H }, false);
        barPreSlim = null;
      }
      applyBarLayout();
    }
    repositionBarToast();
  } catch (e) { }
});
let barAbovePx = 0;   /* v0.1.0：当前浮条上方占用的高度（参考图条 58 + 大输入框 94）——用于保持浮条在屏幕上的位置不跳 */
function applyBarLayout() {
  try {
    if (!barWin || barWin.isDestroyed()) return;
    /* v1.9.121：参考图条显示在浮条上方的左侧（58px）+ 大输入框（94px）
       v0.1.0：点开放大输入框时浮条下方再多出一行常用词预设（36px）——浮条本身位置不动，窗口向上下两端伸缩 */
    const ro = barRefsCount > 0 ? 58 : 0;
    const eo = barExpandOpen ? 94 : 0;
    const pr = barExpandOpen ? 36 : 0;
    const above = (barSlim ? 0 : ro + eo);
    const h = barSlim ? (barSlimEdge === 'top' ? BAR_SLIM_TOP_H : BAR_SLIM_H) : (BAR_H + above + pr);
    const w = barSlim ? (barSlimEdge === 'top' ? BAR_SLIM_TOP_W : BAR_SLIM_W) : Math.max(420, Math.min(1100, Math.round(Number(barWantW) || BAR_W)));
    const b = barWin.getBounds();
    const barTop = b.y + barAbovePx;   /* 浮条（#bar）在屏幕上的当前 y */
    const newY = Math.round(barTop - above);
    if (b.height === h && b.y === newY && Math.abs(b.width - w) <= 1) { barAbovePx = above; return; }
    barLayoutIgnore = Date.now() + 400;
    barWin.setResizable(true);
    barProgramResize = true;
    barWin.setBounds({ x: b.x, y: newY, width: w, height: h }, false);
    barAbovePx = above;
    setTimeout(() => { barProgramResize = false; }, 120);
    repositionBarToast();
  } catch (e) { }
}
/* v1.9.121：参考图条在浮条上方左侧显示 → 按张数向上扩高/收回；同时挪动下方提示条 */
ipcMain.on('selbar-refs', (_e, d) => {
  barRefsCount = Math.max(0, Math.round(Number(d && d.count) || 0));
  barDbg('selbar-refs count=' + barRefsCount);
  applyBarLayout();
  repositionBarToast();
});
ipcMain.on('selbar-expand', (_e, d) => {
  barExpandOpen = !!(d && d.open);
  applyBarLayout();
});
ipcMain.on('selbar-resize', (_e, d) => {
  try {
    if (!barWin || barWin.isDestroyed()) return;
    /* v0.1.0：宽度记下来统一走 applyBarLayout 计算（固定 BAR_H 等常量，不再拿 getBounds 回读的
       height 回写，否则 150% 缩放下每次取整都会让浮条高几像素、越来越高） */
    barWantW = Math.max(420, Math.min(1100, Math.round(Number(d && d.w) || BAR_W)));
    applyBarLayout();
  } catch (e) { }
});
/* v0.1.0：选区长条参考图 —— 点左上角缩略图弹大图预览（点任意处 / Esc 关闭） */
let refPreviewWin = null;
function closeRefPreview() { if (refPreviewWin && !refPreviewWin.isDestroyed()) { try { refPreviewWin.close(); } catch (e) { } } refPreviewWin = null; }
function showRefPreview(dataUrl, title) {
  try { closeRefPreview(); } catch (e) { }
  let size = { width: 0, height: 0 };
  try { const im = nativeImage.createFromDataURL(dataUrl); size = im.getSize(); } catch (e) { }
  const area = screen.getPrimaryDisplay().workArea;
  const MAXW = Math.round(Math.min(760, area.width * 0.55));
  const MAXH = Math.round(Math.min(760, area.height * 0.66));
  let w = size.width || 420, h = size.height || 420;
  const k = Math.min(MAXW / w, MAXH / h, 1);
  w = Math.max(160, Math.round(w * k)); h = Math.max(110, Math.round(h * k));
  const W = w + 16, H = h + 44;
  let x = 100, y = 100;
  try {
    if (barWin && !barWin.isDestroyed()) {
      const b = barWin.getBounds();
      x = Math.round(b.x + b.width / 2 - W / 2);
      y = Math.round(b.y - H - 6);
      if (y < 8) y = Math.round(b.y + b.height + 8);
      x = Math.max(area.x + 4, Math.min(area.x + area.width - W - 4, x));
    }
  } catch (e) { }
  refPreviewWin = new BrowserWindow({
    width: W, height: H, x: x, y: y, frame: false, backgroundColor: '#0b0f16', resizable: false, maximizable: false, minimizable: false,
    skipTaskbar: true, alwaysOnTop: true, hasShadow: true, show: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
  });
  try { refPreviewWin.setAlwaysOnTop(true, 'screen-saver'); } catch (e) { }
  refPreviewWin.loadFile(path.join(__dirname, 'refpreview.html'));
  refPreviewWin.webContents.once('did-finish-load', () => {
    try { refPreviewWin.webContents.send('refpreview-data', { url: dataUrl, title: title || '参考图' }); } catch (e) { }
    try { refPreviewWin.showInactive(); refPreviewWin.moveTop(); } catch (e) { }
  });
  refPreviewWin.on('closed', () => { refPreviewWin = null; });
}
ipcMain.on('ref-preview-close', () => closeRefPreview());
ipcMain.on('selbar-ref-preview', async (_e, d) => {
  try {
    const idx = Math.max(0, Math.round(Number(d && d.index) || 0));
    const r = await psRequest('getRefs', {}, 20000);
    const refs = (r && Array.isArray(r.refs)) ? r.refs : [];
    const it = refs[idx];
    if (!it) return;
    const url = String(it.url || it.thumb || '');
    if (!url) return;
    showRefPreview(url, '图' + (idx + 2));
  } catch (e) { }
});
/* v1.9.64：设置页「显示选区浮条」总开关（关闭后即使画选区也不弹出，设置即时生效） */
ipcMain.on('get-selbar-enabled', (e) => { e.returnValue = !!barEnabled; });
ipcMain.on('set-selbar-enabled', (_e, on) => {
  barEnabled = !(on === false || on === '0' || on === 0);
  saveBarEnabled();
  if (!barEnabled) { barSuppressed = false; hideSelectionBar(false); }
  else { barSuppressed = false; showSelectionBar(); }
});
/* v1.9.32：选区长条「选区修改」弹出菜单（扩展 / 收缩 / 平滑 / 羽化选区，共用同一个 px 数值） */
let selMenuWin = null;
const SEL_MENU_W = 208, SEL_MENU_H = 202;
function hideSelMenu() { if (selMenuWin && !selMenuWin.isDestroyed()) { try { selMenuWin.hide(); } catch (e) { } } }
function toggleSelMenu(pos) {
  if (!barWin || barWin.isDestroyed()) return;
  if (selMenuWin && !selMenuWin.isDestroyed() && selMenuWin.isVisible()) { hideSelMenu(); return; }
  const b = barWin.getBounds();
  let d = null; try { d = screen.getDisplayMatching(b); } catch (e) { }
  const area = (d && d.workArea) || screen.getPrimaryDisplay().workArea;
  let x = Math.round(b.x + (Number(pos && pos.relX) || 0));
  let y = Math.round(b.y + b.height + 4);
  if (x + SEL_MENU_W > area.x + area.width - 8) x = area.x + area.width - SEL_MENU_W - 8;
  if (y + SEL_MENU_H > area.y + area.height - 8) y = Math.round(b.y - SEL_MENU_H - 4);
  if (!selMenuWin || selMenuWin.isDestroyed()) {
    selMenuWin = new BrowserWindow({
      width: SEL_MENU_W, height: SEL_MENU_H, x: Math.round(x), y: Math.round(y), frame: false, transparent: true, backgroundColor: '#00000000',
      resizable: false, maximizable: false, minimizable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, show: false,
      webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
    });
    selMenuWin.setAlwaysOnTop(true, 'screen-saver');
    try { selMenuWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) { }
    selMenuWin.loadFile(path.join(__dirname, 'selectionmenu.html'));
    selMenuWin.webContents.on('will-navigate', (e) => e.preventDefault());
    selMenuWin.on('blur', () => { hideSelMenu(); });
    selMenuWin.on('closed', () => { selMenuWin = null; });
  } else selMenuWin.setBounds({ x: Math.round(x), y: Math.round(y), width: SEL_MENU_W, height: SEL_MENU_H });
  selMenuWin.showInactive(); selMenuWin.moveTop();
}
ipcMain.on('selbar-menu-toggle', (_e, pos) => { toggleSelMenu(pos); });
ipcMain.on('selbar-menu-close', () => { hideSelMenu(); });
/* v0.1.0：浮条「外扩 / 收缩」滑块弹窗 —— 点浮条上的选区外扩/收缩按钮弹出：往左收缩、往右外扩，
   中间大号显示当前数值；拖动滑块实时把增量发给 PS 插件（selBarAction grow/shrink），
   同时把当前累计数值回传浮条按钮做角标（＋N / －N）。blur 自动收起并还焦点给 PS。 */
let selGrowWin = null, selGrowBlurAt = 0;
const SEL_GROW_W = 252, SEL_GROW_H = 78;
function hideSelGrow() {
  if (selGrowWin && !selGrowWin.isDestroyed()) {
    try {
      if (selGrowWin.isVisible()) { selGrowWin.hide(); try { refocusPhotoshop(); } catch (e0) { } }
    } catch (e) { }
  }
}
function toggleSelGrow(pos) {
  if (!barWin || barWin.isDestroyed()) return;
  if (selGrowWin && !selGrowWin.isDestroyed() && selGrowWin.isVisible()) { hideSelGrow(); return; }
  /* 点浮条按钮时弹窗先因 blur 收起、紧接着 click 才到 —— 这种情况不要再立刻弹出来 */
  if (Date.now() - selGrowBlurAt < 280) return;
  const b = barWin.getBounds();
  let d = null; try { d = screen.getDisplayMatching(b); } catch (e) { }
  const area = (d && d.workArea) || screen.getPrimaryDisplay().workArea;
  let x = Math.round(b.x + b.width / 2 - SEL_GROW_W / 2);
  const relX = Number(pos && pos.relX);
  if (isFinite(relX) && relX > 0) x = Math.round(b.x + relX - SEL_GROW_W / 2);
  if (x + SEL_GROW_W > area.x + area.width - 8) x = area.x + area.width - SEL_GROW_W - 8;
  if (x < area.x + 8) x = area.x + 8;
  let y = Math.round(b.y + b.height + 6);
  if (y + SEL_GROW_H > area.y + area.height - 8) y = Math.round(b.y - SEL_GROW_H - 6);
  if (y < area.y + 8) y = area.y + 8;
  if (!selGrowWin || selGrowWin.isDestroyed()) {
    selGrowWin = new BrowserWindow({
      width: SEL_GROW_W, height: SEL_GROW_H, x: x, y: y, frame: false, transparent: true, backgroundColor: '#00000000',
      resizable: false, maximizable: false, minimizable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, show: false,
      webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
    });
    selGrowWin.setAlwaysOnTop(true, 'screen-saver');
    try { selGrowWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) { }
    selGrowWin.loadFile(path.join(__dirname, 'selectiongrow.html'));
    selGrowWin.webContents.on('will-navigate', (e) => e.preventDefault());
    selGrowWin.on('blur', () => { selGrowBlurAt = Date.now(); hideSelGrow(); });
    selGrowWin.on('closed', () => { selGrowWin = null; });
    selGrowWin.webContents.once('did-finish-load', () => {
      try {
        if (!selGrowWin || selGrowWin.isDestroyed()) return;
        selGrowWin.webContents.send('selgrow-reset');
        selGrowWin.show(); selGrowWin.focus();
      } catch (e) { }
    });
  } else {
    selGrowWin.setBounds({ x: x, y: y, width: SEL_GROW_W, height: SEL_GROW_H });
    try { selGrowWin.webContents.send('selgrow-reset'); } catch (e) { }
    selGrowWin.show(); selGrowWin.focus();
  }
}
ipcMain.on('selbar-grow-toggle', (_e, pos) => { toggleSelGrow(pos); });
ipcMain.on('selgrow-close', () => { hideSelGrow(); });
ipcMain.on('selbar-grow-value', (_e, d) => {
  try { if (barWin && !barWin.isDestroyed()) barWin.webContents.send('selbar-grow-value', { v: Math.round(Number(d && d.v) || 0) }); } catch (e) { }
});
/* v1.9.121：浮条提示条 —— 独立小窗，显示在浮条正下方，鼠标穿透（不挡任何按钮/点击），自动消失 */
let barToastWin = null, barToastHideT = null, barToastPending = null;
const BAR_TOAST_W = 420, BAR_TOAST_H = 30;
function barToastBounds() {
  let b = { x: 0, y: 0, width: BAR_W, height: BAR_H };
  try { if (barWin && !barWin.isDestroyed()) b = barWin.getBounds(); } catch (e) { }
  let area = null; try { area = screen.getDisplayMatching(b).workArea; } catch (e) { }
  if (!area) area = screen.getPrimaryDisplay().workArea;
  let x = Math.round(b.x + 6);
  if (x + BAR_TOAST_W > area.x + area.width - 4) x = Math.round(area.x + area.width - BAR_TOAST_W - 4);
  if (x < area.x + 4) x = area.x + 4;
  let y = Math.round(b.y + b.height + 4);
  if (y + BAR_TOAST_H > area.y + area.height - 2) y = Math.round(b.y - BAR_TOAST_H - 4);
  return { x: x, y: y, width: BAR_TOAST_W, height: BAR_TOAST_H };
}
function ensureBarToastWin() {
  if (barToastWin && !barToastWin.isDestroyed()) return barToastWin;
  const bb = barToastBounds();
  barToastWin = new BrowserWindow({
    width: bb.width, height: bb.height, x: bb.x, y: bb.y,
    frame: false, transparent: true, backgroundColor: '#00000000', resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
    hasShadow: false, show: false, focusable: false, acceptFirstMouse: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
  });
  try { barToastWin.setAlwaysOnTop(true, 'screen-saver'); } catch (e) { }
  try { barToastWin.setIgnoreMouseEvents(true, { forward: true }); } catch (e) { }
  try { barToastWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) { }
  try { barToastWin.setFocusable(false); } catch (e) { }
  barToastWin.on('closed', () => { barToastWin = null; });
  barToastWin.loadFile(path.join(__dirname, 'seltoast.html'));
  barToastWin.webContents.once('did-finish-load', () => {
    if (barToastPending) { const p = barToastPending; barToastPending = null; try { barToastWin.webContents.send('seltoast-show', p); } catch (e) { } try { barToastWin.showInactive(); barToastWin.moveTop(); } catch (e) { } }
  });
  return barToastWin;
}
function repositionBarToast() {
  try { if (barToastWin && !barToastWin.isDestroyed()) barToastWin.setBounds(barToastBounds(), false); } catch (e) { }
}
function hideBarToast() {
  clearTimeout(barToastHideT); barToastPending = null;
  try { if (barToastWin && !barToastWin.isDestroyed()) { barToastWin.webContents.send('seltoast-clear'); barToastWin.hide(); } } catch (e) { }
}
function showBarToast(text, bad) {
  const t = String(text || '').trim();
  if (!t) { hideBarToast(); return; }
  if (!barWin || barWin.isDestroyed() || !barWin.isVisible()) return;
  const w = ensureBarToastWin();
  try { w.setBounds(barToastBounds(), false); } catch (e) { }
  clearTimeout(barToastHideT);
  const payload = { text: t, bad: !!bad };
  if (w.webContents.isLoading()) { barToastPending = payload; }
  else { try { w.webContents.send('seltoast-show', payload); } catch (e) { } }
  try { w.showInactive(); w.moveTop(); } catch (e) { }
  barToastHideT = setTimeout(() => { try { if (barToastWin && !barToastWin.isDestroyed()) { barToastWin.webContents.send('seltoast-clear'); barToastWin.hide(); } } catch (e) { } }, (bad ? 3800 : 2400) + 150);
}
ipcMain.on('selbar-msg-show', (_e, d) => { showBarToast(String((d && d.text) || ''), !!(d && d.bad)); });
ipcMain.on('selbar-toast', (_e, d) => {
  showBarToast(String((d && d.text) || ''), !!(d && d.bad));
  if (barWin && !barWin.isDestroyed()) { try { barWin.webContents.send('selbar-msg', d || {}); } catch (e) { } }
});

/* ── v1.5.7：独立设置窗口（对照 Vplugins「设置」弹新窗口）── */
let lightPanelWin = null, lightPanelAllowClose = false;
function createLightPanelWindow() {
  if (lightPanelWin && !lightPanelWin.isDestroyed()) { try { lightPanelWin.setAlwaysOnTop(true, 'screen-saver'); lightPanelWin.show(); lightPanelWin.focus(); lightPanelWin.moveTop(); } catch (e) { } return lightPanelWin; }
  const area = screen.getPrimaryDisplay().workArea;
  const w = Math.min(540, area.width - 20), h = Math.min(720, area.height - 20);
  lightPanelWin = new BrowserWindow({
    width: w, height: h, x: Math.round(area.x + (area.width - w) / 2), y: Math.round(area.y + (area.height - h) / 2),
    frame: false, transparent: true, backgroundColor: '#00000000', resizable: true, minWidth: 440, minHeight: 560,
    alwaysOnTop: true, skipTaskbar: true, title: '仿色打光 · 参考图面板',
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
  });
  try { lightPanelWin.setAlwaysOnTop(true, 'screen-saver'); } catch (e) { }
  lightPanelWin.loadFile(path.join(__dirname, 'lightpanel.html'));
  /* 打光面板：只有点面板上的 ✕ 才关闭；失焦自动回到最上层，不自动隐藏/消失 */
  lightPanelWin.on('blur', () => {
    try { if (lightPanelWin && !lightPanelWin.isDestroyed()) lightPanelWin.setAlwaysOnTop(true, 'screen-saver'); } catch (e) { }
  });
  lightPanelWin.on('close', (e) => {
    if (!app.isQuitting && !lightPanelAllowClose) { e.preventDefault(); }
  });
  lightPanelWin.on('closed', () => { lightPanelWin = null; lightPanelAllowClose = false; });
  return lightPanelWin;
}
ipcMain.on('close-light-panel', () => {
  if (lightPanelWin && !lightPanelWin.isDestroyed()) { lightPanelAllowClose = true; lightPanelWin.close(); }
});
ipcMain.handle('open-light-panel', () => { try { const w = createLightPanelWindow(); w.setAlwaysOnTop(true, 'screen-saver'); w.show(); w.focus(); w.moveTop(); return { ok: true }; } catch (e) { return { ok: false, error: String((e && e.message) || e) }; } });
/* v1.9.110：仿色打光参考图面板 —— 把用户替换的图片保存到 desktop/samples/custom/，返回相对地址 */
ipcMain.handle('lightpanel-save-image', async (_e, d) => {
  try {
    const src = String((d && d.dataUrl) || '');
    const m = /^data:image\/(png|jpe?g|webp|gif|bmp);base64,([\s\S]+)$/i.exec(src);
    if (!m) return { ok: false, error: '只支持 png / jpg / webp / gif / bmp 图片' };
    const ext0 = m[1].toLowerCase(); const ext = ext0 === 'jpeg' ? 'jpg' : ext0;
    const dir = path.join(__dirname, 'samples', 'custom');
    fs.mkdirSync(dir, { recursive: true });
    const key = String((d && d.key) || 'img').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/[^\w\u4e00-\u9fff.-]/g, '_').slice(0, 60) || 'img';
    const name = key + '_' + Date.now().toString(36) + '.' + ext;
    fs.writeFileSync(path.join(dir, name), Buffer.from(m[2], 'base64'));
    const oldUrl = String((d && d.oldUrl) || '');
    const om = /^samples\/custom\/([^/?#]+)$/.exec(oldUrl);
    if (om) { try { const op = path.join(dir, om[1]); if (fs.existsSync(op) && path.dirname(op) === dir) fs.unlinkSync(op); } catch (e2) { } }
    return { ok: true, url: 'samples/custom/' + encodeURIComponent(name) };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
ipcMain.handle('read-local-image', (_e, rel) => {
  try { const p = path.join(__dirname, String(rel || '').replace(/^[/\\]+/, '')); const b = fs.readFileSync(p); return 'data:image/jpeg;base64,' + b.toString('base64'); } catch (e) { return ''; }
});
ipcMain.on('lightpanel-apply', (_e, d) => { try { if (win && !win.isDestroyed()) win.webContents.send('light-panel-apply', d || {}); } catch (e) { } });
let __lightSelSeq = 0, __lightSelData = null;
ipcMain.on('lightpanel-select', (_e, d) => {
  __lightSelSeq++; __lightSelData = Object.assign({}, d || {}, { _seq: __lightSelSeq, _at: Date.now() });
  try { if (win && !win.isDestroyed()) win.webContents.send('light-preset-select', __lightSelData); } catch (e) { }
});
ipcMain.handle('get-light-selection', () => ({ seq: __lightSelSeq, data: __lightSelData }));
ipcMain.on('float-light-state', (_e, d) => { try { if (lightPanelWin && !lightPanelWin.isDestroyed()) lightPanelWin.webContents.send('light-state-sync', d || {}); } catch (e) { } });

let presetWin = null, presetCollapsed = false, presetRestoreBounds = null, presetMoveT = null, presetIgnoreMove = 0;
const PRESET_POS_FILE = path.join(__dirname, '_preset_pos.json');
function loadPresetPos() { try { return JSON.parse(fs.readFileSync(PRESET_POS_FILE, 'utf8')); } catch (e) { return null; } }
function savePresetPos(b) { try { fs.writeFileSync(PRESET_POS_FILE, JSON.stringify(b)); } catch (e) { } }
function doPresetCollapse(edge) {
  try {
    if (!presetWin || presetWin.isDestroyed() || presetCollapsed) return;
    presetRestoreBounds = presetWin.getBounds();
    presetCollapsed = true; presetIgnoreMove = Date.now() + 500;
    const wa = screen.getDisplayMatching(presetRestoreBounds).workArea;
    let b;
    if (edge === 'left') b = { x: wa.x, y: Math.max(wa.y + 40, Math.min(presetRestoreBounds.y, wa.y + wa.height - 150)), width: 34, height: 140 };
    else if (edge === 'right') b = { x: wa.x + wa.width - 34, y: Math.max(wa.y + 40, Math.min(presetRestoreBounds.y, wa.y + wa.height - 150)), width: 34, height: 140 };
    else b = { x: Math.round(wa.x + (wa.width - 150) / 2), y: wa.y, width: 150, height: 34 };
    presetWin.setResizable(false); presetWin.setBounds(b, true);
    try { presetWin.webContents.send('preset-collapse', { edge }); } catch (e) { }
  } catch (e) { }
}
function doPresetExpand() {
  try {
    if (!presetWin || presetWin.isDestroyed() || !presetCollapsed) return;
    presetCollapsed = false; presetIgnoreMove = Date.now() + 500;
    const b = presetRestoreBounds || { width: 780, height: 900 };
    presetWin.setResizable(true); presetWin.setBounds(b, true);
    try { presetWin.webContents.send('preset-expand'); } catch (e) { }
  } catch (e) { }
}
ipcMain.on('preset-expand', () => doPresetExpand());
function createPresetWindow() {
  if (presetWin && !presetWin.isDestroyed()) { try { if (presetCollapsed) doPresetExpand(); presetWin.show(); presetWin.focus(); } catch (e) { } return presetWin; }
  const area = screen.getPrimaryDisplay().workArea;
  const saved = loadPresetPos();
  const bounds = (saved && saved.width >= 600 && saved.x + saved.width > area.x + 40 && saved.x < area.x + area.width - 40 && saved.y + 40 > area.y && saved.y < area.y + area.height - 40)
    ? saved : { width: 780, height: 900, x: Math.round(area.x + (area.width - 780) / 2), y: area.y + Math.round((area.height - 900) / 2) };
  presetWin = new BrowserWindow({
    width: bounds.width, height: Math.min(bounds.height, area.height - 20), x: bounds.x, y: bounds.y, minWidth: 620, minHeight: 520, frame: false, transparent: false, backgroundColor: '#0b1118',
    resizable: true, maximizable: false, title: '帅虎AIGC · 预设面板',
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
  });
  try { presetWin.setMenuBarVisibility(false); } catch (e) { }
  presetCollapsed = false;
  presetWin.loadFile(path.join(__dirname, 'presets.html'));
  presetWin.on('move', () => {
    if (presetCollapsed || Date.now() < presetIgnoreMove) return;
    clearTimeout(presetMoveT);
    presetMoveT = setTimeout(() => {
      try {
        if (!presetWin || presetWin.isDestroyed() || presetCollapsed) return;
        const b = presetWin.getBounds();
        const wa = screen.getDisplayMatching(b).workArea;
        if (b.x - wa.x <= 10) return doPresetCollapse('left');
        if (wa.x + wa.width - (b.x + b.width) <= 10) return doPresetCollapse('right');
        if (b.y - wa.y <= 8) return doPresetCollapse('top');
        savePresetPos(b);
      } catch (e) { }
    }, 350);
  });
  presetWin.on('closed', () => { presetWin = null; presetCollapsed = false; });
  return presetWin;
}
function createSettingsWindow() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return settingsWin; }
  /* v1.8.26：设置窗改成「左侧导航 + 右侧设置行」，参考 Vplugins 的软件设置；
     窗口默认 900×680，可拖边缩放，位置居中。 */
  const sArea = screen.getPrimaryDisplay().workArea;
  const sW = Math.min(900, sArea.width - 40);
  const sH = Math.min(680, sArea.height - 40);
  settingsWin = new BrowserWindow({
    width: sW, height: sH,
    x: Math.round(sArea.x + (sArea.width - sW) / 2), y: Math.round(sArea.y + (sArea.height - sH) / 2),
    frame: false, transparent: true,   /* v1.9.17：透明窗 + CSS 控 alpha（设置窗背景不透明度 / 壁纸） */
    backgroundColor: '#00000000', resizable: true, maximizable: false,
    minWidth: 760, minHeight: 520, hasShadow: false,
    skipTaskbar: true, show: false, alwaysOnTop: true, hasShadow: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false }
  });
  /* v1.8.12：设置窗必须和菜单窗同层（screen-saver），否则第一次点菜单
     「设置」时窗口会被 PS 主窗压在下面，看起来像没反应，要再点一次才出来。 */
  settingsWin.setAlwaysOnTop(true, 'screen-saver');
  settingsWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  let raised = false;
  const raise = () => {
    if (raised || !settingsWin || settingsWin.isDestroyed()) return;
    raised = true;
    try { settingsWin.show(); settingsWin.focus(); settingsWin.moveTop(); } catch (e) { }
  };
  settingsWin.once('did-finish-load', raise);
  settingsWin.loadFile(path.join(__dirname, 'settings.html'));
  settingsWin.on('closed', () => { settingsWin = null; });
  setTimeout(raise, 120);   /* 加载慢时也先把窗口亮出来 */
  return settingsWin;
}
ipcMain.on('open-settings-window', (_e, d) => {
  try {
    const w = createSettingsWindow();
    w.show();
    w.focus();
    /* v1.9.11：支持带 page 指定设置窗打开到哪一页（浮窗「优化」胶囊 → ai 页） */
    const page = (d && d.page) || '';
    if (page) {
      const go = () => { try { if (w && !w.isDestroyed()) w.webContents.send('goto-page', page); } catch (e) { } };
      go();
      setTimeout(go, 160);
      try { w.webContents.once('did-finish-load', go); } catch (e) { }
    }
  } catch (e) {
    console.log('[Panel] 打开设置窗口失败: ' + (e && e.message || e));
  }
});
ipcMain.on('close-settings-window', () => { if (settingsWin && !settingsWin.isDestroyed()) settingsWin.close(); });

/* ── v1.9.75：辅助功能独立窗 + Photoshop COM/ExtendScript 桥接 ──
   浮窗每个功能区顶部都有「辅助」按钮；点开本窗操作双曲线 / 完美皮肤 / 智能填充 / 黑白观察 / 色相统一 / 图层工具。
   Electron 通过常驻 PowerShell 进程调用 Photoshop COM DoJavaScript（每次重新 evalFile 脚本库）。 */
const AUX_W = 396, AUX_H = 800;
const AUX_LIB_FILE = path.join(__dirname, 'aux', 'aux-lib.jsx');
const AUX_BRIDGE_FILE = path.join(__dirname, 'aux', 'aux-bridge.ps1');
let auxPs = null, auxSeq = 0, auxBuf = '';
const auxPending = {};
let auxFillTimer = null, auxFillBusy = false;
let auxFillCfg = { enabled: false, feather: 0, newLayer: true };

function ensureAuxBridge() {
  if (process.platform !== 'win32') throw new Error('辅助功能（PS 脚本桥接）目前仅支持 Windows 版');
  if (auxPs && !auxPs.killed) return auxPs;
  auxBuf = '';
  try {
    auxPs = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', AUX_BRIDGE_FILE], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) { throw new Error('无法启动 PowerShell 辅助桥接：' + ((e && e.message) || e)); }
  const child = auxPs;
  child.stdout.on('data', (d) => {
    auxBuf += d.toString('utf8');
    let i;
    while ((i = auxBuf.indexOf('\n')) >= 0) {
      const line = auxBuf.slice(0, i).trim(); auxBuf = auxBuf.slice(i + 1);
      if (!line) continue;
      let m = null; try { m = JSON.parse(line); } catch (e) { continue; }
      const p = auxPending[m.id];
      if (!p) continue;
      delete auxPending[m.id];
      if (!m.ok) { p.resolve({ ok: false, error: m.error || 'Photoshop 脚本执行失败' }); continue; }
      let data = null;
      try { data = JSON.parse(m.result); } catch (e) { data = { ok: true, msg: String(m.result || '') }; }
      if (!data || typeof data !== 'object') data = { ok: true, msg: String(m.result || '') };
      p.resolve({ ok: true, data });
    }
  });
  child.stderr.on('data', () => { });
  child.on('error', (e) => {
    Object.keys(auxPending).forEach(k => { try { auxPending[k].resolve({ ok: false, error: '辅助桥接启动失败：' + ((e && e.message) || e) }); } catch (e2) { } delete auxPending[k]; });
    auxPs = null;
  });
  child.on('exit', () => {
    Object.keys(auxPending).forEach(k => { try { auxPending[k].resolve({ ok: false, error: '辅助桥接进程已退出，请重试' }); } catch (e) { } delete auxPending[k]; });
    if (auxPs === child) auxPs = null;
  });
  return child;
}
function auxRun(action, params, timeoutMs) {
  return new Promise((resolve) => {
    let child = null;
    try { child = ensureAuxBridge(); } catch (e) { return resolve({ ok: false, error: String((e && e.message) || e) }); }
    const id = String(++auxSeq);
    const libPath = AUX_LIB_FILE.replace(/\\/g, '/');
    const pj = JSON.stringify(params || {});
    const code = '(function(){ $.evalFile(File(' + JSON.stringify(libPath) + ')); return $.global.__shAuxDispatch(' + JSON.stringify(String(action)) + ', ' + JSON.stringify(pj) + '); })()';
    const b64 = Buffer.from(code, 'utf8').toString('base64');
    const timer = setTimeout(() => {
      if (auxPending[id]) { delete auxPending[id]; resolve({ ok: false, error: '操作超时（Photoshop 可能正忙）' }); }
    }, timeoutMs || 30000);
    auxPending[id] = { resolve: (r) => { clearTimeout(timer); resolve(r); } };
    try { child.stdin.write(JSON.stringify({ id, b64 }) + '\n'); }
    catch (e) { clearTimeout(timer); delete auxPending[id]; resolve({ ok: false, error: '无法写入辅助桥接：' + ((e && e.message) || e) }); }
  });
}
function createDr5Window() {
  if (dr5Win && !dr5Win.isDestroyed()) return dr5Win;
  const disp = screen.getDisplayMatching((win && !win.isDestroyed()) ? win.getBounds() : screen.getPrimaryDisplay().workArea);
  const wa = disp.workArea;
  const w0 = 304, h0 = 152;
  let x = Math.round(wa.x + wa.width - w0 - 24);
  let y = Math.round(wa.y + Math.max(20, wa.height - h0 - 24));
  try {
    if (win && !win.isDestroyed()) {
      const b = win.getBounds();
      x = Math.round(b.x + b.width - w0);
      y = Math.round(b.y + b.height + 8);
      if (y + h0 > wa.y + wa.height) y = Math.round(b.y - h0 - 8);
      x = Math.max(wa.x + 4, Math.min(wa.x + wa.width - w0 - 4, x));
      y = Math.max(wa.y + 4, Math.min(wa.y + wa.height - h0 - 4, y));
    }
  } catch (e) { }
  dr5Win = new BrowserWindow({
    width: w0, height: h0, x: x, y: y,
    frame: false, transparent: true, backgroundColor: '#00000000',
    resizable: false, maximizable: false, minimizable: false,
    skipTaskbar: true, show: false, alwaysOnTop: true, hasShadow: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
  });
  try { dr5Win.setAlwaysOnTop(true, 'floating'); } catch (e) { }
  dr5Win.loadFile(path.join(__dirname, 'dr5.html'));
  dr5Win.once('ready-to-show', () => { try { if (dr5Win && !dr5Win.isDestroyed()) { dr5Win.show(); dr5Win.focus(); } } catch (e) { } });
  dr5Win.on('closed', () => { dr5Win = null; });
  return dr5Win;
}
ipcMain.on('open-dr5-window', () => {
  try {
    const w = createDr5Window();
    if (w.isVisible()) { w.show(); w.focus(); w.moveTop(); } else { w.once('ready-to-show', () => { try { w.show(); w.focus(); } catch (e) { } }); }
  } catch (e) { console.log('[DR5] 打开失败: ' + ((e && e.message) || e)); }
});
ipcMain.on('close-dr5-window', () => {
  if (dr5Win && !dr5Win.isDestroyed()) { try { dr5Win.close(); } catch (e) { } }
});
ipcMain.handle('dr5-run', async (_e, d) => {
  const kind = String((d && d.action) || 'quick');
  const map = { quick: 'dr5Quick', batch: 'dr5Batch', settings: 'dr5Settings' };
  const action = map[kind];
  if (!action) return { ok: false, error: '未知 DR5 操作' };
  return auxRun(action, {}, 30 * 60 * 1000);
});
function createAuxWindow() {
  if (auxWin && !auxWin.isDestroyed()) return auxWin;
  const disp = screen.getDisplayMatching((win && !win.isDestroyed()) ? win.getBounds() : screen.getPrimaryDisplay().workArea);
  const wa = disp.workArea;
  const w0 = Math.min(AUX_W, Math.max(340, wa.width - 20));
  const h0 = Math.min(AUX_H, Math.max(520, wa.height - 20));
  let x = Math.round(wa.x + wa.width - w0 - 24);
  let y = Math.round(wa.y + Math.max(20, (wa.height - h0) / 2));
  try {
    if (win && !win.isDestroyed()) {
      const b = win.getBounds();
      x = Math.round(b.x + b.width + 10);
      if (x + w0 > wa.x + wa.width) x = Math.round(b.x - w0 - 10);
      x = Math.max(wa.x + 4, Math.min(wa.x + wa.width - w0 - 4, x));
      y = Math.max(wa.y + 4, Math.min(wa.y + wa.height - h0 - 4, Math.round(b.y - 120)));
    }
  } catch (e) { }
  auxWin = new BrowserWindow({
    width: w0, height: h0, x: x, y: y,
    frame: false, transparent: true, backgroundColor: '#00000000',
    resizable: true, maximizable: false, minWidth: 340, minHeight: 520,
    skipTaskbar: true, show: false, alwaysOnTop: true, hasShadow: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
  });
  try { auxWin.setAlwaysOnTop(true, 'floating'); } catch (e) { }
  auxWin.loadFile(path.join(__dirname, 'aux.html'));
  auxWin.once('ready-to-show', () => { try { if (auxWin && !auxWin.isDestroyed()) { auxWin.show(); auxWin.focus(); } } catch (e) { } });
  auxWin.on('show', () => { try { updateAuxFillTimer(); } catch (e) { } });
  auxWin.on('hide', () => { try { if (auxFillTimer) { clearInterval(auxFillTimer); auxFillTimer = null; } } catch (e) { } });
  auxWin.on('closed', () => { auxWin = null; try { if (auxFillTimer) { clearInterval(auxFillTimer); auxFillTimer = null; } } catch (e) { } });
  return auxWin;
}
function updateAuxFillTimer() {
  if (auxFillTimer) { clearInterval(auxFillTimer); auxFillTimer = null; }
  if (!auxFillCfg.enabled) return;
  if (!auxWin || auxWin.isDestroyed() || !auxWin.isVisible()) return;
  auxFillTimer = setInterval(async () => {
    if (auxFillBusy || !auxFillCfg.enabled) return;
    auxFillBusy = true;
    try {
      const cfg = Object.assign({}, auxFillCfg);
      const r = await auxRun('fillPoll', { feather: cfg.feather, newLayer: cfg.newLayer }, 30000);
      if (auxWin && !auxWin.isDestroyed()) {
        if (r && r.ok && r.data && r.data.filled) {
          try { auxWin.webContents.send('aux-event', { type: 'fill', ok: true, layer: r.data.layer || '' }); } catch (e) { }
        } else if (r && r.ok && r.data && r.data.error) {
          const now = Date.now();
          if (!auxFillCfg._lastErrAt || now - auxFillCfg._lastErrAt > 4000) {
            auxFillCfg._lastErrAt = now;
            try { auxWin.webContents.send('aux-event', { type: 'fill', ok: false, error: r.data.error }); } catch (e) { }
          }
        }
      }
    } catch (e) { }
    finally { auxFillBusy = false; }
  }, 650);
}
ipcMain.on('open-aux-window', () => {
  try {
    const w = createAuxWindow();
    if (w.isVisible()) { w.focus(); w.moveTop(); } else w.show();
  } catch (e) { console.log('[Aux] 打开失败: ' + ((e && e.message) || e)); }
});
ipcMain.on('close-aux-window', () => {
  auxFillCfg.enabled = false; auxFillCfg._lastErrAt = 0;
  if (auxFillTimer) { clearInterval(auxFillTimer); auxFillTimer = null; }
  if (auxWin && !auxWin.isDestroyed()) { try { auxWin.close(); } catch (e) { } }
});
ipcMain.handle('aux-run', async (_e, d) => {
  const action = String((d && d.action) || '');
  if (!action) return { ok: false, error: '缺少操作名' };
  return auxRun(action, (d && d.params) || {}, 45000);
});
ipcMain.handle('aux-fill-set', async (_e, d) => {
  auxFillCfg.enabled = !!(d && d.enabled);
  auxFillCfg.feather = Math.max(0, Math.min(250, Number(d && d.feather) || 0));
  auxFillCfg.newLayer = !!(d && d.newLayer);
  auxFillCfg._lastErrAt = 0;
  updateAuxFillTimer();
  return { ok: true };
});
/* ── v1.9.76：辉光编辑大窗口 ──
   载入当前 PS 文档（经 COM 导出限长边 1600 的合成图）→ 窗口里调强度/扩散/高光范围/曝光/染色/光散射/画笔蒙版
   → 确定时把「辉光层」（黑底，PS 里滤色模式）置入原文档最上方并命名为「辉光」，原图分辨率不受影响。 */
function glowTempDir() {
  const dir = path.join(require('os').tmpdir(), 'shuaihu_glow');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { }
  return dir;
}
function createGlowWindow() {
  if (glowWin && !glowWin.isDestroyed()) return glowWin;
  const disp = screen.getPrimaryDisplay();
  const wa = disp.workArea;
  const w0 = Math.min(1360, Math.max(900, wa.width - 80));
  const h0 = Math.min(850, Math.max(600, wa.height - 80));
  const x = Math.round(wa.x + (wa.width - w0) / 2);
  const y = Math.round(wa.y + (wa.height - h0) / 2);
  glowWin = new BrowserWindow({
    width: w0, height: h0, x: x, y: y,
    frame: false, transparent: false, backgroundColor: '#1e1e1e',
    resizable: true, maximizable: true, minWidth: 900, minHeight: 600,
    skipTaskbar: true, show: false, alwaysOnTop: true,
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
  });
  try { glowWin.setMenuBarVisibility(false); } catch (e) { }
  /* v0.1.0：置顶浮于 PS 之上 —— 以前 alwaysOnTop=false，点回 PS 后辉光窗口就被 PS 盖住像「消失」；现在只有用户点关闭/Esc 才消失 */
  try { glowWin.setAlwaysOnTop(true, 'floating'); } catch (e) { }
  try { glowWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) { }
  glowWin.loadFile(path.join(__dirname, 'glow.html'));
  glowWin.once('ready-to-show', () => { try { if (glowWin && !glowWin.isDestroyed()) { glowWin.show(); glowWin.focus(); } } catch (e) { } });
  glowWin.on('closed', () => { glowWin = null; });
  return glowWin;
}
ipcMain.on('open-glow-window', () => {
  try {
    const w = createGlowWindow();
    if (w.isVisible()) { w.show(); w.focus(); w.moveTop(); } else { w.once('ready-to-show', () => { try { w.show(); w.focus(); } catch (e) { } }); }
  } catch (e) { console.log('[Glow] 打开失败: ' + ((e && e.message) || e)); }
});
ipcMain.on('close-glow-window', () => {
  if (glowWin && !glowWin.isDestroyed()) { try { glowWin.close(); } catch (e) { } }
});
ipcMain.handle('glow-load-ps', async () => {
  try {
    const dir = glowTempDir();
    const file = path.join(dir, 'glow_src_' + Date.now() + '.jpg');
    const r = await auxRun('glowExport', { maxDim: 1600, path: file.replace(/\\/g, '/') }, 60000);
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || '导出当前文档失败' };
    const d = r.data || {};
    if (d.error) return { ok: false, error: d.error };
    if (!fs.existsSync(file)) return { ok: false, error: 'Photoshop 没有导出图像文件' };
    const buf = fs.readFileSync(file);
    try { fs.unlinkSync(file); } catch (e) { }
    return { ok: true, dataUrl: 'data:image/jpeg;base64,' + buf.toString('base64'), meta: d };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
ipcMain.handle('glow-apply', async (_e, d) => {
  try {
    const dataUrl = String((d && d.dataUrl) || '');
    const m = /^data:image\/(png|jpeg);base64,([\s\S]+)$/i.exec(dataUrl);
    if (!m) return { ok: false, error: '缺少辉光图层图像数据' };
    const dir = glowTempDir();
    const ext = m[1].toLowerCase() === 'png' ? '.png' : '.jpg';
    const file = path.join(dir, 'glow_layer_' + Date.now() + ext);
    fs.writeFileSync(file, Buffer.from(m[2], 'base64'));
    const r = await auxRun('glowApply', { path: file.replace(/\\/g, '/'), docId: d && d.docId }, 60000);
    try { fs.unlinkSync(file); } catch (e) { }
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || '置入 PS 失败' };
    const rd = r.data || {};
    if (rd.error) return { ok: false, error: rd.error };
    return { ok: true, data: rd };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});


/* ── v0.1.0：智能液化窗口 ── */
function liquifyTempDir() { const dir = path.join(require('os').tmpdir(), 'shuaihu_liquify'); try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { } return dir; }
function liquifyPython() { return path.join(__dirname, '..', 'runtime', 'comfyui-project', 'ComfyUI', '.venv', 'Scripts', 'python.exe'); }
function liquifyScript() { return path.join(__dirname, 'aux', 'liquify_analyze.py'); }
function runLiquifyPython(args, timeoutMs) {
  return new Promise((resolve) => {
    let out = '', err = '', done = false;
    let child;
    try {
      child = spawn(liquifyPython(), [liquifyScript()].concat(args), { windowsHide: true, env: Object.assign({}, process.env, { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }) });
    } catch (e) { return resolve({ ok: false, error: String((e && e.message) || e) }); }
    const timer = setTimeout(() => { if (!done) { done = true; try { child.kill(); } catch (e) { } resolve({ ok: false, error: '液化处理超时' }); } }, timeoutMs || 120000);
    child.stdout.on('data', d => { out += d.toString('utf8'); });
    child.stderr.on('data', d => { err += d.toString('utf8'); });
    child.on('error', e => { if (!done) { done = true; clearTimeout(timer); resolve({ ok: false, error: String((e && e.message) || e) }); } });
    child.on('close', () => {
      if (done) return; done = true; clearTimeout(timer);
      try { const j = JSON.parse(out.trim().split(/\r?\n/).pop() || 'null'); if (j && typeof j === 'object') return resolve(j); } catch (e) { }
      resolve({ ok: false, error: '液化脚本没有返回结果' + (err ? '：' + err.slice(-200) : '') });
    });
  });
}
function createLiquifyWindow() {
  if (liquifyWin && !liquifyWin.isDestroyed()) return liquifyWin;
  const disp = screen.getDisplayMatching((win && !win.isDestroyed()) ? win.getBounds() : screen.getPrimaryDisplay().workArea);
  const wa = disp.workArea;
  const w0 = Math.min(1480, Math.max(1080, wa.width - 60));
  const h0 = Math.min(940, Math.max(680, wa.height - 70));
  const x = Math.round(wa.x + (wa.width - w0) / 2);
  const y = Math.round(wa.y + (wa.height - h0) / 2);
  liquifyWin = new BrowserWindow({
    width: w0, height: h0, x: x, y: y,
    frame: false, transparent: false, backgroundColor: '#0a1018',
    resizable: true, maximizable: true, minWidth: 1080, minHeight: 680,
    skipTaskbar: true, show: false, alwaysOnTop: true,
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
  });
  try { liquifyWin.setMenuBarVisibility(false); } catch (e) { }
  try { liquifyWin.setAlwaysOnTop(true, 'floating'); } catch (e) { }
  try { liquifyWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) { }
  liquifyWin.loadFile(path.join(__dirname, 'liquify.html'));
  liquifyWin.once('ready-to-show', () => { try { if (liquifyWin && !liquifyWin.isDestroyed()) { liquifyWin.show(); liquifyWin.focus(); } } catch (e) { } });
  liquifyWin.on('closed', () => { liquifyWin = null; });
  return liquifyWin;
}
ipcMain.on('open-liquify-window', () => {
  try {
    const w = createLiquifyWindow();
    if (w.isVisible()) { w.show(); w.focus(); w.moveTop(); } else { w.once('ready-to-show', () => { try { w.show(); w.focus(); } catch (e) { } }); }
  } catch (e) { console.log('[Liquify] 打开失败: ' + ((e && e.message) || e)); }
});
ipcMain.on('close-liquify-window', () => { if (liquifyWin && !liquifyWin.isDestroyed()) { try { liquifyWin.close(); } catch (e) { } } });
ipcMain.handle('liquify-load-ps', async () => {
  try {
    const dir = liquifyTempDir();
    const file = path.join(dir, 'liquify_src_' + Date.now() + '.jpg');
    const r = await auxRun('glowExport', { maxDim: 1600, path: file.replace(/\\/g, '/') }, 60000);
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || '导出当前文档失败' };
    const d = r.data || {};
    if (d.error) return { ok: false, error: d.error };
    if (!fs.existsSync(file)) return { ok: false, error: 'Photoshop 没有导出图像文件' };
    const buf = fs.readFileSync(file);
    try { fs.unlinkSync(file); } catch (e) { }
    return { ok: true, dataUrl: 'data:image/jpeg;base64,' + buf.toString('base64'), meta: d };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
ipcMain.handle('liquify-analyze', async (_e, d) => {
  try {
    const dataUrl = String((d && d.dataUrl) || '');
    const m = /^data:image\/(png|jpeg);base64,([\s\S]+)$/i.exec(dataUrl);
    if (!m) return { ok: false, error: '缺少图像数据' };
    const dir = liquifyTempDir();
    const ext = m[1].toLowerCase() === 'png' ? '.png' : '.jpg';
    const file = path.join(dir, 'ana_' + Date.now() + ext);
    fs.writeFileSync(file, Buffer.from(m[2], 'base64'));
    try { return await runLiquifyPython(['analyze', file], 60000); }
    finally { try { fs.unlinkSync(file); } catch (e) { } }
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
ipcMain.handle('liquify-apply', async (_e, d) => {
  try {
    const handles = (d && Array.isArray(d.handles)) ? d.handles : [];
    const mk = (d && d.makeup && typeof d.makeup === 'object') ? d.makeup : null;
    const mkOn = !!(mk && ['lip', 'blush', 'shadow', 'brow', 'teeth', 'skin'].some(k => Number(mk[k]) > 0));
    const lut = (d && d.lut && d.lut.name && Number(d.lut.strength) > 0) ? { name: String(d.lut.name), strength: Number(d.lut.strength) } : null;
    if (!handles.length && !mkOn && !lut) return { ok: false, error: '还没有任何调整：先把滑块 / 妆容浓度 / LUT 拉到非 0 再点「确定」' };
    const dir = liquifyTempDir(); const stamp = Date.now();
    const src = path.join(dir, 'src_' + stamp + '.png');
    const exp = await auxRun('liquifyExport', { maxDim: 0, path: src.replace(/\\/g, '/') }, 180000);
    if (!exp || !exp.ok) return { ok: false, error: (exp && exp.error) || '导出当前文档失败' };
    const ed = exp.data || {}; if (ed.error) return { ok: false, error: ed.error };
    if (!fs.existsSync(src)) return { ok: false, error: 'Photoshop 没有导出图像文件' };
    const hf = path.join(dir, 'handles_' + stamp + '.json');
    fs.writeFileSync(hf, JSON.stringify({ handles: handles, makeup: mkOn ? mk : null, faces: (mkOn && Array.isArray(d.faces)) ? d.faces : [], lut: lut }), 'utf8');
    const outPng = path.join(dir, 'out_' + stamp + '.png');
    const wr = await runLiquifyPython(['apply', src, outPng, hf], 300000);
    if (!wr || !wr.ok) return { ok: false, error: (wr && wr.error) || '液化重映射失败' };
    const layerName = String((d && d.layerName) || '智能液化');
    const ap = await auxRun('liquifyApply', { path: outPng.replace(/\\/g, '/'), docId: (d && d.docId != null) ? d.docId : ed.docId, layerName: layerName }, 120000);
    try { fs.unlinkSync(src); } catch (e) { } try { fs.unlinkSync(hf); } catch (e) { } try { fs.unlinkSync(outPng); } catch (e) { }
    if (!ap || !ap.ok) return { ok: false, error: (ap && ap.error) || '置入 PS 失败' };
    const ad = ap.data || {}; if (ad.error) return { ok: false, error: ad.error };
    return { ok: true, data: Object.assign({ handles: handles.length, warpSec: wr.sec || 0, width: wr.width || 0, height: wr.height || 0 }, ad) };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});

/* ── v1.9.78：SD 区本地 Forge 引擎控制（运行端管理进程，Electron 只读写状态/命令文件） ── */
function sdConfigAddress() {
  try {
    const fp = path.join(__dirname, '..', 'config', 'sd-retouch.json');
    const d = JSON.parse(fs.readFileSync(fp, 'utf8'));
    let a = String((d && d.address) || 'http://127.0.0.1:7860').trim() || 'http://127.0.0.1:7860';
    if (!/^https?:\/\//i.test(a)) a = 'http://' + a;
    return a.replace(/\/+$/, '');
  } catch (e) { return 'http://127.0.0.1:7860'; }
}
function readForgeStatus() {
  const LOGS = path.join(__dirname, '..', 'logs');
  try {
    const d = JSON.parse(fs.readFileSync(path.join(LOGS, 'forge-status.json'), 'utf8'));
    const fresh = d && d.time && (Date.now() - Number(d.time) <= 6500);
    return Object.assign({ running: false, ready: false, starting: false, managed: false, local: true, missing: false, port: 7860, pid: '' }, d, { trayRunning: !!fresh, stale: !fresh });
  } catch (e) {
    return { running: false, ready: false, starting: false, managed: false, local: true, missing: false, port: 7860, pid: '', trayRunning: false, stale: true };
  }
}
function writeForgeCommand(action) {
  const LOGS = path.join(__dirname, '..', 'logs');
  try { fs.mkdirSync(LOGS, { recursive: true }); } catch (e) { }
  const seq = Date.now();
  const f = path.join(LOGS, '_forge_cmd.json');
  const tmp = f + '.tmp';
  const body = JSON.stringify({ seq: seq, action: String(action || ''), at: seq });
  try {
    fs.writeFileSync(tmp, body, 'utf8');
    try { fs.renameSync(tmp, f); }
    catch (e2) { try { fs.unlinkSync(f); } catch (e3) { } fs.renameSync(tmp, f); }
  } catch (e) {
    try { fs.writeFileSync(f, body, 'utf8'); } catch (e4) { }
  }
  return seq;
}
ipcMain.handle('forge-status', async () => readForgeStatus());
ipcMain.handle('forge-control', async (_e, d) => {
  try {
    const action = String((d && d.action) || '');
    if (['start', 'stop', 'restart', 'toggle', 'apply-config', 'sync'].indexOf(action) < 0) return { ok: false, error: '未知 SD 引擎操作' };
    let act = action;
    if (act === 'toggle') {
      const st = readForgeStatus();
      act = (st.running || st.ready) ? 'stop' : 'start';
    }
    writeForgeCommand(act);
    await new Promise(r => setTimeout(r, 450));
    return { ok: true, action: act, status: readForgeStatus() };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
ipcMain.handle('open-sd-web', async () => {
  const addr = sdConfigAddress();
  try {
    const base = addr.replace(/\/+$/, '');
    const st = readForgeStatus();
    let local = true;
    try { const u = new URL(addr); local = !u.hostname || u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1'; } catch (e) { local = false; }
    let ready = false;
    /* 等 Forge 的网页接口和扩展路由都就绪（启动时 Gradio 先监听，扩展 API 路由稍后才注册；过早打开会报 404） */
    const tries = local ? 30 : 3;
    for (let i = 0; i < tries; i++) {
      try {
        const r = await fetch(base + '/physton_prompt/get_version', { signal: AbortSignal.timeout(1200) });
        if (r.ok) { ready = true; break; }
      } catch (e) { }
      if (local && i >= 3 && !st.ready && !st.starting && !st.running) break;
      await new Promise(r => setTimeout(r, 350));
    }
    if (local && !ready) {
      if (!st.ready && !st.starting && !st.running) return { ok: false, address: addr, error: '本地 SD 引擎（Forge）还没启动，请先点「SD引擎」开关启动' };
      return { ok: false, address: addr, error: 'SD 网页还在加载中（Forge 启动约需 20–40 秒），请稍等几秒再点「SD网页」' };
    }
    await shell.openExternal(addr);
    return { ok: true, address: addr, ready: ready };
  } catch (e) { return { ok: false, address: addr, error: String((e && e.message) || e) }; }
});

app.on('before-quit', () => {
  try { if (auxFillTimer) clearInterval(auxFillTimer); } catch (e) { }
  try { if (auxPs && !auxPs.killed) { try { auxPs.stdin.write('QUIT\n'); } catch (e) { } setTimeout(() => { try { auxPs && auxPs.kill(); } catch (e) { } }, 250); } } catch (e) { }
});
ipcMain.on('show-float-window', () => {
  /* v1.9.78：点「唤起浮窗」视为明确要显示浮窗 → 同步打开「显示桌面浮窗」开关 */
  floatVisible = true; saveFloatVisible();
  if (settingsWin && !settingsWin.isDestroyed()) { try { settingsWin.webContents.send('float-visible-state', { visible: true }); } catch (e) { } }
  if (!win || win.isDestroyed()) { createWindow(); return; }
  showFloatWindow(true);
});

/* ── v1.6.7：历史跑图结果独立窗（羽境「任务列表」卡片 + runninghub 深色科技风）── */
function loadHistPos() { try { return JSON.parse(fs.readFileSync(HIST_POS_FILE, 'utf8')); } catch (e) { return null; } }
function saveHistPos() {
  try {
    if (!historyWin || historyWin.isDestroyed() || histCollapsed) return;  /* 收缩态不保存窄条尺寸 */
    fs.writeFileSync(HIST_POS_FILE, JSON.stringify(historyWin.getBounds()));
  } catch (e) { }
}
function histOnScreen(b) {
  try {
    return screen.getAllDisplays().some(d => {
      const a = d.workArea;
      return b.x + b.width > a.x + 40 && b.x < a.x + a.width - 40 && b.y + 40 > a.y && b.y < a.y + a.height - 40;
    });
  } catch (e) { return false; }
}
function createHistoryWindow() {
  if (historyWin && !historyWin.isDestroyed()) { historyWin.show(); historyWin.focus(); return historyWin; }
  const area = screen.getPrimaryDisplay().workArea;
  const saved = loadHistPos();
  const bounds = (saved && histOnScreen(saved) && saved.width >= 300)
    ? saved
    : { x: Math.max(20, Math.round(area.x + area.width - 420 - 40)), y: Math.max(20, Math.round(area.y + 60)), width: 420, height: 600 };
  historyWin = new BrowserWindow({
    width: bounds.width, height: bounds.height, x: bounds.x, y: bounds.y,
    frame: false, transparent: true,   /* v1.9.17：透明窗（历史窗背景不透明度 / 壁纸 / 贴边收起） */
    backgroundColor: '#00000000', resizable: true, maximizable: false, minWidth: 360, minHeight: 420,
    skipTaskbar: true, show: false, alwaysOnTop: true, hasShadow: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
  });
  histCollapsed = false;
  historyWin.setAlwaysOnTop(true, 'floating');
  historyWin.loadFile(path.join(__dirname, 'history.html'));
  /* v1.7.1：拖动后记住位置；标题栏可拖 */
  historyWin.on('move', () => {
    if (histCollapsed) return;
    clearTimeout(historyWin._saveT); historyWin._saveT = setTimeout(saveHistPos, 400);
  });
  historyWin.on('resize', () => {
    if (histCollapsed) return;
    clearTimeout(historyWin._saveT); historyWin._saveT = setTimeout(saveHistPos, 400);
  });
  /* 历史面板：拖到屏幕左/右/顶部边缘 → 自动收成贴边小条（设置里的「历史窗贴边收起」开关控制）；
     只是贴边收缩，不是关闭；点 ✕ 才隐藏 */
  historyWin.on('moved', () => {
    try {
      if (histCollapsed || !histDockOn() || Date.now() < histIgnoreMovedUntil) return;
      const b = historyWin.getBounds(); const edge = histDockEdge(b);
      if (!edge) { clearTimeout(historyWin._dockT); return; }
      clearTimeout(historyWin._dockT);
      historyWin._dockT = setTimeout(() => {
        try {
          if (!historyWin || historyWin.isDestroyed() || histCollapsed) return;
          const b2 = historyWin.getBounds(); const edge2 = histDockEdge(b2);
          if (edge2) doHistCollapse(edge2);
        } catch (e) { }
      }, 420);
    } catch (e) { }
  });
  historyWin.on('close', () => { saveHistPos(); });
  historyWin.on('closed', () => { historyWin = null; histCollapsed = false; });
  return historyWin;
}

/* v1.7.1：历史窗口贴边收缩——缩成屏幕边缘的小标签条（左/右=竖条，顶=横条），点/移入标签条展开
   v1.9.31：新增顶部边缘；收起后只保留精简小条（左/右 34px 宽，顶部 132×30 横条） */
const HIST_COLLAPSE_TOP_W = 116;
const HIST_COLLAPSE_TOP_H = 28;
let histIgnoreMovedUntil = 0;   /* 程序 setBounds 引起的 moved 不当作「用户拖动」再触发自动收起 */
function doHistCollapse(edge) {
  try {
    if (!historyWin || historyWin.isDestroyed() || histCollapsed) return;
    histRestoreBounds = historyWin.getBounds();
    const disp = screen.getDisplayMatching(histRestoreBounds);
    const a = disp.workArea;
    if (edge !== 'left' && edge !== 'right' && edge !== 'top') {
      /* 手动点收起按钮：取当前最近的那条边，没贴边就按左右就近 */
      edge = histDockEdge(histRestoreBounds) || (((histRestoreBounds.x + histRestoreBounds.width / 2 - a.x) < (a.x + a.width / 2)) ? 'left' : 'right');
    }
    histCollapseEdge = edge;
    histCollapsed = true;
    histIgnoreMovedUntil = Date.now() + 700;
    /* v1.9.70：BrowserWindow 有 minWidth/minHeight（360×420），不先放开最小尺寸的话 setBounds 会被夹回大黑框 —
       顶部收缩变成一大块、左右收缩露出半屏。这里收缩前临时放开最小尺寸，展开时再恢复。 */
    try { historyWin.setMinimumSize(1, 1); } catch (e) { }
    if (edge === 'top') {
      const w = Math.min(HIST_COLLAPSE_TOP_W, a.width), h = HIST_COLLAPSE_TOP_H;
      let x = histRestoreBounds.x + Math.round((histRestoreBounds.width - w) / 2);
      x = Math.min(Math.max(x, a.x), a.x + a.width - w);
      const y = a.y; /* 贴屏幕工作区顶部（不会盖到顶部任务栏） */
      historyWin.setBounds({ x: x, y: y, width: w, height: h }, false);
    } else {
      const x = (edge === 'left') ? a.x : (a.x + a.width - HIST_COLLAPSE_W);
      const h = Math.min(HIST_COLLAPSE_H, a.height);
      /* 竖条贴在原窗口垂直范围中间，靠边只露出文字大小的窄条，点/移入即可展开 */
      let y = histRestoreBounds.y + Math.round((histRestoreBounds.height - h) / 2);
      if (y + h > a.y + a.height) y = a.y + a.height - h;
      if (y < a.y) y = a.y;
      historyWin.setBounds({ x: x, y: y, width: HIST_COLLAPSE_W, height: h }, false);
    }
    if (historyWin.webContents) { try { historyWin.webContents.send('hist-panel-collapse', { edge: histCollapseEdge }); } catch (e) { } }
    console.log('[History] 已贴边收缩到 ' + histCollapseEdge + ' 边缘');
  } catch (e) { }
}
function doHistExpand() {
  try {
    if (!historyWin || historyWin.isDestroyed() || !histCollapsed) return;
    histCollapsed = false;
    histIgnoreMovedUntil = Date.now() + 900;
    try { historyWin.setMinimumSize(360, 420); } catch (e) { }
    const b = histRestoreBounds || { x: 100, y: 100, width: 420, height: 600 };
    historyWin.setBounds(b, false);
    if (historyWin.webContents) { try { historyWin.webContents.send('hist-panel-expand'); } catch (e) { } }
    console.log('[History] 已从边缘展开');
  } catch (e) { }
}
/* v1.9.17：历史窗「拖到边缘自动收起」开关（默认开，存 _hist_dock.json）+ 鼠标移出自动收起 */
const HIST_DOCK_FILE = path.join(__dirname, '_hist_dock.json');
let histLeaveT = null;
function histDockOn() { try { const d = JSON.parse(fs.readFileSync(HIST_DOCK_FILE, 'utf8')); return d.on !== false; } catch (e) { return true; } }
ipcMain.on('set-hist-dock', (_e, on) => { try { fs.writeFileSync(HIST_DOCK_FILE, JSON.stringify({ on: !!on })); } catch (e) { } });
/* v1.9.31：靠近 顶/左/右 哪条边（14px 内）返回哪条边；都不靠返回 '' */
function histDockEdge(b) {
  try {
    const a = screen.getDisplayMatching(b).workArea;
    const cand = [
      ['left', b.x - a.x],
      ['right', (a.x + a.width) - (b.x + b.width)],
      ['top', b.y - a.y]
    ].filter(function (p) { return p[1] <= 14; }).sort(function (p, q) { return p[1] - q[1]; });
    return cand.length ? cand[0][0] : '';
  } catch (e) { return ''; }
}
ipcMain.on('hist-pointer', (_e, inside) => {
  try {
    if (!historyWin || historyWin.isDestroyed() || histCollapsed) return;
    if (inside) { clearTimeout(histLeaveT); histLeaveT = null; return; }
    if (!histDockOn()) return;
    clearTimeout(histLeaveT);
    histLeaveT = setTimeout(() => {
      try {
        if (!historyWin || historyWin.isDestroyed() || histCollapsed) return;
        const edge = histDockEdge(historyWin.getBounds());
        if (edge) doHistCollapse(edge);
      } catch (e) { }
    }, 650);
  } catch (e) { }
});
ipcMain.on('history-collapse', (_e, edge) => { doHistCollapse(edge); });
ipcMain.on('history-expand', () => { doHistExpand(); });
ipcMain.on('open-history-window', () => {
  try {
    closeMenuWin();
    const w = createHistoryWindow();
    const deliver = () => {
      try { w.webContents.send('history-data', runHistory); } catch (e) { }
      w.show(); w.focus();
    };
    if (w.webContents.isLoading()) w.webContents.once('did-finish-load', deliver);
    else deliver();
  } catch (e) { console.log('[Panel] 打开历史窗口失败: ' + ((e && e.message) || e)); }
});
ipcMain.on('close-history-window', () => { if (historyWin && !historyWin.isDestroyed()) historyWin.hide(); });
/* 历史条目操作：删除 / 回填（回填即把某张历史缩略图作为当前候选贴回 PS） */
ipcMain.on('history-delete', (_e, id) => {
  runHistory = runHistory.filter(h => h.id !== id);
  saveHistory();
  if (historyWin && !historyWin.isDestroyed()) { try { historyWin.webContents.send('history-data', runHistory); } catch (e) { } }
});
ipcMain.on('history-clear', () => {
  runHistory = [];
  saveHistory();
  if (historyWin && !historyWin.isDestroyed()) { try { historyWin.webContents.send('history-data', runHistory); } catch (e) { } }
});
ipcMain.on('history-ready', (e) => { try { e.sender.send('history-data', runHistory); } catch (er) { } });
ipcMain.on('history-refresh', (e) => { try { e.sender.send('history-data', runHistory); } catch (er) { } });
/* v1.7.2：历史窗口的轻量提示（右键菜单操作反馈） */
ipcMain.on('history-toast', (_e, msg) => {
  if (historyWin && !historyWin.isDestroyed()) { try { historyWin.webContents.send('history-toast', String(msg || '')); } catch (e) { } }
});
ipcMain.on('history-apply', (_e, d) => {
  /* 回填：把历史图的 dataUrl 交给浮窗，浮窗调 PS 打开为新文档（或贴回）
     v0.1.0：历史里存的是小缩略图 → 这里按 file 还原整图再回填，避免贴回 420px 小图 */
  if (win && !win.isDestroyed()) {
    try {
      const dd = Object.assign({}, d || {});
      if (dd.dataUrl) dd.dataUrl = histRestoreDataUrl(dd.dataUrl);
      win.webContents.send('history-apply', dd);
    } catch (e) { }
  }
});
/* v1.8.70：填回本文档——把结果连同来源文档信息交给浮窗，由 PS 插件贴回原文档 */
ipcMain.on('history-apply-doc', (_e, d) => {
  if (win && !win.isDestroyed()) {
    try {
      const dd = Object.assign({}, d || {});
      if (dd.dataUrl) dd.dataUrl = histRestoreDataUrl(dd.dataUrl);
      win.webContents.send('history-apply-doc', dd);
    } catch (e) { }
  }
});

/* ── v1.7.2：作品大图预览窗（历史缩略图点开，对齐「作品预览」样式） ── */
function createPreviewWindow() {
  if (previewWin && !previewWin.isDestroyed()) return previewWin;
  const area = screen.getPrimaryDisplay().workArea;
  const w = Math.min(880, Math.round(area.width * 0.72));
  const h = Math.min(700, Math.round(area.height * 0.82));
  previewWin = new BrowserWindow({
    width: w, height: h,
    x: Math.round(area.x + (area.width - w) / 2), y: Math.round(area.y + (area.height - h) / 2),
    frame: false, transparent: false, backgroundColor: '#0e1117',
    resizable: true, maximizable: false, minWidth: 480, minHeight: 420,
    skipTaskbar: true, show: false, alwaysOnTop: true, hasShadow: true,
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
  });
  previewWin.setAlwaysOnTop(true, 'floating');
  previewWin.loadFile(path.join(__dirname, 'preview.html'));
  previewWin.on('closed', () => { previewWin = null; });
  return previewWin;
}
ipcMain.on('open-preview', (_e, d) => {
  try {
    const p = createPreviewWindow();
    /* v0.1.0：历史里只存小缩略图 → 点开大图/回填时按 file 还原原图（整段 dataUrl），只在这一刻读盘 */
    const payload = Object.assign({}, d || {});
    try {
      if (Array.isArray(payload.thumbs) && payload.thumbs.length) {
        payload.thumbs = payload.thumbs.map(t => {
          const full = histFullDataUrlOf(t);
          return Object.assign({}, t, { dataUrl: full || (t && t.dataUrl) || '' });
        });
        if (payload.thumbs[0] && payload.thumbs[0].dataUrl) payload.dataUrl = payload.thumbs[0].dataUrl;
      } else if (payload.dataUrl) {
        payload.dataUrl = histFullDataUrlOf({ dataUrl: payload.dataUrl, file: payload.file }) || payload.dataUrl;
      }
    } catch (eR) { }
    const deliver = () => { try { p.webContents.send('preview-data', payload); } catch (e) { } p.show(); p.focus(); };
    if (p.webContents.isLoading()) p.webContents.once('did-finish-load', deliver); else deliver();
  } catch (e) { console.log('[Panel] 打开预览窗失败: ' + (e && e.message || e)); }
});
ipcMain.on('close-preview', () => { if (previewWin && !previewWin.isDestroyed()) previewWin.close(); });
/* 预览窗里「下载 / 复制提示词 / 回填 / 删除」等复用已有通道；删除条目后同步历史窗 */
ipcMain.on('preview-delete', (_e, id) => {
  runHistory = runHistory.filter(h => h.id !== id);
  saveHistory();
  if (historyWin && !historyWin.isDestroyed()) { try { historyWin.webContents.send('history-data', runHistory); } catch (e) { } }
  if (previewWin && !previewWin.isDestroyed()) previewWin.close();
});
/* v1.6.3：浮窗底色不透明度 */
ipcMain.on('get-panel-alpha', (e) => { e.returnValue = loadAlpha(); });
ipcMain.on('set-panel-alpha', (_e, n) => {
  const v = Math.max(20, Math.min(100, Math.round(Number(n) || 100)));
  try { fs.writeFileSync(ALPHA_FILE, JSON.stringify({ alpha: v })); } catch (e) { }
  applyAlpha();
});
/* v1.6.7：面板缩放（浮窗/画廊/菜单/词库统一缩放） */
ipcMain.on('get-panel-zoom', (e) => { e.returnValue = loadZoom(); });
ipcMain.on('set-panel-zoom', (_e, n) => {
  const v = Math.max(70, Math.min(125, Math.round(Number(n) || 100)));
  try { fs.writeFileSync(ZOOM_FILE, JSON.stringify({ zoom: v })); } catch (e) { }
  applyZoom();
});
/* v1.6.7：渲染层按 zoom 缩放后，上报所需窗口尺寸 → 主进程联动 resize（保持内容完整不裁剪） */
/* v1.6.8：参考图行展开时窗口额外加高 REFROW_H，收起时恢复 */
function currentWinSize() {
  const z = Math.max(0.7, Math.min(1.25, loadZoom() / 100));
  const w = Math.round(WINDOW_W * z);
  const h = Math.round((WINDOW_H + (refRowOpen ? REFROW_H : 0) + (candRowOpen ? CANDROW_H : 0) + (progRowOpen ? PROGROW_H : 0) + (sdRowOpen ? SDROW_H : 0) + (lightRowOpen ? LIGHTROW_H : 0) + (upRowOpen ? UPROW_H : 0) + (qrRowOpen ? QRROW_H : 0)) * z);
  return { w, h, z };
}
ipcMain.on('zoom-size', (_e, d) => {
  try {
    if (ballMode) return;   /* v1.8.31：球模式固定 72px，不被面板缩放撑大 */
    if (!win || win.isDestroyed()) return;
    const { w, h } = currentWinSize();
    const b = win.getBounds();
    if (Math.abs(b.width - w) > 2 || Math.abs(b.height - h) > 2) {
      win.setSize(w, h, false);
    }
  } catch (e) { }
});
/* v1.6.8：参考图行展开/收起 → 主浮窗按需加高/恢复（内容不被裁剪） */
ipcMain.on('ref-row', (_e, open) => {
  try {
    refRowOpen = !!open;
    if (ballMode) return;   /* v1.8.31：球模式下不改窗口尺寸 */
    if (!win || win.isDestroyed()) return;
    const { w, h } = currentWinSize();
    const b = win.getBounds();
    if (Math.abs(b.height - h) > 2) {
      /* 保持窗口左上角不动，向下加高 */
      win.setBounds({ x: b.x, y: b.y, width: w, height: h }, false);
    }
  } catch (e) { }
});
/* v1.7.4：候选结果图行出现/消失 → 主浮窗按需加高/恢复。
   v0.1.0：改为「底边固定、向上长」—— 缩略图行出现时浮窗主体（卡片/按钮）屏幕位置不动，
   缩略图直接出现在浮窗左上角；收起时窗口向下收回原位，不再整窗往下跳。 */
ipcMain.on('cand-row', (_e, open) => {
  /* v0.1.0：恢复「候选条独立在面板上方、不压住面板」——窗口按需向上加高，但条子做小了（CANDROW_H 76） */
  try {
    const wasOpen = candRowOpen;
    candRowOpen = !!open;
    if (ballMode) { candRowShift = 0; return; }   /* v1.8.31：球模式下不改窗口尺寸 */
    if (!win || win.isDestroyed()) return;
    const { w, h, z } = currentWinSize();
    const b = win.getBounds();
    /* candRowShift = 当前窗口 y 相对「未展开缩略图行时」基准位置的偏移（展开时是负值=窗口上移） */
    const baseY = b.y - candRowShift;
    let newY = Math.round(baseY + (candRowOpen ? -Math.round(CANDROW_H * z) : 0));
    if (candRowOpen) {
      try {
        const d = screen.getDisplayMatching(b);
        const area = (d && d.workArea) || screen.getPrimaryDisplay().workArea;
        if (newY < area.y) newY = area.y;   /* 顶到屏幕上沿就停住，避免跑出屏幕 */
      } catch (e1) { }
    }
    const changedH = Math.abs(b.height - h) > 2;
    if (changedH || newY !== b.y) {
      win.setBounds({ x: b.x, y: newY, width: w, height: h }, false);
    }
    candRowShift = newY - baseY;
    if (!wasOpen && candRowOpen) { try { savePos(); } catch (e2) { } }
  } catch (e) { }
});

/* v0.1.0：放大输入框 —— 打开时把主浮窗临时加高到 ~430px（底边固定、向上长），关闭时恢复原 bounds */
let __peSavedBounds = null;
ipcMain.on('prompt-editor', (_e, open) => {
  try {
    if (!win || win.isDestroyed() || ballMode) return;
    const b = win.getBounds();
    if (open) {
      if (!__peSavedBounds) __peSavedBounds = { x: b.x, y: b.y, w: b.width, h: b.height };
      const z = Math.max(0.7, Math.min(1.25, loadZoom() / 100));
      const h2 = Math.round(430 * z);
      const w2 = Math.max(b.width, Math.round(660 * z));
      let area = b; try { const d = screen.getDisplayMatching(b); if (d && d.workArea) area = d.workArea; } catch (e0) { }
      let y2 = b.y + b.height - h2; if (y2 < area.y) y2 = area.y;
      win.setBounds({ x: b.x, y: y2, width: w2, height: h2 }, false);
    } else if (__peSavedBounds) {
      win.setBounds({ x: __peSavedBounds.x, y: __peSavedBounds.y, width: __peSavedBounds.w, height: __peSavedBounds.h }, false);
      __peSavedBounds = null;
    }
  } catch (e) { }
});

/* v1.8.84：跑图进度明细行出现/消失 → 主浮窗按需加高/恢复 */
ipcMain.on('prog-row', (_e, open) => {
  try {
    progRowOpen = !!open;
    if (ballMode) return;
    if (!win || win.isDestroyed()) return;
    const { w, h } = currentWinSize();
    const b = win.getBounds();
    if (Math.abs(b.height - h) > 2) {
      win.setBounds({ x: b.x, y: b.y, width: w, height: h }, false);
    }
  } catch (e) { }
});

/* v1.9.65：SD 皮肤修图参数行展开/收起 → 主浮窗按需加高/恢复 */
ipcMain.on('sd-row', (_e, open) => {
  try {
    sdRowOpen = !!open;
    if (ballMode) return;
    if (!win || win.isDestroyed()) return;
    const { w, h } = currentWinSize();
    const b = win.getBounds();
    if (Math.abs(b.height - h) > 2) {
      win.setBounds({ x: b.x, y: b.y, width: w, height: h }, false);
    }
  } catch (e) { }
});
/* v1.9.110：API·打光预设 —— 参考图宫格集成进浮窗，进入该区时加高、离开恢复 */
ipcMain.on('light-row', (_e, open) => {
  try {
    lightRowOpen = !!open;
    if (ballMode) return;
    if (!win || win.isDestroyed()) return;
    const { w, h } = currentWinSize();
    const b = win.getBounds();
    if (Math.abs(b.height - h) > 2) {
      win.setBounds({ x: b.x, y: b.y, width: w, height: h }, false);
    }
  } catch (e) { }
});

/* v1.9.116：图像放大参数行展开/收起 → 主浮窗按需加高/恢复 */
/* v0.1.0：豆包扫码弹窗开关 → 临时加高/还原浮窗 */
ipcMain.on('qr-row', (_e, open) => {
  try {
    qrRowOpen = !!open;
    if (ballMode) return;
    if (!win || win.isDestroyed()) return;
    const { w, h } = currentWinSize();
    const b = win.getBounds();
    if (Math.abs(b.height - h) > 2) {
      win.setBounds({ x: b.x, y: b.y, width: w, height: h }, false);
    }
  } catch (e) { }
});
ipcMain.on('up-row', (_e, open) => {
  try {
    upRowOpen = !!open;
    if (ballMode) return;
    if (!win || win.isDestroyed()) return;
    const { w, h } = currentWinSize();
    const b = win.getBounds();
    if (Math.abs(b.height - h) > 2) {
      win.setBounds({ x: b.x, y: b.y, width: w, height: h }, false);
    }
  } catch (e) { }
});

/* ── v1.6.9：贴边收缩隐藏（对照竞品「靠屏幕边缘缩成竖向标签条」）── */
/* 拖动结束后若窗口左/右边缘几乎贴住屏幕边缘，就收缩成窄条；点标签条展开。 */
function checkEdgeSnap() {
  try {
    if (!win || win.isDestroyed() || collapsed) return;
    const b = win.getBounds();
    const disp = screen.getDisplayMatching(b);
    const a = disp.workArea;
    const snapPx = 6;   /* 距边缘 6px 以内视为贴边 */
    let edge = null;
    if (b.x <= a.x + snapPx) edge = 'left';
    else if (b.x + b.width >= a.x + a.width - snapPx) edge = 'right';
    if (!edge) return;
    doCollapse(edge);
  } catch (e) { }
}
function doCollapse(edge) {
  try {
    if (!win || win.isDestroyed() || collapsed) return;
    const b = win.getBounds();
    collapseAnchorY = b.y;
    collapseEdge = edge || 'left';
    collapsed = true;
    const disp = screen.getDisplayMatching(b);
    const a = disp.workArea;
    /* 收缩成窄条，贴住边缘，垂直居中偏上 */
    const h = Math.min(220, Math.round(b.height));
    const x = (collapseEdge === 'left') ? a.x : (a.x + a.width - COLLAPSE_W);
    win.setBounds({ x: x, y: collapseAnchorY, width: COLLAPSE_W, height: h }, false);
    if (win.webContents) { try { win.webContents.send('panel-collapse', { edge: collapseEdge }); } catch (e) { } }
    console.log('[Panel] 已收缩到 ' + collapseEdge + ' 边缘');
  } catch (e) { }
}
function doExpand() {
  try {
    if (!win || win.isDestroyed() || !collapsed) return;
    collapsed = false;
    const { w, h } = currentWinSize();
    const disp = screen.getDisplayMatching(win.getBounds());
    const a = disp.workArea;
    /* 展开：贴住同一边缘，恢复原宽度和（加参考图行后的）高度 */
    const x = (collapseEdge === 'left') ? a.x : (a.x + a.width - w);
    let y = collapseAnchorY;
    if (y + h > a.y + a.height) y = a.y + a.height - h - 4;
    if (y < a.y) y = a.y + 4;
    win.setBounds({ x: x, y: y, width: w, height: h }, false);
    if (win.webContents) { try { win.webContents.send('panel-expand'); } catch (e) { } }
    console.log('[Panel] 已从 ' + collapseEdge + ' 边缘展开');
  } catch (e) { }
}
/* ── v1.8.31：LOGO 悬浮球（右键运行键收起 / 点球或右键球还原）── */
function setBallMode(on) {
  try {
    if (!win || win.isDestroyed()) return;
    const want = !!on;
    if (want === ballMode) return;
    if (want) {
      const b = win.getBounds();
      ballPrevBounds = b;
      ballMode = true;
      /* 以原窗口中心放球，视觉上「缩进这颗球里」，不跑位 */
      const cx = b.x + Math.round(b.width / 2);
      const cy = b.y + Math.round(b.height / 2);
      win.setBounds({ x: cx - Math.round(BALL_SIZE / 2), y: cy - Math.round(BALL_SIZE / 2), width: BALL_SIZE, height: BALL_SIZE }, false);
      win.setAlwaysOnTop(true, 'screen-saver');
      if (win.webContents) { try { win.webContents.send('ball-state', true); } catch (e) { } }
      console.log('[Panel] 已收成 LOGO 悬浮球');
    } else {
      ballMode = false;
      ballRunWide = false;   /* v1.8.90：展开面板时清掉加宽标记 */
      /* 展开：以球当前中心为基准，按当前内容需要的尺寸重算窗口并夹在屏幕内——
         拖到哪就在哪展开，不会跳回收球前的老位置，也不会展开到屏幕外。 */
      const cur = win.getBounds();
      const { w, h } = currentWinSize();
      /* v1.8.90：以球中心（左上 BALL_SIZE/2）为基准展开，不用窗口中心——
         加宽态窗口是 232 宽，用窗口中心会让面板展开时偏右 80px。 */
      const cx = cur.x + Math.round(BALL_SIZE / 2);
      const cy = cur.y + Math.round(BALL_RUN_H / 2);
      const a = screen.getDisplayMatching(cur).workArea;
      let x = Math.round(cx - w / 2);
      let y = Math.round(cy - h / 2);
      x = Math.min(Math.max(x, a.x + 4), a.x + a.width - w - 4);
      y = Math.min(Math.max(y, a.y + 4), a.y + a.height - h - 4);
      win.setBounds({ x: x, y: y, width: w, height: h }, false);
      ballPrevBounds = null;
      if (win.webContents) { try { win.webContents.send('ball-state', false); } catch (e) { } }
      console.log('[Panel] 悬浮球已展开为面板');
    }
  } catch (e) { console.log('[Panel] 悬浮球切换失败: ' + ((e && e.message) || e)); }
}
ipcMain.on('ball-mode', (_e, on) => { setBallMode(!!on); });
/* v1.8.90：球模式跑图时，渲染层请求把球窗口加宽成信息胶囊（含模式/任务/用时）。
   高度不变，左上角不动，只改宽度；非球模式忽略。 */
ipcMain.on('ball-run-wide', (_e, wide) => {
  try {
    if (!ballMode || !win || win.isDestroyed()) return;
    const want = !!wide;
    if (want === ballRunWide) return;
    ballRunWide = want;
    const b = win.getBounds();
    const w = want ? BALL_RUN_W : BALL_SIZE;
    win.setBounds({ x: b.x, y: b.y, width: w, height: BALL_RUN_H }, false);
  } catch (e) { }
});
/* 球拖动：渲染层发增量，主进程按屏幕坐标平移（球窗口只有 72px，不能用 app-region 拖动） */
ipcMain.on('ball-move', (_e, d) => {
  try {
    if (!ballMode || !win || win.isDestroyed()) return;
    const dx = Math.round(Number(d && d.dx) || 0), dy = Math.round(Number(d && d.dy) || 0);
    if (!dx && !dy) return;
    const b = win.getBounds();
    win.setBounds({ x: b.x + dx, y: b.y + dy, width: b.width, height: b.height }, false);
  } catch (e) { }
});
/* v0.1.0：拖动修复 —— 「选区常显」开启时窗口是 WS_EX_NOACTIVATE（setFocusable(false)），
   Windows 上 -webkit-app-region:drag 在这种窗口上根本拖不动（浮窗/浮条都会「卡死拖不了」）。
   改由渲染层用指针的屏幕坐标发增量，主进程直接 setBounds 挪窗口，不依赖窗口激活。
   v0.1.0：定尺寸拖动 —— 以前每步 getBounds 再带 width/height setBounds，在 150% 缩放下
   每次往返的取整漂移会让窗口越拖越大（松手回小）。现在按下时记起始 bounds（*-drag-start），
   移动只传相对按下的累计 dx/dy，主进程用 setPosition 按「起始坐标+累计量」定位、不碰宽高。 */
const dragBase = { panel: null, selbar: null };
ipcMain.on('panel-drag-start', () => {
  try { dragBase.panel = (win && !win.isDestroyed()) ? win.getBounds() : null; } catch (e) { dragBase.panel = null; }
});
ipcMain.on('panel-drag', (_e, d) => {
  try {
    if (!win || win.isDestroyed() || ballMode) return;
    if (!dragBase.panel) { try { dragBase.panel = win.getBounds(); } catch (e0) { return; } }
    const dx = Math.round(Number(d && d.dx) || 0), dy = Math.round(Number(d && d.dy) || 0);
    if (!dx && !dy) return;
    /* 注意：这里必须带「拖动开始时记下的固定宽高」——Electron 的 setPosition 内部会重新读取当前
       bounds 再走 DIP↔物理像素换算，150% 缩放下每步会取整 +1px，窗口就会越拖越大（实测）。 */
    win.setBounds({ x: Math.round(dragBase.panel.x + dx), y: Math.round(dragBase.panel.y + dy), width: dragBase.panel.width, height: dragBase.panel.height }, false);
  } catch (e) { }
});
ipcMain.on('panel-drag-end', () => {
  dragBase.panel = null;
  /* 松手后把窗口尺寸校回精确值（去掉拖动中 1~2px 的取整偏差） */
  try {
    if (!win || win.isDestroyed() || ballMode) return;
    const { w, h } = currentWinSize();
    const b = win.getBounds();
    if (Math.abs(b.width - w) > 0 || Math.abs(b.height - h) > 0) win.setBounds({ x: b.x, y: b.y, width: w, height: h }, false);
  } catch (e) { }
});
ipcMain.on('selbar-drag-start', () => {
  try { dragBase.selbar = (barWin && !barWin.isDestroyed()) ? barWin.getBounds() : null; } catch (e) { dragBase.selbar = null; }
});
ipcMain.on('selbar-drag', (_e, d) => {
  try {
    if (!barWin || barWin.isDestroyed()) return;
    if (!dragBase.selbar) { try { dragBase.selbar = barWin.getBounds(); } catch (e0) { return; } }
    const dx = Math.round(Number(d && d.dx) || 0), dy = Math.round(Number(d && d.dy) || 0);
    if (!dx && !dy) return;
    barWin.setBounds({ x: Math.round(dragBase.selbar.x + dx), y: Math.round(dragBase.selbar.y + dy), width: dragBase.selbar.width, height: dragBase.selbar.height }, false);
    try { repositionBarToast(); } catch (e1) { }
  } catch (e) { }
});
ipcMain.on('selbar-drag-end', () => {
  dragBase.selbar = null;
  try { applyBarLayout(); } catch (e) { }
});

/* 渲染层点标签条 → 展开 */
ipcMain.on('panel-expand', () => { doExpand(); });
/* 渲染层点「收缩」按钮 → 收缩到当前更靠近的屏幕边缘（不传 edge 自动判断） */
ipcMain.on('panel-collapse', (_e, edge) => {
  if (edge === 'left' || edge === 'right') { doCollapse(edge); return; }
  /* v1.7.0：手动收缩——按窗口中心更靠近哪边决定贴哪边 */
  let target = 'left';
  try {
    if (win && !win.isDestroyed()) {
      const b = win.getBounds();
      const disp = screen.getDisplayMatching(b);
      const a = disp.workArea;
      const cx = b.x + b.width / 2;
      target = (cx - a.x) < (a.x + a.width - cx) ? 'left' : 'right';
    }
  } catch (e) { }
  doCollapse(target);
});
/* v1.6.7：功能视图顺序/显隐 */
ipcMain.on('get-panel-fns', (e) => { e.returnValue = loadFns(); });
ipcMain.on('set-panel-fns', (_e, cfg) => {
  const o = cfg && Array.isArray(cfg.order) && cfg.order.length ? cfg : loadFns();
  saveFns({ order: (o.order || DEFAULT_FN_ORDER.slice()), hidden: Array.isArray(o.hidden) ? o.hidden : [] });
  applyFns();
});
/* v1.6.7：跑图日志 */
ipcMain.on('get-run-log', (e) => { e.returnValue = runLogs; });
ipcMain.on('clear-run-log', () => { runLogs = []; engineTails = null; pushLog('info', '日志已清空'); });

/* ── v1.6.2：功能菜单独立小窗 ─────────────────────────────────────────
   旧版菜单是浮窗 DOM 里的 div，浮窗贴顶时菜单上半截被窗口裁掉。
   现在改成独立无框窗：可超出浮窗边界、按屏幕剩余空间自动向上/向下弹、
   固定宽度 + 右侧滚动条、点透明处或失焦即关（竞品同款）。 ───────────── */
function createMenuWindow() {
  if (menuWin && !menuWin.isDestroyed()) return menuWin;
  menuWin = new BrowserWindow({
    /* 2026-12-28：菜单设为浮窗的子窗口 —— Windows 下子窗口恒在父窗口之上，
       根治「功能菜单下半截跑到浮窗后面」（两者同为 screen-saver 置顶时靠 moveTop 先后并不可靠，
       浮窗的 show/nudge/插件 show 事件都会把浮窗重新顶到菜单前面）。非 modal，不影响其它行为 */
    parent: (win && !win.isDestroyed()) ? win : undefined,
    width: MENU_W, height: 120, frame: false, transparent: true,
    backgroundColor: '#00000000', resizable: false, maximizable: false,
    skipTaskbar: true, show: false, alwaysOnTop: true, hasShadow: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
  });
  menuWin.setAlwaysOnTop(true, 'screen-saver');
  menuWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  menuWin.loadFile(path.join(__dirname, 'menu.html'));
  menuWin.on('closed', () => { menuWin = null; });
  /* v1.8.49：选完一项要紧接着弹下一个菜单（三项菜单 → 输入框）时，
     旧窗口 hide() 的 blur 会晚一步触发，把刚打开的新菜单又关掉。
     重开后 500ms 内忽略 blur。 */
  menuWin.on('blur', () => { if (Date.now() < menuGuardUntil) return; closeMenuWin(); });
  return menuWin;
}
function closeMenuWin() {
  if (menuWin && !menuWin.isDestroyed() && menuWin.isVisible()) menuWin.hide();
}

/* ── v1.6.4：词库独立窗 ─────────────────────────────────────────────
   浮窗只有 158px 高，词库列表装不下；单独开一个小窗口。
   词条点选 → lib-pick 回传浮窗填入；增删改走 ps-request 直达 PS 插件。
   v1.8.26：① 可拖动（标题栏 app-region）② 可缩放（右下角手柄）③ 记住尺寸/位置
            ④ 每次打开把尺寸复位——Electron 无框窗在 150% 缩放下 show() 会让窗口
               每次悄悄长 1~2px，之前「每点一次词库按钮面板就变大一点」就是这个。 */
function loadLibBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(LIB_POS_FILE, 'utf8'));
    if (!b) return null;
    const width = Math.max(LIB_MIN_W, Math.min(LIB_MAX_W, Math.round(Number(b.width) || LIB_W)));
    const height = Math.max(LIB_MIN_H, Math.min(LIB_MAX_H, Math.round(Number(b.height) || LIB_H)));
    return { x: Math.round(Number(b.x) || 0), y: Math.round(Number(b.y) || 0), width: width, height: height };
  } catch (e) { return null; }
}
function libDims() {
  if (!libSize) { const s = loadLibBounds(); libSize = s ? { width: s.width, height: s.height } : { width: LIB_W, height: LIB_H }; }
  return libSize;
}
function saveLibBounds() {
  try {
    if (!libWin || libWin.isDestroyed() || !libWin.isVisible()) return;
    if (libCollapsed || Date.now() < libIgnoreMovedUntil) return;
    const b = libWin.getBounds();
    if (b.width < LIB_MIN_W || b.height < LIB_MIN_H) return;
    libSize = { width: b.width, height: b.height };
    fs.writeFileSync(LIB_POS_FILE, JSON.stringify(b));
  } catch (e) { }
}
/* show()/focus() 之后把尺寸按记住的值抹平（只改尺寸，不动位置） */
function resetLibSize() {
  try {
    if (!libWin || libWin.isDestroyed() || libCollapsed) return;
    const d = libDims();
    const b = libWin.getBounds();
    if (Math.abs(b.width - d.width) > 1 || Math.abs(b.height - d.height) > 1) {
      libWin.setBounds({ x: b.x, y: b.y, width: d.width, height: d.height }, false);
    }
  } catch (e) { }
}
function createLibWindow() {
  if (libWin && !libWin.isDestroyed()) return libWin;
  const d = libDims();
  libWin = new BrowserWindow({
    width: d.width, height: d.height, frame: false, transparent: true,
    backgroundColor: '#00000000', resizable: true, maximizable: false,
    minWidth: LIB_MIN_W, minHeight: LIB_MIN_H,
    skipTaskbar: true, show: false, alwaysOnTop: true, hasShadow: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
  });
  libWin.setAlwaysOnTop(true, 'floating');
  libWin.loadFile(path.join(__dirname, 'lib.html'));
  libCollapsed = false;
  libWin.on('show', () => { if (!libCollapsed) { setTimeout(resetLibSize, 30); setTimeout(resetLibSize, 160); } });
  libWin.on('resize', () => { clearTimeout(libWin._saveT); libWin._saveT = setTimeout(saveLibBounds, 700); });
  libWin.on('move', () => {
    if (libCollapsed || Date.now() < libIgnoreMovedUntil) return;
    clearTimeout(libWin._moveT); libWin._moveT = setTimeout(saveLibBounds, 450);
  });
  /* 词库/样片面板：拖到屏幕左/右/顶部边缘 → 自动收成贴边小条（点竖条展开；选词/样片不会隐藏） */
  libWin.on('moved', () => {
    try {
      if (libCollapsed || Date.now() < libIgnoreMovedUntil) return;
      const b = libWin.getBounds(); const edge = libDockEdge(b);
      if (!edge) { clearTimeout(libWin._dockT); return; }
      clearTimeout(libWin._dockT);
      libWin._dockT = setTimeout(() => {
        try {
          if (!libWin || libWin.isDestroyed() || libCollapsed) return;
          const b2 = libWin.getBounds(); const edge2 = libDockEdge(b2);
          if (edge2) doLibCollapse(edge2);
        } catch (e) { }
      }, 420);
    } catch (e) { }
  });
  libWin.on('closed', () => { libWin = null; libCollapsed = false; libRestoreBounds = null; });
  return libWin;
}
function libDockEdge(b) {
  try {
    const a = screen.getDisplayMatching(b).workArea;
    const cand = [
      ['left', b.x - a.x],
      ['right', (a.x + a.width) - (b.x + b.width)],
      ['top', b.y - a.y]
    ].filter(function (p) { return p[1] <= 14; }).sort(function (p, q) { return p[1] - q[1]; });
    return cand.length ? cand[0][0] : '';
  } catch (e) { return ''; }
}
function doLibCollapse(edge) {
  try {
    if (!libWin || libWin.isDestroyed() || libCollapsed) return;
    libRestoreBounds = libWin.getBounds();
    const disp = screen.getDisplayMatching(libRestoreBounds);
    const a = disp.workArea;
    if (edge !== 'left' && edge !== 'right' && edge !== 'top') {
      edge = libDockEdge(libRestoreBounds) || (((libRestoreBounds.x + libRestoreBounds.width / 2 - a.x) < (a.x + a.width / 2)) ? 'left' : 'right');
    }
    libCollapseEdge = edge;
    libCollapsed = true;
    libIgnoreMovedUntil = Date.now() + 800;
    try { libWin.setMinimumSize(1, 1); } catch (e) { }
    if (edge === 'top') {
      const w = Math.min(LIB_COLLAPSE_TOP_W, a.width), h = LIB_COLLAPSE_TOP_H;
      let x = libRestoreBounds.x + Math.round((libRestoreBounds.width - w) / 2);
      x = Math.min(Math.max(x, a.x), a.x + a.width - w);
      libWin.setBounds({ x: x, y: a.y, width: w, height: h }, false);
    } else {
      const x = (edge === 'left') ? a.x : (a.x + a.width - LIB_COLLAPSE_W);
      const h = Math.min(LIB_COLLAPSE_H, a.height);
      let y = libRestoreBounds.y + Math.round((libRestoreBounds.height - h) / 2);
      if (y + h > a.y + a.height) y = a.y + a.height - h;
      if (y < a.y) y = a.y;
      libWin.setBounds({ x: x, y: y, width: LIB_COLLAPSE_W, height: h }, false);
    }
    try { if (libWin.webContents) libWin.webContents.send('lib-panel-collapse', { edge: libCollapseEdge }); } catch (e) { }
    console.log('[Lib] 已贴边收缩到 ' + libCollapseEdge + ' 边缘');
  } catch (e) { }
}
function doLibExpand() {
  try {
    if (!libWin || libWin.isDestroyed() || !libCollapsed) return;
    libCollapsed = false;
    libIgnoreMovedUntil = Date.now() + 900;
    try { libWin.setMinimumSize(LIB_MIN_W, LIB_MIN_H); } catch (e) { }
    const b = libRestoreBounds || { x: 100, y: 100, width: LIB_W, height: LIB_H };
    libWin.setBounds(b, false);
    try { if (libWin.webContents) libWin.webContents.send('lib-panel-expand'); } catch (e) { }
    console.log('[Lib] 已从边缘展开');
  } catch (e) { }
}
ipcMain.on('lib-collapse', (_e, edge) => { doLibCollapse(edge); });
ipcMain.on('lib-expand', () => { doLibExpand(); });
ipcMain.on('lib-pointer', (_e, inside) => {
  try {
    if (!libWin || libWin.isDestroyed() || libCollapsed) return;
    if (inside) { clearTimeout(libLeaveT); libLeaveT = null; return; }
    clearTimeout(libLeaveT);
    libLeaveT = setTimeout(() => {
      try {
        if (!libWin || libWin.isDestroyed() || libCollapsed) return;
        const edge = libDockEdge(libWin.getBounds());
        if (edge) doLibCollapse(edge);
      } catch (e) { }
    }, 650);
  } catch (e) { }
});
function libDbg(msg) {
  try { fs.appendFileSync(LIB_DBG_FILE, '[' + new Date().toISOString() + '] ' + msg + '\n'); } catch (e) { }
}
/* v1.8.67：词库窗渲染层把「保存为什么失败」写进诊断日志，事后可查 */
ipcMain.on('lib-dbg', (_e, m) => { libDbg('[词库窗] ' + String(m || '')); });
/* v1.8.67：词库窗问「PS 里现在跑的是哪个版本的插件」——装了新包没重启 PS 时要能看出来 */
ipcMain.handle('lib-plugin-version', async () => { return global.__pluginVersion || ''; });
/* v1.9.17：设置窗「本地上传壁纸」——主进程弹系统选图框，返回图片绝对路径 */
ipcMain.handle('pick-wallpaper', async () => {
  try {
    const owner = (settingsWin && !settingsWin.isDestroyed()) ? settingsWin : undefined;
    const r = await dialog.showOpenDialog(owner, { title: '选择壁纸图片', properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'] }] });
    if (!r || r.canceled || !r.filePaths || !r.filePaths[0]) return null;
    return r.filePaths[0];
  } catch (e) { return null; }
});
/* v1.9.28：在线壁纸 / 在线头像下载 —— 主进程代下图片并存到本地，渲染层只拿本地路径（离线可用、无跨域问题） */
function _shOnlineDir(kind) {
  const dir = kind === 'avatar' ? path.join(__dirname, '_avatars') : path.join(__dirname, 'wallpapers', '_online');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { }
  return dir;
}
ipcMain.handle('shuaihu-fetch-image', async (_e, req) => {
  try {
    const url = String((req && req.url) || '');
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: '只支持 http/https 地址' };
    const kind = (req && req.kind === 'avatar') ? 'avatar' : 'wallpaper';
    const nameHint = String((req && req.name) || '').replace(/[^A-Za-z0-9_\-]/g, '').slice(0, 40) || ('img_' + Date.now());
    const r = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'Mozilla/5.0 SHUAIHU-Workbench', 'Accept': 'image/*,*/*;q=0.8' } });
    if (!r.ok) return { ok: false, error: 'HTTP ' + r.status };
    const ct = String(r.headers.get('content-type') || '').toLowerCase();
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > 30 * 1024 * 1024) return { ok: false, error: '文件为空或超过 30MB' };
    let ext = '';
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) ext = 'png';
    else if (buf.subarray(0, 3).toString('ascii') === 'GIF') ext = 'gif';
    else if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') ext = 'webp';
    else if (buf[0] === 0xFF && buf[1] === 0xD8) ext = 'jpg';
    else if (buf.length > 64 && buf.subarray(0, 64).toString('utf8').toLowerCase().indexOf('<svg') >= 0) ext = 'svg';
    else if (/^image\//.test(ct)) ext = (ct.split('/')[1] || 'jpg').replace(/[^a-z0-9]/g, '') || 'jpg';
    else return { ok: false, error: '返回的不是图片（' + (ct || '未知类型') + '）' };
    const dir = _shOnlineDir(kind);
    const file = path.join(dir, nameHint + '_' + Date.now().toString(36) + '.' + ext);
    fs.writeFileSync(file, buf);
    return { ok: true, path: file, ext: ext, bytes: buf.length };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
ipcMain.handle('shuaihu-save-avatar', async (_e, req) => {
  try {
    const dataUrl = String((req && req.dataUrl) || '');
    const m = /^data:image\/png;base64,(.+)$/.exec(dataUrl);
    if (!m) return { ok: false, error: '不是有效的 PNG 数据' };
    const buf = Buffer.from(m[1], 'base64');
    if (!buf.length || buf.length > 8 * 1024 * 1024) return { ok: false, error: '图片过大' };
    const dir = _shOnlineDir('avatar');
    const file = path.join(dir, 'crop_' + Date.now().toString(36) + '.png');
    fs.writeFileSync(file, buf);
    return { ok: true, path: file, bytes: buf.length };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
/* v1.9.49：在线壁纸下载目录管理 —— 打开目录 / 列出已下载壁纸 / 删除单张 */
ipcMain.handle('open-wallpaper-dir', async () => {
  try {
    const dir = _shOnlineDir('wallpaper');
    const err = await shell.openPath(dir);
    if (err) return { ok: false, error: String(err), path: dir };
    return { ok: true, path: dir };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
/* v1.9.54：设置窗「启动画面素材目录」—— 打开 desktop\splash_anim 供用户自己换开机动画/图片 */
ipcMain.handle('open-splash-dir', async () => {
  try {
    const dir = path.join(__dirname, 'splash_anim');
    try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { }
    const err = await shell.openPath(dir);
    if (err) return { ok: false, error: String(err), path: dir };
    return { ok: true, path: dir };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
ipcMain.handle('list-online-wallpapers', async () => {
  try {
    const dir = _shOnlineDir('wallpaper');
    const out = [];
    for (const name of fs.readdirSync(dir)) {
      if (!/\.(jpe?g|png|webp|gif|bmp|svg)$/i.test(name)) continue;
      const full = path.join(dir, name);
      let st = null; try { st = fs.statSync(full); } catch (e) { continue; }
      if (!st || !st.isFile()) continue;
      let url = ''; try { url = require('url').pathToFileURL(full).href; } catch (e) { url = 'file:///' + full.replace(/\\/g, '/'); }
      out.push({ name: name, path: full, size: st.size, mtime: st.mtimeMs || 0, url: url });
    }
    out.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
    return { ok: true, dir: dir, files: out };
  } catch (e) { return { ok: false, error: String((e && e.message) || e), files: [] }; }
});
ipcMain.handle('delete-wallpaper-file', async (_e, req) => {
  try {
    const target = path.resolve(String((req && req.path) || ''));
    const dir = path.resolve(_shOnlineDir('wallpaper'));
    /* 只允许删除下载目录里的文件，绝不碰其它路径 */
    if (path.dirname(target).toLowerCase() !== dir.toLowerCase()) return { ok: false, error: '只能删除壁纸下载目录里的文件' };
    if (!/\.(jpe?g|png|webp|gif|bmp|svg)$/i.test(path.basename(target))) return { ok: false, error: '不是壁纸图片文件' };
    if (!fs.existsSync(target)) return { ok: true, gone: true };
    fs.unlinkSync(target);
    return { ok: true };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
/* v1.9.16：界面主题切换 —— 设置窗选主题后通知所有窗口（浮窗/菜单/词库/历史/画框/预览/设置）立即换色 */
ipcMain.on('theme-apply', (_e, name) => {
  try {
    for (const w of BrowserWindow.getAllWindows()) {
      if (w && !w.isDestroyed()) { try { w.webContents.send('theme-changed', String(name || 'default')); } catch (err) { } }
    }
  } catch (err) { }
});
/* v1.9.13：设置窗用 —— 主进程代发 HTTP JSON（设置窗是 file:// 页面，直接 fetch 本机 8177 会被跨域拦；
   这里只做 GET/POST JSON 转发，35 秒超时，给「版本信息 / 测试连接」两个按钮用） */
ipcMain.handle('shuaihu-http-json', async (_e, req) => {
  try {
    const url = String((req && req.url) || '');
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: '只支持 http/https 地址' };
    const method = String((req && req.method) || 'GET').toUpperCase();
    const init = { method, signal: AbortSignal.timeout(35000), headers: { 'User-Agent': 'Mozilla/5.0 SHUAIHU-Workbench', 'Accept': 'application/json,text/plain,*/*' } };
    if (method !== 'GET' && req && req.body !== undefined) {
      init.headers = { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 SHUAIHU-Workbench' };
      init.body = JSON.stringify(req.body);
    }
    const r = await fetch(url, init);
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch (err) { data = null; }
    if (!r.ok) {
      const msg = (data && (data.error && (data.error.message || data.error) || data.message || data.msg)) || ('HTTP ' + r.status + '：' + text.slice(0, 200));
      return { ok: false, status: r.status, error: String(msg), data };
    }
    return { ok: true, status: r.status, data: data !== null ? data : text };
  } catch (e) {
    const msg = (e && e.name === 'TimeoutError') ? '请求超时（35 秒）' : String((e && e.message) || e);
    return { ok: false, error: msg };
  }
});
/* v0.1.0：一键更新 —— Mac：下载最新 zip → ditto 解压 → 后台跑 ① 一键安装（装插件+换程序目录）→ 提示重启 PS；
   Windows：打开下载页（下载新包覆盖安装）。 */
ipcMain.handle('app-update', async (_e, info) => {
  try {
    if (process.platform !== 'darwin') {
      /* v0.1.0：Windows 也直接自动更新 —— 下载热更新包 shuaihu-win-update.zip（Release 附件，约 4MB，只含改动文件）→ Expand-Archive 解压 → 覆盖到程序根目录 → 自动重启浮窗 */
      const os = require('node:os'); const cp = require('node:child_process');
      const tmp = path.join(os.tmpdir(), 'shuaihu-update-' + Date.now());
      fs.mkdirSync(tmp, { recursive: true });
      const zip = path.join(tmp, 'upd.zip');
      /* v0.1.0：热更新包地址 —— raw.githubusercontent.com 在本机 Node 里 DNS 解析不了（ENOENT），
         jsDelivr @main 也会 301 跳到 raw。实测 gh-proxy.org / ghproxy.net / gh-proxy.com 三个 GitHub 反代都能直连下载，
         依次重试；都不行再试 jsDelivr。 */
      const rawUpd = 'https://raw.githubusercontent.com/jiangzhongying07/shuaihu-aigc/main/updates/shuaihu-win-update.zip';
      const urls = (info && info.win) ? [info.win] : [
        'https://gh-proxy.org/' + rawUpd,
        'https://ghproxy.net/' + rawUpd,
        'https://gh-proxy.com/' + rawUpd,
        'https://cdn.jsdelivr.net/gh/jiangzhongying07/shuaihu-aigc@main/updates/shuaihu-win-update.zip'
      ];
      let lastErr = null;
      for (const u of urls) {
        try {
          await new Promise((resolve, reject) => {
            const https = require('node:https');
            const go = (x, n) => {
              if (n > 6) return reject(new Error('重定向太多'));
              try {
                https.get(x, { headers: { 'User-Agent': 'shuaihu-updater' } }, r => {
                  if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) { r.resume(); return go(r.headers.location, n + 1); }
                  if (r.statusCode !== 200) { r.resume(); return reject(new Error('HTTP ' + r.statusCode)); }
                  const f = fs.createWriteStream(zip); r.pipe(f); f.on('finish', () => f.close(() => resolve())); f.on('error', reject);
                }).on('error', reject);
              } catch (e0) { reject(e0); }
            };
            go(u, 0);
          });
          lastErr = null; break;
        } catch (eU) { lastErr = eU; }
      }
      if (lastErr) throw lastErr;
      const ex = path.join(tmp, 'x'); fs.mkdirSync(ex, { recursive: true });
      await new Promise((resolve, reject) => cp.execFile('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', "Expand-Archive -LiteralPath '" + zip + "' -DestinationPath '" + ex + "' -Force"], { timeout: 120000, windowsHide: true }, (err) => err ? reject(err) : resolve()));
      const root = path.join(__dirname, '..');
      const copyTree = (from, to) => {
        for (const n of fs.readdirSync(from)) {
          const s = path.join(from, n), d = path.join(to, n);
          let st = null; try { st = fs.statSync(s); } catch (e) { continue; }
          if (st.isDirectory()) { try { fs.mkdirSync(d, { recursive: true }); } catch (e) { } copyTree(s, d); }
          else { try { fs.copyFileSync(s, d); } catch (e2) { } }
        }
      };
      copyTree(ex, root);
      setTimeout(() => { try { app.relaunch(); app.exit(0); } catch (e3) { } }, 1500);
      return { ok: true, msg: '更新已下载并覆盖，浮窗即将自动重启（插件部分请重启 Photoshop 生效）' };
    }
    const os = require('node:os'); const cp = require('node:child_process');
    const tmp = path.join(os.tmpdir(), 'shuaihu-update-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    const zip = path.join(tmp, 'shuaihu-mac.zip');
    const url = (info && info.url) || 'https://ps.20082020.xyz/shuaihu-mac.zip';
    await new Promise((resolve, reject) => {
      const https = require('node:https');
      const go = (u, n) => {
        if (n > 6) return reject(new Error('重定向太多'));
        try {
          https.get(u, { headers: { 'User-Agent': 'shuaihu-updater' } }, r => {
            if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) { r.resume(); return go(r.headers.location, n + 1); }
            if (r.statusCode !== 200) { r.resume(); return reject(new Error('HTTP ' + r.statusCode)); }
            const f = fs.createWriteStream(zip);
            r.pipe(f); f.on('finish', () => f.close(() => resolve())); f.on('error', reject);
          }).on('error', reject);
        } catch (e0) { reject(e0); }
      };
      go(url, 0);
    });
    await new Promise((resolve, reject) => cp.execFile('ditto', ['-x', '-k', zip, tmp], { timeout: 180000 }, (err) => err ? reject(err) : resolve()));
    let cmdPath = '';
    for (const d of fs.readdirSync(tmp)) {
      const cand = path.join(tmp, d, '① 一键安装帅虎AIGC.command');
      if (fs.existsSync(cand)) { cmdPath = cand; break; }
    }
    if (!cmdPath) return { ok: false, msg: '更新包解压后没找到 ① 一键安装脚本' };
    const child = cp.spawn('bash', [cmdPath], { detached: true, stdio: 'ignore' });
    child.unref();
    return { ok: true, msg: '新版本已下载并开始安装，装好后请 ⌘Q 重启 Photoshop 生效' };
  } catch (e) { return { ok: false, msg: '更新失败：' + ((e && e.message) || e) }; }
});
let __libSource = 'float';
let __libCat = '';
ipcMain.on('open-lib-window', (_e, d) => {
  libDbg('=== open-lib-window clicked ===');
  __libSource = (d && d.source === 'selbar') ? 'selbar' : 'float';
  __libCat = (d && d.cat) || '';
  /* v1.8.64：彻底重做打开流程，修「词库还是点不开」。
     根因：旧版把 w.setBounds() 放在 show() 之前，且和 did-finish-load 监听、兜底定时器
     写在同一个 try 里。无框窗在 150% 缩放下 setBounds() 一旦抛错，整个 try 直接跳到
     最外层 catch → show 监听和兜底全没注册上 → renderer 进程建了却永远不 show。
     进程证据（12/8）：点击后 8700/25572 两个 renderer 建起来，但主进程窗口列表里
     根本没有词库窗。
     新流程：① show 优先且单独兜底 ② 位置/尺寸放到 show 之后、各自独立 try
     ③ 每一步写诊断日志 _lib_debug.log，便于再次定位。 */
  let w = null;
  try {
    closeMenuWin();
    if (d && typeof d.prompt === 'string' && d.prompt.trim()) __uiPrompt = d.prompt;
    if (libWin && !libWin.isDestroyed() && libCollapsed) { try { doLibExpand(); } catch (e2) { } }
    w = createLibWindow();
    /* 从选区长条打开时，长条是 screen-saver 层级，词库窗要抬到同一层才不会被挡在后面 */
    try { w.setAlwaysOnTop(true, __libSource === 'selbar' ? 'screen-saver' : 'floating'); } catch (e) { }
    libDbg('createLibWindow ok, destroyed=' + w.isDestroyed());
  } catch (e) { libDbg('createLibWindow FAIL: ' + ((e && e.message) || e)); return; }

  /* 显示：幂等 + 三重触发（立即 / 加载完成 / 定时器），单独 try，绝不被位置计算拖垮 */
  let shown = false;
  const showOnce = () => {
    if (shown) return;
    try {
      if (!w || w.isDestroyed()) { libDbg('showOnce: window destroyed, skip'); return; }
      w.show(); w.focus(); shown = true;
      libDbg('showOnce OK, visible=' + w.isVisible());
      setTimeout(() => { try { resetLibSize(); } catch (e) { libDbg('resetLibSize FAIL: ' + e.message); } }, 80);
    } catch (e) { libDbg('showOnce FAIL: ' + ((e && e.message) || e)); }
  };
  showOnce();                                   /* ① 立即 show，不等任何事件 */
  try { w.webContents.once('did-finish-load', () => { libDbg('did-finish-load'); showOnce(); pushLibData(w); }); }
  catch (e) { libDbg('bind did-finish-load FAIL: ' + ((e && e.message) || e)); }
  setTimeout(showOnce, 400);                    /* ② 兜底定时器 */
  /* v1.9.103：从选区浮条打开词库时补一次置顶聚焦，避免首次点击窗口没弹到前台要点第二次 */
  if (__libSource === 'selbar') setTimeout(() => { try { if (w && !w.isDestroyed()) { w.show(); w.focus(); w.moveTop(); } } catch (e) { } }, 180);

  /* 位置/尺寸：show 之后单独处理，失败也不影响窗口已经显示 */
  try {
    const dim = libDims();
    const saved = loadLibBounds();
    const anchor = (__libSource === 'selbar' && barWin && !barWin.isDestroyed()) ? barWin : win;
    const b = (anchor && !anchor.isDestroyed()) ? anchor.getBounds() : { x: 40, y: 40, width: dim.width, height: dim.height };
    const disp = screen.getDisplayMatching({ x: b.x, y: b.y, width: Math.max(1, b.width), height: Math.max(1, b.height) }) || screen.getPrimaryDisplay();
    const wa = disp.workArea;
    let x, y;
    if (saved && onScreen({ x: saved.x, y: saved.y, width: dim.width, height: dim.height })) {
      x = saved.x; y = saved.y;
    } else {
      x = b.x + b.width + 10;
      if (x + dim.width > wa.x + wa.width) x = b.x - dim.width - 10;
      if (x < wa.x + 4) x = Math.max(wa.x + 4, wa.x + wa.width - dim.width - 4);
      y = b.y;
      if (y + dim.height > wa.y + wa.height) y = Math.max(wa.y + 4, wa.y + wa.height - dim.height - 4);
    }
    w.setBounds({ x: Math.round(x), y: Math.round(y), width: dim.width, height: dim.height }, false);
    libDbg('setBounds OK: ' + Math.round(x) + ',' + Math.round(y));
  } catch (e) { libDbg('setBounds FAIL: ' + ((e && e.message) || e)); }

  /* 首帧数据推送：v1.8.60 起补推两次，此处再加立即一次，窗口复用/竞态都不丢 */
  try { pushLibData(w); } catch (e) { libDbg('push immediate FAIL: ' + ((e && e.message) || e)); }
  setTimeout(() => { try { pushLibData(w); } catch (e) { } }, 350);
  setTimeout(() => { try { pushLibData(w); } catch (e) { } }, 900);
});
function pushLibData(w) {
  try { if (w && !w.isDestroyed()) w.webContents.send('lib-data', { prompt: __uiPrompt || '', cat: __libCat }); } catch (e) { }
}
ipcMain.on('close-lib-window', () => {
  if (libWin && !libWin.isDestroyed()) { saveLibBounds(); libWin.hide(); }
});
/* v1.8.54：常用词统计（词库窗渲染前读一次；点词条时记一次） */
/* v1.8.61：词库文件入口——设置窗可查看路径 / 打开 JSON 手动编辑 / 立即重新同步 */
ipcMain.handle('prompt-lib-file-get', () => {
  const src = loadLibSource();
  const f = readLibFile();
  return {
    path: currentLibFile(), realPath: currentLibFile(), isDefault: !src,
    fileName: path.basename(currentLibFile()),
    count: f ? f.items.length : 0, categories: f ? f.categories : []
  };
});
ipcMain.on('prompt-lib-file-open', () => { try { shell.openPath(currentLibFile()); } catch (e) { } });
ipcMain.handle('prompt-lib-resync', async () => { try { await syncPromptLibraryOnConnect(); return { ok: true, count: readPromptLibFile().length }; } catch (e) { return { ok: false, error: String((e && e.message) || e) }; } });
/* v1.8.82：换词库文件 / 合并词库 / 切回默认 */
ipcMain.handle('prompt-lib-pick-file', async () => {
  try {
    const r = await dialog.showOpenDialog({
      title: '选择词库文件（JSON）',
      properties: ['openFile'],
      filters: [{ name: '词库 JSON', extensions: ['json'] }],
      defaultPath: path.dirname(currentLibFile())
    });
    if (r.canceled || !r.filePaths || !r.filePaths.length) return { ok: false, canceled: true };
    return { ok: true, path: r.filePaths[0], fileName: path.basename(r.filePaths[0]) };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
ipcMain.handle('prompt-lib-switch', async (_e, arg) => {
  try {
    const file = String((arg && arg.path) || '').trim();
    const mode = (arg && arg.mode) === 'merge' ? 'merge' : 'replace';
    if (!file || !fs.existsSync(file)) return { ok: false, error: '文件不存在：' + file };
    const parsed = readLibFile(file);
    if (!parsed) return { ok: false, error: '这个文件不是词库（需要 JSON，词条里要有 text 字段）' };
    /* 动之前先把当前词库文件备份一份，换错了能找回 */
    try {
      const cur = currentLibFile();
      if (fs.existsSync(cur)) {
        const bak = cur.replace(/\.json$/i, '') + '.bak-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.json';
        fs.copyFileSync(cur, bak);
      }
    } catch (e) { }
    if (mode === 'replace') {
      /* 先把来源记下来再推给插件：插件回写事件会写到新文件，不会污染旧词库 */
      fs.writeFileSync(LIB_SOURCE_FILE, JSON.stringify({ path: file, replace: true }));
      const r = await psRequest('replaceLibrary', { items: parsed.items, categories: parsed.categories }, 15000);
      if (!(r && r.ok)) { try { fs.unlinkSync(LIB_SOURCE_FILE); } catch (e) { } return { ok: false, error: (r && r.error) || 'PS 插件未连接' }; }
      if (Array.isArray(r.items) && r.items.length) writePromptLibFile(r.items, r.categories);
      return { ok: true, mode: mode, path: file, fileName: path.basename(file), count: r.count, categories: r.categories };
    }
    /* 合并：文件里的词并进当前词库（按正文去重，插件现有词保留） */
    const r = await psRequest('adoptLibraryFile', { items: parsed.items }, 15000);
    if (!(r && r.ok)) return { ok: false, error: (r && r.error) || 'PS 插件未连接' };
    if (Array.isArray(r.items) && r.items.length) writePromptLibFile(r.items);
    return { ok: true, mode: mode, path: currentLibFile(), fileName: path.basename(currentLibFile()), count: r.count };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
ipcMain.handle('prompt-lib-use-default', async () => {
  try {
    try { fs.unlinkSync(LIB_SOURCE_FILE); } catch (e) { }
    const parsed = readLibFile(PROMPT_LIB_FILE);
    if (!parsed) return { ok: false, error: '默认词库文件读不到：' + PROMPT_LIB_FILE };
    const r = await psRequest('replaceLibrary', { items: parsed.items, categories: parsed.categories }, 15000);
    if (!(r && r.ok)) return { ok: false, error: (r && r.error) || 'PS 插件未连接' };
    if (Array.isArray(r.items) && r.items.length) writePromptLibFile(r.items, r.categories);
    return { ok: true, path: PROMPT_LIB_FILE, fileName: path.basename(PROMPT_LIB_FILE), count: r.count, categories: r.categories };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
ipcMain.handle('lib-usage-get', () => readLibUsage());
/* v1.9.87：浮窗「常」按钮的常用词弹窗数据 —— 取词库 + 使用次数，按点过的次数/最近时间排 */
ipcMain.handle('get-common-words', () => {
  try {
    let items = [];
    try { const parsed = parseLibText(fs.readFileSync(currentLibFile(), 'utf8')); if (parsed && Array.isArray(parsed.items)) items = parsed.items; } catch (e) { }
    const usage = readLibUsage();
    const list = items.filter(it => it && it.id && usage[it.id])
      .sort((a, b) => (((usage[b.id] || {}).n || 0) - ((usage[a.id] || {}).n || 0)) || (((usage[b.id] || {}).t || 0) - ((usage[a.id] || {}).t || 0)))
      .map(it => ({ id: it.id, name: String(it.name || it.text || '').slice(0, 20), text: String(it.text || ''), n: (usage[it.id] || {}).n || 0 }));
    return { ok: true, items: list.slice(0, 80) };
  } catch (e) { return { ok: false, items: [], error: String((e && e.message) || e) }; }
});
/* v1.8.60：浮窗每次输入/回填提示词都同步给主进程，词库窗随时能读到「此刻框里的词」。
   旧版只在打开词库那一刻推一次，窗口复用或加载竞态时会丢，存词时就报「提示词框是空的」。 */
let __uiPrompt = '';
ipcMain.on('ui-prompt', (_e, d) => { __uiPrompt = String((d && d.text) || ''); });
ipcMain.handle('lib-get-prompt', () => __uiPrompt);
ipcMain.on('lib-hit', (_e, d) => {
  try {
    const id = d && d.id;
    if (!id) return;
    const u = readLibUsage();
    const cur = u[id] || { n: 0, t: 0 };
    u[id] = { n: (Number(cur.n) || 0) + 1, t: Date.now(), name: String((d && d.name) || cur.name || '') };
    writeLibUsage(u);
  } catch (e) { }
});
ipcMain.on('lib-usage-clear', () => { try { fs.writeFileSync(LIB_USAGE_FILE, '{}'); } catch (e) { } });
ipcMain.on('lib-pick', (_e, d) => {
  /* 选中词条/样片后不再自动隐藏词库面板：用户可连续选，点 ✕ 才关闭 */
  if (__libSource === 'selbar' && barWin && !barWin.isDestroyed()) {
    try { barWin.webContents.send('lib-pick', d || {}); return; } catch (e) { }
  }
  if (win && !win.isDestroyed()) win.webContents.send('lib-pick', d || {});
});
/* v1.8.26：右下角手柄拖动缩放（渲染层发屏幕坐标，主进程按光标实际位移改尺寸） */
let libResize = null;
ipcMain.on('lib-resize-start', () => {
  try {
    if (!libWin || libWin.isDestroyed() || libCollapsed) return;
    const b = libWin.getBounds();
    const p = screen.getCursorScreenPoint();
    libResize = { x: b.x, y: b.y, w: b.width, h: b.height, cx: p.x, cy: p.y };
  } catch (e) { }
});
ipcMain.on('lib-resize-move', () => {
  try {
    if (!libResize || !libWin || libWin.isDestroyed()) return;
    const p = screen.getCursorScreenPoint();
    const width = Math.max(LIB_MIN_W, Math.min(LIB_MAX_W, libResize.w + (p.x - libResize.cx)));
    const height = Math.max(LIB_MIN_H, Math.min(LIB_MAX_H, libResize.h + (p.y - libResize.cy)));
    libWin.setBounds({ x: libResize.x, y: libResize.y, width: width, height: height }, false);
  } catch (e) { }
});
ipcMain.on('lib-resize-end', () => { libResize = null; saveLibBounds(); });
function placeMenuWin(h, w) {
  const ctx = global.__menuCtx;
  if (!ctx || !menuWin || menuWin.isDestroyed()) return;
  const a = ctx.anchor || { x: 0, y: 0, w: 0, h: 0 };
  const disp = screen.getDisplayMatching({ x: a.x, y: a.y, width: Math.max(1, a.w), height: Math.max(1, a.h) }) || screen.getPrimaryDisplay();
  const wa = disp.workArea;
  const need = Math.max(48, Math.min(h, wa.height - 16));
  /* v1.9.115：菜单可随内容加宽（API 模型名 + 价格标签 + 成功率要放得下）；新菜单打开时重置回 300 */
  const W = Math.max(MENU_W, Math.min(620, Math.round(Number(w) || global.__menuW || MENU_W), wa.width - 8));
  global.__menuW = W;
  const below = (wa.y + wa.height) - (a.y + a.h);
  const above = a.y - wa.y;
  let y;
  /* v0.1.0：下方胶囊行弹出的菜单（功能区等）优先向上弹；其它菜单保持下方放不下再向上 */
  const preferUp = !!(ctx && ctx.preferUp) || String((ctx && ctx.kind) || '') === 'fn';
  if (preferUp) {
    if (above >= need + 12) y = a.y - need - 6;
    else if (below >= need + 12) y = a.y + a.h + 6;
    else y = (above >= below) ? (a.y - need - 6) : (a.y + a.h + 6);
  } else if (below >= need + 12) y = a.y + a.h + 6;
  else if (above >= need + 12) y = a.y - need - 6;
  else y = (below >= above) ? (a.y + a.h + 6) : (a.y - need - 6);
  y = Math.max(wa.y + 4, Math.min(y, wa.y + wa.height - need - 4));
  const x = Math.max(wa.x + 4, Math.min(Math.round(a.x), wa.x + wa.width - W - 4));
  menuWin.setBounds({ x: x, y: Math.round(y), width: W, height: need });
  /* setBounds 后重申置顶层级再 moveTop：menu-measure 二次定位时也不能让菜单落到浮窗后面 */
  try { menuWin.setAlwaysOnTop(true, 'screen-saver'); } catch (e) { }
  menuWin.moveTop();
}
ipcMain.handle('get-window-bounds', () => (win && !win.isDestroyed()) ? win.getBounds() : { x: 0, y: 0, width: 0, height: 0 });
/* v1.9.18：首次点击菜单不显示修复 —— 菜单窗是首次点才创建的，页面还没加载完就
   send('menu-data') 会发丢 + 立刻 show() 只弹出一个空白窄条；第二次点因为页面已加载好才正常。
   现在把「送数据 + 定位 + 显示」收进 revealMenu()：页面还在加载时等 did-finish-load 再执行，
   加载期间重复点击只用最新一份数据（w.__reveal 覆盖），不会再丢事件或重复绑监听。 */
function revealMenu(w) {
  try {
    if (!w || w.isDestroyed() || menuWin !== w) return;
    const r = w.__reveal; if (!r) return;
    global.__menuCtx = r.data || {};
    menuGuardUntil = Date.now() + (process.platform === 'darwin' ? 1600 : 500);
    placeMenuWin(r.guess);
    w.webContents.send('menu-data', r.data);
    /* v0.1.0：macOS 上主浮窗是不抢焦点窗口，后台应用直接 show() 菜单会被 PS 盖住；
       先把 Electron 应用激活到前台再显示菜单，并延长 blur 保护避免刚弹出就被关。 */
    if (process.platform === 'darwin') { try { app.focus({ steal: true }); } catch (e) { } }
    /* 浮窗若被重建（登录门/重启面板），把菜单重新挂到当前浮窗下，保证恒在浮窗之上 */
    try { if (win && !win.isDestroyed() && w.getParentWindow && w.getParentWindow() !== win) w.setParentWindow(win); } catch (e) { }
    try { w.setAlwaysOnTop(true, 'screen-saver'); } catch (e) { }
    w.show(); w.focus(); w.moveTop();
    placeMenuWin(r.guess);
    /* 延迟再顶一次：菜单弹出瞬间浮窗可能被 focusable 切换/插件 show 事件/nudge 重新顶起，
       60/220ms 后若菜单仍开着就把它顶回最前（已关闭则不动，不会把菜单复活） */
    for (const ms of [60, 220]) setTimeout(() => {
      try { if (menuWin === w && !w.isDestroyed() && w.isVisible()) { w.setAlwaysOnTop(true, 'screen-saver'); w.moveTop(); } } catch (e) { }
    }, ms);
  } catch (e) { console.log('[Panel] 菜单显示失败: ' + ((e && e.message) || e)); }
}
ipcMain.on('popup-menu', (_e, d) => {
  try {
    const w = createMenuWindow();
    global.__menuCtx = d || {};
    global.__menuW = MENU_W;
    const items = (d && d.items) || [];
    /* v1.8.29：菜单行高 34 → 36（加了图标与本地/API 标签），预估同步改，避免先弹小再撑大 */
    /* v1.8.47：带输入框时（换模型名/降噪）多留 46px，避免先弹成一条再撑开 */
    const guess = Math.min(400, 18 + ((d && d.input) ? 46 : 0) + items.reduce((n, it) => n + (it.sep ? 11 : 36), 0));
    w.__reveal = { data: d || {}, guess };
    if (w.webContents.isLoading()) {
      menuGuardUntil = Date.now() + 2500;
      if (!w.__loadingHooked) {
        w.__loadingHooked = true;
        w.webContents.once('did-finish-load', () => { w.__loadingHooked = false; revealMenu(w); });
      }
      return;
    }
    revealMenu(w);
  } catch (e) { console.log('[Panel] 菜单打开失败: ' + ((e && e.message) || e)); }
});
ipcMain.on('menu-measure', (_e, d) => { try { placeMenuWin(Math.round((d && d.h) || 120), Number((d && d.w) || 0)); } catch (e) { } });
ipcMain.on('popup-close', () => closeMenuWin());
ipcMain.on('popup-pick', (_e, d) => {
  closeMenuWin();
  const kind = (d && d.kind) || '', value = d && d.value;
  if (kind === 'fn') {
    if (value === 'settings') {
      const w = createSettingsWindow();
      try { w.show(); w.focus(); w.moveTop(); } catch (e) { }
      /* PS 会抢回焦点；补一次置顶，确保第一次点就有可见反馈。 */
      setTimeout(() => { try { if (!w.isDestroyed()) { w.show(); w.focus(); w.moveTop(); } } catch (e) { } }, 180);
      return;
    }
    /* v0.1.0：功能菜单底部中间「辉光」图标入口 —— 直接弹辉光编辑窗口 */
    if (value === '__glow') {
      try {
        const w = createGlowWindow();
        try { w.show(); w.focus(); w.moveTop(); } catch (e) { }
        setTimeout(() => { try { if (w && !w.isDestroyed()) { w.show(); w.focus(); w.moveTop(); } } catch (e) { } }, 180);
      } catch (e) { }
      return;
    }
    /* v1.9.111：功能菜单底部「打光」入口 —— 直接弹独立打光面板窗口（全在新窗口操作/跑图） */
    if (value === '__lightpanel') {
      const w = createLightPanelWindow();
      try { w.show(); w.focus(); w.moveTop(); } catch (e) { }
      setTimeout(() => { try { if (w && !w.isDestroyed()) { w.show(); w.focus(); w.moveTop(); } } catch (e) { } }, 180);
      return;
    }
    if (win && !win.isDestroyed()) win.webContents.send('menu-pick', d);
    if (!sendPsCommand('setView', { view: value })) {
      /* v0.1.0：切换功能区时桥接恰好断了 → 自动重连并重发，不让插件停在旧区把浮窗拽回去 */
      reconnectPsBridge().then(ok => { if (ok) sendPsCommand('setView', { view: value }); });
    }
  } else if (kind === 'mp') sendPsCommand('setMp', { mp: value });
  else if (kind === 'cnt') sendPsCommand('setCount', { count: value });
  else {
    /* v1.6.4：aspect / lib / mask / seed 等选择要回到浮窗处理并给即时反馈。
       旧版只转发 fn/mp/cnt，导致词库点词条、比例选择、遮罩档位「点了没反应」。 */
    if (win && !win.isDestroyed()) win.webContents.send('menu-pick', d);
  }
});
/* 统一发指令给 PS（菜单与主浮窗共用） */
function sendPsCommand(action, params) {
  if (!psClient || psClient.readyState !== 1) return false;
  try {
    psClient.send(JSON.stringify({ id: 'm' + (++seq) + '_' + Date.now(), type: 'command', action, params: params || {} }));
    return true;
  } catch (e) { return false; }
}

/* v0.1.0：输入框右键菜单（剪切 / 复制 / 粘贴 / 全选）——键盘快捷键失效时鼠标也能复制粘贴 */
ipcMain.on('show-input-menu', () => {
  try {
    const mnu = Menu.buildFromTemplate([
      { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' },
      { type: 'separator' }, { role: 'selectAll', label: '全选' }
    ]);
    mnu.popup({ window: BrowserWindow.getFocusedWindow() || undefined });
  } catch (e) { }
});

/* ── WS 服务：PS 插件连进来 ── */
let wsServer = null;
const psSockets = new Set();      /* 已握手（发过 bridge_ready）的插件连接 */
const psChunkBuf = new Map();     /* 大响应分片重组：id -> { n, parts, got, at } */
/* 2026-12-28 启动顺序假死修复：连接态必须「可查询 + 可重播」，不能只靠一次性 bridge_ready 推送。
   先开 PS、后开启动器/浮窗时，插件 1.5s 内就重连上并发出 bridge_ready+state，
   但浮窗 ui.html 还没加载完（createWindow 与 startWsServer 同一时刻启动），
   webContents.send 发给未就绪渲染层的消息会被 Electron 直接丢弃、无队列；
   之后插件每 1.2s 推的 state 又不带 log，界面状态行永远停在「等待 PS 插件连接…」。
   现在：主进程保存真实连接态与最近一条 state，界面轮询 ps-connection-state 自愈，
   窗口 did-finish-load 时重播 bridge_ready+最近 state，连接变化时主动广播 ps-connection。 */
let lastPsStateMsg = null;
let lastPsStateAt = 0;
let lastStateReqAt = 0;
function psConnState() {
  const connected = !!(psClient && psClient.readyState === 1 && psConnected);
  return {
    ok: true, connected: connected, everConnected: !!psEverConnected,
    version: String(global.__pluginVersion || ''),
    wsListening: !!global.__wsListening, wsPort: WS_PORT,
    lastStateAt: lastPsStateAt || 0, at: Date.now()
  };
}
function broadcastPsConn() {
  const st = psConnState();
  for (const w of [win, galleryWin]) {
    if (w && !w.isDestroyed()) { try { w.webContents.send('ps-connection', st); } catch (e) { } }
  }
  return st;
}
function replayPsConnTo(w) {
  if (!w || w.isDestroyed()) return;
  try {
    w.webContents.send('ps-connection', psConnState());
    if (psConnState().connected) {
      w.webContents.send('ps-event', { data: { event: 'bridge_ready', plugin: 'shuaihu', version: String(global.__pluginVersion || ''), replay: true } });
      if (lastPsStateMsg) w.webContents.send('ps-event', lastPsStateMsg);
    }
  } catch (e) { }
}
try {
  ipcMain.handle('ps-connection-state', () => {
    const st = psConnState();
    /* 已连接但界面可能错过了 state：顺手让插件立刻补推一条（节流 1.5s，插件侧 requestState） */
    if (st.connected && Date.now() - lastStateReqAt > 1500) {
      lastStateReqAt = Date.now();
      try { psClient.send(JSON.stringify({ id: 'rs_' + Date.now(), type: 'command', action: 'requestState', params: {} })); } catch (e) { }
    }
    return st;
  });
} catch (e) { }
function bridgeLog(s) {
  try {
    const f = path.join(__dirname, '..', 'logs', 'ps-bridge.log');
    try { if (fs.statSync(f).size > 2 * 1024 * 1024) fs.renameSync(f, f + '.1'); } catch (e0) { }
    fs.appendFileSync(f, '[' + new Date().toISOString() + '] ' + s + '\n');
  } catch (e) { }
}
function adoptPluginSocket(socket, version) {
  const prev = psClient;
  psClient = socket;
  if (prev && prev !== socket) { try { prev.__stale = true; prev.close(); } catch (e) { } }
  psConnected = true;
  psEverConnected = true;
  global.__pluginVersion = String(version || '');
  bridgeLog('插件已连接 version=' + global.__pluginVersion + ' remotePort=' + ((socket._socket && socket._socket.remotePort) || '?'));
  try { broadcastPsConn(); } catch (e) { }
  try { clearTimeout(global.__psGoneTimer); } catch (e) { }
  try { clearTimeout(global.__psGoneTimer); } catch (e) { }
  try { createTray(); } catch (e) { }
  libDbg('插件已连接｜自报版本=' + global.__pluginVersion);
  /* v0.1.0：心跳保活 —— 每 20 秒 ping 一次插件；连续两个周期没有 pong 说明是半开/假死连接，
     主动断开让插件端 1.5 秒后自动重连（比等用户点重连或重启 PS 稳）。 */
  try { clearInterval(socket.__hb); } catch (e0) { }
  socket.__alive = true;
  socket.on('pong', () => {
    if (socket.__alive === false) { socket.__alive = true; }
    if (!socket.__pongLogged) { socket.__pongLogged = true; bridgeLog('收到插件心跳 pong'); }
  });
  socket.__hb = setInterval(() => {
    try {
      if (psClient !== socket || socket.readyState !== 1) { clearInterval(socket.__hb); return; }
      if (socket.__alive === false) {
        clearInterval(socket.__hb);
        bridgeLog('心跳超时（40 秒无 pong），主动断开让插件重连');
        try { socket.terminate(); } catch (e1) { }
        return;
      }
      socket.__alive = false;
      socket.ping();
    } catch (e2) { }
  }, 20000);
  try { if (socket.__hb.unref) socket.__hb.unref(); } catch (e3) { }
  /* v1.8.61：把工作台目录里的词库文件推回插件，恢复重装/换账号丢的词。
     延迟 1s 等插件 API 就绪；只在真正握手成功后同步一次，闲杂连接不再触发。 */
  setTimeout(() => { try { if (psClient === socket) syncPromptLibraryOnConnect(); } catch (e) { } }, 1000);
}
function handlePsResponse(msg) {
  const rec = psPending.get(msg.id);
  if (rec) {
    psPending.delete(msg.id);
    clearTimeout(rec.timer);
    if (msg.ok) rec.resolve(msg.data);
    else rec.reject(new Error(msg.error || '插件返回失败'));
  }
}
function handlePsEvent(msg) {
  if (msg.data && msg.data.event === 'state' && msg.data.state) { lastPsStateMsg = msg; lastPsStateAt = Date.now(); }
  if (msg.data && msg.data.event === 'bridge_ready') { try { broadcastPsConn(); } catch (e) { } }
  /* v1.8.67：记下插件自报版本——排查「装了新包但没重启 PS」时全靠它 */
  if (msg.data && msg.data.event === 'bridge_ready') {
    psConnected = true;
    try { clearTimeout(global.__psGoneTimer); } catch (e) { }
    /* v0.1.0：PS 连上之后才显示浮窗和浮条（启动器先拉起 Electron 时保持隐藏） */
    try {
      if (floatVisible && accountLogged && win && !win.isDestroyed() && !win.isVisible()) {
        win.setAlwaysOnTop(true, 'screen-saver');
        if (NO_FOCUS) { win.showInactive(); if (!__shTypingHold()) win.moveTop(); } else { win.show(); win.focus(); win.moveTop(); }
        try { win.setSkipTaskbar(true); } catch (e0) { }
      }
    } catch (e) { }
    /* v1.9.98：PS 启动并连上插件时，若设置里开启「显示选区浮条」则直接显示浮条；关闭则完全不启动 */
    try { if (barEnabled) { barSuppressed = false; showSelectionBar(); } } catch (e) { }
  }
  /* v1.8.61：插件侧词库增删改变更 → 立即落盘到工作台目录 */
  if (msg.data && msg.data.event === 'library-changed') {
    try { if (Array.isArray(msg.data.items)) writePromptLibFile(msg.data.items, Array.isArray(msg.data.categories) ? msg.data.categories : undefined); } catch (e) { }
  }
  /* v1.9.30：PS 里有没有选区 → 有选区时把选区长条叫出来。
     v1.9.66：没有选区时不再自动隐藏（否则画选区/取消选区时浮条一闪一闪，用户很不习惯）；
     想收起用长条上的 ✕，或到设置里把「显示选区浮条」总开关关掉。 */
  if (msg.data && msg.data.event === 'selbar') {
    try {
      barHasSelection = !!msg.data.visible;
      if (barHasSelection && barEnabled) { barSuppressed = false; showSelectionBar(); }
    } catch (e) { }
  }
  /* v1.5.1：插件点「浮窗」→ 把窗口叫到前台并置顶 */
  if (msg.data && msg.data.event === 'show' && win && !win.isDestroyed()) {
    try {
      if (!accountLogged) {
        try { enterGateMode(); } catch (e) { }
      } else if (!floatVisible) {
        console.log('[Panel] 收到 show，但设置里「显示桌面浮窗」已关闭 → 不弹出');
      } else if (__shTypingHold() && win.isVisible()) {
        /* 2026-12-28 光标修复：打字期间插件 show 事件不许 showInactive/moveTop 抖窗口，光标优先 */
        console.log('[Panel] 收到 show，但正在输入框打字 → 不动窗口');
      } else if (NO_FOCUS && win.isVisible()) {
        /* 2026-12-29：浮窗已显示且不抢焦点模式 → show 事件什么都不做，不再周期 moveTop */
        console.log('[Panel] 收到 show，浮窗已显示 → 不动窗口');
      } else {
        win.setAlwaysOnTop(true, 'screen-saver');
        if (NO_FOCUS) { win.showInactive(); win.moveTop(); } else { win.show(); win.focus(); win.moveTop(); }
        console.log('[Panel] 收到 show → 窗口已叫到前台');
      }
    } catch (e) { }
  }
  if (win && !win.isDestroyed()) win.webContents.send('ps-event', msg);
  /* v1.6.7：从状态里采集跑图日志（busy 翻转 / 状态文案 / 候选数量变化） */
  try {
    const st = msg.data && msg.data.state;
    if (st) trackRunLog(st);
  } catch (e) { }
  /* v1.5.3：状态里有候选图 → 同步给画廊小窗 */
  try {
    const st = msg.data && msg.data.state;
    if (st && Array.isArray(st.candidates)) {
      pushGallery(st.candidates);
      /* v0.1.0：状态里不再带 dataUrl → 为缺图候选异步向插件取回整图（getCandidateImage），取回后补进候选并重新推给画廊/历史 */
      try {
        for (const c of st.candidates) {
          if (!c || c.dataUrl || !c.id) continue;
          if (histImgTried.has(c.id)) continue;
          histImgTried.add(c.id);
          psRequest('getCandidateImage', { key: c.key || '', index: (typeof c.index === 'number') ? c.index : 0 }, 60000)
            .then(d => {
              const url = d && (d.dataUrl || (d.data && d.data.dataUrl));
              if (!url) { histImgTried.delete(c.id); bridgeLog('getCandidateImage 空结果 id=' + c.id + ' key=' + (c.key || '') + ' idx=' + c.index + ' data=' + JSON.stringify(d).slice(0, 120)); return; }
              bridgeLog('getCandidateImage 成功 id=' + c.id + ' len=' + url.length);
              c.dataUrl = url;
              /* v0.1.0：整图 20MB+ 不能直接塞进渲染层（<img src=24MB dataURL> 会把浮窗卡死）→ 先缩成 ~180px 小缩略图再推给浮窗/画廊 */
              let thumbUrl = url;
              try { const im = nativeImage.createFromDataURL(url); if (im && !im.isEmpty()) { const sz = im.getSize(); if (sz.width > 220) thumbUrl = im.resize({ width: 180, quality: 'good' }).toDataURL(); } } catch (eT) { }
              c.thumbDataUrl = thumbUrl;
              try { if (win && !win.isDestroyed()) win.webContents.send('cand-image', { id: c.id, dataUrl: thumbUrl }); } catch (eS) { }
              try {
                const lightCands = st.candidates.map(x => Object.assign({}, x, { dataUrl: (x.thumbDataUrl || ((x.dataUrl && x.dataUrl.length < 500000) ? x.dataUrl : '')) }));
                pushGallery(lightCands);
              } catch (e1) { }
              /* v0.1.0：候选图都补齐后，把整图喂给历史入库（之前状态不带 dataUrl，历史记录 thumbs 是空的 → 裂图/点不开） */
              try { if (st.candidates.every(x => !x || x.dataUrl)) saveHistoryEntry(st.candidates, st.candidates.length); } catch (eH) { }
            })
            .catch((e) => { histImgTried.delete(c.id); bridgeLog('getCandidateImage 失败 id=' + c.id + ' err=' + ((e && e.message) || e)); });
        }
      } catch (eF) { }
    }
  } catch (e) { }
  /* 收到插件的第一条状态后自截图一张（验证链路是否真的通） */
  if (!global.__panelShotTaken) {
    global.__panelShotTaken = true;
    setTimeout(async () => {
      try {
        const img = await win.capturePage();
        fs.writeFileSync(path.join(__dirname, '_panel_selfshot.png'), img.toPNG());
        console.log('[Panel] 已收到插件状态并保存自截图');
      } catch (e) { }
    }, 900);
  }
}
let wsRetryTimer = null;
function scheduleWsRetry(why) {
  if (wsRetryTimer || (typeof app !== 'undefined' && app.isQuitting)) return;
  bridgeLog('WS 服务未启动（' + why + '），2 秒后重试端口 ' + WS_PORT);
  wsRetryTimer = setTimeout(() => {
    wsRetryTimer = null;
    if (global.__wsListening) return;
    try { startWsServer(); } catch (e) { scheduleWsRetry(String((e && e.message) || e)); }
  }, 2000);
  try { if (wsRetryTimer.unref) wsRetryTimer.unref(); } catch (e) { }
}
function startWsServer() {
  if (global.__wsListening && wsServer) return;
  const wss = new WebSocketServer({ port: WS_PORT, host: '127.0.0.1' });
  wsServer = wss;
  /* 2026-12-28：以前没有 error 监听——启动器/旧浮窗退出未净时 9528 被占，
     WS 服务静默起不来且永不重试，插件连不上、界面一直「等待连接」。
     现在监听失败自动退避重试（旧进程释放端口后自动恢复），不杀任何进程。 */
  wss.on('error', (err) => {
    global.__wsListening = false;
    if (wsServer === wss) wsServer = null;
    try { wss.close(); } catch (e) { }
    scheduleWsRetry(String((err && (err.code || err.message)) || err));
    try { broadcastPsConn(); } catch (e) { }
  });
  wss.on('connection', (socket) => {
    socket.__psReady = false;
    socket.__stale = false;
    bridgeLog('WS 新连接（等待握手） remotePort=' + ((socket._socket && socket._socket.remotePort) || '?'));
    socket.on('message', (data, isBinary) => {
      if (isBinary) {
        /* 二进制帧：插件推来的图片（结果缩略图）→ 转给窗口 */
        if (psClient === socket && win && !win.isDestroyed()) win.webContents.send('ps-binary', data);
        return;
      }
      let msg = null;
      try { msg = JSON.parse(data.toString()); } catch (e) { return; }
      /* v0.1.0：大响应分片（插件把 MB 级结果图切成小块发，避免 UXP 的 WS 大帧把连接撑断） */
      if (msg.type === 'chunks') {
        let b = psChunkBuf.get(msg.id);
        if (!b) { b = { n: Number(msg.n) || 0, parts: new Array(Number(msg.n) || 0), got: 0, at: Date.now() }; psChunkBuf.set(msg.id, b); }
        if (b.parts[msg.i] === undefined) b.got++;
        b.parts[msg.i] = String(msg.part || '');
        if (b.got < b.n) return;
        psChunkBuf.delete(msg.id);
        try { msg = JSON.parse(b.parts.join('')); } catch (e) { bridgeLog('分片重组失败 id=' + msg.id); return; }
        if (!msg || msg.type !== 'response') return;
      }
      /* v1.5.7：插件回的响应 → 兑现给发请求的窗口（设置窗口） */
      if (msg.type === 'response') {
        if (psClient !== socket) return;   /* 只有当前插件连接能兑现请求 */
        handlePsResponse(msg);
        return;
      }
      /* v0.1.0：握手——只有自报 shuaihu 插件的 bridge_ready 才认作 psClient。
         以前任何本机程序连到 9528 都会顶替 psClient，它一断开 psClient 就变 null，
         真正还连着的 Photoshop 插件被晾在一边、一直提示「PS 插件未连接」；
         现在闲杂连接只记日志，不碰 psClient。 */
      if (msg.type === 'event' && msg.data && msg.data.event === 'bridge_ready') {
        const isShuaihu = (msg.data.plugin === 'shuaihu') || !msg.data.plugin;
        if (!isShuaihu) { bridgeLog('忽略非 shuaihu 的 bridge_ready'); return; }
        socket.__psReady = true;
        psSockets.add(socket);
        adoptPluginSocket(socket, msg.data.version);
      }
      if (psClient !== socket) return;
      if (msg.type === 'command') {
        /* 插件 → 窗口：请求执行；窗口处理完用 response 回 */
        pending.set(msg.id, true);
        if (win && !win.isDestroyed()) win.webContents.send('ps-command', msg);
        return;
      }
      if (msg.type === 'event') handlePsEvent(msg);
    });
    socket.on('close', (code) => {
      try { clearInterval(socket.__hb); } catch (eH) { }
      psSockets.delete(socket);
      for (const [k, b] of psChunkBuf) { if (Date.now() - b.at > 30000) psChunkBuf.delete(k); }
      if (psClient !== socket) { bridgeLog('非当前连接关闭 code=' + code); return; }
      bridgeLog('插件断开 code=' + code + (socket.__stale ? '（被新连接替换）' : ''));
      /* 如果还有另一条已握手的连接（旧连接没来得及关），直接接管，不进入未连接态 */
      let next = null;
      for (const s of psSockets) { if (s !== socket && s.readyState === 1) { next = s; break; } }
      if (next && !socket.__stale) {
        psClient = next;
        bridgeLog('自动接管仍在线的插件连接');
        return;
      }
      psClient = null;
      for (const rec of psPending.values()) { clearTimeout(rec.timer); rec.reject(new Error('PS 插件已断开')); }
      psPending.clear();
      /* v0.1.0 返修：明确通知浮窗「通道断过」，重连后的第一条 state 不覆盖用户当前功能区 */
      try {
        if (win && !win.isDestroyed()) win.webContents.send('ps-event', { data: { event: 'bridge_disconnected' } });
      } catch (e) { }
      /* v0.1.0：断开只通知前端一次，浮条保持原样不隐藏（避免反复重连时闪）。
         Photoshop 进程还在 → 浮窗保持；PS 真退出了 → 1.8s 后浮窗跟着退出。 */
      psConnected = false;
      try { broadcastPsConn(); } catch (e) { }
      /* v0.1.0 返修（用户：PS 都关了浮窗还在）：
         以前只等 1.8 秒查一次 Photoshop 进程——PS 正常退出时光是关窗口+退进程常常超过 1.8 秒，
         这一查还看到 Photoshop 就认为「短暂断开」，之后再也没人复查，浮窗就一直挂在桌面上。
         现在改成每 1.5 秒复查，连续两次确认 Photoshop 已退出才跟随退出（期间插件重连上就取消）；
         Photoshop 重新启动时插件会自动通过 shuaihu:// 把浮窗重新拉起来，浮窗始终跟着 PS。 */
      try {
        clearInterval(global.__psGoneTimer); clearTimeout(global.__psGoneTimer);
        global.__psGoneCount = 0;
        global.__psGoneTimer = setInterval(() => {
          if (psClient && psClient.readyState === 1) { clearInterval(global.__psGoneTimer); global.__psGoneTimer = null; global.__psGoneCount = 0; return; }
          if (app.isQuitting) { clearInterval(global.__psGoneTimer); global.__psGoneTimer = null; return; }
          if (!psProcessRunning()) {
            global.__psGoneCount = (global.__psGoneCount || 0) + 1;
            if (global.__psGoneCount >= 2) {
              clearInterval(global.__psGoneTimer); global.__psGoneTimer = null;
              console.log('[Panel] Photoshop 已退出，浮窗跟随退出');
              bridgeLog('Photoshop 进程已退出，浮窗跟随退出');
              quitFloat();
            }
          } else {
            global.__psGoneCount = 0;
          }
        }, 1500);
        try { if (global.__psGoneTimer.unref) global.__psGoneTimer.unref(); } catch (e0) { }
      } catch (e) { }
    });
    socket.on('error', () => { });
  });
  wss.on('listening', () => { global.__wsListening = true; console.log('[Panel] WS 服务已启动 ws://127.0.0.1:' + WS_PORT); bridgeLog('WS 服务已启动 端口 ' + WS_PORT); try { broadcastPsConn(); } catch (e) { } });
}

/* ── 窗口 → 插件：发指令 ── */
ipcMain.handle('ps-send', (_e, payload) => {
  if (!psClient || psClient.readyState !== 1) return { ok: false, error: 'PS 插件未连接' };
  const id = 'c' + (++seq) + '_' + Date.now();
  try {
    psClient.send(JSON.stringify({ id, type: 'command', action: payload.action, params: payload.params || {} }));
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
  return { ok: true, id };
});

/* v0.1.0 返修：PS 插件的 WS 会偶发断开（插件重载/UXP 抢主线程），Photoshop 本身还在。
   以前只能重启 Photoshop，现在主动断开旧 socket 并重建 WS 服务，让插件 1.5s 内自动重连。 */
let psReconnecting = false;
async function reconnectPsBridge() {
  if (psClient && psClient.readyState === 1) return true;
  if (psReconnecting) return false;
  psReconnecting = true;
  try {
    if (wsServer) {
      try { wsServer.close(); } catch (e) { }
      wsServer = null;
      global.__wsListening = false;
    }
    if (psClient) {
      try { psClient.terminate(); } catch (e) { }
      psClient = null;
    }
    await new Promise(resolve => {
      const t0 = Date.now();
      const tick = () => {
        if (psClient && psClient.readyState === 1) return resolve(true);
        if (Date.now() - t0 > 4500) return resolve(false);   /* 2026-12-28：插件重连间隔 1.5s，原 700ms 必误报失败 */
        setTimeout(tick, 100);
      };
      try { startWsServer(); } catch (e) { return resolve(false); }
      tick();
    });
    const ok = !!(psClient && psClient.readyState === 1);
    if (ok) console.log('[Panel] 手动重连 PS 插件成功');
    return ok;
  } finally { psReconnecting = false; }
}
ipcMain.handle('ps-reconnect', async () => {
  if (psClient && psClient.readyState === 1) return { ok: true, already: true };
  return { ok: await reconnectPsBridge() };
});
/* 2026-12-28 最终合并包：ps-connection-state 通道只注册一次（见上方 psConnState 处，
   含 connected/everConnected/wsListening + requestState 补推，兼容 ui.html 2 秒轮询）。
   光标修复包曾在此另注册简版同名 handler，合并时已去掉，避免 Electron 重复注册抛错。 */

/* ── v1.7.2：图片目录直达（历史窗口标题栏按钮） ──
   未设置时弹目录选择框；设置后存 _imgdir.json，点按钮直接用资源管理器打开。 */
const IMGDIR_FILE = path.join(__dirname, '_imgdir.json');
function isRealDir(p) { try { return !!p && fs.existsSync(p) && fs.statSync(p).isDirectory(); } catch (e) { return false; } }
function readImgDirRaw() { try { return String(JSON.parse(fs.readFileSync(IMGDIR_FILE, 'utf8')).dir || '').trim(); } catch (e) { return ''; } }
/* v1.8.82 修复「打开目录失败：Failed to open path」：
   _imgdir.json 里存的是绝对路径，整合包整体搬到别处之后旧路径就不存在了，
   shell.openPath 对不存在的路径只会回一句 "Failed to open path"，看不出原因。
   这里做三件事：① 只有真实存在的目录才认；② 旧整合包路径按「当前整合包根 + 原子目录」自动迁回并落盘；
   ③ 实在找不到就把状态标成失效（stale），按钮回到「添加目录」，不再点了才报错。 */
function loadImgDir() {
  const d = readImgDirRaw();
  if (!d) return '';
  if (isRealDir(d)) return d;
  const m = /[\\/]SHUAIHUai--v0\.4\.0[\\/](.+)$/i.exec(d);
  if (m) {
    const nd = path.join(WORKBENCH_DIR, m[1]);
    if (isRealDir(nd)) { try { fs.writeFileSync(IMGDIR_FILE, JSON.stringify({ dir: nd })); } catch (e) { } return nd; }
  }
  return '';
}
function imgDirState() {
  const raw = readImgDirRaw();
  const dir = loadImgDir();
  return { dir, ok: !!dir, stale: !dir && !!raw, raw };
}
ipcMain.on('get-image-dir', (e) => { e.returnValue = imgDirState(); });
ipcMain.handle('pick-image-dir', async () => {
  try {
    const cur = loadImgDir();
    const r = await dialog.showOpenDialog({
      title: '选择图片输出目录',
      properties: ['openDirectory'],
      defaultPath: cur || (isRealDir(WORKBENCH_DIR) ? WORKBENCH_DIR : undefined)
    });
    if (r.canceled || !r.filePaths || !r.filePaths.length) return { ok: false, canceled: true };
    const dir = r.filePaths[0];
    fs.writeFileSync(IMGDIR_FILE, JSON.stringify({ dir }));
    return { ok: true, dir };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
ipcMain.handle('set-image-dir', async (_e, dir) => {
  try {
    const d = String(dir || '').trim();
    if (!d) return { ok: false, error: '路径为空' };
    fs.writeFileSync(IMGDIR_FILE, JSON.stringify({ dir: d }));
    return { ok: true, dir: d };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
ipcMain.handle('open-image-dir', async () => {
  const st = imgDirState();
  if (!st.ok) {
    return {
      ok: false, needPick: true, stale: st.stale,
      error: st.stale ? ('这个目录已经不存在了：' + st.raw) : '还没设置图片目录'
    };
  }
  try {
    let err = await shell.openPath(st.dir);
    if (err && isRealDir(st.dir)) { try { shell.showItemInFolder(st.dir); err = ''; } catch (e) { } }
    if (err) return { ok: false, needPick: true, stale: true, raw: st.dir, error: err };
    return { ok: true, dir: st.dir };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});

/* ── v1.7.2：复制图片到剪贴板（历史缩略图右键菜单「复制图片」） ── */
ipcMain.handle('copy-image', async (_e, dataUrl) => {
  try {
    dataUrl = histRestoreDataUrl(dataUrl);   /* v0.1.0：历史缩略图 → 还原整图再复制 */
    const m = /^data:image\/(png|jpe?g|webp|gif|bmp);base64,([\s\S]+)$/i.exec(String(dataUrl || ''));
    if (!m) return { ok: false, error: '没有图片数据' };
    const img = nativeImage.createFromBuffer(Buffer.from(m[2], 'base64'));
    if (img.isEmpty()) return { ok: false, error: '图片解码失败' };
    clipboard.writeImage(img);
    return { ok: true };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
ipcMain.on('copy-text', (_e, text) => { try { clipboard.writeText(String(text || '')); } catch (e) { } });

/* ── v1.6.5：保存结果图到本地（对照竞品「找不到图层组时可保存图片」） ──
   传 base64 dataUrl，弹系统另存为；用户可随时保存任意候选，不依赖 PS 图层是否还在。 */
ipcMain.handle('save-image', async (_e, payload) => {
  try {
    const url = String(histRestoreDataUrl((payload && payload.dataUrl) || '') || '');   /* v0.1.0：历史缩略图 → 还原整图再另存 */
    const m = /^data:image\/(png|jpe?g);base64,([\s\S]+)$/i.exec(url);
    if (!m) return { ok: false, error: '没有可保存的图片数据' };
    const ext = m[1].toLowerCase() === 'png' ? 'png' : 'jpg';
    const r = await dialog.showSaveDialog({ title: '保存结果图', defaultPath: 'SHUAIHU_结果_' + Date.now() + '.' + ext,
      filters: [{ name: '图片', extensions: [ext] }] });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    fs.writeFileSync(r.filePath, Buffer.from(m[2], 'base64'));
    return { ok: true, path: r.filePath };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});

/* ── v1.5.7：窗口 → 插件：请求-响应（设置窗口读写配置用）── */
const refThumbCache = new Map();   /* v0.1.0：按参考图签名缓存 64px 缩略图，避免每次轮询都重算 */
function barDbg(s) { try { fs.appendFileSync(path.join(__dirname, '..', 'logs', 'desktop-debug.log'), '[' + new Date().toISOString() + '] ' + s + '\n'); } catch (e) { } }
ipcMain.handle('ps-request', async (_e, payload) => {
  try {
    const action = (payload && payload.action) || '';
    /* v1.8.31：批量发送是 N 张逐层置入 + 打组，给 90s；其余保持 20s
       v1.9.1：拆层要先整文档存 PSD 采集 + 跑 Ming（30–60s），给 300s
       v1.9.2：实测 3 层文字版 + 保真背景补绘跑了 326s，300s 必然超时 → 放宽到 15 分钟
       v1.9.3：实测 3 层在 4060 Ti 上要 492s，15 分钟仍偏紧；后端已取消硬超时，
       这里同步放宽到 2 小时，避免「后端还在跑、浮窗先判超时」。
       2026-12-28：alignImageNow 要读两层像素+内容匹配（低置信还跑 PS 内容对齐），
       原 20s 容易先超时报「插件没有响应」，与校色一样放宽到 180s。 */
    const wait = (action === 'applyCandidates') ? 90000
      : (action === 'splitCapture' || action === 'layerSplitBoxes' || action === 'layerSplit') ? 7200000
      : (action === 'quickColorRestore' || action === 'getCandidateImage' || action === 'alignImageNow') ? 180000
      : 20000;
    let data = await psRequest(action, (payload && payload.params) || {}, wait);
    if (action === 'alignImageNow') barDbg('alignImageNow -> ' + JSON.stringify(data).slice(0, 300));
    /* v1.9.103：选区浮条取参考图时只回 64px 缩略图，原图 base64 太大容易把消息/超时卡死导致图片条不显示 */
    if (action === 'getRefs' && payload && payload.params && payload.params.light && data && Array.isArray(data.refs)) {
      /* v0.1.0 修复：旧插件的「参考图总开关」(locedit-ref-enabled) 默认关，选区长条加参考图时又没把它打开
         → activeRefs() 恒返回 []，getRefs 永远空（只弹「已采集当前 PS 图为参考图(3/5)」却看不到卡片）。
         这里先强制把开关打开（WS 参数传布尔 true，插件的 toggleRef 才会当成「设成开」），再取一次。 */
      if (!data.refs.length) {
        try { await psRequest('toggleRef', true, 4000); } catch (eT) { }
        try {
          const d2 = await psRequest('getRefs', payload.params, 8000);
          if (d2 && Array.isArray(d2.refs) && d2.refs.length) { data = d2; barDbg('getRefs after toggleRef n=' + d2.refs.length); }
        } catch (eR) { }
      }
      const toThumbEntry = (r) => {
        const sig = (r && r.sig) || '';
        let thumb = (r && r.thumb) || '';
        if (!thumb && sig && refThumbCache.has(sig)) thumb = refThumbCache.get(sig);
        if (!thumb) {
          try { if (r && r.url) thumb = nativeImage.createFromDataURL(r.url).resize({ width: 64, height: 64, quality: 'good' }).toDataURL(); } catch (e) { }
        }
        if (thumb && sig) {
          try { refThumbCache.set(sig, thumb); if (refThumbCache.size > 40) refThumbCache.delete(refThumbCache.keys().next().value); } catch (e0) { }
        }
        return { name: (r && r.name) || '', docTitle: (r && r.docTitle) || '', sig, thumb };
      };
      let refsL = data.refs.map(toThumbEntry);
      barDbg('getRefs light n=' + refsL.length + ' thumbs=' + refsL.filter(r => r.thumb).length + ' sigs=' + refsL.map(r => r.sig).join(','));
      /* v0.1.0 修复：旧版插件 getRefs(light) 会剥掉 url，而 pushRefImage 没存 thumb → 浮条拿到的缩略图全是空字符串，
         结果只剩「已采集当前 PS 图为参考图（3/5）」提示、左上角看不到任何卡片。缺缩略图时向插件再要一次完整 refs（带 dataUrl），
         在 Electron 里缩成 64px 缩略图补上（按签名缓存，只做一次）。 */
      if (refsL.some(r => !r.thumb)) {
        try {
          const full = await psRequest('getRefs', {}, Math.max(wait, 30000));
          const fr = (full && Array.isArray(full.refs)) ? full.refs : [];
          barDbg('getRefs full n=' + fr.length + ' urlLens=' + fr.map(x => String(x && x.url || '').length).join(','));
          refsL = data.refs.map((r0, i) => {
            const e0 = refsL[i];
            if (e0.thumb) return e0;
            const fr0 = fr[i] || {};
            return toThumbEntry({ name: e0.name, docTitle: e0.docTitle, sig: e0.sig, thumb: fr0.thumb || '', url: fr0.url || '' });
          });
          barDbg('getRefs after fallback thumbs=' + refsL.filter(r => r.thumb).length + ' thumbLens=' + refsL.map(r => (r.thumb || '').length).join(','));
        } catch (e1) { barDbg('getRefs full ERR ' + ((e1 && e1.message) || e1)); }
      }
      data = Object.assign({}, data, { refs: refsL });
    }
    return { ok: true, data };
  } catch (e) {
    const msg = String((e && e.message) || e);
    /* v1.9.4：后端不在时会报这句——立刻查一次并拉起，不用等 30 秒巡检 */
    if (/连接中断|本地工作台/.test(msg)) { try { ensureBackend('请求失败'); } catch (e2) { } }
    return { ok: false, error: msg };
  }
});

/* ── v1.9.1：拆层画框版——独立大窗（对应 PS 面板里的「放大画框」）──
   浮窗把插件采回来的画面传进来 → 用户画框/写物体名 → 回传归一化框（0–1）。 */
let splitWin = null, splitResolve = null;
function splitDbg(msg) { libDbg('[画框窗] ' + String(msg || '')); }
function pushSplitData(w, payload) {
  try { if (w && !w.isDestroyed()) w.webContents.send('splitbox-data', payload || {}); } catch (e) { splitDbg('推送画面失败: ' + ((e && e.message) || e)); }
}
/* v1.9.4：打开流程按词库窗（v1.8.64）验证过的写法重做。
   旧版：窗口默认 show、只在 did-finish-load 里显示，没有任何兜底，也不记日志——
   用户点了「画框」后看不到任何窗口，且无从排查。
   新版：① 创建后显式 show + focus + moveTop，立即 / 加载完成 / 定时器三重触发，各自独立 try
        ② 显示后单独定位（浮窗所在屏幕居中），失败不影响窗口已显示
        ③ 900ms 后复查：没显示就再 show；没拿到焦点就短暂置顶一次，保证不被 PS 挡住
        ④ 画面数据推三次（立即 / 350ms / 900ms），渲染层重复接收只是重载同一张图
        ⑤ 每一步写 _lib_debug.log */
function openSplitDrawWindow(payload) {
  return new Promise((resolve, reject) => {
    if (splitWin && !splitWin.isDestroyed()) {
      splitDbg('窗口已存在，复用');
      try { splitWin.show(); splitWin.focus(); splitWin.moveTop(); } catch (e) { }
      pushSplitData(splitWin, payload);
      resolve(null); return;
    }
    splitDbg('=== 打开画框窗 ===');
    let w = null;
    try {
      splitResolve = resolve;
      w = new BrowserWindow({
        width: 1180, height: 800, minWidth: 920, minHeight: 640,
        title: '图像拆层 · 画框版',
        backgroundColor: '#141922',
        autoHideMenuBar: true,
        show: false,
        webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
      });
      splitWin = w;
      try { w.setMenuBarVisibility(false); } catch (e) { }
      w.on('closed', () => {
        splitDbg('窗口已关闭');
        splitWin = null;
        const r = splitResolve; splitResolve = null;
        if (r) r(null);
      });
      splitDbg('创建成功');
    } catch (e) {
      splitDbg('创建失败: ' + ((e && e.message) || e));
      splitWin = null; splitResolve = null;
      reject(new Error('无法创建画框窗口：' + ((e && e.message) || e)));
      return;
    }

    let shown = 0;
    const showOnce = (tag) => {
      try {
        if (!w || w.isDestroyed()) { splitDbg('showOnce(' + tag + ')：窗口已销毁，跳过'); return; }
        w.show(); w.focus(); w.moveTop();
        shown++;
        splitDbg('showOnce(' + tag + ') OK visible=' + w.isVisible() + ' focused=' + w.isFocused());
      } catch (e) { splitDbg('showOnce(' + tag + ') 失败: ' + ((e && e.message) || e)); }
    };
    showOnce('立即');
    try {
      w.webContents.once('did-finish-load', () => { splitDbg('did-finish-load'); showOnce('加载完成'); pushSplitData(w, payload); });
    } catch (e) { splitDbg('绑定 did-finish-load 失败: ' + ((e && e.message) || e)); }
    setTimeout(() => showOnce('400ms'), 400);
    setTimeout(() => showOnce('1200ms'), 1200);

    try { w.loadFile(path.join(__dirname, 'splitbox.html')); } catch (e) { splitDbg('loadFile 失败: ' + ((e && e.message) || e)); }

    /* 定位：浮窗所在屏幕的工作区居中 */
    try {
      const anchor = (win && !win.isDestroyed()) ? win.getBounds() : null;
      const disp = anchor ? screen.getDisplayMatching(anchor) : screen.getPrimaryDisplay();
      const wa = disp.workArea;
      const size = { width: Math.min(1180, wa.width - 40), height: Math.min(800, wa.height - 40) };
      const x = Math.round(wa.x + (wa.width - size.width) / 2);
      const y = Math.round(wa.y + Math.max(0, (wa.height - size.height) / 2));
      w.setBounds({ x, y, width: size.width, height: size.height }, false);
      splitDbg('定位 ' + x + ',' + y + ' ' + size.width + 'x' + size.height);
    } catch (e) { splitDbg('定位失败（不影响显示）: ' + ((e && e.message) || e)); }

    pushSplitData(w, payload);
    setTimeout(() => pushSplitData(w, payload), 350);
    setTimeout(() => pushSplitData(w, payload), 900);

    /* 复查：确保真的看得见、在最前面 */
    setTimeout(() => {
      try {
        if (!w || w.isDestroyed()) return;
        if (!w.isVisible()) showOnce('复查-未显示');
        if (!w.isFocused()) {
          splitDbg('复查：未获得焦点，短暂置顶');
          w.setAlwaysOnTop(true, 'floating');
          w.show(); w.focus(); w.moveTop();
          setTimeout(() => { try { if (w && !w.isDestroyed()) w.setAlwaysOnTop(false); } catch (e) { } }, 2500);
        }
      } catch (e) { splitDbg('复查失败: ' + ((e && e.message) || e)); }
    }, 900);
  });
}
ipcMain.handle('split-draw', (_e, payload) => openSplitDrawWindow(payload));
ipcMain.on('splitbox-submit', (_e, data) => {
  const r = splitResolve; splitResolve = null;
  if (splitWin && !splitWin.isDestroyed()) splitWin.close();
  if (r) r(data || null);
});
ipcMain.on('splitbox-cancel', () => {
  const r = splitResolve; splitResolve = null;
  if (splitWin && !splitWin.isDestroyed()) splitWin.close();
  if (r) r(null);
});

/* ── v1.6.8：参考图添加——弹系统选图框，读多个图片文件转 base64 回给浮窗 ── */
ipcMain.handle('pick-ref-files', async () => {
  try {
    const r = await dialog.showOpenDialog({
      title: '选择参考图（可多选，最多 5 张）',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }]
    });
    if (r.canceled || !r.filePaths || !r.filePaths.length) return { ok: false, canceled: true };
    const files = r.filePaths.slice(0, 5).map(fp => {
      const buf = fs.readFileSync(fp);
      const ext = path.extname(fp).toLowerCase().replace('.', '') || 'png';
      const mime = (ext === 'jpg' || ext === 'jpeg') ? 'jpeg' : (ext === 'webp' ? 'webp' : ext === 'gif' ? 'gif' : ext === 'bmp' ? 'bmp' : 'png');
      return { name: path.basename(fp), dataUrl: 'data:image/' + mime + ';base64,' + buf.toString('base64') };
    });
    return { ok: true, files };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});

/* ── v1.6.8：参考图添加——读取拖入的文件路径转 base64（本地拖入）── */
ipcMain.handle('read-ref-files', async (_e, paths) => {
  try {
    const list = (Array.isArray(paths) ? paths : []).slice(0, 5);
    const files = [];
    for (const fp of list) {
      try {
        const buf = fs.readFileSync(fp);
        const ext = path.extname(fp).toLowerCase().replace('.', '') || 'png';
        const mime = (ext === 'jpg' || ext === 'jpeg') ? 'jpeg' : (ext === 'webp' ? 'webp' : ext === 'gif' ? 'gif' : ext === 'bmp' ? 'bmp' : 'png');
        files.push({ name: path.basename(fp), dataUrl: 'data:image/' + mime + ';base64,' + buf.toString('base64') });
      } catch (e) { /* 跳过读不了的文件 */ }
    }
    return { ok: true, files };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});

/* v1.7.2：Electron 45 移除了 File.path —— 拖入的文件在渲染层用 webUtils.getPathForFile 取真实路径。
   渲染层把 DataTransfer.files（结构化克隆后只剩 File 对象）传进来，这里逐个还原路径再读盘。 */
ipcMain.handle('read-ref-dropped', async (_e, filesInfo) => {
  try {
    const list = (Array.isArray(filesInfo) ? filesInfo : []).slice(0, 5);
    const files = [];
    for (const info of list) {
      try {
        const fp = (info && info.path) || '';
        if (!fp || !fs.existsSync(fp)) continue;
        const buf = fs.readFileSync(fp);
        const ext = path.extname(fp).toLowerCase().replace('.', '') || 'png';
        const mime = (ext === 'jpg' || ext === 'jpeg') ? 'jpeg' : (ext === 'webp' ? 'webp' : ext === 'gif' ? 'gif' : ext === 'bmp' ? 'bmp' : 'png');
        files.push({ name: (info && info.name) || path.basename(fp), dataUrl: 'data:image/' + mime + ';base64,' + buf.toString('base64') });
      } catch (e) { /* 跳过读不了的文件 */ }
    }
    return { ok: true, files };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});

/* v1.7.2：下载网页图片 URL 转 dataUrl —— 支持从浏览器/网页直接拖图进来做参考图。 */
function fetchImageAsDataUrl(url) {
  return new Promise((resolve, reject) => {
    try {
      const u = new URL(url);
      const lib = (u.protocol === 'https:') ? https : http;
      const req = lib.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 SHUAIHU/1.7', 'Accept': 'image/*' } }, (res) => {
        /* 跟随重定向 */
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          fetchImageAsDataUrl(res.headers.location).then(resolve).catch(reject);
          return;
        }
        if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
        const ct = String(res.headers['content-type'] || '').toLowerCase();
        if (!ct.startsWith('image/')) { res.resume(); return reject(new Error('不是图片：' + ct)); }
        const chunks = []; res.on('data', c => chunks.push(c));
        res.on('end', () => resolve({ mime: ct.split(';')[0], b64: Buffer.concat(chunks).toString('base64') }));
      });
      req.setTimeout(15000, () => { req.destroy(new Error('下载超时')); });
      req.on('error', reject);
    } catch (e) { reject(e); }
  });
}
ipcMain.handle('fetch-image-url', async (_e, url) => {
  try {
    const u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) return { ok: false, error: '只支持 http/https 图片地址' };
    const r = await fetchImageAsDataUrl(u);
    const mime = /^data:image\//i.test(r.mime) ? r.mime : ('data:' + r.mime);
    return { ok: true, dataUrl: mime + ';base64,' + r.b64 };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
/* v1.8.61：词库双向同步
   连接建立：文件有词 → adoptLibraryFile 推给插件覆盖 localStorage；
             文件为空 → getLibrary 取插件当前词库，首次落盘迁移。 */
async function syncPromptLibraryOnConnect() {
  const src = loadLibSource();
  const parsed = readLibFile();
  const fileItems = parsed ? parsed.items : [];
  if (fileItems.length && src) {
    /* v1.8.82：用户换过词库文件 → 启动时按文件整体替换，不把旧词混回来 */
    try {
      const r = await psRequest('replaceLibrary', { items: fileItems, categories: parsed.categories }, 8000);
      if (r && r.ok) {
        console.log('[Panel] 已按当前词库文件替换 ' + r.count + ' 条（' + path.basename(src.path) + '）');
        if (Array.isArray(r.items) && r.items.length) writePromptLibFile(r.items, r.categories);
      }
    } catch (e) { console.log('[Panel] 词库替换失败: ' + ((e && e.message) || e)); }
  } else if (fileItems.length) {
    try {
      const r = await psRequest('adoptLibraryFile', { items: fileItems, categories: parsed.categories }, 8000);
      if (r && r.applied) {
        console.log('[Panel] 词库已从工作台文件合并恢复 ' + r.count + ' 条');
        /* v1.8.61：合并后把插件侧新增的词回写文件，保证文件始终是完整真相源 */
        if (Array.isArray(r.items) && r.items.length) writePromptLibFile(r.items, Array.isArray(r.categories) ? r.categories : parsed.categories);
      }
    } catch (e) { console.log('[Panel] 词库恢复失败: ' + ((e && e.message) || e)); }
  } else {
    try {
      const r = await psRequest('getLibrary', {}, 8000);
      const items = (r && Array.isArray(r.items)) ? r.items : [];
      if (items.length) { writePromptLibFile(items); console.log('[Panel] 词库首次迁移落盘 ' + items.length + ' 条'); }
    } catch (e) { console.log('[Panel] 词库首次迁移失败: ' + ((e && e.message) || e)); }
  }
}

function psRequest(action, params, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (!psClient || psClient.readyState !== 1) return reject(new Error('PS 插件未连接'));
    const id = 'r' + (++seq) + '_' + Date.now();
    /* v1.8.31：批量发送要连续置入多张并打组，20s 不够 → 按 action 放宽 */
    const wait = Number(timeoutMs) > 0 ? Number(timeoutMs) : 20000;
    const timer = setTimeout(() => { psPending.delete(id); reject(new Error('插件没有响应（超时）')); }, wait);
    psPending.set(id, { resolve, reject, timer });
    try {
      psClient.send(JSON.stringify({ id, type: 'request', action, params }));
    } catch (e) {
      psPending.delete(id); clearTimeout(timer);
      reject(new Error(String(e && e.message || e)));
    }
  });
}

/* ── 窗口 → 主进程：窗口控制（拖动/关闭/置顶） ── */
ipcMain.on('win', (_e, cmd) => {
  if (!win) return;
  if (cmd === 'close') { quitFloat(); }
  else if (cmd === 'minimize') win.minimize();
  else if (cmd === 'toggle-top') {
    const on = win.isAlwaysOnTop();
    win.setAlwaysOnTop(!on, 'floating');
    if (win.webContents) win.webContents.send('win-top', !on);
  } else if (cmd === 'drag') {
    /* 拖动窗口：渲染层用 -webkit-app-region: drag，这里只做备用 */
  }
});

/* ── v0.1.0 登录闸门（桌面浮窗 / 网页版）：会话在本地后端 8177 /v1/account/*（config/account.json）。
   启动时先查后端账号状态：未登录 / 被顶下线 → 只显示登录窗 gate.html（盖住并且不显示浮窗），
   登录成功 → 关登录窗、显示浮窗；运行中被顶下线 / 退出登录 → 隐藏业务窗口、重新弹登录窗。── */
let gateWin = null;
let accountLogged = false;
let accountLastState = null;
let accountGateTimer = null;
let accountGateBusy = false;
const ACCOUNT_BACKEND = 'http://127.0.0.1:8177/v1';
function accountHttpJson(method, pathname, body, timeoutMs) {
  return new Promise(resolve => {
    try {
      const payload = (body === undefined || body === null) ? null : Buffer.from(JSON.stringify(body), 'utf8');
      const opt = { method: method || 'GET', timeout: timeoutMs || 6000, headers: {} };
      if (payload) { opt.headers['Content-Type'] = 'application/json'; opt.headers['Content-Length'] = payload.length; }
      const req = http.request(ACCOUNT_BACKEND + pathname, opt, res => {
        let s = ''; res.setEncoding('utf8');
        res.on('data', d => { if (s.length < 2e6) s += d; });
        res.on('end', () => { let data = null; try { data = JSON.parse(s); } catch (e) { } resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, data: data }); });
      });
      req.on('timeout', () => { try { req.destroy(); } catch (e) { } resolve({ status: 0, ok: false, data: null, error: 'timeout' }); });
      req.on('error', e => resolve({ status: 0, ok: false, data: null, error: String((e && e.message) || e) }));
      if (payload) req.write(payload);
      req.end();
    } catch (e) { resolve({ status: 0, ok: false, data: null, error: String((e && e.message) || e) }); }
  });
}
ipcMain.handle('account-api', async (_e, req) => {
  try {
    const p = String((req && req.path) || '');
    if (!/^\/account\/(state|info|login|register|logout|heartbeat|server|redeem)$/.test(p)) return { ok: false, error: '不支持的账号接口' };
    const isGet = (req && req.method) ? String(req.method).toUpperCase() === 'GET' : (p === '/account/state' || p === '/account/info');
    const r = await accountHttpJson(isGet ? 'GET' : 'POST', p, isGet ? undefined : ((req && req.body) || {}), (p === '/account/login' || p === '/account/register') ? 20000 : 8000);
    if (r && r.data) return r.data;
    if (p === '/account/state' || p === '/account/info') { const snap = readLocalAccountSnapshot(); if (snap) return { ok: true, state: snap, snapshot: true }; }
    return { ok: false, error: '连不上本地工作台后端（' + ((r && r.error) || '未启动') + '）' };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
ipcMain.on('gate-win', (_e, cmd) => {
  try {
    if (cmd === 'min') { if (gateWin && !gateWin.isDestroyed()) gateWin.minimize(); }
    else if (cmd === 'close') { quitFloat(); }
  } catch (e) { }
});
/* 启动器/后端没在运行时：直接读后端上次写下的本机登录快照 config/account-state.json（已登录就不弹登录窗） */
function readLocalAccountSnapshot() {
  try {
    const fp = path.join(__dirname, '..', 'config', 'account-state.json');
    const j = JSON.parse(fs.readFileSync(fp, 'utf8'));
    const st = (j && j.state) ? j.state : j;
    return (st && typeof st === 'object') ? st : null;
  } catch (e) { return null; }
}
function showGateWindow() {
  try {
    if (gateWin && !gateWin.isDestroyed()) {
      if (!gateWin.isVisible()) gateWin.show();
      try { gateWin.moveTop(); } catch (e) { }
      return gateWin;
    }
    const area = screen.getPrimaryDisplay().workArea;
    const gw = Math.min(1000, Math.max(900, area.width - 40));
    const gh = Math.min(664, Math.max(620, area.height - 40));
    gateWin = new BrowserWindow({
      width: gw, height: gh, minWidth: 900, minHeight: 600, frame: false, backgroundColor: '#0b0b0d', resizable: true, maximizable: false, fullscreenable: false, show: false, alwaysOnTop: false, title: '帅虎AIGC · 登录',
      webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
    });
    gateWin.loadFile(path.join(__dirname, 'gate.html'));
    gateWin.once('ready-to-show', () => { try { gateWin.show(); gateWin.focus(); } catch (e) { } });
    gateWin.on('closed', () => { gateWin = null; });
    return gateWin;
  } catch (e) { console.log('[Gate] 打开登录窗失败: ' + ((e && e.message) || e)); return null; }
}
function enterGateMode() {
  accountLogged = false;
  /* 隐藏所有业务窗口（浮窗 / 设置 / 选区条 / 小工具窗…），只留登录窗；未登录进不了网页版界面 */
  try { for (const w of BrowserWindow.getAllWindows()) { if (w && !w.isDestroyed() && w !== gateWin) { try { w.hide(); } catch (e) { } } } } catch (e) { }
  showGateWindow();
}
function leaveGateMode() {
  accountLogged = true;
  /* 2026-12-28：启动器/后端后启动、登录闸门解除时重播连接态，界面立即自愈 */
  setTimeout(() => { try { replayPsConnTo(win); } catch (e) { } }, 300);
  try { if (gateWin && !gateWin.isDestroyed()) gateWin.close(); } catch (e) { }
  gateWin = null;
  try { if (!win || win.isDestroyed()) createWindow(); } catch (e) { }
  try {
    if (win && !win.isDestroyed() && floatVisible && (psConnected || psProcessRunning())) {
      win.setAlwaysOnTop(true, 'screen-saver');
      if (NO_FOCUS) { win.showInactive(); win.moveTop(); } else { win.show(); win.focus(); win.moveTop(); }
    }
  } catch (e) { }
}
async function tickAccountGate() {
  if (accountGateBusy) return;
  accountGateBusy = true;
  try {
    const r = await accountHttpJson('GET', '/account/state', undefined, 2500);
    let st = (r && r.data && r.data.state) || null;
    if (!st) { const snap = readLocalAccountSnapshot(); if (snap) st = Object.assign({}, snap, { snapshot: true }); }
    if (st) accountLastState = st;
    const blocked = !st || !st.logged || !!st.kicked;
    /* 2026-12-28 光标修复：后端状态瞬时抖动时别在打字中途把浮窗藏掉/弹登录窗；
       打字保护期内最多延后 3 个周期（约 5 秒），真被踢下线仍会进登录门。 */
    if (blocked && __shTypingHold() && (global.__gateDefer || 0) < 3) { global.__gateDefer = (global.__gateDefer || 0) + 1; return; }
    if (!blocked) global.__gateDefer = 0;
    if (blocked) {
      if (accountLogged || !gateWin || gateWin.isDestroyed() || !gateWin.isVisible()) enterGateMode();
      try { if (gateWin && !gateWin.isDestroyed()) gateWin.webContents.send('gate-state', st || { logged: false, status: 'none', kicked: false, mid: (accountLastState && accountLastState.mid) || '' }); } catch (e) { }
      try { if (win && !win.isDestroyed() && win.isVisible()) win.hide(); } catch (e) { }
    } else if (!accountLogged) {
      leaveGateMode();
    }
  } catch (e) { } finally { accountGateBusy = false; }
}
function startAccountGate() {
  if (accountGateTimer) clearInterval(accountGateTimer);
  accountLogged = false;
  tickAccountGate();
  accountGateTimer = setInterval(() => { try { tickAccountGate(); } catch (e) { } }, 1800);
}

/* ── v0.1.0：豆包账号独立窗口（仿羽境：豆包扫码登录/账号池用专用窗口，不在浮窗里叠弹层 —— 浮窗拖拽/常显模式下内嵌弹层原生点击容易被吞） ── */
let doubaoLoginWin = null;
function createDoubaoLoginWindow() {
  try {
    if (doubaoLoginWin && !doubaoLoginWin.isDestroyed()) {
      try { doubaoLoginWin.show(); doubaoLoginWin.focus(); doubaoLoginWin.moveTop(); } catch (e) { }
      return doubaoLoginWin;
    }
    doubaoLoginWin = new BrowserWindow({
      width: 446, height: 760, minWidth: 420, minHeight: 640, frame: false, backgroundColor: '#0a0f17', resizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true, title: '豆包账号',
      webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false }
    });
    doubaoLoginWin.setAlwaysOnTop(true, 'floating');
    doubaoLoginWin.loadFile(path.join(__dirname, 'doubao_login.html'));
    doubaoLoginWin.once('ready-to-show', () => { try { doubaoLoginWin.show(); doubaoLoginWin.focus(); } catch (e) { } });
    doubaoLoginWin.on('closed', () => { doubaoLoginWin = null; });
    return doubaoLoginWin;
  } catch (e) { console.log('[DoubaoLogin] 打开窗口失败: ' + ((e && e.message) || e)); return null; }
}
ipcMain.on('open-doubao-login-window', () => { try { createDoubaoLoginWindow(); } catch (e) { } });
/* v0.1.0：豆包账号窗口里的「打开 Chrome 官网 / 安装教程」按钮 —— 用系统默认浏览器打开官方下载页 */
ipcMain.handle('doubao-open-external', async (_e, url) => {
  try {
    const u = String(url || '');
    const _okChrome = /^https:\/\/(www\.)?google\.com\/chrome\//i.test(u);
    const _okAlt = /^https:\/\/(pan\.baidu\.com\/s\/16xiapSr-hh5SbqMO1CCokQ|pan\.quark\.cn\/s\/308549cdaf01|pan\.20082020\.xyz\/s\/JBCG\/SHHU)(\?|$)/i.test(u);
    if (!_okChrome && !_okAlt) return { ok: false, error: '只允许打开 Chrome 下载链接' };
    const err = await shell.openExternal(u);
    return { ok: !err, error: err || '' };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
ipcMain.on('doubao-login-win', (_e, cmd) => {
  try {
    if (!doubaoLoginWin || doubaoLoginWin.isDestroyed()) return;
    if (cmd === 'close') doubaoLoginWin.close();
    else if (cmd === 'min') doubaoLoginWin.minimize();
  } catch (e) { }
});

/* v0.1.0：Mac 上浮窗退出（PS 退出自动退出 / 右键 Dock 退出）时，顺带停掉 nohup 起的后端和豆包后台 Chrome，不再需要单独的「停止」app */
app.on('before-quit', () => {
  try {
    if (process.platform !== 'darwin') return;
    try {
      const pf = path.join(__dirname, '..', 'logs', 'mac-backend.pid');
      if (fs.existsSync(pf)) { const pid = Number(String(fs.readFileSync(pf, 'utf8')).trim()); if (pid > 0) { try { process.kill(pid, 'SIGTERM'); } catch (e0) { } } }
    } catch (e1) { }
    const cp = require('child_process');
    try { cp.execFileSync('pkill', ['-f', 'doubao-agent/chrome-profile'], { timeout: 2000 }); } catch (e2) { }
    try { cp.execFileSync('pkill', ['-f', 'backend/src/server.js'], { timeout: 2000 }); } catch (e3) { }
  } catch (e) { }
});

app.whenReady().then(() => {
  /* v0.1.0 卡死修复：锁屏解锁 / 休眠恢复后强制重绘所有浮窗（透明无框窗在软件渲染下最容易停在旧帧） */
  try {
    const wake = (why) => { try { console.log('[Watchdog] 系统唤醒(' + why + ') → 重绘浮窗'); } catch (e0) { } try { __shNudge(win); __shNudge(barWin); __shNudge(galleryWin); } catch (e1) { } setTimeout(() => { try { __shNudge(win); __shNudge(barWin); } catch (e2) { } }, 1200); };
    powerMonitor.on('resume', () => wake('resume'));
    powerMonitor.on('unlock-screen', () => wake('unlock'));
    try { powerMonitor.on('user-did-become-active', () => wake('active')); } catch (e3) { }
  } catch (e) { }
  /* v0.1.0：一启动就建好菜单栏(托盘)图标，不再等 PS 插件连上才出现 */
  try { createTray(); } catch (e) { }
  /* v1.8.56：不要 Electron 默认菜单——Ctrl+-/=、Ctrl+R 这些快捷键都挂在它上面 */
  try { Menu.setApplicationMenu(null); } catch (e) { }
  createWindow();
  startWsServer();   /* v0.1.0：托盘与浮窗都等 PS 插件连上后再出现（createTray 在 WS connection 里） */
  /* v0.1.0：登录闸门 —— 启动先查本地后端账号状态：未登录 / 被顶下线只显示登录窗，进不了浮窗（网页版） */
  try { startAccountGate(); } catch (e) { console.log('[Gate] 启动失败: ' + ((e && e.message) || e)); }
  /* v1.8.30：接上 ComfyUI 引擎日志（放最后，别拖慢窗口出现） */
  setTimeout(() => { try { startEngineTail(); } catch (e) { console.log('[Panel] 引擎日志未接入: ' + ((e && e.message) || e)); } }, 900);
  /* v1.9.98：工作台启动时按设置显示/不启动选区浮条 */
  setTimeout(() => { try { if (barEnabled && psConnected) { barSuppressed = false; showSelectionBar(); } } catch (e) { } }, 1200);
  /* v1.8.83：接上 ComfyUI 实时进度（浮窗血条） */
  setTimeout(() => { try { startComfyProgress(); } catch (e) { console.log('[Panel] 进度通道未接入: ' + ((e && e.message) || e)); } }, 1500);
  /* v1.9.4：后端自愈——启动时查一次，之后每 30 秒查一次；8177 没在监听就自动拉起。 */
  setTimeout(() => { try { adoptOwnedBackend(); ensureBackend('启动'); } catch (e) { } }, 2500);
  setInterval(() => { try { ensureBackend('巡检'); } catch (e) { } }, 30000);
  /* v0.1.0：PS 退出兜底巡检（Mac/Windows 通用）——不依赖插件 socket 是否断开（PS 强退时 UXP socket 可能是僵尸连接、
     psConnected 仍为 true），每 2 秒看一次 Photoshop 进程，连续 2 次没有就退出浮窗（退出钩子会停后端和豆包 Chrome） */
  global.__psMissCount = 0;
  global.__psEverRunning = false;
  setInterval(() => {
    try {
      if (app.isQuitting) return;
      if (psProcessRunning()) { global.__psMissCount = 0; global.__psEverRunning = true; return; }
      /* v0.1.0：本次启动以来从没见过 Photoshop 进程（用户单独点了「帅虎AIGC启动.app」还没开 PS）→ 不退出，浮窗留着；
         只有「PS 本来开着、后来退出了」才跟随退出。 */
      if (!global.__psEverRunning) return;
      global.__psMissCount = (global.__psMissCount || 0) + 1;
      if (global.__psMissCount >= 2) {
        console.log('[Panel] 巡检发现 Photoshop 已退出，浮窗跟随退出');
        quitFloat();
      }
    } catch (e) { }
  }, 2000);
  app.on('activate', () => { if ((!win || win.isDestroyed()) && !app.isQuitting) { createWindow(); if (accountLogged) { win.show(); win.focus(); } else { enterGateMode(); } } });
});
/* v1.5.9：托盘常驻——窗口全关不退出，除非用户从托盘菜单明确退出 */
app.on('window-all-closed', () => { if (app.isQuitting) quitFloat(); });

/* ── v1.8.84：ComfyUI 实时进度（血条 + 节点明细 + 实时预览）──────────────
   上一版血条一直停在「排队」有两个原因，两个都修了：
   1) ComfyUI 把 executing / executed / progress / progress_state 全部按 sid 定向推送
      （send_sync(event, data, server.client_id)），只有提交任务的那个 client_id 收得到。
      后端提交 /prompt 时固定用 client_id = 'shuaihu-workbench'，浮窗却用
      'shuaihu-panel-<pid>' 连上去 → 只能收到广播的 status，血条永远空转。
      现在浮窗用同一个 client_id 连接。
   2) 新版 ComfyUI 还会推 progress_state（每个节点的 value/max/state），
      旧 progress 事件仍在，两个都接；executed / execution_cached 用来算
      「已完成节点 / 总节点」，于是没有步数的阶段也能给出百分比。 */
const { WebSocket: WsClient } = require('ws');

/* 必须与 backend/src/engines/comfyProjectHost.js 提交 /prompt 时的 client_id 一致 */
const COMFY_CLIENT_ID = 'shuaihu-workbench';

let comfyWs = null;
let comfyBase = '';
let comfyBaseAt = 0;
let comfyRetryAt = 0;
let comfyNodeMap = new Map();     /* 节点 id → 标题 */
let comfyOrder = [];              /* 出现过的节点 id，按执行顺序 */
let comfyNodeState = new Map();   /* 节点 id → pending | running | finished | cached | error */
let comfyPreviewAt = 0;
let comfyState = {
  on: false, promptId: '', node: '', nodeTitle: '',
  value: 0, max: 0, pct: 0, overallPct: 0,
  queue: 0, total: 0, done: 0, nodes: [],
  startedAt: 0, at: 0, error: ''
};

function httpGetJson(url, timeoutMs) {
  return new Promise(resolve => {
    try {
      const req = http.get(url, { timeout: timeoutMs || 2500 }, res => {
        let s = '';
        res.setEncoding('utf8');
        res.on('data', d => { if (s.length < 4e6) s += d; });
        res.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { resolve(null); } });
      });
      req.on('timeout', () => { try { req.destroy(); } catch (e) { } resolve(null); });
      req.on('error', () => resolve(null));
    } catch (e) { resolve(null); }
  });
}

/* v1.9.5：两条约束，都是 16:12 那次「启动器打不开」换来的——
   ① 工作台启动器（SHUAIHU工作台.exe）启动前会检查端口，8177 被占就直接报
      「可能已有一个工作台在运行，或端口被占用」并退出，连 ComfyUI 引擎也不会启动。
      所以只有在引擎（8191/8188）已经起来的情况下，浮窗才代为拉起后端——
      引擎没起说明启动器根本没运行，这时该由用户去打开启动器，而不是浮窗抢端口。
   ② 浮窗自己拉起的后端归浮窗所有：浮窗退出时一并结束，不留占用端口的残留进程。 */
let backendStarting = false;
let backendSpawnAt = 0;
let backendFails = 0;
let backendChild = null;          /* 本次浮窗拉起（或认领）的后端进程 */
let backendOwnerPid = 0;
let backendNoEngineLogged = false;
const BACKEND_OWNER_FILE = path.join(__dirname, '_backend_owner.json');
async function engineUp() {
  for (const port of [8191, 8188]) {
    const st = await httpGetJson('http://127.0.0.1:' + port + '/system_stats', 1500);
    if (st) return true;
  }
  return false;
}
async function ensureBackend(reason) {
  if (backendStarting) return;
  const h = await httpGetJson('http://127.0.0.1:8177/v1/health', 2500);
  if (h && h.ok) { backendFails = 0; backendNoEngineLogged = false; return; }
  /* 引擎没起 → 启动器没在运行，不抢端口（见上方约束 ①） */
  if (process.platform !== 'darwin' && !(await engineUp())) {
    if (!backendNoEngineLogged) { libDbg('后端自愈：后端与引擎都不在，等待用户打开工作台启动器（不代为拉起）'); backendNoEngineLogged = true; }
    return;
  }
  backendNoEngineLogged = false;
  /* 刚拉起不到 20 秒：可能还在启动，先不重复拉 */
  if (backendSpawnAt && Date.now() - backendSpawnAt < 20000) return;
  /* 上一次拉起后仍然不在 → 记一次失败，按退避等待 */
  if (backendSpawnAt) backendFails = Math.min(backendFails + 1, 6);
  if (backendFails > 0) {
    const waitMs = Math.min(600000, 30000 * Math.pow(2, backendFails - 1));
    if (Date.now() - backendSpawnAt < waitMs) return;
  }
  spawnBackend(reason);
}
function spawnBackend(reason) {
  /* v0.1.0：macOS 用 runtime/node-darwin-<arch>/node（Apple 芯片 arm64 / Intel x64 各自一份），Windows 仍用 node.exe */
  let node;
  if (process.platform === 'darwin') {
    node = path.join(WORKBENCH_DIR, 'runtime', 'node-darwin-' + process.arch, 'node');
    if (!fs.existsSync(node)) node = path.join(WORKBENCH_DIR, 'runtime', 'node', 'node');
  } else node = path.join(WORKBENCH_DIR, 'runtime', 'node', 'node.exe');
  const entry = path.join(WORKBENCH_DIR, 'backend', 'src', 'server.js');
  if (!fs.existsSync(node) || !fs.existsSync(entry)) {
    libDbg('后端自愈：找不到 ' + (fs.existsSync(node) ? entry : node));
    backendSpawnAt = Date.now();
    return;
  }
  backendStarting = true;
  backendSpawnAt = Date.now();
  try {
    const out = fs.openSync(path.join(__dirname, '_backend_out.log'), 'a');
    const child = spawn(node, [entry], {
      cwd: WORKBENCH_DIR, detached: true, windowsHide: true, stdio: ['ignore', out, out]
    });
    child.unref();
    backendChild = child;
    backendOwnerPid = child.pid || 0;
    try { fs.writeFileSync(BACKEND_OWNER_FILE, JSON.stringify({ pid: backendOwnerPid })); } catch (e) { }
    libDbg('后端自愈：已拉起 pid=' + child.pid + ' 原因=' + reason);
  } catch (e) {
    libDbg('后端自愈：拉起失败 ' + ((e && e.message) || e));
  }
  setTimeout(() => { backendStarting = false; }, 3000);
}
/* 上次浮窗异常退出时可能留下自己拉起的后端：启动时认领（端口上的进程号与记录一致才算），
   这样本次退出时能一并结束，不会变成无人管理的残留进程。 */
function adoptOwnedBackend() {
  try {
    const rec = JSON.parse(fs.readFileSync(BACKEND_OWNER_FILE, 'utf8'));
    const pid = Number(rec && rec.pid);
    if (pid > 0 && findBackendPid() === pid) {
      backendOwnerPid = pid;
      libDbg('后端自愈：认领上次浮窗拉起的后端 pid=' + pid);
    }
  } catch (e) { }
}
function releaseOwnedBackend() {
  const pid = (backendChild && !backendChild.killed) ? backendChild.pid : backendOwnerPid;
  try { fs.unlinkSync(BACKEND_OWNER_FILE); } catch (e) { }
  if (!pid) return;
  try {
    if (backendChild && !backendChild.killed) backendChild.kill();
    else process.kill(pid);
    libDbg('后端自愈：浮窗退出，已结束后端 pid=' + pid);
  } catch (e) { libDbg('后端自愈：结束后端 pid=' + pid + ' 失败 ' + ((e && e.message) || e)); }
  backendChild = null; backendOwnerPid = 0;
}
app.on('before-quit', () => { try { releaseOwnedBackend(); } catch (e) { } });

/* 优先用后端 /v1/health 里报的 projectComfy 地址；后端没起就探常见端口 */
async function resolveComfyBase() {
  if (comfyBase && Date.now() - comfyBaseAt < 120000) return comfyBase;
  const h = await httpGetJson('http://127.0.0.1:8177/v1/health', 2500);
  let url = (h && h.projectComfy && h.projectComfy.available) ? String(h.projectComfy.url || '') : '';
  if (!url) {
    for (const port of [8191, 8188]) {
      const st = await httpGetJson('http://127.0.0.1:' + port + '/system_stats', 1500);
      if (st) { url = 'http://127.0.0.1:' + port; break; }
    }
  }
  if (url) { comfyBase = url.replace(/\/+$/, ''); comfyBaseAt = Date.now(); }
  return comfyBase;
}

function broadcastComfyProgress() {
  comfyState.at = Date.now();
  let payload;
  try { payload = JSON.parse(JSON.stringify(comfyState)); } catch (e) { payload = Object.assign({}, comfyState); }
  for (const w of [win, galleryWin]) {
    if (!w || w.isDestroyed()) continue;
    try { w.webContents.send('comfy-progress', payload); } catch (e) { }
  }
}

function broadcastComfyPreview(url) {
  for (const w of [win, galleryWin]) {
    if (!w || w.isDestroyed()) continue;
    try { w.webContents.send('comfy-preview', { url }); } catch (e) { }
  }
}

function comfyTitleOf(id) {
  return comfyNodeMap.get(String(id)) || ('节点 ' + id);
}

function markComfyNode(id, state) {
  const k = String(id);
  if (comfyOrder.indexOf(k) < 0) comfyOrder.push(k);
  comfyNodeState.set(k, state);
}

function recountComfy() {
  let done = 0;
  for (const s of comfyNodeState.values()) if (s === 'finished' || s === 'cached') done++;
  comfyState.done = done;
  comfyState.total = Math.max(comfyNodeMap.size, comfyOrder.length);
  comfyState.overallPct = comfyState.total > 0
    ? Math.max(0, Math.min(100, Math.round(done / comfyState.total * 100)))
    : 0;
  comfyState.nodes = comfyOrder.slice(-80).map(id => ({
    id, title: comfyTitleOf(id), state: comfyNodeState.get(id) || 'pending'
  }));
}

/* 节点 id → 节点标题：跑图开始时读一次 /queue，之后就能显示「在跑哪个节点」 */
async function loadComfyNodeMap(promptId) {
  const base = await resolveComfyBase();
  if (!base) return;
  const q = await httpGetJson(base + '/queue', 2500);
  const map = new Map();
  /* v1.9.3：ComfyUI 0.45 的 /queue 返回 queue_running / queue_pending，
     旧版只读 running / pending（老字段），拿不到任何节点 → 进度条永远显示「节点 N」。 */
  const lists = [].concat((q && q.queue_running) || [], (q && q.queue_pending) || [],
                          (q && q.running) || [], (q && q.pending) || []);
  for (const it of lists) {
    const pid = it && it[1];
    const prompt = it && it[2];
    if (!prompt) continue;
    if (promptId && pid && pid !== promptId) continue;
    for (const id of Object.keys(prompt)) {
      const n = prompt[id];
      if (!n) continue;
      map.set(String(id), String((n._meta && n._meta.title) || n.class_type || ''));
    }
  }
  if (map.size) { comfyNodeMap = map; recountComfy(); broadcastComfyProgress(); }
}

function resetComfyRun(promptId) {
  comfyOrder = [];
  comfyNodeState = new Map();
  comfyState = {
    on: true, promptId: String(promptId || ''), node: '', nodeTitle: '',
    value: 0, max: 0, pct: 0, overallPct: 0,
    queue: comfyState.queue, total: comfyNodeMap.size, done: 0, nodes: [],
    startedAt: Date.now(), at: Date.now(), error: ''
  };
  broadcastComfyPreview('');
}

function finishComfyRun(errorText) {
  comfyState.on = false;
  comfyState.node = '';
  comfyState.nodeTitle = '';
  comfyState.value = 0;
  comfyState.max = 0;
  comfyState.pct = 0;
  comfyState.error = String(errorText || '');
  broadcastComfyProgress();
}

function onComfyText(raw) {
  let msg;
  try { msg = JSON.parse(String(raw)); } catch (e) { return; }
  const t = msg && msg.type;
  const d = (msg && msg.data) || {};

  if (t === 'status') {
    const q = d.status && d.status.exec_info ? (Number(d.status.exec_info.queue_remaining) || 0) : 0;
    comfyState.queue = q;
    if (!q && comfyState.on) finishComfyRun('');
    else broadcastComfyProgress();
  } else if (t === 'execution_start') {
    resetComfyRun(d.prompt_id);
    loadComfyNodeMap(d.prompt_id).catch(() => { });
  } else if (t === 'executing') {
    if (d.node === null || d.node === undefined) {
      /* 整张图跑完 */
      comfyState.on = false; comfyState.node = ''; comfyState.nodeTitle = '';
      broadcastComfyProgress();
    } else {
      const id = String(d.node);
      /* 上一个节点没收到 executed 也要收尾，否则总进度会少算 */
      for (const [k, s] of comfyNodeState.entries()) if (s === 'running' && k !== id) comfyNodeState.set(k, 'finished');
      markComfyNode(id, 'running');
      comfyState.on = true;
      comfyState.node = id;
      comfyState.nodeTitle = comfyTitleOf(id);
      comfyState.value = 0; comfyState.max = 0; comfyState.pct = 0;
      if (!comfyNodeMap.size) loadComfyNodeMap(d.prompt_id).catch(() => { });
      recountComfy();
      broadcastComfyProgress();
    }
  } else if (t === 'executed') {
    if (d.node !== null && d.node !== undefined) markComfyNode(String(d.node), 'finished');
    recountComfy();
    broadcastComfyProgress();
  } else if (t === 'execution_cached') {
    for (const id of (d.nodes || [])) markComfyNode(String(id), 'cached');
    recountComfy();
    broadcastComfyProgress();
  } else if (t === 'progress') {
    /* 旧事件：当前节点的第几步 / 共几步 */
    const max = Number(d.max) || 0;
    const val = Number(d.value) || 0;
    comfyState.on = true;
    if (d.node) {
      const id = String(d.node);
      if (comfyNodeState.get(id) !== 'running') markComfyNode(id, 'running');
      comfyState.node = id;
      comfyState.nodeTitle = comfyTitleOf(id);
    }
    comfyState.value = val; comfyState.max = max;
    comfyState.pct = max > 0 ? Math.max(0, Math.min(100, Math.round(val / max * 100))) : 0;
    recountComfy();
    broadcastComfyProgress();
  } else if (t === 'progress_state') {
    /* 新事件：一次性给出所有「非 pending」节点的 value/max/state */
    const nodes = d.nodes || {};
    let runId = '', runVal = 0, runMax = 0;
    for (const key of Object.keys(nodes)) {
      const n = nodes[key] || {};
      const id = String(n.node_id || key);
      const st = String(n.state || '');
      const cur = comfyNodeState.get(id);
      if (st === 'running') {
        markComfyNode(id, 'running');
        if (!runId) { runId = id; runVal = Number(n.value) || 0; runMax = Number(n.max) || 0; }
      } else if (st === 'finished') {
        markComfyNode(id, 'finished');
      } else if (!cur) {
        markComfyNode(id, 'pending');
      }
    }
    comfyState.on = true;
    if (runId) {
      comfyState.node = runId;
      comfyState.nodeTitle = comfyTitleOf(runId);
      comfyState.value = runVal; comfyState.max = runMax;
      comfyState.pct = runMax > 0 ? Math.max(0, Math.min(100, Math.round(runVal / runMax * 100))) : 0;
    }
    recountComfy();
    broadcastComfyProgress();
  } else if (t === 'execution_error') {
    const id = d.node_id || d.node;
    if (id !== null && id !== undefined) markComfyNode(String(id), 'error');
    recountComfy();
    finishComfyRun(d.exception_message || '执行出错');
  } else if (t === 'execution_success' || t === 'execution_interrupted') {
    finishComfyRun('');
  }
}

/* 二进制帧：ComfyUI 的实时预览图。
   帧格式 = 4 字节事件类型 + 负载；
   类型 1/2（PREVIEW_IMAGE / UNENCODED_PREVIEW_IMAGE）负载 = 4 字节图片格式(1=JPEG,2=PNG) + 图片字节；
   类型 4（PREVIEW_IMAGE_WITH_METADATA）负载 = 4 字节 metadata 长度 + metadata JSON + 图片字节。 */
function onComfyBinary(buf) {
  try {
    if (!Buffer.isBuffer(buf) || buf.length < 16) return;
    const evt = buf.readUInt32BE(0);
    let mime = '', img = null;
    if (evt === 1 || evt === 2) {
      const fmt = buf.readUInt32BE(4);
      mime = fmt === 2 ? 'image/png' : 'image/jpeg';
      img = buf.slice(8);
    } else if (evt === 4) {
      const metaLen = buf.readUInt32BE(4);
      const start = 8 + metaLen;
      if (start >= buf.length) return;
      let mimeFromMeta = '';
      try {
        const meta = JSON.parse(buf.slice(8, start).toString('utf8'));
        mimeFromMeta = String(meta.image_type || '');
      } catch (e) { }
      const head = buf.slice(start, start + 4);
      mime = mimeFromMeta || (head[0] === 0x89 ? 'image/png' : 'image/jpeg');
      img = buf.slice(start);
    } else return;
    if (!img || !img.length || img.length > 3 * 1024 * 1024) return;
    /* 限流：预览图可能每步都发，350ms 一次足够看 */
    const now = Date.now();
    if (now - comfyPreviewAt < 350) return;
    comfyPreviewAt = now;
    broadcastComfyPreview('data:' + mime + ';base64,' + img.toString('base64'));
  } catch (e) { }
}

function onComfyMessage(raw, isBinary) {
  if (isBinary) return onComfyBinary(raw);
  return onComfyText(raw);
}

async function connectComfyProgress() {
  if (comfyWs) return;
  if (Date.now() < comfyRetryAt) return;
  const base = await resolveComfyBase();
  if (!base) { comfyRetryAt = Date.now() + 15000; return; }
  /* clientId 必须等于后端提交任务用的 client_id，否则收不到任何节点事件 */
  const url = base.replace(/^http/i, 'ws') + '/ws?clientId=' + encodeURIComponent(COMFY_CLIENT_ID);
  let ws;
  try { ws = new WsClient(url, { handshakeTimeout: 4000, maxPayload: 64 * 1024 * 1024 }); }
  catch (e) { comfyRetryAt = Date.now() + 8000; return; }
  comfyWs = ws;
  ws.on('open', () => { comfyRetryAt = 0; });
  ws.on('message', (data, isBinary) => { try { onComfyMessage(data, isBinary); } catch (e) { } });
  ws.on('error', () => { try { ws.terminate(); } catch (e) { } });
  ws.on('close', () => {
    comfyWs = null;
    comfyRetryAt = Date.now() + 4000;
    if (comfyState.on) finishComfyRun('');
  });
}

function startComfyProgress() {
  connectComfyProgress().catch(() => { });
  const t = setInterval(() => { try { connectComfyProgress(); } catch (e) { } }, 5000);
  if (t.unref) t.unref();
}
