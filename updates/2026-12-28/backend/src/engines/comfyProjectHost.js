// 项目专属 ComfyUI（127.0.0.1:8191）工作流宿主客户端。
// 职责：健康检查、object_info 缓存、UI 工作流→API 转换（含 mtime 缓存）、
// 上传输入图、参数注入、提交任务、轮询结果、取回输出 PNG。
// 只访问 127.0.0.1；引擎不可用或工作流文件变化时明确报错，绝不伪造输出。

const fs = require('node:fs/promises');
const fssync = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
/* v1.8.8 新增：Kandinsky W4A8 图像放大需要分阶段改图（8×=4×+2×，16×=4×+4×）。 */
const { planUpscale, configureUpscaleGraph } = require('../imageUpscale');
const { convertUiWorkflow, collectHashParams } = require('./uiWorkflowConverter');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const WORKFLOW_DIR = path.join(ROOT, 'workflows');
const CONFIG_FILE = path.join(ROOT, 'runtime', 'project-comfy.local.json');

/* v1.8.10：取消/中断。前端点「取消」→ 8177 后端 /v1/interrupt 置位此标志并转发中断到 ComfyUI；
   正在轮询的 runWorkflow/runPromptEnhance 检测到标志立即抛「已取消」错误，前端据此结束等待，
   不再让 UXP 的 fetch 干等到 600 秒超时。 */
let interruptFlag = false;
let currentPromptId = null;
function markInterrupted(promptId) {
  interruptFlag = true;
  if (promptId) currentPromptId = promptId;
}
function clearInterrupt() { interruptFlag = false; currentPromptId = null; }

/* v1.8.20：同图复用上传。张数>1、「重新生成」、批量同一张源图都会把同一份 PNG
   反复传给 ComfyUI（每份 5–8MB），既慢又在 input 目录堆副本。这里按内容 sha1
   记住 ComfyUI 侧的文件名，命中就直接复用。缓存只在进程内，而旧上传只在后端
   启动时清理，所以会话期间条目不会失效（不会指向已被删掉的文件）。 */
const uploadCache = new Map();
function uploadCacheKey(buffer) {
  return crypto.createHash('sha1').update(buffer).digest('hex');
}
function isInterrupted(promptId) {
  return interruptFlag || (currentPromptId && promptId && currentPromptId === promptId);
}

function loadConfig() {
  try {
    const config = JSON.parse(fssync.readFileSync(CONFIG_FILE, 'utf8'));
    if (config.enabled && /^http:\/\/127\.0\.0\.1:\d+$/.test(config.url || '')) return config;
  } catch { /* 配置缺失或未启用视为未配置 */ }
  return null;
}

async function requestJson(url, options) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const nodeErrors = data.node_errors ? Object.entries(data.node_errors).map(([id, err]) => `节点${id}:${err.errors?.map(e => e.message).join(';') || '校验失败'}`).join(' ') : '';
    throw new Error(data.error?.message || data.error || `项目 ComfyUI 返回 HTTP ${response.status}${nodeErrors ? '：' + nodeErrors : ''}`);
  }
  return data;
}

async function check() {
  const config = loadConfig();
  if (!config) return { configured: false, available: false };
  try {
    const stats = await requestJson(`${config.url}/system_stats`);
    return { configured: true, available: true, url: config.url, version: stats.system?.comfyui_version || '未知版本', gpu: stats.devices?.[0]?.name || '未知 GPU' };
  } catch (error) {
    return { configured: true, available: false, url: config.url, error: error.message };
  }
}

// object_info 是转换 widget 字段顺序的依据；缓存 60 秒即可覆盖一次任务周期。
let objectInfoCache = { at: 0, data: null };
async function getObjectInfo(config) {
  if (objectInfoCache.data && Date.now() - objectInfoCache.at < 600000) return objectInfoCache.data;
  const data = await requestJson(`${config.url}/object_info`);
  objectInfoCache = { at: Date.now(), data };
  return data;
}

function listManifests() {
  if (!fssync.existsSync(WORKFLOW_DIR)) return [];
  return fssync.readdirSync(WORKFLOW_DIR, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => path.join(WORKFLOW_DIR, entry.name, 'manifest.json'))
    .filter(file => fssync.existsSync(file))
    .map(file => JSON.parse(fssync.readFileSync(file, 'utf8')));
}

// UI 工作流按文件修改时间缓存转换结果：煜宸在 8191 页面改完保存后，
// 下一次任务自动使用新版，无需重启后端。
const convertedCache = new Map();
async function loadConvertedWorkflow(config, manifest) {
  /* v1.8.8：作者 0.4.2 的「图像放大 / 透明留白扩图」交付的是固定 API 图（workflowApi），
     不需要 object_info 转换；旧工作流仍走 workflowUi 转换，两边互不干扰。 */
  const workflowPath = manifest.workflowApi || manifest.workflowUi;
  const uiPath = path.resolve(ROOT, workflowPath);
  if (!uiPath.startsWith(ROOT + path.sep)) throw new Error(`工作流路径越界：${workflowPath}`);
  const stat = await fs.stat(uiPath);
  // 缓存 key 用工作流文件路径：三合一的三个功能共用 manifest.id 但 workflowUi 不同，
  // 只按 id 缓存会串图（移除/重绘/扩图互相拿到对方的执行图）。
  const cacheKey = `${manifest.id}|${workflowPath}`;
  const cached = convertedCache.get(cacheKey);
  if (cached && cached.mtimeMs === stat.mtimeMs) return cached;
  const ui = JSON.parse(await fs.readFile(uiPath, 'utf8'));
  const { prompt, warnings } = manifest.workflowApi
    ? { prompt: ui, warnings: [] }
    : convertUiWorkflow(ui, await getObjectInfo(config));
  const entry = { mtimeMs: stat.mtimeMs, prompt, warnings };
  convertedCache.set(cacheKey, entry);
  return entry;
}

function validateManifest(manifest) {
  /* v1.8.8：固定 API 工作流（workflowApi）没有 UI 图，不能强制 workflowUi。 */
  const required = ['id', 'title', 'output'];
  if (!manifest.workflowApi) required.push('workflowUi');
  const missing = required.filter(key => !manifest[key]);
  if (missing.length) throw new Error(`工作流清单 ${manifest.id || '(未知)'} 缺少字段：${missing.join('、')}`);
  if (manifest.inputs?.image && !manifest.inputs.image.nodeId) throw new Error(`工作流清单 ${manifest.id} 声明了输入图但未指定节点。`);
  if (manifest.prompt && !manifest.prompt.nodeId && !manifest.prompt.targets?.length) throw new Error(`工作流清单 ${manifest.id} 声明了提示词但未指定节点。`);
  if (!manifest.output.nodeId) throw new Error(`工作流清单 ${manifest.id} 未声明输出节点。`);
}

/* 三合一切换：若 manifest 声明了 functions，且请求带 params.function，
   则把基础 manifest 投影成对应功能的特化视图（workflowUi / 输入 / 输出 /
   提示词节点 / 参数集），其余逻辑完全复用。未指定 function 时用
   manifest.defaultFunction 或第一个功能，保证旧调用不报错。 */
