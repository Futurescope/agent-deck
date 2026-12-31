/**
 * AgentDeck 统一配置持久化中心（Zero-Hardcoding）。
 * 所有本机路径、供应商、自定义 OpenAI-compatible 网关、路由模式、UI 布局与工作区红线预设
 * 均保存在 `${dataDir}/config.json` 中，保证开源仓库零个人环境硬编码。
 *
 * 安全边界：对外暴露给看板/模型的配置对象统一经过 sanitizeConfigForClient() 掩码处理，
 * 绝不回显或向大模型泄露用户填写的自定义 API Key。
 *
 * @author AgentDeck Contributors
 * @since 2026-11-27
 */
import fs from "node:fs";
import path from "node:path";
import { normalizePresetId } from "../guardrails/presets.mjs";
import { isValidCapability, normalizePromptId } from "../prompts/presets.mjs";
import { normalizeMirrorPrefix, normalizeUpdateRepo } from "./updater.mjs";

const CONFIG_FILENAME = "config.json";
const UPDATE_MIRROR_MODES = new Set(["auto", "direct", "mirror"]);
const PROMPT_MODES = new Set(["inherit", "system", "custom"]);
const EFFORT_VALUES = new Set(["", "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]);
const TASK_ROUTE_KEYS = ["implement", "review", "debug", "mechanical"];

/** 归一化任务分工路由配置，确保四个标准角色键结构稳定。 */
export function normalizeTaskRoutes(raw = {}) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const key of TASK_ROUTE_KEYS) {
    const entry = src[key] && typeof src[key] === "object" && !Array.isArray(src[key]) ? src[key] : {};
    const promptMode = PROMPT_MODES.has(entry.promptMode) ? entry.promptMode : "inherit";
    out[key] = {
      target: String(entry.target || "").trim().slice(0, 350),
      promptMode,
      promptId: promptMode === "inherit" ? "" : String(entry.promptId || "").trim().slice(0, 160),
      customPrompt: promptMode === "custom" ? String(entry.customPrompt || "").trim().slice(0, 12_000) : "",
    };
  }
  return out;
}

/** 归一化全局 Codex CLI 提示词设置与自定义提示词库。 */
export function normalizePromptsConfig(raw = {}) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const defaultMode = src.defaultMode === "custom" ? "custom" : "system";
  const seen = new Set();
  const customPrompts = [];
  if (Array.isArray(src.customPrompts)) {
    for (let index = 0; index < src.customPrompts.length && customPrompts.length < 50; index++) {
      const item = src.customPrompts[index];
      if (!item || typeof item !== "object") continue;
      const name = String(item.name || "").trim().slice(0, 100);
      const content = String(item.content || "").trim().slice(0, 12_000);
      if (!name || !content) continue;
      let id = String(item.id || "").trim().slice(0, 160);
      if (!id || seen.has(id)) {
        let suffix = index;
        do {
          id = `prompt_${Date.now().toString(36)}_${suffix++}`;
        } while (seen.has(id));
      }
      seen.add(id);
      customPrompts.push({
        id,
        name,
        description: String(item.description || "").trim().slice(0, 300),
        content,
      });
    }
  }
  const seenSnippets = new Set();
  const snippets = [];
  if (Array.isArray(src.snippets)) {
    for (let index = 0; index < src.snippets.length && snippets.length < 30; index++) {
      const item = src.snippets[index];
      if (!item || typeof item !== "object") continue;
      const name = String(item.name || "").trim().slice(0, 60);
      const content = String(item.content || "").trim().slice(0, 4_000);
      if (!name || !content) continue;
      let id = String(item.id || "").trim().slice(0, 120);
      if (!id || seenSnippets.has(id)) {
        let suffix = index;
        do {
          id = `snip_${Date.now().toString(36)}_${suffix++}`;
        } while (seenSnippets.has(id));
      }
      seenSnippets.add(id);
      snippets.push({ id, name, content });
    }
  }
  return {
    defaultMode,
    defaultPresetId: normalizePromptId(src.defaultPresetId),
    defaultCustomPromptId: String(src.defaultCustomPromptId || "").trim().slice(0, 160),
    defaultCustomText: String(src.defaultCustomText || "").trim().slice(0, 12_000),
    customPrompts,
    snippets,
  };
}

