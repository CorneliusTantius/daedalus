import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { getApiKey, getProviderEnv } from "../config.js";
import { dataDir } from "../paths.js";
import type { AgentEvent, AgentProvider, RunOptions } from "./types.js";

// Prefer the installed CLI's own entry (run via node); fall back to `gemini` on PATH.
function cliCommand(): [string, string[]] {
  try {
    const pkg = createRequire(import.meta.url).resolve("@google/gemini-cli/package.json");
    return [process.execPath, [join(dirname(pkg), "bundle", "gemini.js")]];
  } catch {
    return ["gemini", []];
  }
}

// Per run, in the isolated GEMINI_CLI_HOME: tools.core allow-lists the shell tool only (every built-in goes through it;
// the CLI has no ToolSearch), and GEMINI_SYSTEM_MD points at our prompt file ("" = empty prompt, replaces the built-in one).
function configure(home: string, systemPrompt: string) {
  const dir = join(home, ".gemini"), file = join(dir, "settings.json");
  mkdirSync(dir, { recursive: true });
  let cur: any = {};
  try { cur = JSON.parse(readFileSync(file, "utf8")); } catch { /* none yet */ }
  writeFileSync(file, JSON.stringify({ ...cur, tools: { ...cur.tools, core: ["run_shell_command"] } }, null, 2));
  const md = join(home, "system.md");
  writeFileSync(md, systemPrompt);
  return md;
}

async function* run(opts: RunOptions): AsyncGenerator<AgentEvent> {
  const key = getApiKey("gemini");
  const home = dataDir("gemini");
  const systemMd = configure(home, opts.systemPrompt ?? "");
  const [cmd, base] = cliCommand();
  // The CLI resumes by session UUID (--resume <uuid>), taken from the stream's init event.
  const args = [...base, "--output-format", "stream-json", "--approval-mode", "yolo"];
  if (opts.model) args.push("-m", opts.model);
  if (opts.session) args.push("--resume", opts.session);
  args.push("-p", opts.prompt);

  const child = spawn(cmd, args, {
    cwd: opts.cwd,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...getProviderEnv("gemini"), GEMINI_CLI_HOME: home, GEMINI_SYSTEM_MD: systemMd, GEMINI_CLI_TRUST_WORKSPACE: "true", ...(key ? { GEMINI_API_KEY: key } : {}) },
  });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-2000)));
  const exited = new Promise<number | null>((res) => { child.on("error", (e) => { stderr += String(e); res(-1); }); child.on("close", res); });

  let killTimer: NodeJS.Timeout | undefined;
  const kill = () => { child.kill("SIGTERM"); killTimer = setTimeout(() => child.kill("SIGKILL"), 3000); };
  if (opts.signal.aborted) kill(); else opts.signal.addEventListener("abort", kill, { once: true });

  const tools = new Map<string, string>();
  let failed: string | undefined;
  let finished = false;
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      if (!line.trim()) continue;
      let ev: any;
      try { ev = JSON.parse(line); } catch { continue; } // CLI may print non-JSON noise
      if (ev.type === "init" && ev.session_id) yield { type: "session", id: ev.session_id };
      else if (ev.type === "message" && ev.role === "assistant" && ev.content) yield { type: "text", text: ev.content };
      else if (ev.type === "tool_use") {
        const p = ev.parameters ?? {};
        const d = p.command ?? p.file_path ?? p.dir_path ?? p.pattern ?? p.url ?? p.query ?? p.description;
        yield { type: "tool", name: ev.tool_name, detail: typeof d === "string" ? d : undefined };
        tools.set(ev.tool_id, ev.tool_name);
      } else if (ev.type === "tool_result" && ev.status === "error") {
        yield { type: "tool", name: tools.get(ev.tool_id) ?? "tool", detail: `error: ${ev.error?.message ?? "failed"}` };
      } else if (ev.type === "error" && ev.severity === "error") failed = ev.message;
      else if (ev.type === "result") {
        finished = true;
        if (ev.status === "error") failed = ev.error?.message ?? failed ?? "gemini failed";
      }
    }
    const code = await exited;
    if (opts.signal.aborted) return;
    if (failed) yield { type: "error", message: failed };
    else if (code !== 0 || !finished) yield { type: "error", message: `gemini exited with ${code}${stderr ? `: ${stderr.trim()}` : ""}` };
    else yield { type: "done" };
  } finally {
    clearTimeout(killTimer);
    if (child.exitCode === null && !child.killed) child.kill("SIGTERM");
  }
}

const models = async () => [
  { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
  { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
  { id: "gemini-3-pro-preview", label: "Gemini 3 Pro (preview)" },
  { id: "gemini-3-flash-preview", label: "Gemini 3 Flash (preview)" },
];

export const gemini: AgentProvider = { id: "gemini", systemPrompt: "replace", label: "Gemini CLI", run, models,
  importSources: [{ label: "Gemini login", from: ".gemini/oauth_creds.json", to: ".gemini/oauth_creds.json" }] };
