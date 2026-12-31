import { button, disclosure, empty, esc, facts, icon, search } from "../components/common.mjs";
import { channelLabel } from "../components/inspector.mjs";

const FALLBACK_TASK_ROLES = [
  { id: "implement", nameZh: "逻辑编写", nameEn: "Logic Implementation" },
  { id: "review", nameZh: "代码验收", nameEn: "Acceptance & Review" },
  { id: "debug", nameZh: "深度排障", nameEn: "Deep Debugging" },
  { id: "mechanical", nameZh: "批处理 / 单测", nameEn: "Mechanical & Tests" },
];
const FALLBACK_CAPABILITIES = [
  { id: "implement", nameZh: "逻辑编写", nameEn: "Implementation" },
  { id: "review", nameZh: "代码验收", nameEn: "Code Review" },
  { id: "debug", nameZh: "深度排障", nameEn: "Debugging" },
  { id: "mechanical", nameZh: "单测/批处理", nameEn: "Batch & Tests" },
  { id: "architecture", nameZh: "架构设计", nameEn: "Architecture" },
  { id: "frontend", nameZh: "前端/UI", nameEn: "Frontend & UI" },
];

/** 全局设置采用均衡双列卡片布局，界面草稿在快照刷新或切换视图时保留。 */
export function setupView(ctx) {
  const { t, snapshot, busy } = ctx;
  const config = snapshot.config;
  return `<section class="global-view">
    <header class="view-header"><h1>${esc(t("setup"))}</h1><div class="header-actions">
      ${button("export-config", t("exportConfig"), { disabled: !config || busy("config") })}
      ${button("import-config", t("importConfig"), { disabled: !config || busy("config") })}
      ${button("scan", t(busy("scan") ? "scanning" : "scan"), { symbol: "bolt", kind: "primary", disabled: !config || busy("scan") || busy("config") })}
    </div></header>
    <div class="view-scroll global-scroll" data-scroll-key="setup">
      ${config ? `<div class="setup-columns">
        <div class="setup-col">
          ${runtimes(ctx)}
          ${codexPromptsCard(ctx)}
          ${guardrails(ctx)}
          ${updatesCard(ctx)}
        </div>
        <div class="setup-col">
          ${magpie(ctx)}
          ${customProviders(ctx)}
          ${modelProfilesCard(ctx)}
          ${taskRoutesCard(ctx)}
        </div>
      </div>`
        : `<section class="card">${empty(t("loading"))}</section>`}
    </div>
  </section>`;
}

/** 表单控件使用同一草稿键和可访问标签，密码框仅显示是否已有保存值。 */
function field(ctx, form, name, label, fallback, options = {}) {
  const { type = "text", max, required, placeholder, choices, rows, rerender } = options;
  const value = ctx.ui.forms.get(form)?.[name] ?? fallback ?? "";
  const helpKey = `${name}Help`;
  const help = ctx.t(helpKey);
  const hint = help === helpKey || help === label ? "" : ` data-tip="${esc(help)}"`;
  const attrs = `name="${name}" data-focus-key="${form}:${name}"${rerender ? ' data-rerender="true"' : ""}${max ? ` maxlength="${max}"` : ""}${required ? " required" : ""}${placeholder ? ` placeholder="${esc(placeholder)}"` : ""}`;
  if (type === "checkbox") {
    return `<label class="switch-label setting-row"${hint}><strong class="setting-copy">${esc(label)}</strong><input ${attrs} class="toggle-switch" type="checkbox" role="switch" aria-label="${esc(label)}" ${value ? "checked" : ""}></label>`;
  }
  const input = choices ? `<select ${attrs}>${choices.map(([option, title]) => `<option value="${esc(option)}" ${option === value ? "selected" : ""}>${esc(title)}</option>`).join("")}</select>`
    : rows ? `<textarea ${attrs} rows="${rows}">${esc(value)}</textarea>`
    : type === "password" ? `<input ${attrs} type="password" autocomplete="new-password">`
    : `<input ${attrs} type="${type}" value="${esc(value)}">`;
  return `<label class="field"${hint}><span>${esc(label)}</span>${input}</label>`;
}

/** 保存按钮在同一配置写入期间禁用，服务端仍负责严格字段校验。 */
function saveButton({ t, busy }, label = "save") {
  return `<button type="submit" class="button primary" ${busy("config") || busy("scan") ? "disabled" : ""}>${esc(t(label))}</button>`;
}

/**
 * 在运行时卡片内展示只读自检。优先采用最新快照，避免扫描缓存覆盖保存后的通道状态。
 * @author BigBlueBaby & AgentDeck Contributors
 */
function pluginHealthRow({ t, snapshot, ui }) {
  const health = snapshot.pluginHealth ?? ui.environment?.plugin;
  if (!health) return "";
  const channelLabels = { "codex-plus": "officialAccount", magpie: "magpie", custom: "customGateways" };
  const channels = health.readyChannels.map((channel) => t(channelLabels[channel]));
  const rules = t(`pluginRules_${health.rulesMode}`);
  return `<div class="runtime-heading" data-plugin-health><h3>${esc(t("pluginHealth"))}</h3>
    <span class="badge ${health.issueCode ? "state-reviewing" : "success-badge"}">${esc(t(health.issueCode ? "pluginNeedsAttention" : "available"))}</span></div>
    ${facts([
      [t("pluginMcp"), esc(t("pluginMcpConnected", health.version))],
      [t("pluginRuntime"), esc(t("pluginRuntimeFact", health.nodeVersion, rules))],
      [t("pluginChannels"), esc(channels.join(" · ") || t("pluginNoChannels"))],
    ])}
    ${health.issueCode ? `<p class="muted" role="status" data-plugin-issue>${esc(t(`pluginIssue_${health.issueCode}`))}</p>` : ""}`;
}

