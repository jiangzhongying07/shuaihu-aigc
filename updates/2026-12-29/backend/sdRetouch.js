// 本地 SD 皮肤修图（v1.9.20 新增）
// 对接本机 Stable Diffusion WebUI / Forge 的 img2img 接口（默认 http://127.0.0.1:7860），
// 参考极影「极速修图 · SD」与飞鱼图灵 SDAi 的磨皮/美白/局部重绘/高清修复思路：
//   · 输入：主图（插件按选区或整图采集，带 PNG base64）+ 可选提示词 + 模式 sdMode
//   · 模式：skin 皮肤精修（磨皮/去痘印）/ whiten 美白提亮 / redraw 局部重绘（按提示词）/ hd 高清修复
//   · 链路：按最大长边缩放（hd 2×，上限 2048）→ 调 SD /sdapi/v1/img2img（DPM++ 2M、低重绘幅度 0.25~0.45）
//   · 返回结构与 /v1/comfy/run 一致，插件复用编辑族的选区蒙版贴回/对齐流程。
'use strict';
const { deflateSync, crc32 } = require('node:zlib');

const fs = require('node:fs');
const fssync = require('node:fs');
const path = require('node:path');
const comfyProject = require('./engines/comfyProjectHost');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fsPromises = require('node:fs/promises');
const os = require('node:os');
const execFileP = promisify(execFile);

const ROOT = path.resolve(__dirname, '..', '..');
const CONFIG_FILE = path.join(ROOT, 'config', 'sd-retouch.json');

/* v0.1.0：默认负面词改成写实人像通用版（旧版是动漫模型的超长词库，带大量 1.3~1.6 权重，
   在 CFG 6 下会明显改变低幅度修图的肤色/质感，和飞鱼默认表现不一致）。 */
const DEFAULT_NEG = 'lowres, blurry, jpeg artifacts, bad anatomy, bad hands, extra fingers, deformed, watermark, text'; /* 2026-12-29 对齐飞鱼：去掉 worst/low quality 强权重，CFG7 下不再压平肤色层次 */

const DEFAULTS = Object.freeze({
  address: 'http://127.0.0.1:7860',
  model: '',                 /* 留空 = 用 SD 当前已加载的模型 */
  sampler: 'DPM++ 2M Karras',
  steps: 50,
  cfg: 7,
  maxSize: 1792,             /* 非 hd 模式最大采样长边 */
  denoise: 0.20,             /* 重绘幅度（0.01~1，全模式生效；0.03/0.06 等低幅度常见，手动可输到 1） */
  quality: 'fast',        /* 质量档：fast 极速(步数≤12) / quality 质量(用设定步数) / hd 高清(步数×1.6，上限60) */
  prompt: '',                /* 留空 = 用模式默认正向词 */
  negativePrompt: '',        /* 留空 = 用内置皮肤类负面词 */
  cnType: 'off',             /* ControlNet 控制类型：off 关闭 / canny 边缘 / depth 深度 / tile 细节 / ip2p 指令（仅 SD1.5）；控制图=当前主图 */
  cnWeight: 1.0              /* ControlNet 权重（0.1~2，越大越贴近控制图结构） */
});


const MODES = {
  skin: {
    label: 'SD 皮肤精修',
    /* v1.9.74：对齐飞鱼图灵 SD 面板默认正向词 —— 飞鱼输入框留空/默认发的是 "1girl"。
       旧版用一长串磨皮美颜词，0.20 低幅度下也会把眼睛/嘴唇/耳饰重画成 AI 脸，和飞鱼效果差很多。 */
    prompt: '1girl',
    denoise: 0.35
  },
  whiten: {
    label: 'SD 美白提亮',
    prompt: '1girl, fair bright skin, luminous even skin tone, soft natural lighting, clean skin texture, photorealistic, high detail, 8k',
    denoise: 0.30
  },
  redraw: {
    label: 'SD 局部重绘',
    prompt: '',
    denoise: 0.45
  },
  hd: {
    label: 'SD 高清修复',
    prompt: 'high detail, sharp focus, photorealistic, rich natural texture, crisp edges, high resolution, 8k',
    denoise: 0.25
  }
};

