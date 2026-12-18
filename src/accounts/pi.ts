import { createAgentSession, createMcpExtension, createToolSearchExtension, DefaultResourceLoader, ModelRuntime, SessionManager, type AgentSession } from "@earendil-works/pi-coding-agent";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { getApiKey, getAccountConfig, getAccountEnv, type Connector, type Endpoint } from "../core/config.js";
import { accountDir } from "../core/paths.js";
import type { AgentEvent, Account, CatalogEntry, EndpointProbe, RunOptions } from "./types.js";
import { toolResult } from "./types.js";

// "API keys": provider keys and custom endpoints (LiteLLM, OpenRouter, ...), run through the pi SDK.
const ID = "api";
const agentDir = accountDir(ID);

// Pi extensions read process.env; apply only the keys the user configured.
const applyEnv = () => { for (const [k, v] of Object.entries(getAccountEnv(ID))) process.env[k] = v; };

type Disc = { base: string; ids: string[]; error?: string };
const cache = new Map<string, { at: number; key: string; d: Disc }>();

// GET <baseUrl>/models, falling back to <baseUrl>/v1/models on 404. Never throws.
const openai = (api?: string) => !api || api.startsWith("openai");
async function discover(e: Pick<Endpoint, "baseUrl" | "apiKey" | "api">): Promise<Disc> {
  const root = e.baseUrl.replace(/\/+$/, "");
  if (!openai(e.api)) return { base: root, ids: [], error: "model discovery only works for OpenAI-compatible APIs; list the model ids by hand" };
  const bases = /\/v1$/.test(root) ? [root] : [root, `${root}/v1`];
  let error = "";
  for (const base of bases) {
    try {
      const r = await fetch(`${base}/models`, { headers: { Authorization: `Bearer ${e.apiKey}` }, signal: AbortSignal.timeout(5000) });
      if (r.status === 404) { error = `${base}/models: 404`; continue; }
      if (!r.ok) return { base, ids: [], error: `${base}/models: HTTP ${r.status}` };
      const j: any = await r.json();
      return { base, ids: (j.data ?? []).map((m: any) => String(m.id)) };
    } catch (err: any) { return { base, ids: [], error: `${base}/models: ${err?.message ?? err}` }; }
  }
  return { base: root, ids: [], error };
}

// Writes agentDir/models.json from the configured endpoints (cached discovery, 60s) and builds the runtime.
async function setup() {
  applyEnv();
  const endpoints = getAccountConfig(ID).endpoints ?? [];
  const found = await Promise.all(endpoints.map(async (e): Promise<Disc> => {
    if (e.models?.length) return { base: e.baseUrl.replace(/\/+$/, ""), ids: e.models }; // fixed list: nothing to discover
    const key = `${e.baseUrl}\n${e.apiKey}\n${e.api}`, c = cache.get(e.name);
    if (c && c.key === key && Date.now() - c.at < 60_000) return c.d;
    const d = await discover(e);
    cache.set(e.name, { at: Date.now(), key, d });
    return d;
  }));
  const providers: Record<string, unknown> = {};
  const errors = new Map<string, string>();
  endpoints.forEach((e, i) => {
    const d = found[i];
    if (d.error && !e.models?.length && openai(e.api)) errors.set(e.name, d.error);
    providers[e.name] = { name: e.name, baseUrl: d.base, api: e.api || "openai-completions", apiKey: e.apiKey, authHeader: openai(e.api), ...(e.headers && Object.keys(e.headers).length && { headers: e.headers }),
      models: d.ids.map((id) => ({ id, name: id, reasoning: false, input: ["text"] })) };
  });
  const modelsPath = join(agentDir, "models.json");
  writeFileSync(modelsPath, JSON.stringify({ providers }, null, 2), { mode: 0o600 });
  const modelRuntime = await ModelRuntime.create({ authPath: join(agentDir, "auth.json"), modelsPath });
  for (const [id, k] of Object.entries(getAccountConfig(ID).keys ?? {})) await modelRuntime.setRuntimeApiKey(id, k);
  return { modelRuntime, errors };
}

// Only Daedalus's connectors, never pi's mcp.json. Deferred: a tool is declared once tool_search finds it, so a big server costs little.
// Direct: every tool declared up front. Some models (GPT through LiteLLM) never get tools tool_search loads mid-run, so only Claude models defer.
const connectorExtensions = (list: Connector[], exposure: "deferred" | "direct") => !list.length ? [] : [...(exposure === "deferred" ? [createToolSearchExtension()] : []), createMcpExtension({
  loadConfig: () => ({ errors: [], autoEnableCodemode: false, servers: list.map((c) => ({ name: c.id, source: "daedalus", scope: "extension" as const,
    config: { exposure, ...(c.type === "http" ? { url: c.url, headers: c.headers } : { command: c.command, args: c.args, env: c.env }) } })) }),
  openUrl: () => {}, // signing in happens on the Connectors page, never a browser on the server
})];

const defers = (m?: { provider: string; id: string }) => !m || /claude|anthropic/i.test(`${m.provider}/${m.id}`);