/** 运行时检测的路径与用户可保存的覆盖值分别展示。 */
function runtimes(ctx) {
  const { t, snapshot, ui } = ctx;
  const config = snapshot.config.runtimes?.codex ?? {};
  const codex = ui.environment?.codex;
  const claude = ui.environment?.claude;
  const diagnostics = codex?.diagnostics;
  const code = (value) => esc(value || "—");
  const status = (result) => `<span class="badge ${result?.available ? "success-badge" : ""}">${esc(t(result ? result.available ? "available" : "unavailable" : "unscanned"))}</span>`;
  return `<section class="card panel runtimes-card" data-scroll-anchor="runtimes"><h2 tabindex="0" data-tip="${esc(t("runtimesHelp"))}">${icon("terminal", 17)}${esc(t("runtimes"))}</h2>
    ${pluginHealthRow(ctx)}
    <div class="runtime-heading"><h3>Codex CLI</h3>${status(codex)}</div>
    ${codex ? facts([[t("version"), code(codex.version)], [t("exePath"), code(codex.executablePath)],
      ["CODEX_HOME", `${code(codex.codexHome)} · ${esc(t(`homeSource_${diagnostics?.codexHomeSource || codex.codexHomeSource || "default"}`))}`],
      [t("accountLogin"), esc(t(`auth_${diagnostics?.authStatus || codex.authStatus || "missing"}`))],
      [t("quotaReadStatus"), diagnostics ? `${esc(t(`quotaSource_${diagnostics.quotaSource}`))} · ${esc(t(`liveStatus_${diagnostics.liveStatus}`))}` : "—"]]) : ""}
    ${diagnostics?.issueCode ? `<p class="probe-result" role="status">${esc(t(`codexIssue_${diagnostics.issueCode}`))}</p>` : ""}
    <form class="settings-form" data-form="runtime">
      ${field(ctx, "runtime", "executablePath", t("exePath"), config.executablePath, { max: 4096, placeholder: t("autoPath") })}
      ${field(ctx, "runtime", "codexHome", "CODEX_HOME", config.codexHome, { max: 4096, placeholder: t("autoPath") })}
      <div class="form-actions split">${field(ctx, "runtime", "officialAccount", t("officialAccount"), snapshot.config.providers?.codexPlus?.enabled !== false, { type: "checkbox" })}${saveButton(ctx)}</div>
    </form>
    <div class="runtime-heading claude"><h3 tabindex="0" data-tip="${esc(t("claudeHelp"))}">Claude Code CLI</h3>${status(claude)}</div>
    ${claude ? facts([
      [t("version"), code(claude.version)],
      [t("exePath"), code(claude.executablePath)],
    ]) : ""}
    <form class="settings-form claude-form" data-form="claude-runtime">
      ${field(ctx, "claude-runtime", "executablePath", t("exePath"), snapshot.config.runtimes?.claude?.executablePath, { max: 4096, placeholder: t("autoPath") })}
      <div class="form-grid">
        ${field(ctx, "claude-runtime", "defaultModel", t("claudeDefaultModel"), snapshot.config.runtimes?.claude?.defaultModel || "sonnet", { max: 120, placeholder: "sonnet" })}
        ${field(ctx, "claude-runtime", "defaultEffort", t("claudeDefaultEffort"), snapshot.config.runtimes?.claude?.defaultEffort || "high", {
          choices: [["low", "low"], ["medium", "medium"], ["high", "high"], ["xhigh", "xhigh"], ["max", "max"]],
        })}
      </div>
      <div class="form-actions split">${field(ctx, "claude-runtime", "enabled", t("claudeEnable"), snapshot.config.runtimes?.claude?.enabled === true, { type: "checkbox" })}${saveButton(ctx)}</div>
    </form>
  </section>`;
}

/** Magpie 网关设置和目录勾选分开保存，防止配置草稿被勾选操作提交。 */
function magpie(ctx) {
  const { t, snapshot, ui, busy } = ctx;
  const cfg = snapshot.config.providers?.magpie ?? {};
  const magpie = ui.environment?.magpie;
  const selected = ui.models ?? new Set(cfg.selectedModels ?? []);
  const total = magpie?.totalModels ?? 0;
  const status = cfg.enabled === false ? "disabled" : magpie ? magpie.reachable ? "online" : total ? "cachedCatalog" : "unavailable" : "unscanned";
  return `<section class="card panel magpie-card" data-scroll-anchor="magpie"><h2 tabindex="0" data-tip="${esc(t("magpieHelp"))}">${icon("routing", 17)}${esc(t("magpie"))}
    <span class="badge ${status === "online" ? "success-badge" : ""}">${esc(t(status))}</span></h2>
    <form class="settings-form" data-form="magpie">
      ${field(ctx, "magpie", "baseUrl", t("baseUrl"), cfg.baseUrl, { type: "url", max: 2048, required: true })}
      ${field(ctx, "magpie", "apiKey", t("apiKey"), "", { type: "password", max: 4096, placeholder: cfg.apiKey ? t("keepKey") : "" })}
      <div class="form-actions split">${field(ctx, "magpie", "enabled", t("enable"), cfg.enabled !== false, { type: "checkbox" })}${saveButton(ctx)}</div>
    </form>
    <div class="catalog">
      <div class="catalog-heading"><span>${magpie ? esc(t("modelCount", total)) : esc(t("scanNeeded"))}</span><strong>${esc(t("selectedCount", selected.size))}</strong></div>
      ${magpie || selected.size ? search("models", ui.search.models, t("searchModels")) : ""}
      ${modelGroups(ctx, magpie, selected)}
      <div class="form-actions">${button("save-models", t("saveSelection"), { kind: "primary", disabled: !ui.models || busy("config") || busy("scan") })}</div>
    </div>
  </section>`;
}