/** 归一化模型能力与专属提示词画像，自动剔除空条目与 null 删除项。 */
export function normalizeModelProfiles(raw = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (Object.keys(out).length >= 200) break;
    const cleanKey = String(key || "").trim().slice(0, 320);
    if (!cleanKey || !value || typeof value !== "object" || Array.isArray(value)) continue;
    const capabilities = Array.isArray(value.capabilities)
      ? [...new Set(value.capabilities.map((cap) => String(cap || "").trim()).filter(isValidCapability))]
      : [];
    const notes = String(value.notes || "").trim().slice(0, 300);
    const rawEffort = String(value.reasoningEffort || "").trim().toLowerCase();
    const reasoningEffort = EFFORT_VALUES.has(rawEffort) ? rawEffort : "";
    const promptMode = PROMPT_MODES.has(value.promptMode) ? value.promptMode : "inherit";
    const promptId = promptMode === "inherit" ? "" : String(value.promptId || "").trim().slice(0, 160);
    const customPrompt = promptMode === "custom" ? String(value.customPrompt || "").trim().slice(0, 12_000) : "";
    if (!capabilities.length && !notes && !reasoningEffort && promptMode === "inherit") continue;
    out[cleanKey] = { capabilities, notes, reasoningEffort, promptMode, promptId, customPrompt };
  }
  return out;
}

/**
 * 将本地旧配置归一化为剩余百分比；经济线启用时，免费线不得高于经济线。
 * @author BigBlueBaby & AgentDeck Contributors
 * @since 2026-12-08
 */
export function normalizeBalancedThresholds(value) {
  const percent = (raw, fallback) => Number.isInteger(raw) ? Math.max(0, Math.min(80, raw)) : fallback;
  const ecoRemainingPercent = percent(value?.ecoRemainingPercent, 25);
  const free = percent(value?.freeRemainingPercent, 10);
  return { ecoRemainingPercent, freeRemainingPercent: ecoRemainingPercent > 0 ? Math.min(free, ecoRemainingPercent) : free };
}

/**
 * 构建开源默认配置模板（跨平台零硬编码）。
 *
 * @returns {object} 默认配置对象
 */
export function buildDefaultConfig() {
  return {
    schemaVersion: 2,
    ui: {
      locale: "zh-CN", // "zh-CN" | "en"
      sidebarWidth: 268,
      sidebarCollapsed: false,
      quotaDisplayMode: "remaining", // "remaining" | "used"
      autoCheckUpdates: true,
      dismissedUpdateVersion: "",
      updateMirrorMode: "auto", // 智能切换、仅直连、优先镜像
      customUpdateMirror: "",   // 可选镜像前缀，留空使用内置通道
      updateRepo: "",           // 留空使用默认 Futurescope/agent-deck
      pollRunningMs: 3000,
      pollIdleMs: 15000,
    },
    routing: {
      quotaMode: "balanced", // "burst" | "balanced" | "free_only"
      // 两窗口任一剩余比例触线即切换；0 关闭对应自动切换。
      balancedThresholds: { ecoRemainingPercent: 25, freeRemainingPercent: 10 },
      parallaxUrl: process.env.AGENT_DECK_PARALLAX_URL || "https://parallax.zzz.sd/",
      parallaxSyncTtlHours: Number(process.env.AGENT_DECK_PARALLAX_TTL_HOURS || 72),
      activeAdapter: "codex",
      // 用户显式锁定的模型槽位覆盖（留空则完全交由 Parallax 动态选型引擎自动决策）
      slotOverrides: {
        plusFlagship: "",
        plusPrimary: "",
        plusBoost: "",
        plusEco: "",
        freeFast: "",
      },
      // 按任务分工指定模型（"" 自动，"capability" 按模型能力匹配，或 "provider:model [effort]"）与提示词
      taskRoutes: normalizeTaskRoutes(),
    },
    prompts: normalizePromptsConfig(),
    modelProfiles: {},
    runtimes: {
      codex: {
        enabled: true,
        executablePath: "", // 留空自动跨平台探测（PATH / npm global / homebrew）
        codexHome: "",      // 留空自动探测（CODEX_HOME 环境变量 -> ~/.codex）
      },
      claude: {
        enabled: false,
        executablePath: "", // 留空自动探测 PATH / npm global
        defaultModel: "sonnet",
        defaultEffort: "high",
      },
    },
    providers: {
      codexPlus: {
        enabled: true,
      },
      magpie: {
        enabled: true,
        baseUrl: process.env.MAGPIE_BASE_URL || "http://127.0.0.1:3425/v1",
        apiKey: "magpie",
        // 用户在「执行器与设置」页面自由勾选纳入自动路由的 Magpie 模型 ID 列表（默认空，由用户按本机发现自由勾选）
        selectedModels: [],
        // 标记为免费/低成本通道的 Magpie owned_by 归属白名单（绝不包含 codex）
        freeOwners: ["workbuddy", "opencode-zen-free", "trae-cn", "workbuddy-ai"],
        catalogPath: "",
      },
      custom: [
        // 示例结构：{ id, name, baseUrl, apiKey, wireApi: "responses"|"chat_completions", models: [], defaultEffort: "high", isFree: false, enabled: true }
      ],
    },
    guardrails: {
      activePreset: "generic", // "generic" | "no-build" | "strict-review"
      customRules: [],         // 用户个人可追加的自定义红线文本条（仅存本机 dataDir）
      disableNestedSubagents: true,
    },
    updatedAt: new Date().toISOString(),
  };
}

