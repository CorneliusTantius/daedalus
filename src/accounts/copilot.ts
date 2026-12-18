import { CopilotClient, approveAll, type CopilotSession } from "@github/copilot-sdk";
import { getApiKey, getAccountEnv } from "../core/config.js";
import { accountDir } from "../core/paths.js";
import type { AgentEvent, Account, LoginHandler, RunOptions, Usage } from "./types.js";
import { toolResult } from "./types.js";

// One lazily-started client shared by all chats. A token change needs a restart (shortcut).
let clientP: Promise<CopilotClient> | undefined;
const getClient = () =>
  (clientP ??= (async () => {
    const token = getApiKey("copilot");
    const c = new CopilotClient({
      baseDirectory: accountDir("copilot"), // COPILOT_HOME: keeps everything out of ~/.copilot
      env: { ...getAccountEnv("copilot"), PATH: process.env.PATH, HOME: process.env.HOME } as Record<string, string>, // don't inherit COPILOT_*/GH_* env vars
      ...(token ? { gitHubToken: token } : { useLoggedInUser: true }),
    });
    await c.start();
    return c;
  })().catch((e) => { clientP = undefined; throw e; }));

async function* run(opts: RunOptions): AsyncGenerator<AgentEvent> {
  const queue: AgentEvent[] = [];
  let wake: (() => void) | undefined;
  const push = (e: AgentEvent) => { queue.push(e); wake?.(); };
  let session: CopilotSession | undefined;
  const abort = () => { void session?.abort().catch(() => {}); push({ type: "done" }); };
  try {
    const client = await getClient();
    const connectors = opts.noTools ? [] : opts.connectors ?? [];
    // approveAll: non-interactive, so every tool/permission request is auto-approved.
    const cfg = { workingDirectory: opts.cwd, systemMessage: { mode: "replace" as const, content: opts.systemPrompt ?? "" }, availableTools: opts.noTools ? [] : ["builtin:bash", ...(connectors.length ? ["mcp:*"] : [])], // shell only (+ connectors' MCP tools); Copilot has no ToolSearch
       mcpServers: Object.fromEntries(connectors.map((c) => [c.id, c.type === "http"
         ? { type: "http" as const, url: c.url, headers: c.headers, tools: ["*"] }
         : { type: "stdio" as const, command: c.command, args: c.args, env: c.env, tools: ["*"] }])),
       ...model(opts.model), ...(opts.thinking && opts.thinking !== "off" ? { reasoningEffort: opts.thinking } : {}), streaming: true, infiniteSessions: { enabled: true }, onPermissionRequest: opts.noTools ? async () => ({ kind: "reject" as const }) : approveAll };
    session = opts.session ? await client.resumeSession(opts.session, cfg) : await client.createSession(cfg);
    yield { type: "session", id: session.sessionId };
    const streamed = new Set<string>(); // messageIds already emitted via deltas
    session.on((ev) => {
      if (ev.type === "assistant.message_delta") {
        streamed.add(ev.data.messageId);
        push({ type: "text", text: ev.data.deltaContent });
      } else if (ev.type === "assistant.message") {
        if (!streamed.has(ev.data.messageId) && ev.data.content) push({ type: "text", text: ev.data.content });
      } else if (ev.type === "tool.execution_start") {
        const a = (ev.data.arguments ?? {}) as Record<string, unknown>;
        const d = a.command ?? a.path ?? a.file_path ?? a.pattern ?? a.url ?? a.description ?? a.intent;
        push({ type: "tool", name: ev.data.toolName, detail: typeof d === "string" ? d : undefined });
      } else if (ev.type === "tool.execution_complete") push(toolResult(ev.data.result?.content ?? ev.data.error?.message, !ev.data.success));
      else if (ev.type === "session.usage_info") push({ type: "context", used: ev.data.currentTokens, window: ev.data.tokenLimit });
      else if (ev.type === "session.compaction_complete" && !ev.data.error) push({ type: "compacted" });
      else if (ev.type === "session.error") push({ type: "error", message: ev.data.message });
      else if (ev.type === "session.idle") push({ type: "done" });
    });
    opts.signal.addEventListener("abort", abort, { once: true });
    if (opts.signal.aborted) abort();
    await session.send(opts.prompt);
    for (;;) {
      const e = queue.shift();
      if (!e) { await new Promise<void>((r) => (wake = r)); continue; }
      yield e;
      if (e.type === "done" || e.type === "error") return;
    }
  } catch (e) {
    if (!opts.signal.aborted) yield { type: "error", message: e instanceof Error ? e.message : String(e) };
  } finally {
    opts.signal.removeEventListener("abort", abort);
    await session?.disconnect().catch(() => {});
  }
}

