import { Codex, type ThreadItem } from "@openai/codex-sdk";
import { getApiKey, getAccountEnv } from "../core/config.js";
import { accountDir } from "../core/paths.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentEvent, Account, RunOptions } from "./types.js";
import { toolResult } from "./types.js";

function tool(item: ThreadItem): AgentEvent | undefined {
  switch (item.type) {
    case "command_execution": return { type: "tool", name: "command", detail: item.command };
    case "file_change": return { type: "tool", name: "file_change", detail: item.changes.map((c) => `${c.kind} ${c.path}`).join(", ") };
    case "mcp_tool_call": return { type: "tool", name: `${item.server}.${item.tool}`, detail: JSON.stringify(item.arguments) };
    case "web_search": return { type: "tool", name: "web_search", detail: item.query };
  }
}

// Codex-side features that add non-shell tools or extra built-in prompt text (checked with `codex debug prompt-input`).
const OFF = ["multi_agent", "multi_agent_v2", "apps", "plugins", "image_generation", "view_image", "goals", "memories", "tool_suggest", "hooks", "browser_use", "computer_use", "in_app_browser", "sleep_tool"];
export const lockdown = {
  features: Object.fromEntries(OFF.map((f) => [f, false])),
  agents: { enabled: false },
  web_search: "disabled",
  mcp_servers: {},
  project_doc_max_bytes: 0, // no AGENTS.md injection
  include_environment_context: false,
  include_permissions_instructions: false,
  include_apps_instructions: false,
  skills: { include_instructions: false },
};

// Chat review reads an untrusted transcript: the shell goes too, and the sandbox cannot write in case anything is left.
const NO_SHELL = { ...lockdown.features, shell_tool: false, unified_exec: false };

// model_instructions_file replaces Codex's built-in prompt. It must be non-empty, so "" becomes a lone ".".
function promptFile(text: string) {
  const f = join(accountDir("chatgpt"), "system-prompt.md");
  mkdirSync(accountDir("chatgpt"), { recursive: true });
  writeFileSync(f, text.trim() || ".");
  return f;
}

// Connectors as Codex mcp_servers; "approve" pre-approves every tool of the server (headless, nobody can click).
const mcpServers = (opts: RunOptions) => Object.fromEntries((opts.connectors ?? []).map((c) => [c.id, {
  ...(c.type === "http" ? { url: c.url, http_headers: c.headers } : { command: c.command, args: c.args, env: c.env }),
  default_tools_approval_mode: "approve",
}]));

// shortcut: one window for every Codex model (the SDK does not report it); Codex compacts by itself as it fills.
const CONTEXT_WINDOW = 272000;

async function* run(opts: RunOptions): AsyncGenerator<AgentEvent> {
  const key = getApiKey("chatgpt");
  // CODEX_HOME keeps state out of ~/.codex; with no key, auth.json under it (from `CODEX_HOME=<dir> codex login`) is used.
  const env = { ...process.env, ...getAccountEnv("chatgpt"), CODEX_HOME: accountDir("chatgpt") } as Record<string, string>;
  const codex = new Codex({ env, config: { ...lockdown, ...(opts.noTools && { features: NO_SHELL }), mcp_servers: opts.noTools ? {} : mcpServers(opts), model_instructions_file: promptFile(opts.systemPrompt ?? "") }, ...(key ? { apiKey: key } : {}) });
  const threadOpts = {
    workingDirectory: opts.cwd,
    model: opts.model,
    ...(opts.thinking && opts.thinking !== "off" ? { modelReasoningEffort: opts.thinking } : {}),
    webSearchMode: "disabled" as const,
    sandboxMode: opts.noTools ? "read-only" as const : "workspace-write" as const,
    approvalPolicy: "never" as const,
    skipGitRepoCheck: true,
  };
  const thread = opts.session ? codex.resumeThread(opts.session, threadOpts) : codex.startThread(threadOpts);
  try {
    const { events } = await thread.runStreamed(opts.prompt, { signal: opts.signal });
    for await (const ev of events) {
      if (ev.type === "thread.started") yield { type: "session", id: ev.thread_id };
      else if (ev.type === "item.completed" && ev.item.type === "agent_message") yield { type: "text", text: ev.item.text };
      else if (ev.type === "item.started") { const t = tool(ev.item); if (t) yield t; }
      else if (ev.type === "item.completed" && ev.item.type === "command_execution") yield toolResult(ev.item.aggregated_output, !!ev.item.exit_code);
      else if (ev.type === "item.completed" && ev.item.type === "mcp_tool_call") yield toolResult(ev.item.error?.message ?? ev.item.result?.content, !!ev.item.error);
      else if (ev.type === "item.completed" && ev.item.type === "error") yield { type: "error", message: ev.item.message };
      else if (ev.type === "turn.completed") {
        if (ev.usage?.input_tokens) yield { type: "context", used: ev.usage.input_tokens, window: CONTEXT_WINDOW };
        yield { type: "done" };
      }
      else if (ev.type === "turn.failed") yield { type: "error", message: ev.error.message };
      else if (ev.type === "error") yield { type: "error", message: ev.message };
    }
  } catch (e) {
    if (!opts.signal.aborted) yield { type: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

// shortcut: static list, the SDK has no model listing; refresh when Codex models change.
const models = async () => [
  { id: "gpt-5-codex", label: "GPT-5 Codex" },
  { id: "gpt-5", label: "GPT-5" },
];

export const codex: Account = { id: "chatgpt", systemPrompt: "replace", connectors: true, noTools: true, label: "ChatGPT", run, models,
  auth: { account: "ChatGPT account", key: { label: "OpenAI API key", hint: "Starts with sk-. Billed per use, separately from a ChatGPT plan." } }, thinkingLevels: ["minimal", "low", "medium", "high", "xhigh"],
  importSources: [{ label: "ChatGPT login (Codex CLI)", from: ".codex/auth.json", to: "auth.json" }] };