/* v0.1.0：SD 低分辨率结果放大回贴会糊掉眼睛/嘴唇轮廓/下颌线 → 回贴前把原图高频细节叠回去 */
const SD_DETAIL_PY = path.join(ROOT, 'backend', 'tools', 'sd_detail.py');
function sdDetailPython() { return path.join(ROOT, 'runtime', 'comfyui-project', 'ComfyUI', '.venv', 'Scripts', 'python.exe'); }
async function sharpenWithOriginal(origBuf, sdBuf, strength, colorStrength, chromaKeep, crop) {
  let dir = null;
  try {
    dir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'shuaihu_sd_'));
    const a = path.join(dir, 'orig.png'), b = path.join(dir, 'sd.png'), c = path.join(dir, 'out.png');
    await fsPromises.writeFile(a, origBuf); await fsPromises.writeFile(b, sdBuf);
    const args = [SD_DETAIL_PY, a, b, c, String(strength), String(colorStrength == null ? 0 : colorStrength), String(chromaKeep == null ? 0 : chromaKeep)];
    if (crop && crop.outW > 0 && crop.outH > 0) args.push(JSON.stringify(crop));
    await execFileP(sdDetailPython(), args, { timeout: 240000, windowsHide: true });
    const buf = await fsPromises.readFile(c);
    if (buf.length > 100 && buf[0] === 0x89) return buf;
  } catch (e) { console.error('[sdRetouch] 细节回贴跳过：' + ((e && e.message) || e)); }
  finally { if (dir) { try { await fsPromises.rm(dir, { recursive: true, force: true }); } catch (e) { } } }
  return null;
}

/* v0.1.0：模型名清洗 / 显式切换 / Forge 错误解析 / 显存不足自动恢复。
   旧版把 sd-models 的 title（带 [hash]）塞进 override_settings 每张图都 override 一次，
   Forge 跑完还会 restore 回旧模型 → 每张图来回加载两次模型（慢、显存抖动、偶发 500 RuntimeError）。
   现在改为：cfg.model 与当前已加载模型不同时，先用 /sdapi/v1/options 真正切一次（立即生效、
   切换失败当场报清楚），img2img 请求不再带 override_settings。 */
function cleanModelName(raw) {
  let s = text(raw);
  if (!s) return '';
  s = s.replace(/\s*\[[0-9a-fA-F]{6,}\]\s*$/, '').trim();
  s = s.split(/[\\/]/).pop().trim();
  return s;
}
function forgeErrText(r) {
  let msg = '';
  if (r && r.data && typeof r.data === 'object') {
    const d = r.data;
    const parts = [];
    for (const k of ['errors', 'error', 'detail', 'message', 'body']) {
      const v = d[k];
      if (v == null || v === '') continue;
      const s = (typeof v === 'string') ? v : JSON.stringify(v);
      if (s && s !== 'null' && parts.indexOf(s) < 0) parts.push(s);
    }
    msg = parts.join(' | ');
  }
  if (!msg) msg = String((r && r.raw) || '').slice(0, 500);
  msg = msg.replace(/\s+/g, ' ').trim();
  return msg.slice(0, 500) || ('HTTP ' + (r && r.status));
}
function isVramLikeText(s) { return /out of memory|OutOfMemory|RuntimeError|CUDA|CUBLAS|cuDNN|allocat/i.test(String(s || '')); }
async function resolveCheckpointName(base, raw) {
  const clean = cleanModelName(raw);
  if (!clean) return '';
  try {
    const r = await sdFetch(base + '/sdapi/v1/sd-models', { method: 'GET' }, 6000);
    const arr = (r.ok && Array.isArray(r.data)) ? r.data : [];
    const low = clean.toLowerCase();
    const hit = arr.find(m => {
      const fn = String((m && m.filename) || '').split(/[\\/]/).pop();
      const mn = String((m && m.model_name) || '');
      return (fn && fn.toLowerCase() === low) || (mn && (mn + '.safetensors').toLowerCase() === low) || (mn && mn.toLowerCase() === low);
    });
    if (hit) {
      const fn = String(hit.filename || '').split(/[\\/]/).pop();
      return fn || clean;
    }
  } catch (e) { throw e; }
  return clean;
}
async function switchModel(base, raw) {
  const want = await resolveCheckpointName(base, raw);
  if (!want) return { ok: true, switched: false, current: '', wanted: '' };
  const o = await sdFetch(base + '/sdapi/v1/options', { method: 'GET' }, 8000);
  const cur = (o.ok && o.data) ? String(o.data.sd_model_checkpoint || '') : '';
  if (cur && cleanModelName(cur).toLowerCase() === want.toLowerCase()) return { ok: true, switched: false, current: cur, wanted: want };
  const r = await sdFetch(base + '/sdapi/v1/options', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ sd_model_checkpoint: want })
  }, 180000);
  if (!r.ok) throw new Error('切换大模型失败（' + want + '）：' + forgeErrText(r));
  let now = '';
  try { const o2 = await sdFetch(base + '/sdapi/v1/options', { method: 'GET' }, 8000); if (o2.ok && o2.data) now = String(o2.data.sd_model_checkpoint || ''); } catch (e) { }
  if (now && cleanModelName(now).toLowerCase() !== want.toLowerCase()) throw new Error('切换大模型未生效：想要 ' + want + '，当前仍是 ' + now + '（模型可能不在 SD 的 models/Stable-diffusion 里）');
  return { ok: true, switched: true, current: now || want, wanted: want };
}
async function applyModelSwitch(cfg) {
  if (!cfg || !cfg.model) return { ok: true, switched: false, skipped: true };
  try { return await switchModel(cfg.address, cfg.model); }
  catch (e) {
    const m = String((e && e.message) || e);
    if (/连不上本地 SD WebUI/.test(m)) return { ok: true, switched: false, skipped: true, offline: true };
    return { ok: false, switched: false, error: m };
  }
}
async function freeVram(base) {
  try {
    const host = await comfyProject.check();
    const url = String((host && host.url) || '').replace(/\/+$/, '');
    if (url) await fetch(url + '/free', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ unload_models: true, free_memory: true }) }).catch(() => null);
  } catch (e) { }
  try { await sdFetch(base + '/sdapi/v1/unload-checkpoint', { method: 'POST' }, 30000); } catch (e) { }
  await new Promise(r => setTimeout(r, 1200));
}