function resolveFunctionView(manifest, params) {
  let view, functionName = null;
  if (manifest.functions && typeof manifest.functions === 'object') {
    const names = Object.keys(manifest.functions);
    const requested = params && params.function;
    functionName = names.includes(requested) ? requested : (manifest.defaultFunction || names[0]);
    const fn = manifest.functions[functionName];
    view = JSON.parse(JSON.stringify(manifest));
    if (fn.workflowUi) view.workflowUi = fn.workflowUi;
    if (fn.inputNode) view.inputs = { image: { ...(manifest.inputs?.image || {}), nodeId: fn.inputNode, field: 'image', required: true } };
    if (fn.outputNode) view.output = { ...(manifest.output || {}), nodeId: fn.outputNode };
    if (fn.seedNode) view.seed = { nodeId: fn.seedNode, field: (manifest.seed?.field || 'noise_seed') };
    if (fn.promptNode) view.prompt = { nodeId: fn.promptNode, field: fn.promptField || 'Text', required: true };
    else delete view.prompt;
    if (Array.isArray(fn.parameters)) view.parameters = fn.parameters;
    /* v0.8.8：参考图槽位是功能视图级配置（目前只有局部重绘支持）。
       上面 view.inputs 会被整块重建，所以把 refImages 单独提升到视图上。 */
    if (fn.refImages) view.refImages = fn.refImages;
    // 避免视图被再次当作三合一解析
    view.__functionName = functionName;   // v1.1.19：# 参数回传时定位功能视图
    delete view.functions;
  } else {
    view = JSON.parse(JSON.stringify(manifest));
  }
  /* v1.9.68：工作流变体（例如换装加速 LoRA：18G GH孤海 加速 / 1.3G 6步加速）。
     变体值可由请求 params 或状态文件指定，只切换 workflowUi，不拆成多个功能区。 */
  if (view.variants && typeof view.variants === 'object') {
    const v = view.variants;
    let val = params && params[v.param];
    if ((val === undefined || val === null || val === '') && v.stateFile) {
      try { const st = JSON.parse(fssync.readFileSync(path.join(ROOT, v.stateFile), 'utf8')); val = st && st[v.param]; } catch { }
    }
    if (!val || !v.options || !v.options[val]) val = v.default;
    const opt = v.options && v.options[val];
    if (opt && opt.workflowUi) view.workflowUi = opt.workflowUi;
    view.__variant = val;
    delete view.variants;
  }
  return { manifest: view, functionName };
}


/* v1.1.19：# 前缀节点参数（面板「工作流参数」区）。
   缓存键含工作流文件 mtime/大小：用户在 8191 的 ComfyUI 里给节点标题加 # 并保存后，
   重新拉一次清单即可拿到新参数，不需要重启后端。 */
const hashParamsCache = new Map();

function hashSkipKeys(view) {
  const keys = new Set();
  const add = (nodeId, field) => { if (nodeId != null && field) keys.add(`${nodeId}:${field}`); };
  if (view.inputs?.image) add(view.inputs.image.nodeId, view.inputs.image.field);
  for (const slot of view.inputs?.images || []) add(slot.nodeId, slot.field);
  if (view.prompt) {
    const targets = view.prompt.targets?.length ? view.prompt.targets : [view.prompt];
    for (const target of targets) add(target.nodeId, target.field);
  }
  if (view.seed) add(view.seed.nodeId, view.seed.field);
  if (view.output) add(view.output.nodeId, view.output.field);
  for (const def of view.parameters || []) add(def.nodeId, def.field);
  return keys;
}

async function hashParamsForView(view) {
  if (!view || !view.workflowUi) return [];
  const uiPath = path.resolve(ROOT, view.workflowUi);
  if (!uiPath.startsWith(ROOT + path.sep)) return [];
  let stat = null;
  try { stat = fssync.statSync(uiPath); } catch (error) { return []; }
  const cacheKey = `${view.workflowUi}|${stat.mtimeMs}|${stat.size}`;
  if (hashParamsCache.has(cacheKey)) return hashParamsCache.get(cacheKey);
  let params = [];
  try {
    const config = loadConfig();
    if (!config) return [];
    const ui = JSON.parse(fssync.readFileSync(uiPath, 'utf8'));
    const objectInfo = await getObjectInfo(config);
    params = collectHashParams(ui, objectInfo, hashSkipKeys(view));
  } catch (error) {
    params = [];
  }
  hashParamsCache.set(cacheKey, params);
  return params;
}

async function hashParamsFor(manifest, functionName) {
  if (!functionName) {
    const view = JSON.parse(JSON.stringify(manifest));
    delete view.functions;
    return hashParamsForView(view);
  }
  const { manifest: view } = resolveFunctionView(manifest, { function: functionName });
  return hashParamsForView(view);
}

/* 按需取某个工作流（可指定功能视图）的 # 节点参数 */
async function hashParamsForManifest(manifest, functionName) {
  if (!manifest) return [];
  try {
    return await hashParamsFor(manifest, functionName || null);
  } catch (error) {
    return [];
  }
}

async function manifestHashParams(manifest) {
  const out = { default: await hashParamsFor(manifest, null) };
  for (const fn of Object.keys(manifest.functions || {})) out[fn] = await hashParamsFor(manifest, fn);
  return out;
}

/* v1.8.57：写优化器节点的某个字段。
   画布上 api_key / api_base_url / model 可能是「独立字符串节点 → 连线进优化器」
   （用户在 ComfyUI 里把阿里地址 / Key / 模型名做成了 PrimitiveString 节点）。
   这种情况下 node.inputs[field] 是 [源节点id, 槽位] 的连线数组，直接赋字符串虽然
   能跑通，但等于把连线剪断。这里优先顺着连线找到源节点、改它的字符串值；
   找不到源节点（连线来自图外或被删）才退回直接写字面量。 */
function setOptimizerField(next, node, field, value) {
  const current = node.inputs[field];
  if (Array.isArray(current) && current.length >= 1) {
    const src = next[String(current[0])];
    if (src && src.inputs && typeof src.inputs === 'object' && !Array.isArray(src.inputs)) {
      const key = Object.prototype.hasOwnProperty.call(src.inputs, 'value')
        ? 'value'
        : Object.keys(src.inputs).find(k => typeof src.inputs[k] === 'string');
      if (key) { src.inputs[key] = value; return 'linked'; }
    }
  }
  node.inputs[field] = value;
  return 'direct';
}

/* v1.8.57：把设置里的「增强方式 / API Key / 接口地址 / 模型型号」同步到图里
   所有 QwenImagePromptOptimizer 节点，返回被改动的节点数。
   method==='API' 时写入三项；否则切回本地模型并清空三项，避免残留旧密钥。 */
function applyOptimizerEnhance(next, cfg, objectInfo, manifest) {
  if (!cfg || typeof cfg !== 'object' || !next || typeof next !== 'object') return 0;
  /* 2026-12-28：manifest 声明 peEnhanceInject=false 的工作流（如 Qwen全能编辑
     shuaihu-qwen21-all-v1）PE 走工作流内本地模型参数，后端设置页 moss-enhance /
     enhanceApi 不得覆盖其 QwenImagePromptOptimizer 节点（此前被覆盖成 API+deepseek
     扩写导致选区重绘变脸）。未声明该标志的工作流（洗图区等）行为不变。 */
  if (manifest && manifest.peEnhanceInject === false) {
    console.error(`[comfyProjectHost] ${manifest.id || 'workflow'} peEnhanceInject=false，跳过 PE 增强覆盖注入，走工作流内本地模型参数。`);
    return 0;
  }
  const method = cfg.method === 'API' ? 'API' : '本地模型';
  const schema = objectInfo?.QwenImagePromptOptimizer?.input?.required || {};
  const optionsOf = name => (Array.isArray(schema[name]?.[0]) ? schema[name][0] : []);
  let touched = 0;
  for (const node of Object.values(next)) {
    if (!node || node.class_type !== 'QwenImagePromptOptimizer' || !node.inputs) continue;
    node.inputs['增强方式'] = method;
    setOptimizerField(next, node, 'api_key', method === 'API' ? String(cfg.apiKey || '') : '');
    setOptimizerField(next, node, 'api_base_url', method === 'API' ? String(cfg.apiBaseUrl || '') : '');
    setOptimizerField(next, node, 'model', method === 'API' ? String(cfg.model || '') : '');
    /* 本地模型方式下，设置页填的三个 GGUF 模型名也一并同步（只在当前主机可选项内才写）。 */
    if (method === '本地模型' && cfg.localModels) {
      for (const [field, key] of [['文生图模型', 't2i'], ['图生图模型', 'i2i'], ['视觉模型', 'vision']]) {
        const wanted = String(cfg.localModels[key] || '').trim();
        if (wanted && optionsOf(field).includes(wanted)) node.inputs[field] = wanted;
      }
    }
    touched++;
  }
  return touched;
}

