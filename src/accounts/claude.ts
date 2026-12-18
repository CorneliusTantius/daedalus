import { query } from "@anthropic-ai/claude-agent-sdk";
import { getApiKey, getAccountEnv } from "../core/config.js";
import { accountDir } from "../core/paths.js";
import { claudeLogin, sharedLoginEnv } from "./claude-login.js";
import type { AgentEvent, Account, RunOptions, ThinkingLevel, Usage } from "./types.js";

// User extras (e.g. ANTHROPIC_BASE_URL) first; our config dir / API key win.
const childEnv = () => {
  const key = getApiKey("claude");
  return { ...process.env, ...getAccountEnv("claude"), CLAUDE_CONFIG_DIR: accountDir("claude"), ...sharedLoginEnv(), ...(key ? { ANTHROPIC_API_KEY: key } : {}) };
};

// The SDK has no "minimal"; "off" disables thinking, the rest map to adaptive thinking + effort.
const thinkingLevels: ThinkingLevel[] = ["off", "low", "medium", "high", "xhigh"];
const thinkingOptions = (t?: ThinkingLevel) =>
  t === "off" ? { thinking: { type: "disabled" as const } }
  : t === "low" || t === "medium" || t === "high" || t === "xhigh" ? { thinking: { type: "adaptive" as const }, effort: t }
  : {};

// Models offer up to 1M tokens, which would let a chat grow huge and costly before it is summarised.
// shortcut: one cap for every agent; make it a per-agent setting if one needs more.
const CONTEXT_WINDOW = 200_000;

async function* run(opts: RunOptions): AsyncGenerator<AgentEvent> {
  const abortController = new AbortController();
  opts.signal.addEventListener("abort", () => abortController.abort(), { once: true });
  let lastSession = opts.session, used = 0;
  try {
    for await (const msg of query({
      prompt: opts.prompt,
      options: {
        cwd: opts.cwd,
        model: opts.model,
        resume: opts.session,
        // Clean prompt: only the agent's own text, no Claude Code preset and no CLAUDE.md/settings files.
        systemPrompt: opts.systemPrompt ?? "",
        settingSources: [],
        settings: { autoCompactWindow: CONTEXT_WINDOW }, // the SDK compacts on its own as this fills up
        tools: opts.noTools ? [] : ["Bash", "ToolSearch"], // the only built-in tools we register; MCP tools come from connectors
        mcpServers: Object.fromEntries((opts.connectors ?? []).map((c) => [c.id, c.type === "http"
          ? { type: "http" as const, url: c.url, headers: c.headers }
          : { type: "stdio" as const, command: c.command, args: c.args, env: c.env }])),
        strictMcpConfig: true, // only our connectors, no MCP config files
        allowedTools: opts.noTools ? [] : ["Bash", ...(opts.connectors ?? []).map((c) => `mcp__${c.id}`)], // headless nobody can click approve: pre-approve every shell command and each connector's tools
        permissionMode: opts.noTools ? "default" : "acceptEdits",
        abortController,
        env: { ...childEnv(), DAEDALUS_CHAT: opts.chatId }, // lets a card remember which chat asked for it
        ...thinkingOptions(opts.thinking),
      },
    })) {
      if ("session_id" in msg && msg.session_id && msg.session_id !== lastSession) yield { type: "session", id: (lastSession = msg.session_id) };
      if (msg.type === "system" && msg.subtype === "compact_boundary") yield { type: "compacted" };
      else if (msg.type === "assistant") {
        const u = msg.message.usage;
        if (u) used = u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + u.output_tokens;
        for (const b of msg.message.content) {
          if (b.type === "text") yield { type: "text", text: b.text };
          else if (b.type === "tool_use") {
            const i = b.input as Record<string, unknown>;
            const detail = i.command ?? i.file_path ?? i.pattern ?? i.url ?? i.description;
            yield { type: "tool", name: b.name, detail: typeof detail === "string" ? detail : undefined };
          }
        }
      } else if (msg.type === "user" && Array.isArray(msg.message.content)) {
        for (const b of msg.message.content) {
          if (b.type !== "tool_result" || !b.is_error) continue;
          const text = typeof b.content === "string" ? b.content : (b.content ?? []).map((c) => (c.type === "text" ? c.text : "")).join(" ");
          yield { type: "toolError", detail: text.slice(0, 400) };
        }
      } else if (msg.type === "result") {
        if (used) yield { type: "context", used, window: CONTEXT_WINDOW };
        if (msg.subtype === "success") yield { type: "done" };
        else yield { type: "error", message: msg.errors?.join("; ") || msg.subtype };
      }
    }
  } catch (e) {
    if (!opts.signal.aborted) yield { type: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

// shortcut: the SDK lists aliases ("opus"); this table pins them to full ids. Update when new models ship.
const FULL_ID: Record<string, string> = { opus: "claude-opus-5-5", sonnet: "claude-sonnet-5-5", haiku: "claude-haiku-5-5", fable: "claude-fable-5-2" };

async function models() {
  // Streaming input that never yields: the CLI initializes without making a model call.
  const q = query({
    prompt: (async function* () { await new Promise(() => {}); })(),
    options: { env: childEnv() },
  });
  try {
    return (await q.supportedModels()).map((m) => ({ id: FULL_ID[m.value] ?? m.value, label: m.displayName }));
  } finally {
    q.close();
  }
}

// The plan's windows, as Claude Code's /usage shows them. Same no-prompt start as models().
// shortcut: the SDK marks this call experimental; if it goes away, usage just stops showing.
async function usage(): Promise<Usage | null> {
  const q = query({ prompt: (async function* () { await new Promise(() => {}); })(), options: { env: childEnv() } });
  try {
    const u = await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });
    const r = u.rate_limits;
    if (!u.rate_limits_available || !r) return null;
    const row = (label: string, w?: { utilization: number | null; resets_at: string | null } | null) =>
      w?.utilization == null ? [] : [{ label, used: w.utilization, resetsAt: w.resets_at ? Date.parse(w.resets_at) : undefined }];
    const plan = u.subscription_type && `Claude ${u.subscription_type[0].toUpperCase()}${u.subscription_type.slice(1)}`;
    return { plan: plan || undefined, limits: [...row("5-hour window", r.five_hour), ...row("This week", r.seven_day), ...row("This week, Opus", r.seven_day_opus), ...row("This week, Sonnet", r.seven_day_sonnet)] };
  } finally {
    q.close();
  }
}

export const claude: Account = { id: "claude", label: "Claude", run, models, usage, thinkingLevels, systemPrompt: "replace", connectors: true, noTools: true, login: claudeLogin,
  auth: { account: "Claude account (Pro / Max)", key: { label: "Anthropic API key", hint: "Starts with sk-ant-. Billed per use, separately from a Claude subscription." } },
  importSources: [{ label: "Claude login", from: ".claude/.credentials.json", to: ".credentials.json", link: true }] };
