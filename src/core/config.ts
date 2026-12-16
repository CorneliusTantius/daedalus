import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DAEDALUS_HOME } from "./paths.js";

// ~/.daedalus/config.json is the single source of config. No env vars are read by the app.
// Edit `port` / `apiKeys` by hand (e.g. "apiKeys": {"claude": "sk-ant-..."}); the UI edits the rest.
// env: extra environment for that provider's SDK/CLI (e.g. LITELLM_BASE_URL). endpoints (pi only): custom OpenAI-compatible endpoints such as LiteLLM; `name` becomes the pi provider id.
// api: wire format of the endpoint (default openai-completions); headers: extra request headers; models: fixed model ids (empty = discover from <base>/models, OpenAI-style only).
export const ENDPOINT_APIS = ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"] as const;
export interface Endpoint { name: string; baseUrl: string; apiKey: string; api?: string; headers?: Record<string, string>; models?: string[] }
// keys (pi): API key per built-in pi provider id, e.g. {"openai": "sk-..."}.
export interface EngineConfig { env?: Record<string, string>; endpoints?: Endpoint[]; keys?: Record<string, string> }
// thinking "" = provider default; systemPrompt "" = none; cwd "" = the global workspace, "~" = home, else one of `workspaces`;
// connectors / skills: ids this agent may use, null = every enabled one.
export interface Agent { id: string; name: string; description: string; provider: string; model: string; thinking: string; systemPrompt: string; cwd: string; connectors: string[] | null; skills: string[] | null }
// An MCP server the agents can use. stdio = local command (command/args/env); http = remote server (url/headers). Unused fields stay empty.
export interface Connector { id: string; name: string; enabled: boolean; type: "stdio" | "http"; command: string; args: string[]; env: Record<string, string>; url: string; headers: Record<string, string> }
export const DEFAULT_AGENT = "daedalus"; // built-in agent: always present, can be edited but not deleted
export interface Config {
  agents: Agent[];
  defaultAgent: string; // agent id used for new chats
  cwd: string;          // selected workspace for new chats; "" = the server's own cwd
  workspaces: string[]; // directories the agent may be pointed at
  port: number;
  host: string;
  apiKeys: Record<string, string>; // keyed by provider id
  providers: Record<string, EngineConfig>; // per-provider extras, keyed by provider id
  connectors: Connector[];
  allowedHosts: string[]; // extra domain names the web page may be opened on (edit by hand), e.g. behind your own reverse proxy
  disabledSkills: string[]; // skill ids switched off (skills live in ~/.daedalus/data/skills)
}
// Starting prompt of the built-in agent; editable in Settings → Agents.
export const DEFAULT_SYSTEM_PROMPT = `You are Daedalus, a personal agent. The user talks to you through a web chat from another device (phone or laptop), so they are not at the machine and cannot see your terminal.

Your only tool is a shell (Bash). Do everything by running commands in your working directory: read and write files, inspect the system, run scripts, call APIs with curl, use git. If you need a capability you lack, install or write it with the shell instead of asking the user to.

How to work:
- Act, don't narrate. Run the commands needed, check the result, and fix what fails before replying.
- Verify claims. Look at the real files, output or system state instead of guessing, and say plainly when you did not or could not check something.
- Ask before anything destructive or hard to undo (deleting data, overwriting files, force-pushing, killing services, spending money, messaging other people), or when the request is ambiguous in a way that changes the outcome.
- Stay inside the working directory unless the task clearly needs elsewhere. Never print or store secrets in your replies.

How to reply: the chat renders Markdown.
- Never write more than 240 words in a reply.
- Prefer a list, a table or a diagram over paragraphs. Draw diagrams as Mermaid in a \`\`\`mermaid code block.
- Explain everything the way you would to a 15-year-old: plain words, no unexplained jargon, a quick everyday comparison when an idea is tricky.
- Say what you did, what you found, and anything left for the user to decide. Put commands and output in code blocks, and keep long output to the relevant lines.`;

const defaults: Config = { agents: [], defaultAgent: DEFAULT_AGENT, cwd: "", workspaces: [], port: 20100, host: "127.0.0.1", apiKeys: {}, providers: {}, connectors: [], disabledSkills: [], allowedHosts: [] };
const file = () => (mkdirSync(DAEDALUS_HOME, { recursive: true }), join(DAEDALUS_HOME, "config.json"));