/** 保留离线或已消失模型的勾选，便于用户显式取消；搜索覆盖渠道和模型名。 */
function modelGroups({ t, ui, fmt }, magpie, selected) {
  const groups = magpie?.groups ?? [];
  const known = new Set(groups.flatMap((group) => group.models.map((model) => model.id)));
  const missing = [...selected].filter((id) => !known.has(id));
  const source = missing.length ? [...groups, { owner: t("missingCatalog"), key: "missing", models: missing.map((id) => ({ id })) }] : groups;
  const q = ui.search.models.trim().toLowerCase();
  const rendered = source.flatMap((group) => {
    const matches = group.models.filter((model) => [group.owner, model.id, model.displayName].some((value) => String(value ?? "").toLowerCase().includes(q)));
    if (!matches.length) return [];
    const checked = group.models.filter((model) => selected.has(model.id)).length;
    const header = `<span class="group-title"><strong>${esc(group.owner)}</strong>${group.isFreeOwner ? `<span class="badge success-badge">${esc(t("freeChannel"))}</span>` : ""}</span>
      <small class="count">${checked}/${group.models.length}</small>`;
    const body = matches.map((model) => {
      const title = model.displayName || model.id;
      const details = [title === model.id ? "" : model.id, model.ctx == null ? "" : `${t("context")} ${fmt.number(model.ctx)}`, model.efforts?.join(" / ")].filter(Boolean);
      return `<label class="model-line" data-tip="${esc(t("modelSelectionHelp"))}"><input class="toggle-switch" type="checkbox" role="switch" aria-label="${esc(title)}" data-model="${esc(model.id)}" data-focus-key="model:${esc(model.id)}" ${selected.has(model.id) ? "checked" : ""} ${model.id.length > 200 ? "disabled" : ""}>
        <span><strong>${esc(title)}</strong>${details.length ? `<small>${esc(details.join(" · "))}</small>` : ""}</span>
        ${model.consumesCodexPlus ? `<small class="badge state-reviewing">${esc(t("paidChannel"))}</small>` : ""}
      </label>`;
    }).join("");
    return [disclosure(`catalog:${group.key ?? group.owner}`, header, `<div class="model-list">${body}</div>`, "model-group", Boolean(q))];
  });
  return `<div class="model-groups">${rendered.join("") || (q ? empty(t("emptyFilter")) : "")}</div>`;
}

/** 自定义网关可独立测试，编辑草稿的 Key 不从脱敏配置回填。 */
function customProviders(ctx) {
  const { t, ui, snapshot, busy } = ctx;
  const providers = snapshot.config.providers?.custom ?? [];
  const rows = providers.map((provider) => {
    const result = ui.probes.get(provider.id) ?? ui.environment?.custom?.find((row) => row.id === provider.id);
    return `<section class="provider-row"><div class="provider-meta"><h3>${esc(provider.name)}</h3>
      ${provider.isFree ? `<span class="badge success-badge">${esc(t("freeChannel"))}</span>` : ""}
      ${provider.enabled === false ? `<span class="badge">${esc(t("disabled"))}</span>` : ""}
      <small>${esc(provider.baseUrl)} · ${esc(provider.wireApi)}</small>
      ${probeResult(ctx, result)}</div>
      <div class="form-actions">
        ${button("test-provider", t("test"), { id: provider.id, disabled: busy(`test:${provider.id}`) || busy("config") })}
        ${button("edit-provider", t("edit"), { id: provider.id, disabled: busy("config") })}
        ${button("delete-provider", t("remove"), { id: provider.id, kind: "danger", disabled: busy("config") || busy("scan") })}
      </div></section>`;
  }).join("");
  return `<section class="card panel" data-scroll-anchor="providers"><div class="panel-heading">
    <h2 tabindex="0" data-tip="${esc(t("customGatewaysHelp"))}">${icon("sliders", 17)}${esc(t("customGateways"))}</h2>
    ${button("add-provider", t("addProvider"), { symbol: "plus", disabled: busy("config") })}
    </div>
    ${ui.provider == null ? "" : providerEditor(ctx, providers.find((provider) => provider.id === ui.provider))}
    ${rows || (ui.provider == null ? empty(t("empty")) : "")}
  </section>`;
}

/** 编辑页测试使用当前表单数据，读到的模型可显式填入模型清单。 */
function providerEditor(ctx, provider) {
  const { t, ui, busy } = ctx;
  const result = ui.probes.get("editor");
  const key = "provider";
  return `<form class="provider-editor settings-form" data-form="provider">
    <h3>${esc(t(provider ? "editProvider" : "addProvider"))}</h3>
    <div class="form-grid">
      ${field(ctx, key, "name", t("providerName"), provider?.name, { max: 200, required: true })}
      ${field(ctx, key, "baseUrl", t("baseUrl"), provider?.baseUrl, { type: "url", max: 2048, required: true })}
      ${field(ctx, key, "apiKey", t("apiKey"), "", { type: "password", max: 4096, placeholder: provider?.hasApiKey ? t("keepKey") : "" })}
      ${field(ctx, key, "wireApi", t("protocol"), provider?.wireApi ?? "responses", { choices: [["responses", "Responses"], ["chat_completions", "Chat Completions"]] })}
      ${field(ctx, key, "defaultEffort", t("defaultEffort"), provider?.defaultEffort || "high", { max: 20 })}
      ${field(ctx, key, "models", t("modelIds"), provider?.models?.join("\n"), { rows: 2 })}
      ${field(ctx, key, "isFree", t("freeChannel"), provider?.isFree ?? false, { type: "checkbox" })}
      ${field(ctx, key, "enabled", t("enable"), provider?.enabled !== false, { type: "checkbox" })}
    </div>
    ${probeResult(ctx, result)}
    <div class="form-actions">
      ${result?.reachable && result.discoveredModels?.length ? button("use-models", t("useDiscovered")) : ""}
      ${button("test-editor", t("test"), { disabled: busy("test:editor") || busy("config") })}
      ${button("close-provider", t("cancel"), { disabled: busy("config") })}
      ${saveButton(ctx)}
    </div>
  </form>`;
}

/** 连接结果显示延迟、模型总数与服务端失败原因。 */
function probeResult({ t, fmt }, result) {
  if (!result) return "";
  const label = result.reachable ? `${t("online")} · ${fmt.number(result.latencyMs)} ms · ${t("modelCount", fmt.number(result.modelCount))}`
    : result.error || t("testFailed");
  return `<small class="probe-result ${result.reachable ? "positive" : "negative"}">${esc(label)}</small>`;
}