// "auto/<fusion tier>" picks an Auto routing tier instead of a named model.
const model = (id?: string) => (id?.startsWith("auto/") ? { model: "auto", fusionTier: id.slice(5) as "standard" } : { model: id });

async function models() {
  try {
    const c = await getClient(), list = await c.listModels();
    if (list.length) return list.map((m) => ({ id: m.id, label: m.name }));
    // Copilot Free lists no named models, only Auto tiers; show the ones the plan allows
    const { auto } = await c.rpc.models.list({});
    return (auto?.tiers ?? []).filter((t) => t.status?.enabled && t.status.pickerVisible && t.fusionTier)
      .map((t) => ({ id: `auto/${t.fusionTier}`, label: `Auto (${t.displayName})` }));
  } catch {
    return []; // not authenticated / runtime unavailable
  }
}

// GitHub device-code sign-in through the runtime's login RPC, which lives on a session. The user types the code at
// github.com; advance() resolves once they approve. A fresh client afterwards makes sure the new login is picked up.
let flow: { id: string; session: CopilotSession } | undefined;
const cancelFlow = () => {
  const f = flow; flow = undefined;
  if (f) void f.session.rpc.accounts.login.cancel({ flowId: f.id }).catch(() => {}).then(() => f.session.disconnect()).catch(() => {});
};
const copilotLogin: LoginHandler = {
  async loggedIn() {
    try { return !!(await (await getClient()).rpc.account.getCurrentAuth()).authInfo; } catch { return false; }
  },
  async start() {
    cancelFlow();
    const session = await (await getClient()).createSession({ onPermissionRequest: approveAll });
    const b = await session.rpc.accounts.login.begin({ kind: "githubDotCom", method: "device-code" });
    if (b.step.kind === "error") throw new Error(b.step.message);
    if (b.step.kind !== "device-code") throw new Error(`unexpected sign-in step: ${b.step.kind}`);
    const f = (flow = { id: b.flowId, session });
    void (async () => { // finishes on its own after the user approves in the browser
      try {
        let s = await session.rpc.accounts.login.advance({ flowId: f.id });
        if (s.kind === "completed" && s.result.status === "needs-plaintext-consent") s = await session.rpc.accounts.login.advance({ flowId: f.id, input: "yes" }); // headless server: no keychain
        if (s.kind === "error") console.error(`copilot sign-in: ${s.message}`);
      } catch (e) { console.error(`copilot sign-in: ${e instanceof Error ? e.message : e}`); }
      if (flow === f) { flow = undefined; await session.disconnect().catch(() => {}); }
    })();
    return { url: b.step.verificationUri, code: b.step.userCode };
  },
  cancel: cancelFlow,
  logout() { cancelFlow(); void getClient().then((c) => c.rpc.account.logout({})).catch(() => {}); },
};

// Monthly quotas of the signed-in GitHub account; code completions are left out since agents never use them.
type Quota = { entitlement: number; remaining: number; percent_remaining: number; unlimited: boolean; has_quota: boolean };
const QUOTAS: Record<string, string> = { chat: "Chat messages", premium_interactions: "Premium requests" };
async function usage(): Promise<Usage | null> {
  try {
    const u = ((await (await getClient()).rpc.account.getAllUsers())[0]?.authInfo as { copilotUser?: unknown } | undefined)?.copilotUser as
      { access_type_sku?: string; copilot_plan?: string; quota_reset_date_utc?: string; quota_snapshots?: Record<string, Quota> } | undefined;
    if (!u) return null;
    const resetsAt = u.quota_reset_date_utc ? Date.parse(u.quota_reset_date_utc) : undefined;
    const limits = Object.entries(u.quota_snapshots ?? {}).filter(([id, q]) => QUOTAS[id] && q.has_quota && !q.unlimited && q.entitlement > 0)
      .map(([id, q]) => ({ label: QUOTAS[id], used: Math.round(100 - q.percent_remaining), resetsAt, detail: `${q.entitlement - q.remaining} of ${q.entitlement}` }));
    const plan = u.access_type_sku?.startsWith("free") ? "Copilot Free" : u.copilot_plan ? `Copilot ${u.copilot_plan[0].toUpperCase()}${u.copilot_plan.slice(1)}` : undefined;
    return { plan, limits };
  } catch {
    return null; // signed out / runtime unavailable
  }
}

export const copilot: Account = { id: "copilot", usage, login: copilotLogin, systemPrompt: "replace", connectors: true, noTools: true, label: "GitHub Copilot", run, models,
  auth: { account: "GitHub account", key: { label: "GitHub token", hint: "A token whose account has Copilot, e.g. the output of `gh auth token` or a fine-grained token with Copilot access." } }, thinkingLevels: ["low", "medium", "high", "xhigh"] }; // no importSources: login lives in the OS keychain / a GitHub token, not a copyable file (unverified)