async function getSession(o: RunOptions): Promise<AgentSession> {
  const { modelRuntime, errors } = await setup();
  let model;
  if (o.model) {
    const [prov, ...rest] = o.model.split("/"); // "provider/id", else match id alone
    if (rest.length && errors.has(prov)) throw new Error(`Endpoint "${prov}" unreachable: ${errors.get(prov)}`);
    model = rest.length
      ? modelRuntime.getModel(prov, rest.join("/"))
      : (await modelRuntime.getAvailable()).find((m) => m.id === o.model);
  }
  const key = getApiKey(ID); // applies to the chosen model's provider, default anthropic
  if (key && !(model && getAccountConfig(ID).endpoints?.some((e) => e.name === model.provider)))
    await modelRuntime.setRuntimeApiKey(model?.provider ?? "anthropic", key);
  const sessionDir = join(agentDir, "sessions");
  const sessionManager = o.session ? SessionManager.open(o.session, sessionDir, o.cwd) : SessionManager.create(o.cwd, sessionDir);
  const connectors = o.noTools ? [] : o.connectors ?? [];
  // Replace pi's default prompt; no AGENTS.md/CLAUDE.md, skills, extensions or templates. " " because "" would fall back to pi's default.
  const resourceLoader = new DefaultResourceLoader({ cwd: o.cwd, agentDir, systemPrompt: o.systemPrompt || " ", appendSystemPrompt: [],
    noContextFiles: true, noSkills: true, noExtensions: true, noPromptTemplates: true, noThemes: true, extensionFactories: connectorExtensions(connectors, defers(model) ? "deferred" : "direct") });
  await resourceLoader.reload();
  const { session } = await createAgentSession({ cwd: o.cwd, agentDir, modelRuntime, sessionManager, resourceLoader,
    tools: o.noTools ? [] : connectors.length ? ["bash", "tool_search", "mcp__*"] : ["bash"], // [] is no tool at all
    ...(model && { model }), ...(o.thinking && { thinkingLevel: o.thinking }) });
  if (connectors.length) await session.bindExtensions({}); // starts the connections
  return session;
}

export const pi: Account = {
  id: ID,
  label: "API keys",
  systemPrompt: "replace",
  connectors: true,
  noTools: true,
  thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh"], // pi clamps per model
  auth: {}, // keys are per provider (see catalog()) or per custom endpoint
  async catalog(): Promise<CatalogEntry[]> {
    const { modelRuntime } = await setup();
    const custom = new Set((getAccountConfig(ID).endpoints ?? []).map((e) => e.name)), keys = getAccountConfig(ID).keys ?? {};
    return modelRuntime.getProviders().filter((p) => !custom.has(p.id)).map((p) => {
      const st = modelRuntime.getProviderAuthStatus(p.id);
      return { id: p.id, name: p.name, configured: st.configured, source: keys[p.id] ? "key" : st.source ?? "", hasKey: !!keys[p.id] };
    }).sort((a, b) => Number(b.configured) - Number(a.configured) || a.name.localeCompare(b.name));
  },
  async testEndpoint(e: EndpointProbe) {
    const apiKey = e.apiKey || (getAccountConfig(ID).endpoints ?? []).find((x) => x.name === e.name)?.apiKey || "";
    if (!openai(e.api)) return { ok: true, message: "Saved as is. Only OpenAI-compatible endpoints can be probed." };
    const d = await discover({ baseUrl: e.baseUrl, apiKey, api: e.api });
    return d.error ? { ok: false, message: d.error } : { ok: true, message: `Reachable: ${d.ids.length} model${d.ids.length === 1 ? "" : "s"} found.` };
  },
  async models() {
    try {
      const { modelRuntime } = await setup();
      const key = getApiKey(ID);
      if (key) await modelRuntime.setRuntimeApiKey("anthropic", key);
      return (await modelRuntime.getAvailable()).map((m) => ({ id: `${m.provider}/${m.id}`, label: `${m.name} (${m.provider})` }));
    } catch { return []; }
  },
  async *run(o) {
    const q: AgentEvent[] = [];
    let wake: (() => void) | undefined;
    const push = (e: AgentEvent) => { q.push(e); wake?.(); };
    let unsub = () => {}, session: AgentSession | undefined;
    try {
      const s = (session = await getSession(o));
      const onAbort = () => void s.abort();
      o.signal.addEventListener("abort", onAbort, { once: true });
      unsub = s.subscribe((e) => {
        if (e.type === "message_update" && e.assistantMessageEvent.type === "text_delta")
          push({ type: "text", text: e.assistantMessageEvent.delta });
        else if (e.type === "turn_end") { // after each model turn, so the meter moves while a long run goes on
          const u = s.getContextUsage();
          if (u?.tokens && u.contextWindow) push({ type: "context", used: u.tokens, window: u.contextWindow });
        }
        else if (e.type === "compaction_end" && e.result && !e.aborted) push({ type: "compacted" }); // pi compacts by itself as the window fills
        else if (e.type === "tool_execution_start")
          push({ type: "tool", name: e.toolName, detail: JSON.stringify(e.args)?.slice(0, 200) });
        else if (e.type === "tool_execution_end") push(toolResult(e.result, e.isError));
      });
      let finished = false;
      s.prompt(o.prompt)
        .catch((err) => push({ type: "error", message: String(err?.message ?? err) }))
        .finally(() => {
          finished = true;
          const f = s.sessionFile;
          if (f && f !== o.session) push({ type: "session", id: f });
          push({ type: "done" });
        });
      for (;;) {
        while (q.length) {
          const e = q.shift()!;
          yield e;
          if (e.type === "done") return;
        }
        if (finished) return;
        await new Promise<void>((r) => (wake = r));
      }
    } catch (err: any) {
      yield { type: "error", message: String(err?.message ?? err) };
    } finally {
      unsub();
      // closes connector connections and stops the local servers it started
      await session?.extensionRunner.emit({ type: "session_shutdown", reason: "quit" }).catch(() => {});
      session?.dispose();
    }
  },
};