/** 红线规则按行编辑，预设名称与说明使用服务端提供的双语字段。 */
function guardrails(ctx) {
  const { t, ui, locale, snapshot } = ctx;
  const cfg = snapshot.config.guardrails ?? {};
  const current = ui.forms.get("guardrails")?.activePreset ?? cfg.activePreset;
  const key = locale === "en" ? "En" : "Zh";
  const customRules = ui.forms.get("guardrails")?.customRules ?? cfg.customRules?.join("\n") ?? "";
  const count = customRules.split("\n").filter((rule) => rule.trim()).length;
  const selectedLocale = ui.forms.get("guardrails")?.locale ?? locale;
  return `<section class="card panel guardrails-card" data-scroll-anchor="guardrails"><h2 tabindex="0" data-tip="${esc(t("guardrailsHelp"))}">${icon("shield", 17)}${esc(t("guardrails"))}</h2>
    <form class="settings-form" data-form="guardrails">
      <div class="presets">${(snapshot.guardrailPresets ?? []).map((preset) => {
        const titleKey = `preset:${preset.id}:title`;
        const helpKey = `preset:${preset.id}:details`;
        const title = t(titleKey) === titleKey ? preset[`name${key}`] : t(titleKey);
        const help = t(helpKey) === helpKey ? preset[`description${key}`] : t(helpKey);
        return `<label class="preset"${help && help !== title ? ` data-tip="${esc(help)}"` : ""}>
          <input type="radio" name="activePreset" data-focus-key="preset:${esc(preset.id)}" value="${esc(preset.id)}" ${current === preset.id ? "checked" : ""}>
          <strong>${esc(title)}</strong></label>`;
      }).join("")}</div>
      ${disclosure("guardrails:custom", `<span>${esc(t("customRulesSummary"))}</span><small class="count">${esc(count ? t("rulesCount", count) : t("rulesUnset"))}</small>`, field(ctx, "guardrails", "customRules", t("customRules"), customRules, { rows: 3 }), "custom-rules-fold", count > 0)}
      <div class="setting-row" data-tip="${esc(t("languageHelp"))}"><strong class="setting-copy">${esc(t("language"))}</strong>
        <select name="locale" data-focus-key="guardrails:locale" aria-label="${esc(t("language"))}"><option value="zh-CN" ${selectedLocale === "zh-CN" ? "selected" : ""}>简体中文</option><option value="en" ${selectedLocale === "en" ? "selected" : ""}>English</option></select></div>
      ${field(ctx, "guardrails", "disableNestedSubagents", t("noNested"), cfg.disableNestedSubagents !== false, { type: "checkbox" })}
      <div class="form-actions">${saveButton(ctx)}</div>
    </form>
  </section>`;
}

/** 展示已安装版本、自动检查开关与带说明的下载通道设置。 */
function updatesCard(ctx) {
  const { t, snapshot, busy, fmt, appVersion } = ctx;
  const upd = snapshot.updateStatus || {};
  const uiConfig = snapshot.config.ui || {};
  const autoCheck = uiConfig.autoCheckUpdates !== false;
  const cur = appVersion || snapshot.appVersion || "2.0.0";
  const hasUpdate = Boolean(upd.hasUpdate && upd.latestVersion);
  const badgeHtml = snapshot.updateInstall?.requiresReload
    ? `<span class="badge success-badge">${esc(t("updateReloadPending"))}</span>`
    : hasUpdate
    ? `<span class="badge state-reviewing">${esc(t("updateAvailableBadge", upd.latestVersion))}</span>`
    : `<span class="badge ${upd.error ? "state-failed" : upd.latestVersion ? "success-badge" : ""}">${esc(t(upd.error ? "updateCheckError" : upd.latestVersion ? "upToDate" : "updateUnknown"))}</span>`;
  return `<section class="card panel update-card" data-scroll-anchor="updates">
    <div class="panel-heading">
      <h2>${icon("spark", 17)}${esc(t("versionAndUpdates"))} ${badgeHtml}</h2>
      <div class="form-actions">
        ${button("open-update", t("viewChangelog"), { disabled: busy("update") })}
        ${button("check-update", t(busy("update") ? "checkingUpdate" : "checkUpdates"), { kind: "primary", symbol: "refresh", disabled: busy("update") })}
      </div>
    </div>
    ${facts([
      [t("currentVersion"), `v${esc(cur)}`],
      [t("latestVersion"), upd.latestVersion ? `v${esc(upd.latestVersion)}` : esc(t("unscanned"))],
      [t("lastChecked"), upd.checkedAt ? esc(fmt.date(upd.checkedAt)) : esc(t("notCheckedYet"))],
    ])}
    <div class="update-card-toggle">
      <label class="switch-label setting-row" data-tip="${esc(t("autoCheckUpdatesHelp"))}"><strong class="setting-copy">${esc(t("autoCheckUpdates"))}</strong><input class="toggle-switch" type="checkbox" role="switch" aria-label="${esc(t("autoCheckUpdates"))}" data-toggle="auto-update" ${autoCheck ? "checked" : ""}></label>
    </div>
    <form class="update-channel-form" data-form="updates">
      <div class="form-grid">
        ${field(ctx, "updates", "updateMirrorMode", t("updateMirrorMode"), uiConfig.updateMirrorMode || "auto", {
          choices: [["auto", t("updateMirrorAuto")], ["direct", t("updateMirrorDirect")], ["mirror", t("updateMirrorFirst")]],
        })}
        ${field(ctx, "updates", "customUpdateMirror", t("customUpdateMirror"), uiConfig.customUpdateMirror, {
          type: "url", max: 512, placeholder: t("customUpdateMirrorPlaceholder"),
        })}
      </div>
      ${field(ctx, "updates", "updateRepo", t("updateRepo"), uiConfig.updateRepo, {
        max: 120, placeholder: t("updateRepoPlaceholder"),
      })}
      <div class="form-actions">${saveButton(ctx)}</div>
    </form>
    ${upd.error ? `<p class="probe-result negative" role="status">${esc(t(upd.error))}</p>` : ""}
  </section>`;
}

