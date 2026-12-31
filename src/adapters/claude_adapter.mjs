/**
 * Claude Code CLI 执行器适配器（stream-json 非交互模式）。
 * 复用 AgentDeck 统一的工单、时间轴、红绿 Diff 快照、安全回滚、提示词模板与任务分工路由。
 *
 * @author AgentDeck Contributors
 */
import fs from "node:fs";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { BaseAdapter } from "./base_adapter.mjs";
import { buildGuardrailInstructions } from "../guardrails/presets.mjs";
import { renderPromptTemplate, resolveCodexPrompt } from "../prompts/presets.mjs";
import { findCliOnPath } from "../providers/codex_plus.mjs";
import { normalizeUsage } from "../core/telemetry.mjs";

const exec = promisify(execFile);
const jsEntry = /\.[cm]?js$/i;
const execOptions = { timeout: 2500, windowsHide: true, maxBuffer: 64 * 1024 };
const CLAUDE_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
const DEFAULT_CLAUDE_MODELS = ["sonnet", "opus", "haiku"];

/** 归一化 Claude CLI 可选模型列表，确保用户自定义默认模型排在首位。 */
export function getClaudeModels(config = {}) {
  const preferred = String(config?.runtimes?.claude?.defaultModel || "sonnet").trim();
  const slugs = [...new Set([preferred, ...DEFAULT_CLAUDE_MODELS].filter(Boolean))];
  return slugs.map((slug) => ({
    slug,
    efforts: ["low", "medium", "high", "xhigh", "max"],
  }));
}

/** 将 Windows npm shim 解析为可直接用 Node 启动的 JS 入口。 */
function resolveClaudeEntry(candidate) {
  if (!candidate) return null;
  const absolute = path.resolve(candidate);
  if (process.platform === "win32" && !jsEntry.test(absolute) && !/\.(exe|com)$/i.test(absolute)) {
    const cliJs = path.join(path.dirname(absolute), "node_modules", "@anthropic-ai", "claude-code", "cli.js");
    if (fs.statSync(cliJs, { throwIfNoEntry: false })?.isFile()) return cliJs;
    const cmdPath = /\.(cmd|bat)$/i.test(absolute) ? absolute : `${absolute}.cmd`;
    if (fs.statSync(cmdPath, { throwIfNoEntry: false })?.isFile()) return cmdPath;
  }
  return fs.statSync(absolute, { throwIfNoEntry: false })?.isFile() ? absolute : null;
}

/** 探测本机 Claude Code CLI 版本与可执行入口。 */
export async function detectClaudeRuntime(config = {}) {
  const runtime = config?.runtimes?.claude ?? {};
  const models = getClaudeModels(config);
  const result = {
    available: false,
    executablePath: "",
    isJsEntry: false,
    version: "",
    models,
  };
  if (runtime.executablePath === undefined && runtime.enabled === false) {
    // 即使未启用也继续尝试探测，方便用户在设置页看到本机是否已安装 Claude Code CLI
  }
  const npmJs = process.platform === "win32" && process.env.APPDATA
    ? path.join(process.env.APPDATA, "npm", "node_modules", "@anthropic-ai", "claude-code", "cli.js")
    : "";
  const candidates = runtime.executablePath
    ? [runtime.executablePath]
    : [npmJs, ...await findCliOnPath("claude")].filter(Boolean);
  const checked = new Set();

  for (const candidate of candidates) {
    try {
      const executablePath = resolveClaudeEntry(candidate);
      if (!executablePath || checked.has(executablePath)) continue;
      checked.add(executablePath);
      const isJsEntry = jsEntry.test(executablePath);
      const isCmd = process.platform === "win32" && /\.(cmd|bat)$/i.test(executablePath);
      const cmd = isJsEntry ? process.execPath : isCmd ? (process.env.ComSpec || "cmd.exe") : executablePath;
      const args = isJsEntry ? [executablePath, "--version"] : isCmd ? ["/d", "/s", "/c", executablePath, "--version"] : ["--version"];
      const { stdout } = await exec(cmd, args, execOptions);
      return {
        ...result,
        available: true,
        executablePath,
        isJsEntry,
        version: String(stdout || "").trim().split(/\r?\n/)[0],
      };
    } catch {
      // 忽略无效候选入口，继续探测下一项
    }
  }
  return result;
}

/** 终止子进程树，确保取消任务时不会留下悬挂进程。 */
function stopWorker(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    execFile("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }, (error) => {
      if (error && child.exitCode === null && child.signalCode === null) child.kill();
    });
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
      setTimeout(() => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        try { process.kill(-child.pid, "SIGKILL"); } catch {}
      }, 3000).unref();
    } catch (error) {
      if (error.code !== "ESRCH") child.kill();
    }
  }
}