function text(v) { return typeof v === 'string' ? v.trim() : ''; }
function num(v, d, lo, hi) { const n = Number(v); if (!Number.isFinite(n)) return d; return Math.max(lo, Math.min(hi, n)); }
function addr(v) {
  let a = text(v) || DEFAULTS.address;
  if (!/^https?:\/\//i.test(a)) a = 'http://' + a;
  return a.replace(/\/+$/, '');
}

function readConfig() {
  try {
    const raw = JSON.parse(fssync.readFileSync(CONFIG_FILE, 'utf8'));
    return normalize(Object.assign({}, DEFAULTS, raw));
  } catch { return Object.assign({}, DEFAULTS); }
}

function normalize(input) {
  const next = {
    address: addr(input && input.address),
    model: text(input && input.model).slice(0, 200),
    sampler: (text(input && input.sampler) || DEFAULTS.sampler).slice(0, 80),
    steps: Math.round(num(input && input.steps, DEFAULTS.steps, 1, 150)),
    cfg: num(input && input.cfg, DEFAULTS.cfg, 1, 30),
    maxSize: Math.round(num(input && input.maxSize, DEFAULTS.maxSize, 512, 3072) / 8) * 8,
    denoise: Math.round(num(input && input.denoise, DEFAULTS.denoise, 0.01, 1) * 100) / 100,
    quality: ['fast', 'quality', 'hd'].includes(input && input.quality) ? input.quality : DEFAULTS.quality,
    prompt: text(input && input.prompt).slice(0, 2000),
    negativePrompt: text(input && input.negativePrompt).slice(0, 4000),
    cnType: ['off', 'canny', 'depth', 'tile', 'ip2p'].includes(input && input.cnType) ? input.cnType : 'off',
    cnWeight: Math.round(num(input && input.cnWeight, DEFAULTS.cnWeight, 0.1, 2) * 100) / 100
  };
  return next;
}

function writeConfig(input) {
  const next = normalize(input);
  try { fssync.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true }); } catch { }
  const tmp = CONFIG_FILE + '.tmp';
  fssync.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  fssync.renameSync(tmp, CONFIG_FILE);
  return next;
}

function getInfo() { return Object.assign({}, readConfig(), { modes: Object.keys(MODES).map(k => ({ value: k, label: MODES[k].label, denoise: MODES[k].denoise })) }); }

/* PNG 尺寸（IHDR） */
function pngSize(buf) {
  if (buf && buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  return null;
}

async function sdFetch(url, init, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, Object.assign({}, init, { signal: ctrl.signal }));
    const raw = await res.text();
    let data = null; try { data = JSON.parse(raw); } catch { data = null; }
    return { ok: res.ok, status: res.status, data, raw };
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('SD WebUI 请求超时');
    const cause = (e && e.cause && (e.cause.code || e.cause.message)) || (e && e.message) || String(e);
    throw new Error('连不上本地 SD WebUI（' + url + '）：' + cause + '。请先启动 SD WebUI / Forge（默认端口 7860）后重试。');
  } finally { clearTimeout(timer); }
}