/** 汇总所有可配置模型（策略可用清单、Magpie 勾选项、自定义网关及已有画像），按通道分组去重。 */
function collectAvailableModels(snapshot, t) {
  const byKey = new Map();
  const add = (provider, model, efforts = []) => {
    if (!provider || !model) return;
    const key = `${provider}:${model}`;
    const existing = byKey.get(key);
    if (existing) {
      if (!existing.efforts.length && efforts.length) existing.efforts = efforts;
      return;
    }
    byKey.set(key, {
      key,
      provider,
      model,
      efforts: Array.isArray(efforts) ? efforts : [],
      channel: channelLabel({ provider, model }, snapshot, t),
    });
  };
  for (const entry of snapshot.modelPolicy?.eligibleModels ?? []) {
    add(entry.provider, entry.model, entry.efforts);
  }
  for (const model of snapshot.config?.providers?.magpie?.selectedModels ?? []) {
    add("magpie", model);
  }
  for (const prov of snapshot.config?.providers?.custom ?? []) {
    if (prov.enabled === false) continue;
    for (const model of prov.models ?? []) add(prov.id, model, prov.defaultEffort ? [prov.defaultEffort] : []);
  }
  for (const [key, profile] of Object.entries(snapshot.config?.modelProfiles ?? {})) {
    const existing = byKey.get(key);
    if (existing) {
      if (profile?.reasoningEffort && !existing.efforts.includes(profile.reasoningEffort)) {
        existing.efforts = [profile.reasoningEffort, ...existing.efforts];
      }
      continue;
    }
    const colon = key.indexOf(":");
    const provider = colon > 0 ? key.slice(0, colon) : "";
    const model = colon > 0 ? key.slice(colon + 1) : key;
    add(provider || "codex-plus", model, profile?.reasoningEffort ? [profile.reasoningEffort] : []);
  }
  const groups = new Map();
  for (const item of byKey.values()) {
    const list = groups.get(item.channel) ?? [];
    list.push(item);
    groups.set(item.channel, list);
  }
  return { list: [...byKey.values()], byKey, groups };
}

/** 获取提示词的本地化展示名。 */
function presetName(preset, locale) {
  return locale === "en" ? preset.nameEn : preset.nameZh;
}

/** 编码任务分工提示词下拉项。 */
function encodePromptChoice(entry) {
  if (!entry || entry.promptMode === "inherit") return "inherit";
  if (entry.promptMode === "system") return `system:${entry.promptId || "system_default"}`;
  if (entry.promptMode === "custom") return entry.promptId ? `custom:${entry.promptId}` : "custom:__inline__";
  return "inherit";
}

/** 生成任务分工提示词标签文字（用于已配置模型列表摘要）。 */
function summarizePromptBinding(entry, snapshot, t, locale) {
  if (!entry || entry.promptMode === "inherit") return "";
  if (entry.promptMode === "system") {
    const preset = (snapshot.promptPresets ?? []).find((item) => item.id === entry.promptId);
    return preset ? presetName(preset, locale) : t("promptNativeShort");
  }
  if (entry.promptMode === "custom") {
    const custom = (snapshot.config?.prompts?.customPrompts ?? []).find((item) => item.id === entry.promptId);
    return custom ? custom.name : t("promptModeCustomShort");
  }
  return "";
}

/** 编码全局兜底提示词为单一下拉值。 */
function encodeGlobalFallback(cfg = {}) {
  if (cfg.defaultMode === "custom") {
    return cfg.defaultCustomPromptId ? `custom:${cfg.defaultCustomPromptId}` : "custom:__inline__";
  }
  return `system:${cfg.defaultPresetId || "system_default"}`;
}

