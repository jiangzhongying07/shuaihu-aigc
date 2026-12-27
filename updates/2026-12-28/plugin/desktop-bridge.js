/* SHUAIHU 工作台 · 桌面浮动面板桥接（插件侧）
   把「现在这个有框面板」的现有功能，通过 WebSocket 暴露给桌面端的无框浮动窗口：
     · 桌面端 → 插件：setPrompt / setView / setCount / setMp / start / cancel / selectCandidate / 三个后处理工具
     · 插件 → 桌面端：state 事件（功能区 / 提示词 / 参数 / 运行状态 / 结果候选缩略图）
   原则：业务逻辑零改动，桌面端只是遥控器；插件仍是唯一真相源。 */
(function () {
  /* v1.6.2：照竞品 Vplugins 的正规做法——manifest host.data.loadEvent=startup
     让 PS 一启动就把插件 JS 挂到后台（不弹面板），WebSocket 桥接常驻；
     command 入口只做「唤起浮窗」，handler 立即返回（与 Vplugins 一致，
     不要用永不 resolve 的 Promise 挂住命令，UXP 对入口方法只有 300ms 超时）。 */
  try {
    const uxp = require('uxp');
    if (uxp && uxp.entrypoints && typeof uxp.entrypoints.setup === 'function') {
      uxp.entrypoints.setup({
        commands: {
          'shuaihu-launch-float': { run: function () { try { launchDesktop(); } catch (e) { } } }
        },
        panels: {
          'ps-ai-workbench-workflow-panel': {
            create: function () { }, show: function () { },
            hide: function () { }, destroy: function () { }
          }
        }
      });
    }
  } catch (e) {
    try { console.log('[SHUAIHU] entrypoints.setup 跳过：' + ((e && e.message) || e)); } catch (x) { }
  }

  const PORT = 9528;
  const URL = 'ws://127.0.0.1:' + PORT;
  let ws = null;
  let reconnectTimer = null;
  let lastSig = '';

  function api() { return window.SHUAIHU_DESKTOP_API || null; }
  /* v0.1.0 返修（老是断连的根因）：
     以前 ws.onopen 和候选图变化时走 pushState(true)，把结果图的整张 PNG base64（每张 6~17MB）
     塞进一条 WebSocket 消息发给桌面端；UXP 的 WebSocket 发这种大帧会直接断开，
     插件 1.5 秒后自动重连，重连又推一次大帧 → 每 3 秒断一次、连断几个小时。
     现在 state 永远只推轻量元数据，绝不再带 dataUrl；结果图改成按需单张拉取（见 getCandidateImage），
     大响应还会拆成 200KB 小片（type:'chunks'）由桌面端重组。 */
  function send(obj) {
    try {
      if (!ws || ws.readyState !== 1) return;
      ws.send(JSON.stringify(obj));
    } catch (e) { }
  }
  /* 超长响应自动分片：每片 <= 200000 字符，避免单帧过大把 UXP WebSocket 撑断 */
  const CHUNK_SIZE = 200000;
  function sendBig(obj) {
    let str = '';
    try { str = JSON.stringify(obj); } catch (e) { return; }
    if (str.length <= CHUNK_SIZE) { send(obj); return; }
    const n = Math.ceil(str.length / CHUNK_SIZE);
    for (let i = 0; i < n; i++) {
      send({ type: 'chunks', id: obj.id, i: i, n: n, part: str.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE) });
    }
  }

  function pushState() {
    const a = api();
    if (!a) return;
    let st = null;
    /* v0.1.0：一律传 light:true —— 插件侧直接跳过候选图 base64 拼接；
       candidates 只保留 id/元数据，dataUrl 清空，桌面端需要看图时按需拉单张 */
    try { st = a.getState({ light: true }); } catch (e) { return; }
    if (!st) return;
    const cands = Array.isArray(st.candidates) ? st.candidates.map(c => Object.assign({}, c, { dataUrl: '' })) : [];
    const light = Object.assign({}, st, { candidates: cands });
    send({ id: 'st_' + Date.now(), type: 'event', data: { event: 'state', state: light } });
  }

  function maybePushFull() {
    const a = api();
    if (!a) return;
    let st = null;
    try { st = a.getState({ light: true }); } catch (e) { return; }
    const sig = ((st && st.candidates) || []).map(c => c.id).join(',');
    if (sig !== lastSig) { lastSig = sig; pushState(); }
  }

  function schedule() {
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, 1500);
  }

  function connect() {
    try { ws = new WebSocket(URL); } catch (e) { schedule(); return; }
    ws.onopen = () => {
      /* v0.1.0：连上了 → 记下「本 PS 会话连上过浮窗」（tryAutoLaunch 靠它判断用户是不是主动关掉的） */
      try { everConnected = true; } catch (e) { }
      /* v1.8.67：版本号取面板里那份常量（不再写死 1.8.18）——
         桌面端靠它判断「PS 里跑的是不是刚装的新包」，写死会导致永远对不上。 */
      send({ id: 'hi_' + Date.now(), type: 'event', data: { event: 'bridge_ready', plugin: 'shuaihu', version: String(window.SHUAIHU_PLUGIN_VERSION || '') } });
      lastSig = '';
      pushState();
      maybePushFull();
    };
    ws.onmessage = (ev) => {
      let m = null;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      const a = api();
      if (!a) return;
      const p = m.params || {};
      /* v1.5.7：桌面端 → 插件 的「请求-响应」通道（独立设置窗口要读写配置） */
      if (m.type === 'request') {
        const fn = a[m.action];
        if (typeof fn !== 'function') { send({ id: m.id, type: 'response', ok: false, error: '未知指令：' + m.action }); return; }
        try {
          /* v1.6.2：候选图贴回要传数字下标；v1.6.3 追加去向 key（切视图后仍能贴回） */
          const arg = (m.action === 'applyCandidate' || m.action === 'selectCandidate') ? { index: p.index, key: p.key } : p;
          Promise.resolve(fn.call(a, arg))
            .then(data => sendBig({ id: m.id, type: 'response', ok: true, data: data }))
            .catch(err => sendBig({ id: m.id, type: 'response', ok: false, error: String((err && err.message) || err) }));
        } catch (error) {
          send({ id: m.id, type: 'response', ok: false, error: String((error && error.message) || error) });
        }
        return;
      }
      try {
        /* 2026-12-28：浮窗界面轮询自愈时主进程发 requestState，立刻补推一条 state */
        if (m.action === 'requestState') { pushState(); return; }
        else if (m.action === 'setPrompt') a.setPrompt(p.text || '');
        else if (m.action === 'setView') a.setView(p.view);
        else if (m.action === 'setCount') a.setCount(p.count);
        else if (m.action === 'setMp') a.setMp(p.mp);
        else if (m.action === 'start') a.start(p);   /* v1.8.18：把浮窗当前功能区 ID 交给插件 */
        else if (m.action === 'cancel') a.cancel();
        else if (m.action === 'selectCandidate') a.selectCandidate(p.index);
        else if (m.action === 'applyCandidate') a.applyCandidate(p.index);
        else if (m.action === 'tool') a.runTool(p.tool, p);   /* v1.8.65：第二参数带 view，批量跑图要用 */
        else if (m.action === 'maskStrength') a.setMaskStrength(p.value, p.scope);
        else if (m.action === 'promptLibrary') a.openPromptLibrary();
        else if (m.action === 'enhancePrompt') a.enhancePrompt();
        else if (m.action === 'settings') a.openSettings();
        else if (m.action === 'restorePrompt') a.restorePrompt();
        else if (m.action === 'togglePrefix') a.togglePrefix(p);
        else if (m.action === 'setAspect') { if (typeof a.setAspect === 'function') a.setAspect(p); }
        /* v1.9.0：浮窗的「图像拆层」与「极速/精致移除」—— 浮窗不显示面板 DOM，
           指令直接落到 featurePanels 的纯函数上（采集/提交/导入仍在插件里完成） */
        else if (m.action === 'layerSplit') { if (typeof a.layerSplit === 'function') a.layerSplit(p); }
        else if (m.action === 'setRmbgMode') { if (typeof a.setRmbgMode === 'function') a.setRmbgMode(p); }
        else if (m.action === 'toggleSeed') a.toggleSeed(p);
        else if (m.action === 'toggleBatch') a.toggleBatch();
        /* v1.5.9：浮窗「＋」采集主图 / 「⊕」参考图开关 —— 之前漏接，点了没反应 */
        else if (m.action === 'capture') { if (typeof a.capture === 'function') a.capture(p); }
        else if (m.action === 'toggleRef') { if (typeof a.toggleRef === 'function') a.toggleRef(p.on); }
        /* v1.6.1：清结果 / 改默认词 / 请求-响应读默认词 */
        else if (m.action === 'clearCandidates') { if (typeof a.clearCandidates === 'function') a.clearCandidates(); }
        else if (m.action === 'setDefaultPrefix') { if (typeof a.setDefaultPrefix === 'function') a.setDefaultPrefix(p.text); }
      } catch (e) { }
      setTimeout(() => { pushState(false); maybePushFull(); }, 300);
    };
    ws.onclose = () => { ws = null; try { tryAutoLaunch(); } catch (e) { } schedule(); };
    ws.onerror = () => { try { tryAutoLaunch(); } catch (e) { } };
  }

  function startLoop() {
    connect();
    /* 轻量状态：每 1.2s 一次（跑图时进度/状态会跟着变） */
    setInterval(() => { pushState(false); maybePushFull(); }, 1200);
  }

  /* v1.5.1：把「是否已连上 / 发指令」暴露给面板（面板上的「浮窗」按钮用它叫到前台） */
  /* v1.5.5：自动拉起桌面浮窗（走 shuaihu:// 自定义协议，UXP 官方姿势，
     同 Vplugins 的 launchProcess.schemes 机制）。 */
  function autoLaunchEnabled() {
    try { return localStorage.getItem('shuaihu-float-auto') !== '0'; } catch (e) { return true; }
  }
  function launchDesktop() {
    try {
      const sh = require('uxp').shell;
      if (sh && sh.openExternal) {
        sh.openExternal('shuaihu://panel', '打开 SHUAIHU 浮动面板');
        return true;
      }
    } catch (e) { }
    return false;
  }
  /* v0.1.0：浮窗跟着 PS 走 —— 浮窗若被意外关掉/杀掉，重连失败时自动通过 shuaihu://panel 重新拉起（最多 20 秒一次）；
     浮窗被关不会影响 PS 面板本身；PS 退出时浮窗仍按原逻辑跟随退出。 */
  let lastLaunchAt = 0;
  let everConnected = false;   /* 本 PS 会话里浮窗有没有成功连上过 */
  /* v0.1.0 修复「退出浮动面板后还不停自己重启」：以前 ws 一连不上就每 20 秒无条件通过 shuaihu:// 重新拉起、永不停止。
     现在：① 本 PS 会话里一旦连上过浮窗，之后断开就当作是用户主动退出/关掉 —— 不再自动拉起（想再开点面板上的「浮窗」按钮）；
           ② PS 刚开始、浮窗还没起来时，最多自动拉 2 次（每次间隔 25 秒），拉不起来就不烦了。 */
  function tryAutoLaunch() {
    try {
      if (!autoLaunchEnabled()) return;
      if (everConnected) return;
      const now = Date.now();
      if (now - lastLaunchAt < 25000) return;
      if ((window.__shAutoTries || 0) >= 20) return; /* 2026-12-27: 2 tries was too few when zombie blocked first launches */
      lastLaunchAt = now;
      window.__shAutoTries = (window.__shAutoTries || 0) + 1;
      if (!launchDesktop()) { window.__shAutoTries = Math.max(0, (window.__shAutoTries || 1) - 1); lastLaunchAt = now - 12000; }
    } catch (e) { }
  }
  window.SHUAIHU_DESKTOP_BRIDGE = {
    connected: function () { return !!(ws && ws.readyState === 1); },
    send: function (obj) { send(obj); return true; },
    launch: function () { return launchDesktop(); },
    autoLaunchEnabled: autoLaunchEnabled,
    setAutoLaunch: function (v) { try { localStorage.setItem('shuaihu-float-auto', v ? '1' : '0'); } catch (e) { } }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startLoop);
  else startLoop();
})();