async function status() {
  const cfg = readConfig();
  const base = cfg.address;
  try {
    const r = await sdFetch(base + '/sdapi/v1/sd-models', { method: 'GET' }, 6000);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const arr = Array.isArray(r.data) ? r.data : [];
    const models = arr.map(m => ({ title: String((m && m.title) || ''), model_name: String((m && m.model_name) || ''), hash: m && m.hash ? String(m.hash) : '' })).filter(m => m.title || m.model_name);
    let current = '';
    try {
      const o = await sdFetch(base + '/sdapi/v1/options', { method: 'GET' }, 6000);
      if (o.ok && o.data) current = String(o.data.sd_model_checkpoint || '');
    } catch { }
    /* v1.9.45：顺带把 SD 可用采样器列表带回来，给设置页「采样器」下拉用 */
    let samplers = [];
    try {
      const sm = await sdFetch(base + '/sdapi/v1/samplers', { method: 'GET' }, 6000);
      if (sm.ok && Array.isArray(sm.data)) samplers = sm.data.map(x => String((x && (x.name || x)) || '')).filter(Boolean);
    } catch { }
    return { ok: true, connected: true, address: base, models, samplers, currentModel: current, config: cfg };
  } catch (e) {
    return { ok: true, connected: false, address: base, error: String((e && e.message) || e), models: [], samplers: [], currentModel: '', config: cfg };
  }
}

/* v0.1.0：SD 区 ControlNet —— 用主图本身做控制图（Canny 边缘 / Depth 深度 / Tile 细节 / IP2P 指令），
   Forge 内置 ControlNet 走 alwayson_scripts.controlnet.args；模型需与当前底模匹配（SD1.5 用 control_v11 系列，SDXL 用 diffusers_xl 系列或 controlnet-tile-sdxl）。 */
const CN_TYPES = {
  canny: { label: 'Canny 边缘', module: 'canny', sd15: ['control_v11p_sd15_canny'], xl: ['diffusers_xl_canny_mid', 'diffusers_xl_canny_full', 'diffusers_xl_canny_small'] },
  depth: { label: 'Depth 深度', module: 'depth_midas', sd15: ['control_v11f1p_sd15_depth'], xl: ['diffusers_xl_depth_full'] },
  tile:  { label: 'Tile 细节', module: 'tile_resample', sd15: ['control_v11f1e_sd15_tile'], xl: ['controlnet-tile-sdxl'] },
  ip2p:  { label: 'IP2P 指令', module: 'None', sd15: ['control_v11e_sd15_ip2p'], xl: [] }
};
function cnIsXL(modelName) { return /(?:^|[^a-z])xl|sdxl|juggernaut|pony|illustrious|animagine|noobai/i.test(String(modelName || '')) || /xl/i.test(String(modelName || '')); }
async function resolveControlNet(cfg, mainB64, base) {
  const type = String(cfg.cnType || 'off');
  if (type === 'off' || !CN_TYPES[type]) return null;
  const def = CN_TYPES[type];
  let modelName = String(cfg.model || '');
  if (!modelName) {
    try { const o = await sdFetch(base + '/sdapi/v1/options', { method: 'GET' }, 6000); if (o.ok && o.data) modelName = String(o.data.sd_model_checkpoint || ''); } catch (e) { }
  }
  const isXL = cnIsXL(modelName);
  const wants = isXL ? def.xl : def.sd15;
  if (!wants.length) throw new Error('ControlNet「' + def.label + '」只支持 SD1.5 底模，当前底模是 SDXL（' + (modelName || '未知') + '）：请换 SD1.5 大模型，或改用 Canny / Depth / Tile。');
  let live = [];
  try {
    const mr = await sdFetch(base + '/controlnet/model_list', { method: 'GET' }, 8000);
    if (mr.ok && mr.data && Array.isArray(mr.data.model_list)) live = mr.data.model_list.map(String);
  } catch (e) { }
  let chosen = '';
  for (const cand of wants) {
    const hit = live.find(x => { const nm = x.split(' [')[0].trim().toLowerCase(); return nm === cand.toLowerCase(); }) || live.find(x => x.toLowerCase().indexOf(cand.toLowerCase()) === 0);
    if (hit) { chosen = hit; break; }
  }
  if (!chosen) {
    for (const cand of wants) { if (live.some(x => x.toLowerCase().indexOf(cand.toLowerCase()) === 0)) { chosen = live.find(x => x.toLowerCase().indexOf(cand.toLowerCase()) === 0); break; } }
  }
  if (!chosen) {
    if (!live.length) { chosen = wants[0]; }
    else throw new Error('ControlNet 模型没找到：当前底模 ' + (isXL ? 'SDXL' : 'SD1.5') + ' 需要 ' + wants[0] + '（放在 SD 本地包 帅虎AIGC_SD本地包_Forge/forge-aki/models/ControlNet/；开发目录为 runtime/forge-aki/models/ControlNet/），可用模型：' + live.filter(x => x !== 'None').slice(0, 6).join('、'));
  }
  return { type, label: def.label, module: def.module, model: chosen, weight: cfg.cnWeight, family: isXL ? 'SDXL' : 'SD1.5', isXL,
    args: [{ enabled: true, module: def.module, model: chosen, weight: cfg.cnWeight, image: mainB64, resize_mode: 'Crop and Resize', low_vram: false, processor_res: isXL ? 1024 : 512, threshold_a: 100, threshold_b: 200, guidance_start: 0.0, guidance_end: 1.0, pixel_perfect: true, control_mode: 'Balanced', hr_option: 'Both' }] };
}

