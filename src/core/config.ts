import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DAEDALUS_HOME } from "./paths.js";

// ~/.daedalus/config.json is the single source of config. No env vars are read by the app.
// Edit `port` by hand; the UI edits the rest.
// accounts[id]: what one model account needs. apiKey: a key instead of a sign-in; env: extra environment for its SDK (e.g. LITELLM_BASE_URL);
// endpoints (the "api" account): custom endpoints such as LiteLLM, `name` being the first part of their model ids.
// api: wire format of the endpoint (default openai-completions); headers: extra request headers; models: fixed model ids (empty = discover from <base>/models, OpenAI-style only).
export const ENDPOINT_APIS = ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"] as const;
export interface Endpoint { name: string; baseUrl: string; apiKey: string; api?: string; headers?: Record<string, string>; models?: string[] }
// keys (the "api" account): a key per model provider, e.g. {"openai": "sk-..."}.
export interface AccountConfig { apiKey?: string; env?: Record<string, string>; endpoints?: Endpoint[]; keys?: Record<string, string> }
// A model reference: "<account>:<model id>", e.g. "claude:claude-sonnet-5-5". An empty model id is the account's default model.
export const splitRef = (ref: string) => { const i = ref.indexOf(":"); return i < 0 ? { account: "", model: ref } : { account: ref.slice(0, i), model: ref.slice(i + 1) }; };
// A workspace is where work happens: a folder, the model used there, which connectors and skills are allowed,
// and its own memory (data/memory/<id>.md). A role is who does the work (lead, researcher, ...): its prompt, shared by every workspace.
// An agent is a role in a workspace, worked out when the config is loaded (id "<workspace>-<role>"); it is never stored.
// path: "~" = home, else a directory. model: a model reference. thinking "" = the model's default.
// overrides[role] = the model/thinking that role uses in this workspace instead (empty = the workspace's; a model of another account starts from that account's defaults).
// connectors / skills: ids allowed in this workspace, null = every enabled one. prompt: extra text added to every role's prompt here.
export interface Workspace { id: string; name: string; path: string; model: string; thinking: string; overrides: Record<string, Run>; prompt: string; learned?: Record<string, string>; connectors: string[] | null; skills: string[] | null }
// learned[role] = rules auto-improve learned for that role in this workspace only, appended to its prompt here
export interface Run { model: string; thinking: string }
export interface Role { id: string; name: string; description: string; systemPrompt: string }
export interface Agent { id: string; name: string; description: string; workspace: string; role: string; model: string; thinking: string; systemPrompt: string; cwd: string; connectors: string[] | null; skills: string[] | null }
// An MCP server the agents can use. stdio = local command (command/args/env); http = remote server (url/headers). Unused fields stay empty.
export interface Connector { id: string; name: string; enabled: boolean; type: "stdio" | "http"; command: string; args: string[]; env: Record<string, string>; url: string; headers: Record<string, string> }
export const LEAD = "lead"; // built-in role: always present, can be edited but not deleted; the agent you talk to
export interface Config {
  roles: Role[];
  workspaces: Workspace[];
  defaultWorkspace: string;
  agents: Agent[]; // derived: every role in every workspace
  port: number;
  host: string;
  accounts: Record<string, AccountConfig>; // keyed by account id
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

const LEAD_ROLE: Role = { id: LEAD, name: "Daedalus", description: "", systemPrompt: DEFAULT_SYSTEM_PROMPT };
const HOME: Workspace = { id: "home", name: "Home", path: "~", model: "claude:", thinking: "", overrides: {}, prompt: "", connectors: null, skills: null };
const defaults: Config = { roles: [], workspaces: [], defaultWorkspace: "", agents: [], port: 20100, host: "127.0.0.1", accounts: {}, connectors: [], disabledSkills: [], allowedHosts: [] };
const file = () => (mkdirSync(DAEDALUS_HOME, { recursive: true }), join(DAEDALUS_HOME, "config.json"));

// agents are worked out on load, so they are not written back
const put = (c: object) => { const { agents: _derived, ...rest } = c as Config; writeFileSync(file(), JSON.stringify(rest, null, 2)); };

export const agentId = (workspace: string, role: string) => `${workspace}-${role}`;
const derive = (roles: Role[], workspaces: Workspace[]): Agent[] => workspaces.flatMap((w) => roles.map((r): Agent => {
  const o = w.overrides[r.id], own = !!o?.model && splitRef(o.model).account !== splitRef(w.model).account; // another account: its own defaults, not the workspace's
  return {
  id: agentId(w.id, r.id), name: r.name, description: r.description, workspace: w.id, role: r.id,
  model: o?.model || w.model, thinking: o?.thinking || (own ? "" : w.thinking), systemPrompt: [r.systemPrompt, w.prompt, w.learned?.[r.id]].filter(Boolean).join("\n\n"),
  cwd: w.path, connectors: w.connectors, skills: w.skills,
  };
}));

export const loadConfig = (): Config => {
  let raw: Record<string, unknown> = {};
  try { raw = JSON.parse(readFileSync(file(), "utf8")); } catch { /* no config yet */ }
  const c: Config = { ...defaults, ...raw };
  if (!c.roles.some((r) => r.id === LEAD)) c.roles = [LEAD_ROLE, ...c.roles];
  if (!c.workspaces.length) c.workspaces = [HOME];
  if (!c.workspaces.some((w) => w.id === c.defaultWorkspace)) c.defaultWorkspace = c.workspaces[0].id;
  c.agents = derive(c.roles, c.workspaces);
  return c;
};

/** The agent for new chats: the lead of the default workspace. */
export const defaultAgent = (c = loadConfig()) => agentId(c.defaultWorkspace, LEAD);

export const setApiKey = (id: string, key: string) => {
  const c = loadConfig(), a = { ...c.accounts[id] };
  if (key) a.apiKey = key; else delete a.apiKey;
  put({ ...c, accounts: { ...c.accounts, [id]: a } });
  return !!key;
};

export const getAccountConfig = (id: string): AccountConfig => loadConfig().accounts[id] ?? {};
export const getAccountEnv = (id: string) => getAccountConfig(id).env ?? {};

export const getApiKey = (id: string) => getAccountConfig(id).apiKey;

// UI-editable subset; never exposes keys. agents is derived and read-only.
export const loadSettings = () => { const c = loadConfig(); return { roles: c.roles, workspaces: c.workspaces, defaultWorkspace: c.defaultWorkspace, defaultAgent: defaultAgent(c), agents: c.agents }; };

export const expandPath = (p: string) => { p = p.trim(); return p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : p; };
const isDir = (p: string) => { try { return statSync(expandPath(p)).isDirectory(); } catch { return false; } };

const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

// Structural validation only; the server checks accounts and thinking levels against the registry first.
export const saveSettings = (s: Partial<Pick<Config, "roles" | "workspaces" | "defaultWorkspace">>) => {
  const next = loadConfig();
  const str = (v: unknown, what: string, max = 100_000) => { if (typeof v !== "string" || v.length > max) throw new Error(`bad ${what}`); return v; };
  const ids = (v: unknown, what: string) => { if (v == null) return null; if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw new Error(`bad ${what}`); return v as string[]; };
  const unique = (list: { id: string }[], what: string) => { const seen = new Set<string>(); for (const x of list) { if (typeof x?.id !== "string" || !ID.test(x.id) || seen.has(x.id)) throw new Error(`bad ${what} id: ${x?.id}`); seen.add(x.id); } };
  if (Array.isArray(s.roles)) {
    unique(s.roles, "role");
    if (!s.roles.some((r) => r.id === LEAD)) throw new Error(`the built-in "${LEAD}" role cannot be removed`);
    next.roles = s.roles.map((r) => {
      const name = str(r.name, "role name", 60).trim();
      if (!name) throw new Error("role name required (max 60 chars)");
      return { id: r.id, name, description: str(r.description ?? "", "description", 100).trim(), systemPrompt: str(r.systemPrompt ?? "", "system prompt") };
    });
  }
  const runs = (v: unknown): Record<string, Run> => Object.fromEntries(Object.entries((v ?? {}) as Record<string, Run>).map(([k, o]): [string, Run] => [k, { model: str(o?.model ?? "", "model").trim(), thinking: str(o?.thinking ?? "", "thinking") }])
    .filter(([k, o]) => ID.test(k) && (o.model || o.thinking)));
  if (Array.isArray(s.workspaces)) {
    unique(s.workspaces, "workspace");
    if (!s.workspaces.length) throw new Error("at least one workspace is required");
    next.workspaces = s.workspaces.map((w) => {
      const name = str(w.name, "workspace name", 60).trim(), path = str(w.path, "path", 1000).trim();
      if (!name) throw new Error("workspace name required (max 60 chars)");
      if (path !== "~" && !isDir(path)) throw new Error(`not a directory: ${path}`);
      return { id: w.id, name, path: path === "~" ? path : expandPath(path), model: str(w.model ?? "", "model").trim(), thinking: str(w.thinking ?? "", "thinking"), overrides: runs(w.overrides), prompt: str(w.prompt ?? "", "workspace prompt"), learned: Object.fromEntries(Object.entries((w.learned ?? {}) as Record<string, unknown>).map(([k, v]) => [k, str(v ?? "", "learned rules").trim()]).filter(([k, v]) => ID.test(k) && v)), connectors: ids(w.connectors, "connectors"), skills: ids(w.skills, "skills") };
    });
  }
  if (typeof s.defaultWorkspace === "string") next.defaultWorkspace = s.defaultWorkspace;
  put(next);
  return loadSettings();
};

export const setAccountConfig = (id: string, pc: AccountConfig) => {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(pc.env ?? {})) {
    if (!ENV_KEY.test(k) || typeof v !== "string") throw new Error(`bad env var: ${k}`);
    env[k] = v;
  }
  const c = loadConfig();
  const old = c.accounts[id]?.endpoints ?? [];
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
  put({ ...c, accounts: { ...c.accounts, [id]: { ...c.accounts[id], env, endpoints } } });
};

// Stores (or clears, with "") the key of one model provider of an account, e.g. the "api" account's "openai".
export const setAccountKey = (id: string, sub: string, key: string) => {
  if (!/^[A-Za-z0-9._-]{1,60}$/.test(sub)) throw new Error(`bad provider id: ${sub}`);
  const c = loadConfig(), keys = { ...c.accounts[id]?.keys };
  if (key) keys[sub] = key; else delete keys[sub];
  put({ ...c, accounts: { ...c.accounts, [id]: { ...c.accounts[id], keys } } });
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
  put({ ...loadConfig(), connectors: next });
  return next;
};

export const saveDisabledSkills = (ids: string[]) => put({ ...loadConfig(), disabledSkills: ids });