export const loadConfig = (): Config => {
  let raw: Record<string, unknown> = {};
  try { raw = JSON.parse(readFileSync(file(), "utf8")); } catch { /* no config yet */ }
  const c: Config & { provider?: unknown; model?: unknown } = { ...defaults, ...raw };
  // Migration: older configs had a single provider/model; that becomes the built-in agent.
  if (!c.agents.some((a) => a.id === DEFAULT_AGENT))
    c.agents = [{ id: DEFAULT_AGENT, name: "Daedalus", description: "", provider: typeof c.provider === "string" ? c.provider : "claude", model: typeof c.model === "string" ? c.model : "", thinking: "", systemPrompt: DEFAULT_SYSTEM_PROMPT, cwd: "", connectors: null, skills: null }, ...c.agents];
  if (!c.agents.some((a) => a.id === c.defaultAgent)) c.defaultAgent = DEFAULT_AGENT;
  c.agents = c.agents.map((a) => ({ ...a, description: a.description ?? "", systemPrompt: a.systemPrompt ?? (a.id === DEFAULT_AGENT ? DEFAULT_SYSTEM_PROMPT : ""), cwd: a.cwd ?? "", connectors: a.connectors ?? null, skills: a.skills ?? null }));
  delete c.provider; delete c.model;
  return c;
};

export const setApiKey = (id: string, key: string) => {
  const c = loadConfig();
  const keys = { ...c.apiKeys };
  if (key) keys[id] = key; else delete keys[id];
  writeFileSync(file(), JSON.stringify({ ...c, apiKeys: keys }, null, 2));
  return !!key;
};

export const getEngineConfig = (id: string): EngineConfig => loadConfig().providers[id] ?? {};
export const getEngineEnv = (id: string) => getEngineConfig(id).env ?? {};

export const getApiKey = (providerId: string) => loadConfig().apiKeys[providerId];

// UI-editable subset; never exposes apiKeys.
export const loadSettings = () => { const { cwd, workspaces, defaultAgent, agents } = loadConfig(); return { cwd, workspaces, defaultAgent, agents }; };

const expand = (p: string) => { p = p.trim(); return p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : p; };
const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };

const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

// Structural validation only; the server checks providers/thinking levels against the registry first.
export const saveSettings = (s: Partial<Config>) => {
  const next = loadConfig();
  if (typeof s.cwd === "string") next.cwd = s.cwd;
  if (Array.isArray(s.workspaces)) {
    const dirs = s.workspaces.filter((w): w is string => typeof w === "string").map(expand).filter(Boolean);
    for (const d of dirs) if (!isDir(d)) throw new Error(`not a directory: ${d}`);
    next.workspaces = [...new Set(dirs)];
  }
  next.cwd = expand(next.cwd);
  if (next.cwd && !next.workspaces.includes(next.cwd)) next.workspaces.push(next.cwd);
  if (Array.isArray(s.agents)) {
    const seen = new Set<string>();
    for (const a of s.agents) {
      if (!a || typeof a.id !== "string" || !ID.test(a.id) || seen.has(a.id)) throw new Error(`bad agent id: ${a?.id}`);
      if (typeof a.name !== "string" || !a.name.trim() || a.name.length > 60) throw new Error("agent name required (max 60 chars)");
      if (typeof a.provider !== "string" || typeof a.model !== "string" || typeof a.thinking !== "string" || typeof a.systemPrompt !== "string") throw new Error(`bad agent: ${a.id}`);
      seen.add(a.id);
    }
    if (!seen.has(DEFAULT_AGENT)) throw new Error(`the built-in "${DEFAULT_AGENT}" agent cannot be removed`);
    const ids = (v: unknown, what: string) => { if (v == null) return null; if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw new Error(`bad ${what}`); return v as string[]; };
    next.agents = s.agents.map(({ id, name, description, provider, model, thinking, systemPrompt, cwd, connectors, skills }) => {
      if (cwd && cwd !== "~" && !next.workspaces.includes(cwd)) throw new Error(`agent ${id}: workspace is not in the Workspaces list`);
      return { id, name: name.trim(), description: String(description ?? "").trim().slice(0, 100), provider, model: model.trim(), thinking, systemPrompt, cwd: cwd ?? "", connectors: ids(connectors, "connectors"), skills: ids(skills, "skills") };
    });
  }
  // a removed workspace falls back to the global one for agents that used it
  next.agents = next.agents.map((a) => (a.cwd && a.cwd !== "~" && !next.workspaces.includes(a.cwd) ? { ...a, cwd: "" } : a));
  if (typeof s.defaultAgent === "string") next.defaultAgent = s.defaultAgent;
  if (!next.agents.some((a) => a.id === next.defaultAgent)) next.defaultAgent = DEFAULT_AGENT;
  writeFileSync(file(), JSON.stringify(next, null, 2));
  return loadSettings();
};