function injectInputs(prompt, manifest, { imageName, refNames, promptText, outputPrefix, params, enhance, mossEnhance, objectInfo, canvas, upscalePlan, cutout }) {
  const next = JSON.parse(JSON.stringify(prompt));
  if (manifest.inputs?.image?.nodeId) {
    const imageNode = next[String(manifest.inputs.image.nodeId)];
    if (!imageNode) throw new Error(`工作流 ${manifest.id} 的输入图节点 ${manifest.inputs.image.nodeId} 不存在；请重新导出工作流并更新清单。`);
    imageNode.inputs[manifest.inputs.image.field] = imageName;
  }
  // 参考图槽位（Edit-V01 / API 编辑等）：有图则新建 LoadImage 节点并接到清单声明的目标。
  // v1.8.4：除旧 encoder/batch 字段外，支持 targets:[{nodeId,field},...]——
  // API 编辑工作流只有 DapaoGPTImage25AllroundNode 一个图入口节点（🖼️ 图像1..16），
  // 没有 BatchImagesNode，旧写法会直接抛「目标节点缺失」。
  if (manifest.inputs?.images?.length) {
    manifest.inputs.images.forEach((slot, i) => {
      const provided = Array.isArray(refNames) && refNames[i];
      const targets = (Array.isArray(slot.targets) && slot.targets.length)
        ? slot.targets
        : [slot.encoder, slot.batch].filter(Boolean).map(s => ({ nodeId: s.nodeId, field: s.field }));
      const nodes = targets.map(t => next[String(t.nodeId)]);
      if (nodes.some(n => !n)) throw new Error(`工作流 ${manifest.id} 的参考图槽位 ${slot.slot} 目标节点缺失；请重新导出工作流并更新清单。`);
      if (provided) {
        const nodeId = `90${i + 1}`;
        next[nodeId] = { class_type: 'LoadImage', inputs: { image: provided }, _meta: { title: `SHUAIHU 参考图 ${slot.slot}` } };
        targets.forEach((t, k) => { nodes[k].inputs[t.field] = [nodeId, 0]; });
      } else {
        targets.forEach((t, k) => { delete nodes[k].inputs[t.field]; });
      }
    });
  }
  /* v0.8.8 局部重绘「指定物品迁移」：功能视图级 refImages 配置。
     v1.8.4：TextEncodeQwenImage21GH 实际支持 image_01..image_10，旧代码只取 names[0]
     并全接 image_02 —— 用户加 3 张参考图也只有 1 张进工作流。现在按参考图数量逐张
     新建 LoadImage 节点，依次接 image_02、image_03、image_04… 没有参考图时仍完全不注入。 */
  if (manifest.refImages && Array.isArray(refNames) && refNames.length) {
    const cfg = manifest.refImages;
    const names = refNames.slice(0, cfg.max || 1);
    const targets = Array.isArray(cfg.targets) ? cfg.targets : [];
    names.forEach((name, i) => {
      const nodeId = `981${i + 1}`;
      next[nodeId] = { class_type: 'LoadImage', inputs: { image: name }, _meta: { title: `SHUAIHU 局部重绘参考图${i + 1}` } };
      /* 优先使用清单里第 i 个 target；没写够时从第一个 target 的字段递增编号兜底 */
      const base = targets[i] || targets[0];
      if (!base) return;
      const field = (targets[i] || i === 0)
        ? base.field
        : base.field.replace(/(\d+)(\D*)$/, (_m, num, tail) => String(Number(num) + i).padStart(num.length, '0') + tail);
      const encoderNode = next[String(base.nodeId)];
      if (!encoderNode) throw new Error(`工作流 ${manifest.id} 的参考图目标节点 ${base.nodeId} 不存在；请重新导出工作流并更新清单。`);
      encoderNode.inputs[field] = [nodeId, 0];
    });
  }
  /* v0.8.81：MOSS 洗图等「反推型」工作流的提示词是可选的
     （manifest.prompt.required=false），其提示词节点自带忠实重建兜底词，
     画面描述由工作流内部反推节点生成。面板留空时后端会收到空串，
     若照样写进去会把兜底词清成空、破坏洗图链路。此处跳过注入，
     保留工作流 JSON 里保存的默认值。其它必填提示词的工作流不受影响。 */
  const optionalPromptEmpty = manifest.prompt && manifest.prompt.required === false && promptText === '';
  if (manifest.prompt && promptText !== undefined && !optionalPromptEmpty) {
    const targets = manifest.prompt.targets?.length ? manifest.prompt.targets : [manifest.prompt];
    for (const target of targets) {
      const promptNode = next[String(target.nodeId)];
      if (!promptNode) throw new Error(`工作流 ${manifest.id} 的提示词节点 ${target.nodeId} 不存在；请重新导出工作流并更新清单。`);
      promptNode.inputs[target.field] = promptText;
    }
  }
  /* v0.8.43 抽卡修复：工作流里不止一个 RandomNoise。
     三合一「重绘」除 seedNode 267 外还有 RandomNoise[319]（noise_seed 写死
     119488679789325）供给采样器 316；原来只随机化 267，导致几次生成的噪声
     高度重合、多张候选看起来一样。这里对所有噪声节点逐个注入独立随机种子，
     不动工作流 JSON、不动清单、不动模型与采样参数。 */
  /* v1.0.9：任务卡「种子模式＝固定」时跳过随机注入，使用工作流 JSON 里保存的种子。 */
  const seedModeFixed = params && (params.seedMode === 'fixed' || params.seedMode === true);
  const freshNoiseSeed = () => Number(BigInt(`0x${crypto.randomBytes(6).toString('hex')}`));
  /* v1.8.82：面板「复用全部参数与种子」会带 fixedSeed —— 所有噪声节点都由它派生，
     既能原样复现一张图，又不会像写死同一个值那样让多个噪声节点完全重合。 */
  const rawFixed = params ? params.fixedSeed : undefined;
  const fixedSeed = (rawFixed !== undefined && rawFixed !== null && rawFixed !== '' && Number.isFinite(Number(rawFixed)))
    ? (Number(rawFixed) >>> 0) : null;
  let fixedSeedCursor = 0;
  const nextNoiseSeed = () => (fixedSeed !== null ? ((fixedSeed + (fixedSeedCursor++) * 7919) >>> 0) : freshNoiseSeed());
  if (fixedSeed !== null || !seedModeFixed) {
    if (manifest.seed) {
      const seedNode = next[String(manifest.seed.nodeId)];
      if (seedNode) seedNode.inputs[manifest.seed.field] = nextNoiseSeed();
    }
    for (const node of Object.values(next)) {
      if (!node || !node.inputs || typeof node.inputs !== 'object') continue;
      if (node.class_type === 'RandomNoise' ||
          Object.prototype.hasOwnProperty.call(node.inputs, 'noise_seed')) {
        node.inputs.noise_seed = nextNoiseSeed();
      }
    }
  }
  for (const def of manifest.parameters || []) {
    // 清单里声明的 default 作为兜底：面板没传该参数时也能保持工作流预期值。
    let raw = params ? params[def.id] : undefined;
    if (raw === undefined && def.default !== undefined) raw = def.default;
    if (raw === undefined) continue;
    const node = next[String(def.nodeId)];
    if (!node) throw new Error(`工作流 ${manifest.id} 的参数节点 ${def.nodeId} 不存在；请重新导出工作流并更新清单。`);
    let value;
    if (def.type === 'boolean') {
      value = raw === true || raw === 'true';
    } else if (def.type === 'float' || def.type === 'integer') {
      value = Number(raw);
      const min = def.min ?? -Infinity;
      const max = def.max ?? Infinity;
      if (!Number.isFinite(value) || value < min || value > max) throw new Error(`参数 ${def.id}（${def.field}）必须是 ${min}–${max} 之间的数字。`);
      if (def.type === 'integer' && !Number.isInteger(value)) throw new Error(`参数 ${def.id}（${def.field}）必须是整数。`);
    } else if (def.type === 'enum') {
      if (!def.options.includes(raw)) throw new Error(`参数 ${def.id}（${def.field}）的值不在可选项中。`);
      value = raw;
    } else if (def.type === 'string') {
      value = String(raw);
      if (def.maxLength && value.length > def.maxLength) throw new Error(`参数 ${def.id}（${def.field}）超过 ${def.maxLength} 字符上限。`);
    } else throw new Error(`工作流清单声明了未知参数类型：${def.type}`);
    node.inputs[def.field] = value;
  }
  /* driftfix2（2026-12-28 全图漂移）：Qwen全能 aspect 仅文生图生效。
     文生图持久化的 16:9 被全图指令改图继承时，输入 1080x1440 出 2560x1440，
     贴回 cover 裁切重影（0aee8317 内嵌提交图证实 1665 比例=16:9）。
     非文生图（扩图/创成开，或忽略输入图关）强制 1665 原始比例，对齐指令改图区；
     插件 main.js 同步强制，此处后端兜底（旧插件也生效）。 */
  if (manifest.id === 'shuaihu-qwen21-all-v1' && next['1665'] && next['1665'].inputs) {
    const truthy = v => v === true || v === 'true';
    const t2i = params && truthy(params.ignoreInput) && !truthy(params.enableOutpaint) && !truthy(params.enableRemoveRedraw);
    if (!t2i && next['1665'].inputs['比例'] !== '原始比例') {
      console.error(`[comfyProjectHost] qwen21-all 非文生图，1665 比例 ${next['1665'].inputs['比例']} 强制改回原始比例（driftfix2 防全图漂移）。`);
      next['1665'].inputs['比例'] = '原始比例';
    }
  }
  /* v1.9.121：文生图区「图像反推」开关。params.imgReverse=true 时把用户采集的参考图
     （作为主图上传来，imageName）写进工作流里被旁路的 LoadImage[loadNodeId]，接到
     QwenImagePromptOptimizer[optimizerNodeId] 的 图像_01，并把 ComfySwitchNode[switchNodeId]
     切到 true（走优化器而不是原始提示词直通）。优化器按自己的规则判断：
     有图且无提示词 → 图像反推（REVERSE_SYSTEM_PROMPT）；有图且有提示词 → 图生图增强。
     必须放在 parameters 循环之后：面板平时下发 polish=false（关闭旧润色），
     这里以图像反推开关为准强制打开。 */
  if (manifest.reverseImage && params && (params.imgReverse === true || params.imgReverse === 'true')) {
    const cfg = manifest.reverseImage;
    if (!imageName) throw new Error('图像反推需要先添加一张参考图（当前图层 / 整张画布 / 本地选图）。');
    const loadId = String(cfg.loadNodeId || '96');
    next[loadId] = { class_type: 'LoadImage', inputs: { image: imageName }, _meta: { title: 'SHUAIHU 文生图参考图' } };
    const opt = next[String(cfg.optimizerNodeId)];
    if (!opt || !opt.inputs) throw new Error(`工作流 ${manifest.id} 的图像反推优化器节点 ${cfg.optimizerNodeId} 不存在；请重新导出工作流并更新清单。`);
    opt.inputs[cfg.optimizerField || '图像_01'] = [loadId, 0];
    const sw = next[String(cfg.switchNodeId)];
    if (!sw || !sw.inputs) throw new Error(`工作流 ${manifest.id} 的图像反推开关节點 ${cfg.switchNodeId} 不存在；请重新导出工作流并更新清单。`);
    sw.inputs[cfg.switchField || 'switch'] = true;
  }
  /* v1.1.19：应用面板回传的 # 节点参数。
     载荷形态：params.hash = { "工作流id|功能": { "节点id.字段名": 值 } }。
     清单已控制的字段（主图 / 提示词 / 种子 / 输出 / 既有参数）在采集阶段就被跳过，
     这里不会出现双写。 */
  /* v1.8.21：清单 prunedBranches —— 某个参数为假时，把只服务于它的分支整条剪掉。
     API 编辑用得上：polish=false 时提示词由 DF_Text_Box 直通，增强器[141] /
     Any Switch[137] / 展示节点[142] 的结果其实没人用；可 ComfyUI 会解析 Any Switch
     的全部输入 → 增强器照样执行，既多一次第三方 DashScope 请求（key 失效时整张图直接失败），
     又白等几秒。剪掉后执行图与原图等价。 */
  for (const rule of manifest.prunedBranches || []) {
    if (!rule || !rule.param) continue;
    let raw = params ? params[rule.param] : undefined;
    if (raw === undefined) {
      const def = (manifest.parameters || []).find(d => d.id === rule.param);
      raw = def ? def.default : undefined;
    }
    if (raw === undefined) continue;
    const truthy = raw === true || raw === 'true';
    const shouldPrune = rule.when === 'true' ? truthy : !truthy;
    if (!shouldPrune) continue;
    for (const id of rule.nodes || []) delete next[String(id)];
    for (const ref of rule.rewire || []) {
      const node = next[String(ref.nodeId)];
      if (!node) continue;
      for (const field of ref.drop || []) delete node.inputs[field];
    }
  }
  const hashPayload = params && params.hash && typeof params.hash === 'object' ? params.hash : null;
  if (hashPayload) {
    const fnKey = String(manifest.__functionName || '');
    const group = hashPayload[`${manifest.id}|${fnKey}`] || hashPayload[`${manifest.id}|`] || null;
    if (group && typeof group === 'object') {
      for (const [key, value] of Object.entries(group)) {
        const m = /^n(\d+)\.(.+)$/.exec(key);
        if (!m) continue;
        const node = next[m[1]];
        if (!node) continue;
        let v = value;
        const current = node.inputs[m[2]];
        if (typeof current === 'number' && typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) v = Number(v);
        else if (typeof current === 'boolean' && typeof v === 'string') v = (v === 'true' || v === '1');
        node.inputs[m[2]] = v;
      }
    }
  }
  // 提示词增强（SHUAIHU V03）：由 config/prompt-enhance.json 驱动，动态接入优化器节点。
  // 未启用时工作流保持「原始提示词 → 编码器」直通，优化器根本不入图，也不会加载 GGUF / 请求外部 API。
  if (manifest.promptEnhance && enhance && manifest.peEnhanceInject !== false) {
    const pe = manifest.promptEnhance;
    const target = next[String(pe.targetNodeId)];
    if (!target) throw new Error(`工作流 ${manifest.id} 的提示词增强目标节点 ${pe.targetNodeId} 不存在。`);
    const apiReady = enhance.apiKey && enhance.apiBaseUrl && enhance.model;
    const useEnhancer = enhance.enabled === true && (enhance.method === 'API' ? Boolean(apiReady) : true);
    if (useEnhancer) {
      const oid = '9801';
      const schema = objectInfo?.QwenImagePromptOptimizer?.input?.required || {};
      const comboOptions = name => (Array.isArray(schema[name]?.[0]) ? schema[name][0] : []);
      const pick = (name, configured) => {
        const options = comboOptions(name);
        if (configured && options.includes(configured)) return configured;
        return options[0] || '';
      };
      next[oid] = {
        class_type: 'QwenImagePromptOptimizer',
        inputs: {
          '用户提示词': typeof promptText === 'string' ? promptText : '',
          '文生图模型': pick('文生图模型', enhance.localModels?.t2i),
          '图生图模型': pick('图生图模型', enhance.localModels?.i2i),
          '视觉模型': pick('视觉模型', enhance.localModels?.vision),
          '输出语言': '自动',
          '透明背景': false,
          '种子值': 0,
          '种子模式': '固定',
          '卸载模型': '自动',
          // ↓ 这四项即 ComfyUI 节点红框里的可改参数，全部来自插件设置
          '增强方式': enhance.method === 'API' ? 'API' : '本地模型',
          'api_key': enhance.method === 'API' ? String(enhance.apiKey || '') : '',
          'api_base_url': enhance.method === 'API' ? String(enhance.apiBaseUrl || '') : '',
          'model': enhance.method === 'API' ? String(enhance.model || '') : ''
        },
        _meta: { title: 'SHUAIHU 提示词增强' }
      };
      target.inputs[pe.targetField] = [oid, 0];
    }
  }
  /* v1.0.9：设置页「提示词增强」的 API 四项参数同步到工作流里已启用的
     QwenImagePromptOptimizer 节点（MOSS 文生图 [51] / MOSS 洗图 [439]）；
     不再依赖工作流 JSON 里保存的值，设置里改完保存即生效。
     v1.8.57：改走 applyOptimizerEnhance，画布上用字符串节点连线进来的也能同步。 */
  const syncApi = params && params.enhanceApi;
  if (syncApi && syncApi.method === 'API' && syncApi.apiKey && syncApi.apiBaseUrl && syncApi.model) {
    applyOptimizerEnhance(next, syncApi, objectInfo, manifest);
  }
  /* v1.8.36 / v1.8.39：MOSS 洗图区增强配置。独立于上面的面板 enhanceApi，
     覆盖工作流里所有的 QwenImagePromptOptimizer 节点（MOSS 洗图 / MOSS 文生图 /
     三合一移除等），让设置菜单里的「MOSS 洗图区增强」分区改完保存即生效。
     增强方式选「本地模型」时同样强制切换（清空 API 三项），选「API」时写入三项。
     v1.8.39：不再按 manifest.id 限定 moss-xitu，靠遍历节点决定是否覆盖——
     没有 QwenImagePromptOptimizer 节点的工作流自动跳过，不受影响。 */
  if (mossEnhance && mossEnhance.enabled !== false) {
    applyOptimizerEnhance(next, mossEnhance, objectInfo, manifest);
  }
  /* v1.1.0：枚举字段运行时校正。工作流 JSON 保存的模型/比例名可能来自另一台主机
     （例如精修衣服 [1218] 与 API 编辑 [141] 的 TE_Qwen_Image_2_1_Prompt_Enhancer
     保存了 8188 上的 Qwen3.5 模型名，8191 上并不存在），ComfyUI 会在 /prompt 阶段
     以 Prompt outputs failed validation 拒绝整个任务。这里按 8191 实时 object_info
     把不在可选项里的字符串回退到第一项并打印日志；不修改 F 盘工作流文件。 */
  let sanitized = 0;
  for (const node of Object.values(next)) {
    if (!node || !node.class_type || !node.inputs || typeof node.inputs !== 'object') continue;
    const schema = objectInfo && objectInfo[node.class_type];
    if (!schema || !schema.input) continue;
    const defs = Object.assign({}, schema.input.required || {}, schema.input.optional || {});
    for (const [field, def] of Object.entries(defs)) {
      if (!Object.prototype.hasOwnProperty.call(node.inputs, field)) continue;
      const value = node.inputs[field];
      if (typeof value !== 'string' || !Array.isArray(def) || !Array.isArray(def[0])) continue;
      // 动态图片/文件列表（image_upload 等）由上传接口实时填充，不能按旧快照回退
      const defOpts = def[1] && typeof def[1] === 'object' ? def[1] : {};
      if (defOpts.image_upload || defOpts.file_upload || defOpts.api_upload) continue;
      const options = def[0];
      if (!options.length || options.includes(value)) continue;
      node.inputs[field] = options[0];
      sanitized++;
      console.error(`[comfyProjectHost] 校正节点 [${node._meta && node._meta.id || '?'}] ${node.class_type}.${field}：${value} → ${options[0]}（原值不在当前主机可选项中）`);
    }
  }
  if (sanitized) console.error(`[comfyProjectHost] 已校正 ${sanitized} 项枚举值，避免 Prompt outputs failed validation。`);

  /* v1.8.8 新增功能①：Kandinsky W4A8 图像放大。
     8×/16× 在原 API 图上动态追加第二级放大与颜色匹配节点；2×/4× 只改参数。 */
  /* v1.8.33：只有清单声明了 upscale 配置的（Kandinsky）才是「节点 4/9/5 的分阶段放大」；
     SEEDVR2 高清放大是另一套 UI 图，倍率走 parameters.scale，绝不能进这里。 */
  if (manifest.kind === 'image-upscale' && manifest.upscale) {
    const plan = upscalePlan || planUpscale(params?.factor, params?.creativity);
    configureUpscaleGraph(next, plan.stages, manifest.upscale.secondColorMatch === true, plan.resize);
  }
  /* v1.8.8 新增功能②预留：按百分比扩图清单的 canvas 字段写入四边像素。 */
  if (manifest.canvas) {
    const node = next[String(manifest.canvas.nodeId)];
    if (!canvas || !node) throw new Error(`工作流 ${manifest.id} 缺少扩图画布设置。`);
    for (const [side, field] of Object.entries(manifest.canvas.fields)) node.inputs[field] = canvas[side];
  }
  /* v1.8.9 新增功能：移除背景（Qwen RMBG）。kind=background-cutout 的固定 API 图
     （workflow-api.json）：需要缩放时启用 ImageScale[910] 并把编码器的 images.image_1
     改指向缩放结果；尺寸一致时删掉 910 直接用原图，并注入可选固定种子。 */
  if (manifest.kind === 'background-cutout') {
    if (!cutout) throw new Error('缺少移除背景采样尺寸。');
    if (Number.isSafeInteger(cutout.seed) && manifest.seed) next[String(manifest.seed.nodeId)].inputs[manifest.seed.field] = cutout.seed;
    if (cutout.width !== cutout.sourceWidth || cutout.height !== cutout.sourceHeight) {
      const scaleNode = next['910'];
      if (!scaleNode) throw new Error(`工作流 ${manifest.id} 的缩放节点 910 不存在。`);
      Object.assign(scaleNode.inputs, { width: cutout.width, height: cutout.height });
      const enc = next['485'];
      if (enc && enc.inputs) enc.inputs['images.image_1'] = ['910', 0];
    } else {
      delete next['910'];
    }
  }

  const outputNode = next[String(manifest.output.nodeId)];
  if (!outputNode) throw new Error(`工作流 ${manifest.id} 的输出节点 ${manifest.output.nodeId} 不存在；请重新导出工作流并更新清单。`);
  if (manifest.output.filenamePrefixField) outputNode.inputs[manifest.output.filenamePrefixField] = outputPrefix;
  // 动态组合框（如 SaveImageAdvanced 的 format）的子参数名不在 object_info 里，
  // UI 格式也无法表达；由清单显式固定，随工作流版本一起验收。
  for (const override of manifest.overrides || []) {
    const node = next[String(override.nodeId)];
    if (!node) throw new Error(`工作流 ${manifest.id} 的覆盖节点 ${override.nodeId} 不存在；请重新导出工作流并更新清单。`);
    Object.assign(node.inputs, override.inputs);
  }
  /* v1.9.88：清单 dropInputs —— 断开指定可选输入（例如 LoadImageGoohai 的遮罩输出
     在没有手绘遮罩时全为 0，会让图像颜色匹配节点跳过整张图；断开后按整图校色）。 */
  for (const rule of manifest.dropInputs || []) {
    const node = next[String(rule.nodeId)];
    if (!node || !node.inputs) continue;
    for (const field of rule.fields || []) delete node.inputs[field];
  }
  return next;
}