/** Codex CLI 提示词卡片：前置自定义提示词库，全局兜底与内置预设预览折叠在下方。 */
function codexPromptsCard(ctx) {
  const { t, ui, snapshot, locale, busy } = ctx;
  const cfg = snapshot.config.prompts ?? {};
  const presets = snapshot.promptPresets ?? [];
  const customPrompts = cfg.customPrompts ?? [];
  const draft = ui.forms.get("codex-prompts") ?? {};
  const defaultRef = draft.defaultPromptRef ?? encodeGlobalFallback(cfg);
  const presetDescKey = locale === "en" ? "descriptionEn" : "descriptionZh";

  let activeLabel = t("promptNativeShort");
  let previewDesc = "";
  let previewText = t("promptNativeNote");
  let isInlineCustom = false;
  if (defaultRef === "custom:__inline__") {
    activeLabel = t("promptModeCustomShort");
    isInlineCustom = true;
  } else if (defaultRef.startsWith("custom:")) {
    const cid = defaultRef.slice("custom:".length);
    const custom = customPrompts.find((item) => item.id === cid);
    if (custom) {
      activeLabel = custom.name;
      previewDesc = custom.description || "";
      previewText = custom.content || "";
    }
  } else {
    const pid = defaultRef.startsWith("system:") ? defaultRef.slice("system:".length) : defaultRef;
    const preset = presets.find((item) => item.id === pid) ?? presets[0];
    if (preset) {
      activeLabel = presetName(preset, locale);
      previewDesc = preset[presetDescKey] || "";
      previewText = preset.content || t("promptNativeNote");
    }
  }

  const fallbackOptions = [
    `<optgroup label="${esc(t("promptModeSystem"))}">${presets.map((preset) => {
      const val = `system:${preset.id}`;
      return `<option value="${esc(val)}" ${defaultRef === val ? "selected" : ""}>${esc(presetName(preset, locale))}</option>`;
    }).join("")}</optgroup>`,
    `<optgroup label="${esc(t("promptModeCustom"))}">${[
      ...customPrompts.map((item) => {
        const val = `custom:${item.id}`;
        return `<option value="${esc(val)}" ${defaultRef === val ? "selected" : ""}>${esc(item.name)}</option>`;
      }),
      `<option value="custom:__inline__" ${defaultRef === "custom:__inline__" ? "selected" : ""}>${esc(t("promptInlineOption"))}</option>`,
    ].join("")}</optgroup>`,
  ].join("");

  const editingItem = ui.promptEditor
    ? customPrompts.find((item) => item.id === ui.promptEditor)
    : null;
  const editorHtml = ui.promptEditor == null ? "" : `<form class="prompt-editor settings-form" data-form="prompt-editor">
    <h3>${esc(t(editingItem ? "editPrompt" : "addPrompt"))}</h3>
    ${field(ctx, "prompt-editor", "name", t("promptName"), editingItem?.name, { max: 100, required: true })}
    ${field(ctx, "prompt-editor", "description", t("promptDesc"), editingItem?.description, { max: 300 })}
    ${field(ctx, "prompt-editor", "content", t("promptContent"), editingItem?.content, { rows: 4, max: 12000, required: true, placeholder: t("promptInlinePlaceholder") })}
    <div class="form-actions">
      ${button("close-prompt", t("cancel"), { disabled: busy("config") })}
      ${saveButton(ctx)}
    </div>
  </form>`;

  const libraryRows = customPrompts.map((item) => {
    const snippet = item.description || item.content.replace(/\s+/g, " ").slice(0, 72);
    return `<div class="prompt-item">
      <div class="prompt-item-meta">
        <strong>${esc(item.name)}</strong>
        <small>${esc(snippet)}</small>
      </div>
      <div class="form-actions">
        ${button("edit-prompt", t("edit"), { id: item.id, disabled: busy("config") })}
        ${button("delete-prompt", t("remove"), { id: item.id, kind: "danger", disabled: busy("config") })}
      </div>
    </div>`;
  }).join("");

  const fallbackBody = `<form class="settings-form snippet-panel" data-form="codex-prompts">
    <label class="field"><span>${esc(t("promptFallbackLabel"))}</span>
      <select name="defaultPromptRef" data-rerender="true" data-focus-key="codex-prompts:defaultPromptRef">${fallbackOptions}</select>
    </label>
    ${isInlineCustom
      ? field(ctx, "codex-prompts", "defaultCustomText", t("promptInlineLabel"), cfg.defaultCustomText, { rows: 3, max: 12000, placeholder: t("promptInlinePlaceholder") })
      : `<small class="muted" data-prompt-desc>${esc(previewDesc)}</small>
         <pre class="prompt-preview" data-prompt-preview>${esc(previewText)}</pre>`}
    <div class="form-actions">${saveButton(ctx)}</div>
  </form>`;

  return `<section class="card panel prompts-card" data-scroll-anchor="prompts">
    <div class="panel-heading">
      <h2 tabindex="0" data-tip="${esc(t("codexPromptsHelp"))}">${icon("chat", 17)}${esc(t("codexPromptsTitle"))}</h2>
      ${button("add-prompt", t("addPrompt"), { symbol: "plus", disabled: busy("config") })}
    </div>
    <div class="prompt-library">
      <div class="sub-section-head"><h3>${esc(t("promptLibrary"))}</h3><span class="count">${customPrompts.length}</span></div>
      ${editorHtml}
      ${libraryRows || (ui.promptEditor == null ? `<p class="muted">${esc(t("promptEmptyLibrary"))}</p>` : "")}
    </div>
    ${disclosure("prompts:fallback", `<span>${esc(t("promptFallbackSummary"))}</span><small class="count">${esc(activeLabel)}</small>`, fallbackBody, "custom-rules-fold", false)}
    ${promptSnippetsSection(ctx)}
  </section>`;
}

/** 复用片段与模板变量折叠区（支持一键复制变量占位符与片段增删改）。 */
function promptSnippetsSection(ctx) {
  const { t, ui, snapshot, busy } = ctx;
  const snippets = snapshot.config?.prompts?.snippets ?? [];
  const vars = snapshot.promptTemplateVars ?? ["taskTitle", "taskKind", "tier", "sandbox", "repoName", "allowedPaths", "acceptanceCriteria"];
  const chips = [
    ...vars.map((name) => `{{${name}}}`),
    "{{snippet:名称}}",
  ].map((token) => `<button type="button" class="var-chip" data-action="copy-var" data-id="${esc(token)}">${esc(token)}</button>`).join("");

  const editingSnippet = ui.snippetEditor
    ? snippets.find((item) => item.id === ui.snippetEditor)
    : null;
  const editorHtml = ui.snippetEditor == null ? "" : `<form class="prompt-editor settings-form" data-form="snippet-editor">
    <h3>${esc(t(editingSnippet ? "editSnippet" : "addSnippet"))}</h3>
    ${field(ctx, "snippet-editor", "name", t("snippetName"), editingSnippet?.name, { max: 60, required: true, placeholder: t("snippetNamePlaceholder") })}
    ${field(ctx, "snippet-editor", "content", t("snippetContent"), editingSnippet?.content, { rows: 3, max: 4000, required: true })}
    <div class="form-actions">
      ${button("close-snippet", t("cancel"), { disabled: busy("config") })}
      ${saveButton(ctx)}
    </div>
  </form>`;

  const rows = snippets.map((item) => {
    const token = `{{snippet:${item.name}}}`;
    return `<div class="prompt-item">
      <div class="prompt-item-meta">
        <strong>${esc(item.name)}</strong>
        <small>${esc(token)} · ${esc(item.content.replace(/\s+/g, " ").slice(0, 56))}</small>
      </div>
      <div class="form-actions">
        ${button("edit-snippet", t("edit"), { id: item.id, disabled: busy("config") })}
        ${button("delete-snippet", t("remove"), { id: item.id, kind: "danger", disabled: busy("config") })}
      </div>
    </div>`;
  }).join("");

  const body = `<div class="snippet-panel">
    <small class="muted">${esc(t("promptVarsHint"))}</small>
    <div class="var-chips">${chips}</div>
    <div class="sub-section-head"><h3>${esc(t("promptSnippetsTitle"))}</h3>${button("add-snippet", t("addSnippet"), { symbol: "plus", disabled: busy("config") })}</div>
    ${editorHtml}
    <div class="snippet-list">${rows || (ui.snippetEditor == null ? `<p class="muted">${esc(t("snippetEmpty"))}</p>` : "")}</div>
  </div>`;
  return disclosure("prompts:snippets", `<span>${esc(t("promptSnippetsTitle"))}</span><small class="count">${snippets.length}</small>`, body, "custom-rules-fold", snippets.length > 0 || ui.snippetEditor != null);
}