function targetDims(w, h, cfg, mode) {
  const long = Math.max(w, h);
  let scale;
  if (mode === 'hd') {
    /* 高清修复：长边尽量放大 2×，上限 3072 */
    scale = Math.min(3072 / long, 2);
  } else {
    /* v1.9.65：对齐飞鱼「尺寸迭代」—— 长边缩放到目标值（小于目标也放大），上下限 512–3072 */
    scale = (cfg._effMaxSize || cfg.maxSize) / long;
  }
  const snap = v => Math.max(8, Math.round(v / 8) * 8);
  let nw = snap(w * scale), nh = snap(h * scale);
  if (Math.max(nw, nh) > 3072) { const k = 3072 / Math.max(nw, nh); nw = snap(nw * k); nh = snap(nh * k); }
  return { width: nw, height: nh };
}

/* v1.9.70：把插件传来的原始灰度选区蒙版（白色=重绘区）编码成 PNG 给 SD 的 mask 字段用 */
function grayMaskToPngBase64(raw, w, h) {
  const width = Math.round(Number(w) || 0), height = Math.round(Number(h) || 0);
  if (!(width > 0 && height > 0) || !raw || raw.length < width * height) return '';
  const scan = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    scan[y * (width + 1)] = 0;
    raw.copy(scan, y * (width + 1) + 1, y * width, (y + 1) * width);
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunk = (type, data) => {
    const b = Buffer.alloc(data.length + 12);
    b.writeUInt32BE(data.length, 0); b.write(type, 4, 'ascii'); data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, b.length - 4)) >>> 0, b.length - 4);
    return b;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(scan, { level: 4 })), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

