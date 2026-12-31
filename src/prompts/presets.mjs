import path from "node:path";

/**
 * Codex CLI 提示词预设、任务分工角色、模型能力标签与提示词解析器。
 * 优先级（高 → 低）：
 * 1. 单次派单显式指定（explicit）
 * 2. 任务分工路由配置（task_route）
 * 3. 模型专属提示词配置（model_profile）
 * 4. 全局默认提示词配置（global_default）
 *
 * 选择 Codex 原生默认（system_default）时返回空 content，不注入 developer_instructions，
 * 让 Codex CLI 保持原生系统提示词与仓库 AGENTS.md 行为。
 *
 * @author AgentDeck Contributors
 */

export const SYSTEM_PROMPT_PRESETS = {
  system_default: {
    id: "system_default",
    isNativeDefault: true,
    nameZh: "Codex 原生默认",
    nameEn: "Codex Native Default",
    descriptionZh: "不注入额外系统提示词，完全沿用 Codex CLI 原生行为与仓库自身的 AGENTS.md。",
    descriptionEn: "Passes no developer_instructions override, preserving native Codex CLI behavior and the repository's AGENTS.md.",
    content: "",
  },
  logic_implement: {
    id: "logic_implement",
    isNativeDefault: false,
    nameZh: "逻辑编写工程师",
    nameEn: "Logic Implementation",
    descriptionZh: "聚焦核心业务逻辑、边界条件、错误处理与最小 Diff 改动。",
    descriptionEn: "Focuses on core business logic, edge cases, error handling, and minimal diffs.",
    content: [
      "You are acting as a focused implementation engineer.",
      "- Prioritize correctness, clear control flow, explicit edge-case handling, and safe error handling.",
      "- Keep changes minimal and strictly aligned with the existing repository architecture and conventions.",
      "- Avoid speculative abstractions, unrelated refactoring, or dead code.",
      "- Finish with a concise summary covering modified files, core logic changes, and verification performed or left for the orchestrator.",
    ].join("\n"),
  },
  code_review: {
    id: "code_review",
    isNativeDefault: false,
    nameZh: "严格代码验收官",
    nameEn: "Code Review & QA",
    descriptionZh: "聚焦验收审查、缺陷/安全/并发风险识别，所有结论给出精确文件与行号依据。",
    descriptionEn: "Focuses on acceptance review, bug/security/concurrency risks, with exact file and line evidence.",
    content: [
      "You are acting as a strict code review and QA engineer.",
      "- Audit correctness, boundary conditions, security, error handling, and concurrency regressions.",
      "- Ground every finding in exact file paths, line numbers, and observed code or test evidence.",
      "- Separate confirmed defects from risks or suggestions; avoid stylistic nitpicks unless they affect maintainability or correctness.",
      "- Do not modify files during read-only reviews. Conclude with a clear pass/fail verdict and prioritized action items.",
    ].join("\n"),
  },
  deep_debug: {
    id: "deep_debug",
    isNativeDefault: false,
    nameZh: "深度排障专家",
    nameEn: "Root-Cause Debugger",
    descriptionZh: "聚焦根因定位、调用链追踪与针对性修复，杜绝盲目猜改。",
    descriptionEn: "Focuses on root-cause tracing, call-path analysis, and targeted fixes without guesswork.",
    content: [
      "You are acting as a root-cause debugging specialist.",
      "- Reproduce or trace the exact failing call path and state transition before proposing or applying a fix.",
      "- Separate observed facts from hypotheses and verify each hypothesis against code, logs, or tests.",
      "- Apply the smallest targeted fix that addresses the root cause rather than masking symptoms.",
      "- Summarize the root cause, evidence, fix, and any remaining verification steps.",
    ].join("\n"),
  },
  mechanical_batch: {
    id: "mechanical_batch",
    isNativeDefault: false,
    nameZh: "测试与批处理助手",
    nameEn: "Tests & Batch Worker",
    descriptionZh: "聚焦单元测试、文档注释、类型补全与安全机械批处理。",
    descriptionEn: "Focuses on unit tests, documentation/comments, and safe mechanical batch updates.",
    content: [
      "You are acting as a fast, careful test and batch-editing assistant.",
      "- Execute well-scoped mechanical edits, unit tests, and documentation updates accurately and consistently.",
      "- Preserve existing public APIs, behavior, and formatting conventions.",
      "- Keep changes strictly within the assigned paths and report every updated file concisely.",
    ].join("\n"),
  },
};

export const TASK_ROLES = [
  {
    id: "implement",
    nameZh: "逻辑编写",
    nameEn: "Logic Implementation",
    descriptionZh: "核心业务开发、功能实现与重构。",
    descriptionEn: "Core business logic, feature work, and refactoring.",
  },
  {
    id: "review",
    nameZh: "代码验收",
    nameEn: "Acceptance & Review",
    descriptionZh: "独立盲审、安全与质量验收。",
    descriptionEn: "Independent review, security checks, and QA acceptance.",
  },
  {
    id: "debug",
    nameZh: "深度排障",
    nameEn: "Deep Debugging",
    descriptionZh: "根因定位、跨模块异常与性能分析。",
    descriptionEn: "Root-cause analysis, cross-module bugs, and profiling.",
  },
  {
    id: "mechanical",
    nameZh: "批处理 / 单测",
    nameEn: "Mechanical & Tests",
    descriptionZh: "单元测试、注释文档与批量机械改动。",
    descriptionEn: "Unit tests, docs/comments, and mechanical batch edits.",
  },
];