/** 模型能力标签与专属提示词画像卡片。 */
function modelProfilesCard(ctx) {
  const { t, ui, snapshot, locale, busy } = ctx;
  const presets = snapshot.promptPresets ?? [];
  const customPrompts = snapshot.config?.prompts?.customPrompts ?? [];
  const capabilities = snapshot.modelCapabilities?.length ? snapshot.modelCapabilities : FALLBACK_CAPABILITIES;
  const profiles = snapshot.config?.modelProfiles ?? {};
  const { byKey, groups } = collectAvailableModels(snapshot, t);
  const capKey = locale === "en" ? "nameEn" : "nameZh";
  const capLabel = (id) => capabilities.find((item) => item.id === id)?.[capKey] ?? id;

  const pickerGroups = [...groups.entries()].map(([label, items]) =>
    `<optgroup label="${esc(label)}">${items.map((item) =>
      `<option value="${esc(item.key)}" ${item.key === ui.modelProfileKey ? "selected" : ""}>${esc(item.model)}</option>`).join("")}</optgroup>`
  ).join("");

  let editorHtml = "";
  if (ui.modelProfileKey) {
    const activeKey = ui.modelProfileKey;
    const entry = profiles[activeKey] ?? {};
    const draft = ui.forms.get("model-profile") ?? {};
    const activeCaps = ui.modelProfileCaps ?? new Set(entry.capabilities ?? []);
    const promptMode = draft.promptMode ?? entry.promptMode ?? "inherit";
    const rawPromptId = draft.promptId ?? entry.promptId ?? "";
    const promptId = promptMode === "system"
      ? (presets.some((item) => item.id === rawPromptId) ? rawPromptId : "system_default")
      : promptMode === "custom"
        ? (customPrompts.some((item) => item.id === rawPromptId) ? rawPromptId : "")
        : "";
    const modelMeta = byKey.get(activeKey);

    const promptModeChoices = [
      ["inherit", t("promptModeInherit")],
      ["system", t("promptModeSystemShort")],
      ["custom", t("promptModeCustomShort")],
    ];
    const systemChoices = presets.map((item) => [item.id, presetName(item, locale)]);
    const customChoices = [
      ["", t("promptInlineOption")],
      ...customPrompts.map((item) => [item.id, item.name]),
    ];

    editorHtml = `<form class="profile-editor settings-form" data-form="model-profile">
      <div class="sub-section-head">
        <strong>${esc(modelMeta?.model || activeKey)}</strong>
        ${modelMeta ? `<small class="muted">${esc(modelMeta.channel)}</small>` : ""}
      </div>
      <div class="field"><span>${esc(t("modelCapabilitiesLabel"))}</span>
        <div class="cap-pills">
          ${capabilities.map((cap) => {
            const pressed = activeCaps.has(cap.id);
            return `<button type="button" class="button pill cap-pill" data-action="toggle-model-cap" data-id="${esc(cap.id)}" aria-pressed="${pressed}">${esc(cap[capKey])}</button>`;
          }).join("")}
        </div>
      </div>
      ${field(ctx, "model-profile", "notes", t("modelNotesLabel"), entry.notes, { max: 300, placeholder: t("modelNotesPlaceholder") })}
      ${field(ctx, "model-profile", "reasoningEffort", t("modelEffortLabel"), entry.reasoningEffort ?? "", {
        choices: [
          ["", t("effortInherit")],
          ["none", "none"],
          ["minimal", "minimal"],
          ["low", "low"],
          ["medium", "medium"],
          ["high", "high"],
          ["xhigh", "xhigh"],
          ["max", "max"],
        ],
      })}
      ${field(ctx, "model-profile", "promptMode", t("modelPromptLabel"), promptMode, { choices: promptModeChoices, rerender: true })}
      ${promptMode === "system"
        ? field(ctx, "model-profile", "promptId", t("promptPresetSelect"), promptId, { choices: systemChoices })
        : promptMode === "custom"
          ? `${field(ctx, "model-profile", "promptId", t("promptCustomSelect"), promptId, { choices: customChoices, rerender: true })}
             ${!promptId ? field(ctx, "model-profile", "customPrompt", t("promptInlineLabel"), entry.customPrompt, { rows: 3, max: 12000, placeholder: t("promptInlinePlaceholder") }) : ""}`
          : ""}
      <div class="form-actions">
        ${Object.hasOwn(profiles, activeKey) ? button("clear-model-profile", t("clearProfile"), { id: activeKey, kind: "danger", disabled: busy("config") }) : ""}
        ${button("close-model-profile", t("cancel"), { disabled: busy("config") })}
        ${saveButton(ctx)}
      </div>
    </form>`;
  }

  const configuredEntries = Object.entries(profiles);
  const configuredHtml = configuredEntries.map(([key, profile]) => {
    const meta = byKey.get(key);
    const colon = key.indexOf(":");
    const displayModel = meta?.model || (colon > 0 ? key.slice(colon + 1) : key);
    const displayChannel = meta?.channel || (colon > 0 ? key.slice(0, colon) : "");
    const promptTag = summarizePromptBinding(profile, snapshot, t, locale);
    const capBadges = (profile.capabilities ?? []).map((id) => `<span class="badge">${esc(capLabel(id))}</span>`).join("");
    return `<div class="profile-item">
      <div class="profile-item-meta">
        <strong>${esc(displayModel)}</strong>
        ${displayChannel ? `<small>${esc(displayChannel)}${profile.notes ? ` · ${esc(profile.notes)}` : ""}</small>` : profile.notes ? `<small>${esc(profile.notes)}</small>` : ""}
        <div class="cap-badges">${profile.reasoningEffort ? `<span class="badge success-badge">${esc(profile.reasoningEffort)}</span>` : ""}${capBadges}${promptTag ? `<span class="badge state-running">${esc(promptTag)}</span>` : ""}</div>
      </div>
      <div class="form-actions">
        ${button("edit-model-profile", t("edit"), { id: key, disabled: busy("config") })}
      </div>
    </div>`;
  }).join("");

  return `<section class="card panel model-profiles-card" data-scroll-anchor="model-profiles">
    <h2 tabindex="0" data-tip="${esc(t("modelProfilesHelp"))}">${icon("spark", 17)}${esc(t("modelProfilesTitle"))}</h2>
    <label class="field">
      <span>${esc(t("selectModelToConfig"))}</span>
      <select data-model-profile-pick data-focus-key="model-profiles:pick" aria-label="${esc(t("selectModelToConfig"))}">
        <option value="">${esc(t("selectModelToConfig"))}</option>
        ${pickerGroups}
      </select>
    </label>
    ${editorHtml}
    <div class="profile-list">
      <div class="sub-section-head"><h3>${esc(t("configuredModels", configuredEntries.length))}</h3></div>
      ${configuredHtml || `<p class="muted">${esc(t("noConfiguredModels"))}</p>`}
    </div>
  </section>`;
}