async function run(body) {
  const cfg = readConfig();
  /* 2026-12-29 对齐飞鱼尺寸迭代：SDXL 写实模型长边至少 1792（旧配置 1536 会被抬到 1792，
     与飞鱼 1792 一致；用户设更大则尊重）。SD1.5 底模原生 512-768，硬拉 1792 只会糊/重复纹理，
     上限压到 1280。不同模型不能同一尺寸：XL 1792 / SD1.5 1024-1280。 */
  cfg._effMaxSize = cnIsXL(cfg.model) ? Math.max(cfg.maxSize, 1792) : Math.min(cfg.maxSize, 1280);
  const started = Date.now();
  const mode = (body && body.params && MODES[body.params.sdMode]) ? body.params.sdMode : 'skin';
  const mdef = MODES[mode];
  const main = (() => {
    let s = String((body && body.pngBase64) || '').trim();
    if (/^data:/i.test(s)) { const i = s.indexOf(','); s = i >= 0 ? s.slice(i + 1) : ''; }
    s = s.replace(/\s+/g, '');
    if (!s || !/^[A-Za-z0-9+/=_-]+$/.test(s)) throw new Error('缺少有效的主图数据（请先在 PS 采集图片1）。');
    return Buffer.from(s, 'base64');
  })();
  if (!(main.length >= 8 && main[0] === 0x89 && main[1] === 0x50)) throw new Error('主图不是有效 PNG 数据。');
  const dims = pngSize(main) || { width: 1024, height: 1024 };
  const userPrompt = text(body && body.prompt);
  const out = targetDims(dims.width, dims.height, cfg, mode);
  let prompt = userPrompt || cfg.prompt || mdef.prompt || 'high quality, detailed, photorealistic';
  if (mode === 'redraw' && !userPrompt && !cfg.prompt) prompt = 'high quality, detailed, photorealistic, sharp focus';
  const negative = cfg.negativePrompt || DEFAULT_NEG;
  const denoise = Math.round(num(body && body.params && body.params.sdDenoise, cfg.denoise != null ? cfg.denoise : (mdef.denoise || 0.35), 0.01, 1) * 100) / 100;
  /* v1.9.69：对齐飞鱼 SD 接口 —— 步数始终按面板设定值提交（极速档不再偷偷压到 12 步）；
     质量档只决定出图后是否做高清放大：极速=直接出图，质量=2×，高清=4×（extra-single-image）。 */
  const effSteps = Math.round(num(cfg.steps, DEFAULTS.steps, 1, 150));
  /* v0.1.0：先真正切换大模型（/sdapi/v1/options，切一次常驻；不再每张图 override+restore 来回加载两次）。
     切换失败当场报出 Forge 的真实原因（旧版把错误吞成 HTTP 500 RuntimeError）。 */
  let switchedModel = '';
  if (cfg.model) {
    try {
      const sw = await switchModel(cfg.address, cfg.model);
      if (sw && sw.current) switchedModel = sw.current;
      if (sw && sw.switched) console.log('[sdRetouch] 大模型已切换：' + sw.current);
    } catch (e) { throw new Error(String((e && e.message) || e)); }
  }
  const payload = {
    init_images: [main.toString('base64')],
    prompt,
    negative_prompt: negative,
    steps: effSteps,
    cfg_scale: cfg.cfg,
    sampler_name: cfg.sampler,
    denoising_strength: denoise,
    width: out.width,
    height: out.height,
    resize_mode: 0,
    seed: -1,
    batch_size: 1,
    n_iter: 1
  };
  /* v1.9.70：原图 + 选区蒙版做 SD 局部重绘（对齐飞鱼：原版内容填充 / 仅蒙版区域 / padding 32 / 融合 4px） */
  let maskPng = '';
  try {
    const mb64 = body && typeof body.maskGrayBase64 === 'string' ? body.maskGrayBase64.trim() : '';
    if (mb64) {
      const mraw = Buffer.from(mb64, 'base64');
      maskPng = grayMaskToPngBase64(mraw, body.maskWidth, body.maskHeight);
    }
  } catch { maskPng = ''; }
  /* v1.9.74：对齐飞鱼 —— 普通 SD 皮肤修图是整图 img2img，不带蒙版（飞鱼只有「局部重绘」入口才带 mask）。
     蒙版 + inpaint_full_res 会走局部重绘管线并重新裁切融合，低幅度下也会改变耳饰/五官细节；仅 redraw 模式启用。 */
  const useMask = Boolean(maskPng) && mode === 'redraw';
  if (useMask) {
    payload.mask = maskPng;
    payload.inpainting_fill = 1;
    payload.inpaint_full_res = true;
    payload.inpaint_full_res_padding = 32;
    payload.mask_blur = 4;
  }
  /* v0.1.0：ControlNet（可选，主图做控制图） */
  let cnUsed = null;
  try {
    cnUsed = await resolveControlNet(cfg, main.toString('base64'), cfg.address);
    if (cnUsed) {
      payload.alwayson_scripts = { controlnet: { args: cnUsed.args } };
      console.log('[sdRetouch] ControlNet 已启用：' + cnUsed.label + ' · ' + cnUsed.family + ' · 模型 ' + cnUsed.model + ' · 权重 ' + cnUsed.weight);
    }
  } catch (e) { throw new Error('ControlNet：' + ((e && e.message) || e)); }
  const postImg2img = () => sdFetch(cfg.address + '/sdapi/v1/img2img', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify(payload)
  }, 600000);
  let r = await postImg2img();
  let retriedOom = false;
  /* v0.1.0：Forge 的 500 只把异常类型放在 error（"RuntimeError"），真实原因（多半是 CUDA out of memory：
     切模型/大尺寸/ControlNet 时显存被 ComfyUI 或上一张模型占着）在 errors 字段里，旧版没读 → 只显示 RuntimeError。
     现在读全量错误文本；疑似显存类错误先自动释放 ComfyUI + Forge 显存，再重试一次。 */
  if (!r.ok && (r.status === 500 || r.status === 503 || r.status === 502) && isVramLikeText(forgeErrText(r))) {
    console.warn('[sdRetouch] Forge 返回 ' + r.status + '：' + forgeErrText(r) + ' → 释放显存后重试一次');
    await freeVram(cfg.address);
    r = await postImg2img();
    retriedOom = true;
  }
  if (!r.ok) {
    const mstr = forgeErrText(r);
    if (cnUsed && /mat1 and mat2 shapes|cannot be multiplied|size mismatch/i.test(mstr)) {
      throw new Error('ControlNet 模型与当前大模型不匹配（ControlNet：' + cnUsed.model + ' 判定为 ' + cnUsed.family + '）：请切换匹配的大模型，或把 ControlNet 换成其它类型。原始错误：' + mstr);
    }
    if (/out of memory|OutOfMemory|CUDA/i.test(mstr)) {
      throw new Error('SD 显存不足（' + mstr.slice(0, 160) + '）。已自动释放 ComfyUI/Forge 显存' + (retriedOom ? '并重试一次仍不够' : '') + '：请把「尺寸」降到 1024–1280、关闭 ControlNet、或先关掉占显存的 FLUX/ComfyUI 任务再试。');
    }
    if (/RuntimeError/i.test(mstr)) {
      throw new Error('SD 运行出错（HTTP ' + r.status + '：' + mstr.slice(0, 240) + '）。已自动释放显存' + (retriedOom ? '并重试一次仍失败' : '') + '：请把「尺寸」降到 1024–1280 或关闭 ControlNet 再试；若换模型后才出现，换回上一个模型即可。');
    }
    throw new Error('SD WebUI 返回错误 HTTP ' + r.status + '：' + mstr);
  }
  const imgs = (r.data && Array.isArray(r.data.images)) ? r.data.images : [];
  const b64raw = imgs.map(s => { let t = String(s || '').trim(); if (/^data:/i.test(t)) { const i = t.indexOf(','); t = i >= 0 ? t.slice(i + 1) : ''; } return t; }).find(t => t && /^[A-Za-z0-9+/=_-]+$/.test(t));
  if (!b64raw) throw new Error('SD WebUI 没有返回图片数据。');
  const buf = Buffer.from(b64raw, 'base64');
  let odims = pngSize(buf) || out;
  let outB64 = buf.toString('base64');
  /* v1.9.69：质量档高清放大（对齐飞鱼：quality→2×，hd→4×，upscaler=4x_NMKD-Siax_200k） */
  if (cfg.quality === 'quality' || cfg.quality === 'hd') {
    const factor = cfg.quality === 'quality' ? 2 : 4;
    const upPayload = {
      resize_mode: 0, show_extras_results: true,
      gfpgan_visibility: 0, codeformer_visibility: 0, codeformer_weight: 0,
      upscaling_resize: factor,
      upscaling_resize_w: out.width * factor,
      upscaling_resize_h: out.height * factor,
      upscaling_crop: true,
      upscaler_1: '4x_NMKD-Siax_200k', upscaler_2: 'None', extras_upscaler_2_visibility: 0,
      upscale_first: false, image: outB64
    };
    const ur = await sdFetch(cfg.address + '/sdapi/v1/extra-single-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(upPayload)
    }, 300000);
    if (!ur.ok) {
      throw new Error('SD 高清放大失败 HTTP ' + ur.status + '：' + forgeErrText(ur));
    }
    let upRaw = String((ur.data && ur.data.image) || '').trim();
    if (/^data:/i.test(upRaw)) { const i = upRaw.indexOf(','); upRaw = i >= 0 ? upRaw.slice(i + 1) : ''; }
    if (!upRaw) throw new Error('SD 高清放大没有返回图片数据。');
    const upBuf = Buffer.from(upRaw, 'base64');
    odims = pngSize(upBuf) || { width: out.width * factor, height: out.height * factor };
    outB64 = upBuf.toString('base64');
  }
  /* v0.1.0：后处理（细节回贴 + 颜色保真）改为自适应 ——
     · 细节回贴强度按「SD 结果需要放大多少倍才回到原图尺寸」缩放：SD 输出本身就 ≥ 原图（放大 ≤1.05×）时不再叠原图高频
       （旧版固定叠 0.85，等于把 SD 磨掉的皮又原样贴回去，低幅度下看起来和飞鱼差一截）；只有真正放大 3.5× 以上才用满强度防糊。
     · 颜色保真按有效步数（步数×重绘幅度）缩放：有效步数 ≤2 时 SD 容易洗淡颜色 → 全强度拉回；
       步数/幅度正常（有效步数 ≥10）时只轻度拉回，保留 SD 自己的肤色/明暗优化。 */
  let detailKept = false;
  try {
    const finalDims = pngSize(Buffer.from(outB64, 'base64')) || odims;
    const upK = Math.max(dims.width / Math.max(1, finalDims.width), dims.height / Math.max(1, finalDims.height));
    const baseStrength = mode === 'redraw' ? 0.32 : 0.8;
    const strength = Math.round(baseStrength * Math.max(0, Math.min(1, (upK - 1.05) / 2.5)) * 100) / 100;
    const effStepsReal = Math.max(0.5, effSteps * denoise);
    const fade = Math.max(0, Math.min(1, (effStepsReal - 2) / 8));
    let colorStrength, chromaKeep;
    if (mode === 'redraw') { colorStrength = 0.35; chromaKeep = 0.0; }
    else if (mode === 'whiten') { colorStrength = 0.45; chromaKeep = 0.55; }
    else if (mode === 'hd') { colorStrength = 0.85 - 0.7 * fade; chromaKeep = 0.8 - 0.7 * fade; }
    else { colorStrength = 0.9 - 0.75 * fade; chromaKeep = 0.9 - 0.8 * fade; } /* 2026-12-29：步数50×幅度0.2 有效步数10 时仅 0.15/0.10，保留 SD 自己的明暗层次（旧 0.45/0.35 把飞鱼式层次拉回原图压平） */
    colorStrength = Math.round(colorStrength * 100) / 100;
    chromaKeep = Math.round(chromaKeep * 100) / 100;
    /* 选区裁剪：插件传 sdCrop（分数坐标 + 选区像素尺寸）→ 直接在这里裁好，插件不用再开临时文档裁切（省时、不闪屏） */
    let crop = null;
    const sc = body && body.params && body.params.sdCrop;
    if (sc && typeof sc === 'object') {
      const cx = num(sc.x, -1, -1, 1), cy = num(sc.y, -1, -1, 1), cw = num(sc.w, 0, 0, 1), ch = num(sc.h, 0, 0, 1);
      const ow = Math.round(num(sc.outW, 0, 0, 20000)), oh = Math.round(num(sc.outH, 0, 0, 20000));
      if (cx >= 0 && cy >= 0 && cw > 0 && ch > 0 && ow > 0 && oh > 0 && cx + cw <= 1.0001 && cy + ch <= 1.0001) crop = { x: cx, y: cy, w: cw, h: ch, outW: ow, outH: oh };
    }
    if (strength > 0.001 || colorStrength > 0.001 || chromaKeep > 0.001 || crop) {
      const sharpBuf = await sharpenWithOriginal(main, Buffer.from(outB64, 'base64'), strength, colorStrength, chromaKeep, crop);
      if (sharpBuf) {
        outB64 = sharpBuf.toString('base64');
        const sd2 = pngSize(sharpBuf);
        odims = sd2 ? { width: sd2.width, height: sd2.height } : (crop ? { width: crop.outW, height: crop.outH } : { width: dims.width, height: dims.height });
        detailKept = true;
      }
    }
    console.log('[sdRetouch] 后处理：放大倍率 ' + upK.toFixed(2) + '× → 细节回贴 ' + strength + ' · 颜色保真 ' + colorStrength + '/' + chromaKeep + (crop ? (' · 选区裁剪 ' + crop.outW + '×' + crop.outH) : '') + ' · 有效步数 ' + effStepsReal.toFixed(1));
  } catch (e) { }
  /* v0.1.0：本地 SD 每次跑完释放 ComfyUI 缓存/模型，避免连续跑图把显存和节点缓存堆满 */
  try { await freeVram(cfg.address); } catch (e) { }
  return {
    ok: true,
    pngBase64: outB64,
    pngs: [outB64],
    count: 1,
    layerName: mdef.label,
    workflowId: 'sd-retouch-v1',
    promptId: null,
    width: odims.width,
    height: odims.height,
    alphaExpected: false,
    engine: 'sd-retouch',
    sdMode: mode,
    sdDenoise: denoise,
    sdSteps: effSteps,
    sdQuality: cfg.quality,
    sdSampler: cfg.sampler,
    sdCfg: cfg.cfg,
    sdMaxSize: cfg._effMaxSize || cfg.maxSize,
    sdUpscale: cfg.quality === 'quality' ? 2 : (cfg.quality === 'hd' ? 4 : 1),
    sdMask: useMask,
    sdDetailKept: detailKept,
    sdControlNet: (typeof cnUsed !== 'undefined' && cnUsed) ? (cnUsed.label + ' · ' + cnUsed.family + ' · ' + cnUsed.model + ' · 权重 ' + cnUsed.weight) : '',
    sdModel: switchedModel || cfg.model || '(当前模型)',
    durationMs: Date.now() - started,
    warnings: []
  };
}

module.exports = { readConfig, writeConfig, getInfo, status, run, MODES, CONFIG_FILE, applyModelSwitch, switchModel, cleanModelName };