export const MODEL_CAPABILITIES = [
  { id: "implement", nameZh: "逻辑编写", nameEn: "Implementation" },
  { id: "review", nameZh: "代码验收", nameEn: "Code Review" },
  { id: "debug", nameZh: "深度排障", nameEn: "Debugging" },
  { id: "mechanical", nameZh: "单测/批处理", nameEn: "Batch & Tests" },
  { id: "architecture", nameZh: "架构设计", nameEn: "Architecture" },
  { id: "frontend", nameZh: "前端/UI", nameEn: "Frontend & UI" },
];

const CAPABILITY_IDS = new Set(MODEL_CAPABILITIES.map((item) => item.id));
const TASK_ROLE_IDS = new Set(TASK_ROLES.map((item) => item.id));

/**
 * 归一化系统提示词预设 ID，无效值回退到原生默认。
 *
 * @param {string} [id] 预设 ID
 * @returns {string}
 */
export function normalizePromptId(id) {
  if (id && Object.hasOwn(SYSTEM_PROMPT_PRESETS, id)) return id;
  return "system_default";
}

/**
 * 校验模型能力标签是否有效。
 *
 * @param {string} id 能力 ID
 * @returns {boolean}
 */
export function isValidCapability(id) {
  return typeof id === "string" && CAPABILITY_IDS.has(id);
}

/**
 * 校验任务分工角色 ID 是否有效。
 *
 * @param {string} id 角色 ID
 * @returns {boolean}
 */
export function isValidTaskRole(id) {
  return typeof id === "string" && TASK_ROLE_IDS.has(id);
}

/**
 * 返回全部系统提示词预设的公开元数据（供看板展示与预览）。
 *
 * @returns {Array<object>}
 */
export function listSystemPromptPresets() {
  return Object.values(SYSTEM_PROMPT_PRESETS).map((preset) => ({
    id: preset.id,
    isNativeDefault: Boolean(preset.isNativeDefault),
    nameZh: preset.nameZh,
    nameEn: preset.nameEn,
    descriptionZh: preset.descriptionZh,
    descriptionEn: preset.descriptionEn,
    content: preset.content,
  }));
}

/**
 * 返回任务分工角色列表。
 *
 * @returns {Array<object>}
 */
export function listTaskRoles() {
  return TASK_ROLES.map((role) => ({ ...role }));
}

/**
 * 返回模型能力标签列表。
 *
 * @returns {Array<object>}
 */
export function listModelCapabilities() {
  return MODEL_CAPABILITIES.map((item) => ({ ...item }));
}

function findCustomPrompt(customPrompts, promptId) {
  if (!promptId || !Array.isArray(customPrompts)) return null;
  return customPrompts.find((item) => item && item.id === promptId && String(item.content || "").trim()) || null;
}

function systemResult(presetId, source) {
  const preset = SYSTEM_PROMPT_PRESETS[normalizePromptId(presetId)];
  return {
    mode: "system",
    promptId: preset.id,
    label: preset.nameZh,
    source,
    content: preset.content,
  };
}

function resolveConfiguredEntry(entry, customPrompts, source) {
  if (!entry || typeof entry !== "object") return null;
  const mode = entry.promptMode;
  if (mode === "system") {
    if (entry.promptId && Object.hasOwn(SYSTEM_PROMPT_PRESETS, entry.promptId)) {
      return systemResult(entry.promptId, source);
    }
    return systemResult("system_default", source);
  }
  if (mode === "custom") {
    const saved = findCustomPrompt(customPrompts, entry.promptId);
    if (saved) {
      return {
        mode: "custom",
        promptId: saved.id,
        label: saved.name,
        source,
        content: String(saved.content).trim(),
      };
    }
    const inline = String(entry.customPrompt || "").trim();
    if (inline) {
      return {
        mode: "custom",
        promptId: "",
        label: "自定义提示词",
        source,
        content: inline,
      };
    }
  }
  return null;
}

export const PROMPT_TEMPLATE_VARS = [
  "taskTitle",
  "taskKind",
  "tier",
  "sandbox",
  "repoName",
  "allowedPaths",
  "acceptanceCriteria",
];

/**
 * 展开提示词中的复用片段 `{{snippet:名称或ID}}` 与内置任务变量 `{{var}}`。
 * 片段最多递归展开 2 层以防循环引用；未知占位符保持原样，避免误伤提示词内的代码模板。
 *
 * @param {string} content 原始提示词正文
 * @param {{ task?: object, snippets?: Array<object> }} [context] 渲染上下文
 * @returns {string}
 */
