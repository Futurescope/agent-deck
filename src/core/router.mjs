import { buildFallbackPolicy } from "./model_policy.mjs";
import { normalizeBalancedThresholds } from "./config_store.mjs";
import { consumesCodexPlus, gatewayUrl } from "../providers/magpie_gateway.mjs";
import { resolveCodexPrompt } from "../prompts/presets.mjs";

const profileSlots = {
  "plus-high": "plusPrimary", "plus-clean": "plusEco", "plus-flagship": "plusFlagship", "magpie-fast": "freeFast",
  flagship: "plusFlagship", strong: "plusFlagship",
};
const knownEfforts = new Set(["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]);

/** 将历史 provider 别名转换为稳定 ID。 */
export function normalizeProvider(provider) {
  if (["plus", "codexPlus", "codex", "openai"].includes(provider)) return "codex-plus";
  if (["claude", "claude-code", "claude-cli"].includes(provider)) return "claude-cli";
  return provider === "auto" ? "" : provider || "";
}

/** 兼容 Unix 秒、毫秒和 ISO 时间；已重置的观测值不参与降档。 */
function windowState(window, now) {
  const raw = window?.resetsAt ?? window?.resets_at;
  const reset = raw == null ? NaN : Number.isFinite(Number(raw))
    ? Number(raw) * (Number(raw) < 1e12 ? 1000 : 1) : Date.parse(raw);
  const minutes = Number.isFinite(reset) ? (reset - now) / 60_000 : Infinity;
  const used = window?.usedPercent ?? window?.used_percent;
  return { minutes, used: minutes <= 0 || used == null || !Number.isFinite(Number(used)) ? null : Number(used) };
}

/**
 * 根据两窗口真实剩余比例选择槽位；未知及过期读数不触发阈值，也不视为额度宽裕。
 * @author BigBlueBaby & AgentDeck Contributors
 * @since 2026-12-08
 */
function autoSlot(mode, tier, taskKind, quota, now, hasFreeSlot = false, thresholds) {
  if (mode === "free_only") return ["freeFast", "仅免费模式"];
  const primary = windowState(quota?.primary, now);
  const weekly = windowState(quota?.secondary, now);
  const exhausted = (primary.used != null && primary.used >= 99) || (weekly.used != null && weekly.used >= 99);
  // 1. 两个窗口采用相同的剩余百分比口径，触线时保留窗口名称和实测值。
  const remaining = (state) => state.used == null ? null : Math.max(0, Math.min(100, Math.round(100 - state.used)));
  const windows = [["5h", remaining(primary)], ["7d", remaining(weekly)]];
  const { ecoRemainingPercent: eco, freeRemainingPercent: free } = normalizeBalancedThresholds(thresholds);
  const hit = (line, label) => line > 0 ? windows.filter(([, value]) => value != null && value <= line)
    .map(([name, value]) => `${name} 剩余 ${value}%（≤ ${line}% ${label}）`).join("；") : "";
  const ample = windows[0][1] > 50 && windows[1][1] > 40 && windows.every(([, value]) => value != null);
  const abundance = primary.minutes > 0 && primary.minutes <= 90 && ample;
  if (mode === "burst") {
    if (exhausted && hasFreeSlot) return ["freeFast", "主通道额度已耗尽，自动切至免费兜底"];
    if (tier === "L3" && !exhausted) return ["plusFlagship", "性能模式的高复杂度任务优先旗舰"];
    if (taskKind === "mechanical") return ["plusEco", "性能模式的机械任务"];
    return ["plusPrimary", "性能模式"];
  }
  // 2. 免费优先分支必须确认可用；无免费池时稳妥留在经济档。
  const freeReason = hit(free, "免费兜底线");
  if (taskKind === "mechanical" || freeReason) {
    const reason = freeReason || "机械任务优先免费";
    return hasFreeSlot ? ["freeFast", reason] : ["plusEco", `${reason}；无可用免费池，保留经济档`];
  }
  const ecoReason = hit(eco, "均衡降档线");
  if (ecoReason) return ["plusEco", ecoReason];
  // 3. 高于阈值时按复杂度提速；重置临近的升档也必须有两个窗口的充裕证据。
  if (abundance) return [tier === "L3" ? "plusFlagship" : "plusBoost", "临近重置且配额充裕"];
  if (tier === "L3" && ample) return ["plusFlagship", "复杂任务且配额宽裕（5h 剩余 > 50%，7d 剩余 > 40%）"];
  return ["plusPrimary", "均衡模式默认选型"];
}

/** 从配置检索指定通道并校验显式模型选择。 */
function resolveProvider(config, policy, provider, model, candidate) {
  const providers = config.providers ?? {};
  const eligible = policy.eligibleModels ?? [];
  const matching = eligible.find((entry) => entry.provider === provider && entry.model === model);
  if (provider === "codex-plus") {
    if (providers.codexPlus?.enabled === false) throw new Error("Codex 官方通道已停用");
    if (eligible.some((entry) => entry.provider === provider) && !matching) throw new Error("模型不在可用 Codex 清单中");
    return { providerConfig: providers.codexPlus ?? {}, isFreeChannel: false, efforts: matching?.efforts };
  }
  if (provider === "claude-cli") {
    const claudeCfg = config.runtimes?.claude ?? {};
    if (claudeCfg.enabled !== true) throw new Error("Claude Code CLI 尚未启用，请在执行器设置中开启");
    return {
      providerConfig: claudeCfg,
      isFreeChannel: false,
      efforts: matching?.efforts ?? ["low", "medium", "high", "xhigh", "max"],
    };
  }
  if (provider === "magpie") {
    const providerConfig = providers.magpie;
    if (!providerConfig || providerConfig.enabled === false) throw new Error("Magpie 已停用");
    if (!providerConfig.selectedModels?.includes(model)) throw new Error("请先在设置中勾选该 Magpie 模型");
    gatewayUrl(providerConfig.baseUrl);
    return {
      providerConfig,
      isFreeChannel: !consumesCodexPlus(model) && (matching?.isFreeChannel ??
        (candidate?.provider === provider && candidate.model === model && candidate.isFreeChannel === true)),
      efforts: matching?.efforts,
    };
  }
  const providerConfig = providers.custom?.find((entry) => entry.id === provider && entry.enabled !== false);
  if (!providerConfig) throw new Error("指定的自定义供应商未启用");
  gatewayUrl(providerConfig.baseUrl);
  if (providerConfig.models?.length && !providerConfig.models.includes(model)) throw new Error("模型未配置在此自定义网关下");
  return { providerConfig, isFreeChannel: providerConfig.isFree === true };
}

/** 解析 "provider:model [effort]" 目标串，兼容含冒号的模型名。 */
function parseTargetSpec(raw, eligible = []) {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = /^(.*?)(?:\s+(none|minimal|low|medium|high|xhigh|max|ultra))?$/.exec(trimmed);
  if (!match) return null;
  const [, rawModel, effort = ""] = match;
  const colon = rawModel.indexOf(":");
  const knownProviders = new Set(["codex-plus", "claude-cli", "magpie", ...eligible.map((item) => item.provider)]);
  const separator = colon > 0 && knownProviders.has(rawModel.slice(0, colon)) ? colon : -1;
  return {
    provider: separator > 0 ? rawModel.slice(0, separator) : "",
    model: (separator > 0 ? rawModel.slice(separator + 1) : rawModel).trim(),
    reasoningEffort: effort,
  };
}

/** 读取指定模型的能力画像，优先匹配 provider:model。 */
function getModelProfile(config, provider, model) {
  const profiles = config?.modelProfiles && typeof config.modelProfiles === "object" ? config.modelProfiles : {};
  const key = provider && model ? `${provider}:${model}` : "";
  if (key && Object.hasOwn(profiles, key)) return profiles[key];
  if (model && Object.hasOwn(profiles, model)) return profiles[model];
  return null;
}

/** 根据任务类型匹配已标注对应能力的可用模型。 */
function matchModelByCapability(taskKind, { config, policy, mode, slots }) {
  const eligible = [...(policy.eligibleModels ?? [])];
  const seen = new Set(eligible.map((item) => `${item.provider}:${item.model}`));
  for (const model of config.providers?.magpie?.selectedModels ?? []) {
    if (!seen.has(`magpie:${model}`)) {
      seen.add(`magpie:${model}`);
      eligible.push({ provider: "magpie", model, efforts: [], isFreeChannel: !consumesCodexPlus(model) });
    }
  }
  for (const custom of config.providers?.custom ?? []) {
    if (custom.enabled === false) continue;
    for (const model of custom.models ?? []) {
      if (!seen.has(`${custom.id}:${model}`)) {
        seen.add(`${custom.id}:${model}`);
        eligible.push({
          provider: custom.id,
          model,
          efforts: [custom.defaultEffort || "high"],
          isFreeChannel: custom.isFree === true,
        });
      }
    }
  }

  const slotEntries = Object.values(slots ?? {}).filter(Boolean);
  const ranked = [];
  for (const entry of eligible) {
    const profile = getModelProfile(config, entry.provider, entry.model);
    if (!profile?.capabilities?.includes(taskKind)) continue;
    let resolved;
    try {
      resolved = resolveProvider(config, policy, entry.provider, entry.model, entry);
    } catch {
      continue;
    }
    if (mode === "free_only" && !resolved.isFreeChannel) continue;
    const slotMatch = slotEntries.find((item) => item.provider === entry.provider && item.model === entry.model);
    const preferFree = taskKind === "mechanical" && mode !== "burst" && resolved.isFreeChannel;
    const score = Number.isFinite(slotMatch?.intelligence) ? slotMatch.intelligence : -1;
    ranked.push({
      provider: entry.provider,
      model: entry.model,
      reasoningEffort: profile.reasoningEffort || slotMatch?.reasoningEffort || resolved.providerConfig.defaultEffort
        || (resolved.efforts?.includes("high") ? "high" : resolved.efforts?.[0])
        || (entry.provider === "codex-plus" ? "high" : ""),
      isFreeChannel: resolved.isFreeChannel,
      slotMatch,
      priority: (preferFree ? 2 : 0) + (slotMatch ? 1 : 0),
      score,
    });
  }
  ranked.sort((a, b) => b.priority - a.priority || b.score - a.score);
  return ranked[0] ?? null;
}

/**
 * 解析模式、覆盖、任务分工路由和槽位，始终在返回前验证免费约束及当前供应商配置；now 供预览与派单共用时间基准。
 * @author BigBlueBaby & AgentDeck Contributors
 * @since 2026-12-08
 */
export function resolveRoutingDecision(params, { config, quota, policy = buildFallbackPolicy(), now = Date.now() }) {
  const mode = config.routing?.quotaMode ?? "balanced";
  const requestedProfile = params.profile || "auto";
  const taskKind = params.taskKind || "implement";
  const slots = policy.slots ?? policy;
  const eligible = policy.eligibleModels ?? [];
  // 1. 计算自动槽位，显式 provider、profile 或 model 优先于任务分工路由。
  let hasFreeSlot = false;
  if (slots.freeFast) {
    try {
      const free = slots.freeFast;
      hasFreeSlot = resolveProvider(config, policy, free.provider, free.model, free).isFreeChannel === true;
    } catch { /* 过期策略中的免费候选不可用，自动路由继续使用经济档。 */ }
  }
  const [automatic, why] = autoSlot(mode, params.tier, taskKind, quota, now, hasFreeSlot, config.routing?.balancedThresholds);
  const slotName = Object.hasOwn(profileSlots, requestedProfile) ? profileSlots[requestedProfile] : automatic;
  const requestedProvider = normalizeProvider(params.provider) ||
    (requestedProfile !== "auto" && !Object.hasOwn(profileSlots, requestedProfile) ? normalizeProvider(requestedProfile) : "");
  const explicitModel = params.model && params.model !== "auto" ? params.model : "";
  const explicit = requestedProfile !== "auto" || requestedProvider || explicitModel || (params.reasoningEffort && params.reasoningEffort !== "auto");

  let routeProvider = "";
  let routeModel = "";
  let routeEffort = "";
  let routeNote = "";
  let routeFallbackNote = "";
  const taskRoute = !explicit ? config.routing?.taskRoutes?.[taskKind] : null;
  if (taskRoute?.target === "capability") {
    const matched = matchModelByCapability(taskKind, { config, policy, mode, slots });
    if (matched) {
      routeProvider = matched.provider;
      routeModel = matched.model;
      routeEffort = matched.reasoningEffort;
      routeNote = `任务能力匹配 · taskRole_${taskKind}`;
    } else {
      routeFallbackNote = "未配置匹配能力模型";
    }
  } else if (taskRoute?.target) {
    const parsed = parseTargetSpec(taskRoute.target, eligible);
    if (parsed?.model) {
      const identity = eligible.find((item) => item.model === parsed.model && (!parsed.provider || item.provider === parsed.provider));
      const magpieSelected = config.providers?.magpie?.selectedModels ?? [];
      const customMatch = config.providers?.custom?.find((item) => item.enabled !== false && item.models?.includes(parsed.model));
      const targetProvider = parsed.provider || identity?.provider
        || (magpieSelected.includes(parsed.model) ? "magpie" : customMatch?.id || "codex-plus");
      let validTarget = null;
      try {
        validTarget = resolveProvider(config, policy, targetProvider, parsed.model, identity);
      } catch {
        routeFallbackNote = "分工模型不可用，已回退自动选型";
      }
      if (validTarget) {
        if (mode === "free_only" && !validTarget.isFreeChannel) {
          throw new Error("仅免费模式禁止使用可能消耗付费额度的模型");
        }
        routeProvider = targetProvider;
        routeModel = parsed.model;
        routeEffort = parsed.reasoningEffort;
        routeNote = `任务分工路由 · taskRole_${taskKind}`;
      }
    }
  }

  const custom = config.providers?.custom?.find((item) => item.id === requestedProvider && item.enabled !== false);
  const identityMatch = explicitModel ? eligible.find((item) => item.model === explicitModel &&
    (!requestedProvider || item.provider === requestedProvider)) : null;
  const magpieSelected = config.providers?.magpie?.selectedModels ?? [];
  const inferred = requestedProvider || identityMatch?.provider ||
    (explicitModel && magpieSelected.includes(explicitModel) ? "magpie" : "") || routeProvider;
  let candidate = slots[slotName];
  if (inferred && candidate?.provider !== inferred) {
    candidate = Object.values(slots).find((entry) => entry?.provider === inferred) ?? null;
  }
  const provider = inferred || candidate?.provider || (explicitModel && mode !== "free_only" ? "codex-plus" : "");
  const model = explicitModel || routeModel || candidate?.model || custom?.models?.[0] ||
    (provider === "magpie" ? magpieSelected[0] : "");
  if (!provider || !model) {
    throw new Error(slotName === "freeFast" ? "找不到已选且确认免费的模型，请先配置免费通道" : "找不到可用的路由模型");
  }
  // 2. 对照当前配置重新校验，确保已撤销勾选和停用通道不会沿用旧策略。
  const { providerConfig, isFreeChannel, efforts } = resolveProvider(config, policy, provider, model, candidate);
  if (mode === "free_only" && !isFreeChannel) throw new Error("仅免费模式禁止使用可能消耗付费额度的模型");
  const explicitEffort = params.reasoningEffort === "auto" ? null : params.reasoningEffort;
  const profileEffort = getModelProfile(config, provider, model)?.reasoningEffort || "";
  const defaultEffort = profileEffort || routeEffort || (candidate?.model === model ? candidate.reasoningEffort : null) ||
    providerConfig.defaultEffort || (efforts?.includes("high") ? "high" : efforts?.[0]) ||
    (provider === "codex-plus" ? "high" : "");
  let reasoningEffort = explicitEffort ?? defaultEffort;
  if (reasoningEffort && !knownEfforts.has(reasoningEffort)) throw new Error("推理档位不受支持");
  if (reasoningEffort && efforts?.length && !efforts.includes(reasoningEffort)) {
    if (explicitEffort) throw new Error("所选模型不支持指定推理档位");
    reasoningEffort = efforts.includes("high") ? "high" : efforts[0];
  }
  // 3. 解析本次执行生效的 Codex CLI 提示词（显式 > 任务分工 > 模型专属 > 全局默认）。
  const prompt = resolveCodexPrompt({
    config,
    provider,
    model,
    taskKind,
    task: params,
    explicitPromptMode: params.promptMode,
    explicitPromptId: params.promptId,
    explicitCustomPrompt: params.customPrompt,
  });
  // 4. 只向执行器交付 providerConfig 和 promptContent，外部状态使用其余公开字段。
  const defaultProfile = provider === "codex-plus" ? "plus-high" : provider === "claude-cli" ? "claude-cli" : provider === "magpie" ? "magpie-fast" : provider;
  const autoRationale = routeNote || `${why}${routeFallbackNote ? ` · ${routeFallbackNote}` : ""}${candidate?.reason === "用户锁定" ? " · 用户锁定" : ""} · ${slotName}`;
  return {
    adapter: provider === "claude-cli" ? "claude" : "codex", provider, providerConfig,
    profile: requestedProfile !== "auto" ? requestedProfile : candidate?.profile || defaultProfile,
    slot: routeNote ? null : slotName, model, reasoningEffort, taskKind, isFreeChannel,
    promptMode: prompt.mode, promptId: prompt.promptId, promptLabel: prompt.label,
    promptSource: prompt.source, promptContent: prompt.content,
    channelKind: provider === "codex-plus" ? "codex-official" : provider === "claude-cli" ? "claude-cli" : provider === "magpie"
      ? isFreeChannel ? "magpie-free" : "magpie-paid" : isFreeChannel ? "custom-free" : "custom-api",
    routingReason: explicit ? "使用显式路由参数" : autoRationale,
  };
}

/**
 * 复用实际派单入口生成四类任务分工预览（模型 + 生效提示词），不泄露凭据或提示词正文。
 */
export function previewTaskRoutingMatrix({ config, quota, policy = buildFallbackPolicy(), now = Date.now() }) {
  return ["implement", "review", "debug", "mechanical"].map((taskKind) => {
    const tier = taskKind === "mechanical" ? "L1" : "L2";
    try {
      const decision = resolveRoutingDecision({ tier, taskKind }, { config, quota, policy, now });
      const {
        slot, model, reasoningEffort, provider, channelKind,
        promptMode, promptId, promptLabel, promptSource, routingReason: reason,
      } = decision;
      return {
        taskKind, slot, model, reasoningEffort, provider, channelKind,
        promptMode, promptId, promptLabel, promptSource, reason,
      };
    } catch (error) {
      return {
        taskKind, slot: null, model: null, reasoningEffort: null, provider: null, channelKind: null,
        promptMode: "", promptId: "", promptLabel: "", promptSource: "", reason: error.message, unavailable: true,
      };
    }
  });
}

/**
 * 复用实际派单入口生成三类自动任务预览；失败逐行展示，不阻断整个快照，不泄露执行器配置。
 * @author BigBlueBaby & AgentDeck Contributors
 * @since 2026-12-08
 */
export function previewRoutingMatrix({ config, quota, policy = buildFallbackPolicy(), now = Date.now() }) {
  // 三行独立解析，单个通道失效不影响其他任务类型的命中展示。
  return [["standard", "L2", "implement"], ["complex", "L3", "implement"], ["mechanical", "L1", "mechanical"]]
    .map(([key, tier, taskKind]) => {
      try {
        const decision = resolveRoutingDecision({ tier, taskKind }, { config, quota, policy, now });
        const { slot, model, reasoningEffort, provider, channelKind, routingReason: reason } = decision;
        return { key, slot, model, reasoningEffort, provider, channelKind, reason };
      } catch (error) {
        return { key, slot: null, model: null, reasoningEffort: null, provider: null, channelKind: null,
          reason: error.message, unavailable: true };
      }
    });
}