/**
 * 深度合并用户配置与默认模板，兼容未来字段升级。
 *
 * @param {object} base 默认配置
 * @param {object} patch 用户配置补丁
 * @returns {object}
 */
function deepMerge(base, patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    return patch === undefined ? base : patch;
  }
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === "object" && !Array.isArray(v) && base[k] && typeof base[k] === "object" && !Array.isArray(base[k])) {
      out[k] = deepMerge(base[k], v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

/**
 * 获取配置文件路径。
 *
 * @param {string} dataDir 插件持久化数据目录
 * @returns {string}
 */
export function getConfigFilePath(dataDir) {
  return path.join(dataDir, CONFIG_FILENAME);
}

/**
 * 读取本地持久化配置；不存在或损坏时安全回退默认配置。
 *
 * @param {string} [dataDir] 数据目录
 * @returns {object}
 */
export function loadConfig(dataDir) {
  const defaults = buildDefaultConfig();
  if (!dataDir) return defaults;
  const filePath = getConfigFilePath(dataDir);
  if (!fs.existsSync(filePath)) return defaults;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const merged = deepMerge(defaults, parsed);
    merged.routing.balancedThresholds = normalizeBalancedThresholds(merged.routing.balancedThresholds);
    merged.routing.taskRoutes = normalizeTaskRoutes(merged.routing.taskRoutes);
    merged.prompts = normalizePromptsConfig(merged.prompts);
    merged.modelProfiles = normalizeModelProfiles(merged.modelProfiles);
    merged.guardrails.activePreset = normalizePresetId(merged.guardrails?.activePreset);
    merged.ui.updateMirrorMode = UPDATE_MIRROR_MODES.has(merged.ui.updateMirrorMode) ? merged.ui.updateMirrorMode : "auto";
    merged.ui.customUpdateMirror = normalizeMirrorPrefix(merged.ui.customUpdateMirror);
    merged.ui.updateRepo = normalizeUpdateRepo(merged.ui.updateRepo);
    return merged;
  } catch {
    return defaults;
  }
}

/**
 * 原子落盘更新配置（保留未修改字段及既有自定义网关 API Key）。
 *
 * @param {string} dataDir 数据目录
 * @param {object} patch 增量配置补丁
 * @returns {object} 保存后的完整配置
 */
export function saveConfig(dataDir, patch = {}) {
  const current = loadConfig(dataDir);
  const next = deepMerge(current, patch);
  next.routing.balancedThresholds = normalizeBalancedThresholds(next.routing.balancedThresholds);
  next.routing.taskRoutes = normalizeTaskRoutes(next.routing.taskRoutes);
  next.prompts = normalizePromptsConfig(next.prompts);
  next.modelProfiles = normalizeModelProfiles(next.modelProfiles);

  // 对 custom 列表特殊处理：若前端回传占位掩码 "••••" 则保留原真实 apiKey，防止误覆盖
  if (Array.isArray(patch?.providers?.custom)) {
    const oldById = new Map((current.providers?.custom || []).map((c) => [c.id, c]));
    next.providers.custom = patch.providers.custom.map((item) => {
      const prev = oldById.get(item.id);
      const rawKey = String(item.apiKey || "");
      const keepPrevKey = prev && (!rawKey || rawKey.includes("••••"));
      return {
        id: String(item.id || `prov_${Date.now().toString(36)}`),
        name: String(item.name || "Custom Provider").trim(),
        baseUrl: String(item.baseUrl || "").trim(),
        apiKey: keepPrevKey ? prev.apiKey : rawKey,
        wireApi: item.wireApi === "chat_completions" ? "chat_completions" : "responses",
        models: Array.isArray(item.models) ? item.models.map((m) => String(m).trim()).filter(Boolean) : [],
        defaultEffort: String(item.defaultEffort || "high").trim(),
        isFree: Boolean(item.isFree),
        enabled: item.enabled !== false,
      };
    });
  }

  // 边界收敛：侧栏宽度限制在 200~420px，配额模式收敛到枚举值
  next.ui.sidebarWidth = Math.max(200, Math.min(420, Number(next.ui.sidebarWidth || 268)));
  next.ui.locale = next.ui.locale === "en" ? "en" : "zh-CN";
  next.ui.quotaDisplayMode = next.ui.quotaDisplayMode === "used" ? "used" : "remaining";
  next.ui.autoCheckUpdates = next.ui.autoCheckUpdates !== false;
  next.ui.dismissedUpdateVersion = String(next.ui.dismissedUpdateVersion || "").trim().slice(0, 40);
  next.ui.updateMirrorMode = UPDATE_MIRROR_MODES.has(next.ui.updateMirrorMode) ? next.ui.updateMirrorMode : "auto";
  const mirror = next.ui.customUpdateMirror;
  next.ui.customUpdateMirror = normalizeMirrorPrefix(mirror);
  if (typeof mirror !== "string" || (mirror.trim() && !next.ui.customUpdateMirror)) throw new Error("updateMirrorInvalid");
  const repo = next.ui.updateRepo;
  next.ui.updateRepo = normalizeUpdateRepo(repo);
  if (typeof repo !== "string" || (repo.trim() && !next.ui.updateRepo)) throw new Error("updateRepoInvalid");
  if (!["burst", "balanced", "free_only"].includes(next.routing.quotaMode)) {
    next.routing.quotaMode = "balanced";
  }
  next.guardrails.activePreset = normalizePresetId(next.guardrails?.activePreset);
  next.updatedAt = new Date().toISOString();

  if (dataDir) {
    fs.mkdirSync(dataDir, { recursive: true });
    const filePath = getConfigFilePath(dataDir);
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), "utf8");
    fs.renameSync(tmpPath, filePath);
  }
  return next;
}

/**
 * 对密钥执行安全脱敏掩码（仅保留状态，绝不回显真实明文给前端或大模型）。
 *
 * @param {string} key 原始密钥
 * @returns {string}
 */
function maskSecret(key) {
  const s = String(key || "").trim();
  if (!s) return "";
  if (s === "magpie") return "magpie";
  if (s.length <= 6) return "••••";
  return `${s.slice(0, 3)}••••${s.slice(-2)}`;
}

/**
 * 生成可安全返回给前端 UI 的脱敏配置副本。
 *
 * @param {object} config 原始配置对象
 * @returns {object} 脱敏后的公开配置
 */
export function sanitizeConfigForClient(config) {
  const clone = structuredClone(config || buildDefaultConfig());
  if (clone.providers?.magpie?.apiKey) {
    clone.providers.magpie.apiKey = maskSecret(clone.providers.magpie.apiKey);
  }
  if (Array.isArray(clone.providers?.custom)) {
    clone.providers.custom = clone.providers.custom.map((item) => ({
      ...item,
      hasApiKey: Boolean(item.apiKey),
      apiKey: maskSecret(item.apiKey),
    }));
  }
  return clone;
}