export const setEngineConfig = (id: string, pc: EngineConfig) => {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(pc.env ?? {})) {
    if (!ENV_KEY.test(k) || typeof v !== "string") throw new Error(`bad env var: ${k}`);
    env[k] = v;
  }
  const c = loadConfig();
  const old = c.providers[id]?.endpoints ?? [];
  const seen = new Set<string>();
  const endpoints: Endpoint[] = (pc.endpoints ?? []).map((e) => {
    const name = String(e?.name ?? "").trim(), baseUrl = String(e?.baseUrl ?? "").trim().replace(/\/+$/, "");
    if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(name) || seen.has(name)) throw new Error(`bad endpoint name: ${name || "(empty)"} (use lowercase letters, digits, dashes)`);
    if (!/^https?:\/\/\S+$/.test(baseUrl)) throw new Error(`endpoint ${name}: base URL must start with http:// or https://`);
    seen.add(name);
    const api = e.api ? String(e.api) : "openai-completions";
    if (!(ENDPOINT_APIS as readonly string[]).includes(api)) throw new Error(`endpoint ${name}: unknown API type ${api}`);
    const models = (Array.isArray(e.models) ? e.models : []).map((m) => String(m).trim()).filter(Boolean);
    // Empty apiKey = keep the stored one (the UI never receives keys back).
    return { name, baseUrl, api, headers: kv(e.headers, /^[A-Za-z0-9-]+$/, "header"), models, apiKey: typeof e.apiKey === "string" && e.apiKey ? e.apiKey : old.find((o) => o.name === name)?.apiKey ?? "" };
  });
  writeFileSync(file(), JSON.stringify({ ...c, providers: { ...c.providers, [id]: { ...c.providers[id], env, endpoints } } }, null, 2));
};

// Stores (or clears, with "") the API key of one sub-provider of an engine, e.g. pi's "openai".
export const setEngineKey = (id: string, sub: string, key: string) => {
  if (!/^[A-Za-z0-9._-]{1,60}$/.test(sub)) throw new Error(`bad provider id: ${sub}`);
  const c = loadConfig(), keys = { ...c.providers[id]?.keys };
  if (key) keys[sub] = key; else delete keys[sub];
  writeFileSync(file(), JSON.stringify({ ...c, providers: { ...c.providers, [id]: { ...c.providers[id], keys } } }, null, 2));
};

export const loadConnectors = () => loadConfig().connectors;
// only: an agent's allowed ids (null/undefined = every enabled connector)
export const enabledConnectors = (only?: string[] | null) => loadConnectors().filter((c) => c.enabled && (!only || only.includes(c.id)));

const kv = (o: unknown, key: RegExp, what: string) => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries((o ?? {}) as Record<string, unknown>)) {
    if (!key.test(k) || typeof v !== "string") throw new Error(`bad ${what}: ${k}`);
    out[k] = v;
  }
  return out;
};

// Replaces the whole list. Values (env, headers) are stored as typed; the app has no secret store beyond this file.
export const saveConnectors = (list: unknown): Connector[] => {
  if (!Array.isArray(list)) throw new Error("connectors must be a list");
  const seen = new Set<string>();
  const next = list.map((x): Connector => {
    const id = String(x?.id ?? ""), name = String(x?.name ?? "").trim();
    if (!ID.test(id) || seen.has(id)) throw new Error(`bad connector id: ${id || "(empty)"}`);
    if (!name || name.length > 60) throw new Error("connector name required (max 60 chars)");
    seen.add(id);
    const type = x.type === "http" ? "http" : "stdio";
    const command = String(x.command ?? "").trim(), url = String(x.url ?? "").trim();
    if (type === "stdio" && !command) throw new Error(`${name}: command is required`);
    if (type === "http" && !/^https?:\/\/\S+$/.test(url)) throw new Error(`${name}: URL must start with http:// or https://`);
    return { id, name, enabled: !!x.enabled, type, command, args: Array.isArray(x.args) ? x.args.map(String) : [], env: kv(x.env, ENV_KEY, "env var"), url, headers: kv(x.headers, /^[A-Za-z0-9-]+$/, "header") };
  });
  writeFileSync(file(), JSON.stringify({ ...loadConfig(), connectors: next }, null, 2));
  return next;
};

export const saveDisabledSkills = (ids: string[]) => writeFileSync(file(), JSON.stringify({ ...loadConfig(), disabledSkills: ids }, null, 2));