/* v1.9.3：任务是否还在 ComfyUI 的队列里（排队中或执行中）。
   返回 true=还在队列里；false=队列和历史里都找不到（任务丢了）；
   null=队列本身查不到（ComfyUI 刚重启等），不据此判失败。 */
async function isPromptQueued(config, promptId) {
  try {
    const queue = await requestJson(`${config.url}/queue`);
    const lists = [].concat(queue?.queue_running || [], queue?.queue_pending || [], queue?.running || [], queue?.pending || []);
    for (const item of lists) {
      const id = Array.isArray(item) ? item[1] : (item && (item.prompt_id || item[1]));
      if (id && String(id) === String(promptId)) return true;
    }
    return false;
  } catch { return null; }
}

/* v1.9.3：把 ComfyUI 的执行异常翻译成人话。显存不足单独点出来——
   用户看到「超时」时真正的原因往往是显存爆了，混在一起就永远查不清。 */
function describeFailure(detail, prefix) {
  const raw = String(detail?.exception_message || '未知执行错误');
  const node = `（节点 ${detail?.node_id || '?'} ${detail?.node_type || ''}）`;
  const oom = /out of memory|outofmemory|cuda error|allocation|显存/i.test(raw);
  const tail = oom ? ' —— 这是显存不足：请降低分辨率/张数，或先在设置里「释放显存」后重试。' : '';
  return `${prefix}：${raw}${node}${tail}`;
}