/** 按任务分工配置执行模型与提示词卡片。 */
function taskRoutesCard(ctx) {
  const { t, ui, snapshot, locale, busy } = ctx;
  const roles = snapshot.taskRoles?.length ? snapshot.taskRoles : FALLBACK_TASK_ROLES;
  const routes = snapshot.config?.routing?.taskRoutes ?? {};
  const previews = snapshot.taskRoutingPreview ?? [];
  const profiles = snapshot.config?.modelProfiles ?? {};
  const presets = snapshot.promptPresets ?? [];
  const customPrompts = snapshot.config?.prompts?.customPrompts ?? [];
  const { groups } = collectAvailableModels(snapshot, t);
  const draft = ui.forms.get("task-routes") ?? {};
  const key = locale === "en" ? "En" : "Zh";

  const blocks = roles.map((role) => {
    const roleId = role.id;
    const entry = routes[roleId] ?? { target: "", promptMode: "inherit", promptId: "", customPrompt: "" };
    const preview = previews.find((item) => item.taskKind === roleId);
    const currentTarget = draft[`target_${roleId}`] ?? entry.target ?? "";
    const currentPrompt = draft[`prompt_${roleId}`] ?? encodePromptChoice(entry);

    const modelOptions = [
      `<option value="" ${currentTarget === "" ? "selected" : ""}>${esc(t("taskRouteAuto"))}</option>`,
      `<option value="capability" ${currentTarget === "capability" ? "selected" : ""}>${esc(t("taskRouteByCap"))}</option>`,
    ];
    const seenTargets = new Set(["", "capability"]);
    for (const [label, items] of groups.entries()) {
      const opts = [];
      for (const item of items) {
        const efforts = item.efforts?.length ? item.efforts : [""];
        const hasCap = Boolean(profiles[item.key]?.capabilities?.includes(roleId) || profiles[item.model]?.capabilities?.includes(roleId));
        for (const effort of efforts) {
          const val = `${item.key}${effort ? ` ${effort}` : ""}`;
          if (seenTargets.has(val)) continue;
          seenTargets.add(val);
          const text = `${hasCap ? "★ " : ""}${item.model}${effort ? ` × ${effort}` : ""}`;
          opts.push(`<option value="${esc(val)}" ${currentTarget === val ? "selected" : ""}>${esc(text)}</option>`);
        }
      }
      if (opts.length) modelOptions.push(`<optgroup label="${esc(label)}">${opts.join("")}</optgroup>`);
    }
    if (currentTarget && !seenTargets.has(currentTarget)) {
      modelOptions.push(`<option value="${esc(currentTarget)}" selected>${esc(t("retainedOverride", currentTarget))}</option>`);
    }

    const promptOptions = [
      `<option value="inherit" ${currentPrompt === "inherit" ? "selected" : ""}>${esc(t("promptModeInherit"))}</option>`,
      `<optgroup label="${esc(t("promptModeSystem"))}">${presets.map((preset) => {
        const val = `system:${preset.id}`;
        return `<option value="${esc(val)}" ${currentPrompt === val ? "selected" : ""}>${esc(presetName(preset, locale))}</option>`;
      }).join("")}</optgroup>`,
      `<optgroup label="${esc(t("promptModeCustom"))}">${[
        ...customPrompts.map((item) => {
          const val = `custom:${item.id}`;
          return `<option value="${esc(val)}" ${currentPrompt === val ? "selected" : ""}>${esc(item.name)}</option>`;
        }),
        `<option value="custom:__inline__" ${currentPrompt === "custom:__inline__" ? "selected" : ""}>${esc(t("promptInlineOption"))}</option>`,
      ].join("")}</optgroup>`,
    ];

    const previewBadge = preview && !preview.unavailable
      ? `<span class="task-route-preview">${esc([preview.model, preview.reasoningEffort].filter(Boolean).join(" × "))} · ${esc(preview.promptLabel || t("promptNativeShort"))}</span>`
      : preview?.unavailable
        ? `<span class="task-route-preview negative">${esc(t("unavailable"))}</span>`
        : "";

    return `<div class="task-route-block">
      <div class="task-route-head"><strong>${esc(role[`name${key}`] || t(`taskRole_${roleId}`))}</strong>${previewBadge}</div>
      <div class="form-grid">
        <label class="field"><span>${esc(t("taskRouteModelLabel"))}</span>
          <select name="target_${esc(roleId)}" data-focus-key="task-routes:target_${esc(roleId)}">${modelOptions.join("")}</select>
        </label>
        <label class="field"><span>${esc(t("taskRoutePromptLabel"))}</span>
          <select name="prompt_${esc(roleId)}" data-rerender="true" data-focus-key="task-routes:prompt_${esc(roleId)}">${promptOptions.join("")}</select>
        </label>
      </div>
      ${currentPrompt === "custom:__inline__"
        ? field(ctx, "task-routes", `customPrompt_${roleId}`, t("promptInlineLabel"), entry.customPrompt, { rows: 2, max: 12000, placeholder: t("promptInlinePlaceholder") })
        : ""}
    </div>`;
  }).join("");

  return `<section class="card panel task-routes-card" data-scroll-anchor="task-routes">
    <h2 tabindex="0" data-tip="${esc(t("taskRoutesHelp"))}">${icon("routing", 17)}${esc(t("taskRoutesTitle"))}</h2>
    <form class="settings-form" data-form="task-routes">
      ${blocks}
      <div class="form-actions">${saveButton(ctx)}</div>
    </form>
  </section>`;
}