function redactText(value, secrets = [], maxLen = 180) {
  let text = String(value ?? "");
  for (const key of secrets) {
    if (typeof key === "string" && key && !key.includes("••••")) text = text.replaceAll(key, "••••");
  }
  text = text
    .replace(/(\bhttps?:\/\/)[^\s/?#<>"\\]+@/gi, "$1")
    .replace(/(\bBearer\s+["']?)[a-z\d._~+/%=•-]+/gi, "$1••••")
    .replace(/\bsk-[a-z\d._~+/%=•-]+/gi, "••••")
    .replace(/\s+/g, " ").trim();
  return text.length > maxLen ? `${text.slice(0, maxLen).trimEnd()}…` : text;
}

/** Claude Code CLI 适配器实现。 */
export class ClaudeAdapter extends BaseAdapter {
  constructor() {
    super("claude", "Claude Code CLI");
  }

  /** 探测本机 Claude Code CLI。 */
  detect(config) {
    return detectClaudeRuntime(config);
  }

  /** 组装首轮或续跑任务提示词，附带路径边界、验收标准与执行安全红线。 */
  buildPrompt(task, brief, isResume, guardrailsConfig) {
    return [
      isResume ? "【继续工单】" : "【协同工单】",
      `任务：${task.title}`,
      `级别：${task.tier} | 沙箱：${task.sandbox} | 轮次：${task.currentRound}/${task.maxRounds}`,
      task.sandbox === "read-only" ? "此任务只允许读取工作区，严禁修改任何文件。" : "保留工作区已有改动。",
      task.allowedPaths?.length ? `允许修改路径：\n${task.allowedPaths.map((item) => `- ${item}`).join("\n")}` : "",
      task.acceptanceCriteria ? `验收标准：\n${task.acceptanceCriteria}` : "",
      buildGuardrailInstructions(guardrailsConfig),
      `${isResume ? "反馈" : "任务说明"}：\n${brief}`,
    ].filter(Boolean).join("\n\n");
  }

  /** 将 Claude Code stream-json 事件转换为 AgentDeck 归一化事件数组。 */
  parseEvent(evt, secrets = []) {
    if (!evt || typeof evt !== "object") return [];
    if (evt.type === "system" && evt.session_id) {
      return [{ type: "thread.started", threadId: String(evt.session_id), summary: "Claude Code 会话已启动" }];
    }
    if (evt.type === "assistant") {
      const blocks = Array.isArray(evt.message?.content) ? evt.message.content : [];
      const events = [];
      for (const block of blocks) {
        if (block?.type === "text" && typeof block.text === "string" && block.text.trim()) {
          events.push({ type: "agent_message", text: block.text, summary: "Claude Code 发来消息" });
        } else if (block?.type === "thinking") {
          events.push({ type: "reasoning", summary: "完成一段分析" });
        } else if (block?.type === "tool_use") {
          const name = redactText(block.name || "", secrets, 60);
          if (name === "Bash" || name === "PowerShell") {
            const cmd = redactText(block.input?.command || "", secrets, 110);
            events.push({ type: "command_execution", toolCall: true, summary: cmd ? `执行命令：\`${cmd}\`` : "执行工作区命令" });
          } else if (name === "Edit" || name === "Write" || name === "NotebookEdit") {
            const file = block.input?.file_path || block.input?.path;
            const fileLabel = typeof file === "string" && file ? redactText(file, secrets, 80) : "";
            events.push({
              type: "file_change",
              toolCall: true,
              files: typeof file === "string" && file ? [file] : [],
              summary: fileLabel ? `修改文件：\`${fileLabel}\`` : "记录 1 项文件变更",
            });
          } else if (name === "Read" || name === "Glob" || name === "Grep") {
            const target = redactText(block.input?.file_path || block.input?.path || block.input?.pattern || "", secrets, 80);
            events.push({
              type: "custom_tool_call",
              toolCall: true,
              summary: `调用工具：\`${name}\`${target ? ` (${target})` : ""}`,
            });
          } else {
            events.push({
              type: "custom_tool_call",
              toolCall: true,
              summary: name ? `调用工具：\`${name}\`` : "工具调用结束",
            });
          }
        }
      }
      return events;
    }
    if (evt.type === "user") {
      const blocks = Array.isArray(evt.message?.content) ? evt.message.content : [];
      const events = [];
      for (const block of blocks) {
        if (block?.type !== "tool_result") continue;
        const raw = typeof block.content === "string"
          ? block.content
          : Array.isArray(block.content)
            ? block.content.map((part) => (typeof part?.text === "string" ? part.text : "")).filter(Boolean).join(" ")
            : "";
        const out = redactText(raw, secrets, 150);
        const tag = block.is_error ? "[失败]" : "[成功]";
        events.push({
          type: "custom_tool_call",
          toolCall: false,
          summary: `${tag} 工具调用结束${out ? `\n输出：${out}` : ""}`,
        });
      }
      return events;
    }
    if (evt.type === "result") {
      const rawUsage = evt.usage ?? {};
      const usage = normalizeUsage({
        input_tokens: rawUsage.input_tokens,
        cached_input_tokens: rawUsage.cache_read_input_tokens,
        output_tokens: rawUsage.output_tokens,
        reasoning_tokens: 0,
      });
      if (evt.is_error) {
        const msg = redactText(evt.result || evt.error || "Claude Code 轮次失败", secrets);
        return [{ type: "turn.failed", usage, summary: msg || "Claude Code 轮次失败" }];
      }
      const events = [];
      if (typeof evt.result === "string" && evt.result.trim()) {
        events.push({ type: "agent_message", text: evt.result, summary: "Claude Code 发来消息" });
      }
      events.push({ type: "turn.completed", usage, summary: "当前轮次执行结束" });
      return events;
    }
    return [];
  }

  /** 以非交互 stream-json 模式执行一次 Claude Code 轮次。 */
  async run(task, brief, isResume, callbacks = {}) {
    const config = callbacks.config ?? {};
    const runtime = await this.detect(config);
    if (!runtime.available) throw new Error("找不到可用的 Claude Code CLI，请在执行器设置中检查路径");
    if (callbacks.signal?.aborted) return { code: null, signal: "cancelled", turnFailed: false };

    const prompt = this.buildPrompt(task, brief, isResume, config.guardrails);
    const resolvedPrompt = typeof callbacks.promptContent === "string"
      ? callbacks.promptContent.trim()
      : resolveCodexPrompt({
          config,
          provider: task.provider,
          model: task.model,
          taskKind: task.taskKind,
          task,
        }).content;
    const systemPrompt = resolvedPrompt
      ? renderPromptTemplate(resolvedPrompt, { task, snippets: config.prompts?.snippets })
      : "";

    const cliArgs = ["-p", "--output-format", "stream-json", "--verbose"];
    if (task.model && !["auto", "default"].includes(task.model)) {
      cliArgs.push("--model", String(task.model));
    }
    if (task.reasoningEffort && CLAUDE_EFFORTS.has(String(task.reasoningEffort))) {
      cliArgs.push("--effort", String(task.reasoningEffort));
    }
    if (systemPrompt) {
      cliArgs.push("--append-system-prompt", systemPrompt);
    }
    if (task.sandbox === "read-only") {
      cliArgs.push("--permission-mode", "dontAsk", "--tools", "Read,Glob,Grep");
    } else {
      cliArgs.push("--permission-mode", "acceptEdits", "--permission-prompts", "none");
    }
    if (isResume) {
      if (!/^[\da-z][\da-z_-]{0,159}$/i.test(task.codexThreadId)) {
        throw new Error("Claude 会话 ID 格式无效");
      }
      cliArgs.push("--resume", task.codexThreadId);
    }

    const isCmd = process.platform === "win32" && /\.(cmd|bat)$/i.test(runtime.executablePath);
    const spawnCmd = runtime.isJsEntry ? process.execPath : isCmd ? (process.env.ComSpec || "cmd.exe") : runtime.executablePath;
    const spawnArgs = runtime.isJsEntry ? [runtime.executablePath, ...cliArgs] : isCmd ? ["/d", "/s", "/c", runtime.executablePath, ...cliArgs] : cliArgs;

    const child = spawn(spawnCmd, spawnArgs, {
      cwd: task.repoPath,
      env: process.env,
      windowsHide: true,
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "pipe"],
    });
    const done = new Promise((resolve) => {
      let processError;
      child.once("error", (error) => { processError = error.code || "spawn_failed"; });
      child.once("close", (code, signal) => resolve({ code, signal, processError }));
    });
    const cancel = () => stopWorker(child);
    callbacks.signal?.addEventListener("abort", cancel, { once: true });
    child.stdin.on("error", () => {});
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    let turnFailed = false;
    let failureSummary = "";
    let emittedAssistantText = false;
    try {
      if (child.pid) callbacks.onSpawn?.(child.pid);
      child.stdin.end(prompt, "utf8");
      for await (const line of lines) {
        let evt;
        try {
          evt = JSON.parse(line);
        } catch {
          continue;
        }
        const events = this.parseEvent(evt, []);
        for (const event of events) {
          if (event.type === "agent_message") {
            if (evt.type === "result" && emittedAssistantText) continue;
            emittedAssistantText = true;
          }
          if (event.type === "turn.failed") {
            turnFailed = true;
            failureSummary = event.summary;
          }
          callbacks.onEvent?.(event);
        }
      }
      return { ...await done, turnFailed, failureSummary };
    } catch (error) {
      cancel();
      await done;
      throw error;
    } finally {
      callbacks.signal?.removeEventListener("abort", cancel);
      lines.close();
    }
  }
}