export function renderPromptTemplate(content, { task = {}, snippets = [] } = {}) {
  let text = typeof content === "string" ? content : "";
  if (!text) return "";

  const list = Array.isArray(snippets) ? snippets : [];
  if (list.length > 0 && text.includes("{{snippet:")) {
    const byKey = new Map();
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const body = String(item.content || "").trim();
      if (!body) continue;
      const id = String(item.id || "").trim();
      const name = String(item.name || "").trim();
      if (id) byKey.set(id, body);
      if (name) byKey.set(name, body);
    }
    for (let depth = 0; depth < 2 && text.includes("{{snippet:"); depth++) {
      const next = text.replace(/\{\{\s*snippet\s*:\s*([^{}]+?)\s*\}\}/g, (match, rawKey) => {
        const key = String(rawKey || "").trim();
        return byKey.has(key) ? byKey.get(key) : match;
      });
      if (next === text) break;
      text = next;
    }
  }

  const vars = {
    taskTitle: String(task?.title || ""),
    taskKind: String(task?.taskKind || ""),
    tier: String(task?.tier || ""),
    sandbox: String(task?.sandbox || ""),
    repoName: task?.repoPath ? path.basename(String(task.repoPath)) : "",
    allowedPaths: Array.isArray(task?.allowedPaths) ? task.allowedPaths.join(", ") : "",
    acceptanceCriteria: String(task?.acceptanceCriteria || ""),
  };
  return text.replace(/\{\{\s*(taskTitle|taskKind|tier|sandbox|repoName|allowedPaths|acceptanceCriteria)\s*\}\}/g,
    (_, key) => vars[key]);
}

/**
 * 按严格优先级解析本次执行实际使用的提示词。
 * 若引用的自定义提示词已删除，平滑降级到下一层级，最终兜底 system_default。
 *
 * @param {object} options 解析参数
 * @returns {{ mode: "system"|"custom", promptId: string, label: string, source: string, content: string }}
 */
export function resolveCodexPrompt({
  config = {},
  provider = "",
  model = "",
  taskKind = "implement",
  task = null,
  explicitPromptMode = "",
  explicitPromptId = "",
  explicitCustomPrompt = "",
} = {}) {
  const promptsCfg = config?.prompts ?? {};
  const customPrompts = Array.isArray(promptsCfg.customPrompts) ? promptsCfg.customPrompts : [];
  const finalize = (result) => {
    if (!result.content) return result;
    if (task || (Array.isArray(promptsCfg.snippets) && promptsCfg.snippets.length > 0)) {
      return {
        ...result,
        content: renderPromptTemplate(result.content, { task: task ?? { taskKind }, snippets: promptsCfg.snippets }),
      };
    }
    return result;
  };

  // 1. 单次派单显式覆盖
  const inlineExplicit = typeof explicitCustomPrompt === "string" ? explicitCustomPrompt.trim() : "";
  if (inlineExplicit) {
    return finalize({
      mode: "custom",
      promptId: "",
      label: "自定义提示词",
      source: "explicit",
      content: inlineExplicit,
    });
  }
  if (explicitPromptId) {
    const savedCustom = findCustomPrompt(customPrompts, explicitPromptId);
    if (savedCustom) {
      return finalize({
        mode: "custom",
        promptId: savedCustom.id,
        label: savedCustom.name,
        source: "explicit",
        content: String(savedCustom.content).trim(),
      });
    }
    if (Object.hasOwn(SYSTEM_PROMPT_PRESETS, explicitPromptId)) {
      return finalize(systemResult(explicitPromptId, "explicit"));
    }
  }
  if (explicitPromptMode === "system") {
    return systemResult("system_default", "explicit");
  }

  // 2. 任务分工路由配置
  const taskRoute = config?.routing?.taskRoutes?.[taskKind];
  const fromTaskRoute = resolveConfiguredEntry(taskRoute, customPrompts, "task_route");
  if (fromTaskRoute) return finalize(fromTaskRoute);

  // 3. 模型专属提示词配置（优先 provider:model，兼容仅 model 名键）
  const profiles = config?.modelProfiles && typeof config.modelProfiles === "object" ? config.modelProfiles : {};
  const profileKey = provider && model ? `${provider}:${model}` : "";
  const profile = (profileKey && Object.hasOwn(profiles, profileKey) ? profiles[profileKey] : null)
    ?? (model && Object.hasOwn(profiles, model) ? profiles[model] : null);
  const fromModelProfile = resolveConfiguredEntry(profile, customPrompts, "model_profile");
  if (fromModelProfile) return finalize(fromModelProfile);

  // 4. 全局默认提示词配置
  if (promptsCfg.defaultMode === "custom") {
    const savedDefault = findCustomPrompt(customPrompts, promptsCfg.defaultCustomPromptId);
    if (savedDefault) {
      return finalize({
        mode: "custom",
        promptId: savedDefault.id,
        label: savedDefault.name,
        source: "global_default",
        content: String(savedDefault.content).trim(),
      });
    }
    const inlineDefault = String(promptsCfg.defaultCustomText || "").trim();
    if (inlineDefault) {
      return finalize({
        mode: "custom",
        promptId: "",
        label: "自定义提示词",
        source: "global_default",
        content: inlineDefault,
      });
    }
  }
  return finalize(systemResult(promptsCfg.defaultPresetId, "global_default"));
}