async function runWorkflow(rawManifest, { png, refImages, promptText, params, enhance, mossEnhance, canvas, upscalePlan, cutout, timeoutMs = 600000 }) {
  const { manifest, functionName } = resolveFunctionView(rawManifest, params);
  if (functionName) console.error(`[comfyProjectHost] 三合一功能切换 → ${functionName}（${rawManifest.id}）`);
  validateManifest(manifest);
  const config = loadConfig();
  if (!config) throw new Error('项目 ComfyUI 未配置：请在 runtime/project-comfy.local.json 启用 127.0.0.1:8191。');
  /* v1.8.12：在上传/转换开始前清掉上一次遗留的中断标志。
     旧版在 /prompt 提交后才 clearInterrupt()，用户在上传阶段点「取消」
     会被这次 clear 抹掉，后端继续排队跑完整张图，前端一直转圈。 */
  clearInterrupt();
  const token = crypto.randomUUID().slice(0, 8);
  const upload = async (buffer, name) => {
    /* v1.8.5：参考图可能是 JPG/WEBP/BMP/GIF，按真实文件头决定上传后缀与 MIME。
       旧版全部写成 .png + image/png，ComfyUI 会把 JPG 数据存成 .png，
       部分节点加载时报错。主图本来就是 PNG，嗅探后仍是 .png。 */
    let ext = 'png'; let mime = 'image/png';
    if (buffer.length >= 3 && buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF) { ext = 'jpg'; mime = 'image/jpeg'; }
    else if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') { ext = 'webp'; mime = 'image/webp'; }
    else if (buffer.length >= 2 && buffer[0] === 0x42 && buffer[1] === 0x4D) { ext = 'bmp'; mime = 'image/bmp'; }
    else if (buffer.length >= 6 && buffer.subarray(0, 3).toString('ascii') === 'GIF') { ext = 'gif'; mime = 'image/gif'; }
    const realName = name.replace(/\.[^.]+$/, '.' + ext);
    const cacheKey = uploadCacheKey(buffer);
    const cached = uploadCache.get(cacheKey);
    if (cached) return cached;
    const form = new FormData();
    form.append('image', new Blob([buffer], { type: mime }), realName);
    form.append('overwrite', 'true');
    const uploaded = await requestJson(`${config.url}/upload/image`, { method: 'POST', body: form });
    const finalName = uploaded.subfolder ? `${uploaded.subfolder}/${uploaded.name}` : (uploaded.name || realName);
    uploadCache.set(cacheKey, finalName);
    return finalName;
  };
  let imageName;
  if (png) imageName = await upload(png, `shuaihu-${manifest.id}-${token}.png`);
  let refNames;
  if (Array.isArray(refImages) && refImages.length) {
    refNames = [];
    for (let i = 0; i < refImages.length; i++) refNames.push(await upload(refImages[i], `shuaihu-${manifest.id}-ref${i + 1}-${token}.png`));
  }
  const { prompt, warnings } = await loadConvertedWorkflow(config, manifest);
  const objectInfo = await getObjectInfo(config);
  const injected = injectInputs(prompt, manifest, { imageName, refNames, promptText, outputPrefix: `SHUAIHU/${manifest.id}-${token}`, params, enhance, mossEnhance, objectInfo, canvas, upscalePlan, cutout });
  const queued = await requestJson(`${config.url}/prompt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: injected, client_id: 'shuaihu-workbench' }) });
  currentPromptId = queued.prompt_id;
  /* v1.9.3：取消「到点就报超时」。
     旧版只看墙上时钟：任务还在 ComfyUI 里正常排队/执行，到了 600 秒就直接判超时，
     于是用户看到「工作流任务超时」，但工作流其实还在跑——完全看不出是卡住、
     爆显存还是单纯跑得慢。现在改成看任务真实状态：
       · 任务还在队列里（排队/执行中）→ 继续等，不计时；
       · 任务已出结果 → 正常返回；
       · 任务报执行错误 → 报真实原因（显存不足单独点出来）；
       · 任务从队列和历史里同时消失 → 报「任务丢失」，这才是真的卡死/崩溃。
     只保留一个 6 小时的兜底上限，防止 ComfyUI 假死时无限挂住。 */
  const submittedAt = Date.now();
  const hardCeiling = submittedAt + 6 * 3600 * 1000;
  let queueUnreadableSince = 0;
  while (Date.now() < hardCeiling) {
    /* v1.8.20：500ms 改 300ms，出图后能早一点回来；对 8191 的压力可以忽略。 */
    await new Promise(resolve => setTimeout(resolve, 300));
    if (interruptFlag) {
      currentPromptId = null;
      const err = new Error('任务已取消。');
      err.cancelled = true;
      throw err;
    }
    const history = await requestJson(`${config.url}/history/${queued.prompt_id}`);
    const task = history[queued.prompt_id];
    if (!task) {
      /* 历史里还没有 → 看任务是不是还在队列里排队/执行 */
      const state = await isPromptQueued(config, queued.prompt_id);
      if (state === true) { queueUnreadableSince = 0; continue; }
      if (state === null) {
        /* 队列读不到（ComfyUI 正在重启等）：不判失败，但连续 90 秒读不到就报连接问题 */
        if (!queueUnreadableSince) queueUnreadableSince = Date.now();
        if (Date.now() - queueUnreadableSince > 90000) {
          currentPromptId = null;
          throw new Error('项目 ComfyUI 已连续 90 秒无法查询任务状态（可能已崩溃或重启），原图未被修改。');
        }
        continue;
      }
      /* 队列里没有、历史里也没有 → 任务真的丢了（ComfyUI 崩溃/被清队列） */
      currentPromptId = null;
      throw new Error('工作流任务已从 ComfyUI 队列中消失（引擎可能崩溃或队列被清空），原图未被修改。');
    }
    queueUnreadableSince = 0;
    if (task.status?.status_str === 'error') {
      const detail = task.status.messages?.find(item => item[0] === 'execution_error')?.[1];
      const interrupted = task.status.messages?.some(item => item[0] === 'execution_interrupted');
      currentPromptId = null;
      if (interrupted) {
        const err = new Error('任务已取消。');
        err.cancelled = true;
        throw err;
      }
      throw new Error(describeFailure(detail, '工作流任务失败'));
    }
    const images = task.outputs?.[String(manifest.output.nodeId)]?.[manifest.output.field];
    if (!images || !images.length) continue;
    const pngs = [];
    for (const image of images) {
      const query = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder || '', type: image.type || 'output' });
      const response = await fetch(`${config.url}/view?${query}`);
      if (!response.ok) throw new Error(`无法读取工作流输出：HTTP ${response.status}`);
      pngs.push(Buffer.from(await response.arrayBuffer()));
    }
    currentPromptId = null;
    return { pngs, warnings, promptId: queued.prompt_id };
  }
  currentPromptId = null;
  throw new Error(`工作流任务超过 6 小时仍未结束（任务仍在 ComfyUI 队列中，未被中断），原图未被修改。`);
}


/* v0.8.83：独立「提示词增强」工作流。与 runWorkflow 的区别：
   输出不是 PNG，而是文本 —— 从 history outputs[nodeId][field] 取字符串数组。
   复用同一套 UI→API 转换、图上传与注入逻辑；enhance 参数固定传 null，
   避免把增强器又注入到增强工作流自身造成递归。
   v1.8.57：enhance 改为「设置页提示词增强」配置，用于覆盖本工作流里
   QwenImagePromptOptimizer 节点的 增强方式 / api_key / api_base_url / model。
   传 null / 未启用时完全不动节点，按画布上保存的值跑。 */
async function runPromptEnhance(rawManifest, { png, refs = [], mode = 'i2i', promptText, enhance = null, timeoutMs = 300000 }) {
  const manifest = rawManifest;
  validateManifest(manifest);
  const config = loadConfig();
  if (!config) throw new Error('项目 ComfyUI 未配置：请在 runtime/project-comfy.local.json 启用 127.0.0.1:8191。');
  /* v1.9.121：纯文本增强工作流（prompt-enhance-t2i-v1，DF_Text_Box → QwenImagePromptOptimizer → PreviewAny）
     没有图片输入节点，不需要也不上传主图；带 inputs.image 的旧增强工作流仍然必须采集主图。 */
  const needsImage = Boolean(manifest.inputs && manifest.inputs.image && manifest.inputs.image.nodeId);
  /* v0.1.0：增强模式 —— i2i 图生图（主图 + 参考图 图2~图6 一起分析）；t2i 文生图（只按文字优化，不接任何图） */
  const isT2iMode = String(mode || 'i2i').toLowerCase() === 't2i';
  if (needsImage && !png && !isT2iMode) throw new Error('提示词增强需要先采集一张主图。');
  clearInterrupt();  /* v1.8.12：同 runWorkflow，避免准备阶段的取消被提交后的 clear 抹掉 */
  const token = crypto.randomUUID().slice(0, 8);
  const upload = async (buffer, name) => {
    const cacheKey = uploadCacheKey(buffer);
    const cached = uploadCache.get(cacheKey);
    if (cached) return cached;
    const form = new FormData();
    form.append('image', new Blob([buffer], { type: 'image/png' }), name);
    form.append('overwrite', 'true');
    const uploaded = await requestJson(`${config.url}/upload/image`, { method: 'POST', body: form });
    const finalName = uploaded.subfolder ? `${uploaded.subfolder}/${uploaded.name}` : (uploaded.name || name);
    uploadCache.set(cacheKey, finalName);
    return finalName;
  };
  const imageName = (png && !isT2iMode) ? await upload(png, `shuaihu-enhance-${token}.png`) : undefined;
  /* v0.1.0：参考图（图2~图6，最多 5 张）逐张上传到 ComfyUI input */
  const refList = isT2iMode ? [] : (Array.isArray(refs) ? refs : []).slice(0, 5).filter(b => b && b.length);
  const refNames = [];
  for (let i = 0; i < refList.length; i++) refNames.push(await upload(refList[i], `shuaihu-enh-ref-${token}-${i + 1}.png`));
  const { prompt, warnings } = await loadConvertedWorkflow(config, manifest);
  const objectInfo = await getObjectInfo(config);
  const injected = injectInputs(prompt, manifest, {
    imageName, refNames: undefined, promptText,
    outputPrefix: `SHUAIHU/enhance-${token}`, params: {}, enhance: null, objectInfo
  });
  /* v0.1.0：提示词增强 文生/图生 ——
     · 图生图：图1=主图(193 → BatchImagesNode[217] images.image0)，图2~图6=参考图(230..234 → 217 images.image1..5)；
       没提供的参考图必须把连线从 217 上摘掉，否则 BatchImagesNode 拿到 None 会崩（NoneType.shape）。
     · 文生图：主图/参考图全摘掉（224 不接 图像_01），只按文字优化。 */
  try {
    const O = injected['224'];
    const hasBatch = !!injected['217'];
    const slot = (k) => '图像_0' + k;   /* 224 的图入口：图像_01(主图) 图像_02..图像_06(参考图 图2~图6) */
    if (isT2iMode) {
      /* 文生图：摘掉 224 上所有图像输入 + 全部加载节点，只按文字优化 */
      if (O && O.inputs) for (let k = 1; k <= 6; k++) delete O.inputs[slot(k)];
      if (hasBatch) delete injected['217'];
      delete injected['193'];
      for (const id of ['230', '231', '232', '233', '234']) delete injected[id];
    } else if (hasBatch) {
      /* 旧布局（有 BatchImagesNode 217）：图1 → 217 images.image0，图2~图6 → images.image1..5 */
      const B = injected['217'];
      for (let i = 0; i < 5; i++) {
        const nid = String(230 + i), field = 'images.image' + (i + 1);
        if (refNames[i] && injected[nid]) { injected[nid].inputs.image = refNames[i]; if (B && B.inputs) B.inputs[field] = [nid, 0]; }
        else { if (B && B.inputs) delete B.inputs[field]; delete injected[nid]; }
      }
    } else {
      /* 新布局（用户去掉了批量图像节点，直连优化器）：图1=主图(193→图像_01)，图2~图6=参考图(230..234→图像_02..图像_06)；
         没提供的参考图必须把输入从 224 上摘掉并删掉加载节点（否则 LoadImageGoohai「无」→ None 会让优化器崩）。 */
      if (O && O.inputs) {
        if (imageName && injected['193']) O.inputs[slot(1)] = ['193', 0]; else { delete O.inputs[slot(1)]; delete injected['193']; }
        for (let i = 0; i < 5; i++) {
          const nid = String(230 + i), f = slot(i + 2);
          if (refNames[i] && injected[nid]) { injected[nid].inputs.image = refNames[i]; O.inputs[f] = [nid, 0]; }
          else { delete O.inputs[f]; delete injected[nid]; }
        }
      }
    }
  } catch (ePrune) { console.warn('[comfyProjectHost] 增强图注入警告: ' + ((ePrune && ePrune.message) || ePrune)); }
  /* v1.8.57：设置页「提示词增强」接管本工作流的优化器节点。
     画布上把地址 / Key / 模型做成独立字符串节点连进来的，这里顺着连线写回源节点。 */
  let applied = null;
  if (enhance) {
    const touched = applyOptimizerEnhance(injected, enhance, objectInfo, manifest);
    applied = {
      touched,
      method: enhance.method === 'API' ? 'API' : '本地模型',
      apiBaseUrl: enhance.method === 'API' ? String(enhance.apiBaseUrl || '') : '',
      model: enhance.method === 'API' ? String(enhance.model || '') : ''
    };
    console.error(`[comfyProjectHost] 提示词增强按设置页同步：方式=${applied.method} 模型=${applied.model || '-'} 节点数=${touched}`);
  }
  const queued = await requestJson(`${config.url}/prompt`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: injected, client_id: 'shuaihu-workbench' })
  });
  currentPromptId = queued.prompt_id;
  /* v1.9.3：同 runWorkflow —— 任务还在队列里就不计时，只在真丢任务时报错 */
  const hardCeiling = Date.now() + 6 * 3600 * 1000;
  while (Date.now() < hardCeiling) {
    await new Promise(resolve => setTimeout(resolve, 400));
    if (interruptFlag) {
      currentPromptId = null;
      const err = new Error('任务已取消。');
      err.cancelled = true;
      throw err;
    }
    const history = await requestJson(`${config.url}/history/${queued.prompt_id}`);
    const task = history[queued.prompt_id];
    if (!task) {
      const state = await isPromptQueued(config, queued.prompt_id);
      if (state === false) {
        currentPromptId = null;
        throw new Error('提示词增强任务已从 ComfyUI 队列中消失（引擎可能崩溃或队列被清空）。');
      }
      continue;
    }
    if (task.status?.status_str === 'error') {
      const detail = task.status.messages?.find(item => item[0] === 'execution_error')?.[1];
      const interrupted = task.status.messages?.some(item => item[0] === 'execution_interrupted');
      currentPromptId = null;
      if (interrupted) {
        const err = new Error('任务已取消。');
        err.cancelled = true;
        throw err;
      }
      throw new Error(describeFailure(detail, '提示词增强工作流失败'));
    }
    const out = task.outputs?.[String(manifest.output.nodeId)];
    if (!out) continue;
    const raw = out[manifest.output.field];
    const text = Array.isArray(raw) ? raw[0] : raw;
    if (typeof text === 'string' && text.trim()) {
      currentPromptId = null;
      return { text: text.trim(), promptId: queued.prompt_id, warnings, applied };
    }
  }
  currentPromptId = null;
  throw new Error('提示词增强超过 6 小时仍未结束（任务仍在 ComfyUI 队列中，未被中断）。');
}

/* v1.8.10：转发中断到 ComfyUI 并置位本地标志。返回给前端「是否已确认中断」。 */
async function interruptComfy() {
  const config = loadConfig();
  const result = { ok: false, sent: false };
  if (config) {
    try {
      const response = await fetch(`${config.url}/interrupt`, { method: 'POST' });
      result.sent = response.ok;
    } catch { /* 8191 未启动时置位标志即可，前端会立即结束等待 */ }
  }
  interruptFlag = true;
  result.ok = true;
  return result;
}

/* v1.9.115：实时参数探测 —— 按工作流清单里的 parameters（nodeId + field），到 8191 的
   /object_info 读取该节点控件的当前定义：下拉可选项（COMBO options）、数值范围、默认值、
   开关文案。面板和桌面浮窗用它在打开时自动发现「方法」下拉里的全部恢复选项、倍率档位等，
   以后孤海节点新增方法/档位，不用改插件就能显示出来。读取失败时退化为清单里写的 options。 */
async function liveWorkflowParams(workflowId) {
  const manifest = listManifests().find(item => item.id === workflowId);
  if (!manifest) throw new Error('未知工作流：' + (workflowId || '（未提供）'));
  const fallback = () => {
    const params = {};
    for (const def of manifest.parameters || []) {
      params[def.id] = { id: def.id, field: def.field, nodeId: def.nodeId, label: def.label || def.field, type: def.type,
        default: def.default, min: def.min, max: def.max, step: def.step, options: Array.isArray(def.options) ? def.options.slice() : undefined };
    }
    return params;
  };
  const params = fallback();
  if (!manifest.workflowUi && !manifest.workflowApi) return { ok: true, workflowId: manifest.id, source: 'manifest', updatedAt: Date.now(), params };
  let config = null;
  try { config = loadConfig(); } catch (e) { config = null; }
  if (!config) return { ok: false, workflowId: manifest.id, source: 'manifest', error: '项目 ComfyUI 未配置', updatedAt: Date.now(), params };
  try {
    const workflowPath = manifest.workflowApi || manifest.workflowUi;
    const uiPath = path.resolve(ROOT, workflowPath);
    const ui = JSON.parse(await fs.readFile(uiPath, 'utf8'));
    const objectInfo = await getObjectInfo(config);
    const nodes = Array.isArray(ui.nodes) ? ui.nodes : [];
    for (const def of manifest.parameters || []) {
      const node = nodes.find(n => String(n.id) === String(def.nodeId));
      const schema = node && objectInfo[node.type];
      const spec = schema && schema.input && ((schema.input.required && schema.input.required[def.field]) || (schema.input.optional && schema.input.optional[def.field]));
      const info = params[def.id];
      if (node) info.nodeType = node.type;
      if (!spec) continue;
      const meta = (spec[1] && typeof spec[1] === 'object') ? spec[1] : {};
      const typeName = Array.isArray(spec[0]) ? 'COMBO' : String(spec[0]);
      const options = Array.isArray(spec[0]) ? spec[0].slice() : (Array.isArray(meta.options) ? meta.options.slice() : undefined);
      info.live = {
        type: typeName,
        default: meta.default,
        min: typeof meta.min === 'number' ? meta.min : undefined,
        max: typeof meta.max === 'number' ? meta.max : undefined,
        step: typeof meta.step === 'number' ? meta.step : undefined,
        options: options,
        label_on: meta.label_on || undefined,
        label_off: meta.label_off || undefined
      };
      if (options && !info.options) info.options = options.slice();
      else if (options && def.type === 'enum') info.options = options.slice();
    }
    return { ok: true, workflowId: manifest.id, source: 'live', updatedAt: Date.now(), params };
  } catch (error) {
    return { ok: false, workflowId: manifest.id, source: 'manifest', error: String((error && error.message) || error), updatedAt: Date.now(), params };
  }
}

module.exports = { check, listManifests, runWorkflow, runPromptEnhance, loadConfig, injectInputs, applyOptimizerEnhance, manifestHashParams, hashParamsForManifest, interruptComfy, isInterrupted, liveWorkflowParams };
