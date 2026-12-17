import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { delimiter, join } from "node:path";
import { createOpencodeClient, type OpencodeClient } from "@opencode-ai/sdk";
import { getApiKey, getEngineEnv } from "../core/config.js";
import { engineDir } from "../core/paths.js";
import { withSystemPrompt } from "./common.js";
import type { AgentEvent, Engine, RunOptions } from "./types.js";

// Only bash is enabled. "*" disables everything else (edit, write, webfetch, task, todo, MCP, ...); the named ones are belt and braces.
const OFF = ["*", "edit", "write", "patch", "read", "grep", "glob", "list", "webfetch", "task", "todowrite", "todoread", "skill"];
const CONFIG = {
  agent: { daedalus: { mode: "primary", description: "daedalus", tools: { ...Object.fromEntries(OFF.map((t) => [t, false])), bash: true }, permission: { bash: "allow" } } },
};

const NOT_FOUND = "opencode binary not found: npm i opencode-ai or install opencode";

// node_modules/.bin first, then PATH.
function findBin(): string | undefined {
  const dirs = [join(process.cwd(), "node_modules", ".bin"), ...(process.env.PATH ?? "").split(delimiter)];
  return dirs.map((d) => join(d, "opencode")).find((p) => existsSync(p));
}

const freePort = () =>
  new Promise<number>((res, rej) => {
    const s = createServer().once("error", rej).listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => res(port));
    });
  });

// One server shared by all chats; reset on failure so the next run retries.
let serverP: Promise<OpencodeClient> | undefined;
let proc: ChildProcess | undefined;
process.on("exit", () => proc?.kill());

function startServer(): Promise<OpencodeClient> {
  return (async () => {
    const bin = findBin();
    if (!bin) throw new Error(NOT_FOUND);
    const port = await freePort();
    const root = engineDir("opencode");
    const sub = (n: string) => engineDir(join("opencode", n));
    const p = spawn(bin, ["serve", "--hostname=127.0.0.1", `--port=${port}`], {
      env: { ...process.env, ...getEngineEnv("opencode"), OPENCODE_CONFIG_CONTENT: JSON.stringify(CONFIG), XDG_CONFIG_HOME: sub("config"), XDG_DATA_HOME: sub("data"), XDG_STATE_HOME: sub("state"), XDG_CACHE_HOME: join(root, "cache") },
    });
    proc = p;
    await new Promise<void>((res, rej) => {
      let out = "";
      const t = setTimeout(() => { p.kill(); rej(new Error("opencode server start timeout")); }, 30000);
      const onData = (c: Buffer) => {
        out += c;
        if (/opencode server listening/.test(out)) { clearTimeout(t); res(); }
      };
      p.stdout?.on("data", onData);
      p.stderr?.on("data", (c) => (out += c));
      p.on("error", (e) => { clearTimeout(t); rej((e as NodeJS.ErrnoException).code === "ENOENT" ? new Error(NOT_FOUND) : e); });
      p.on("exit", (code) => { clearTimeout(t); rej(new Error(`opencode exited (${code}): ${out.trim()}`)); });
    });
    p.on("exit", () => { serverP = undefined; proc = undefined; });
    return createOpencodeClient({ baseUrl: `http://127.0.0.1:${port}` });
  })();
}

function client() {
  const p = (serverP ??= startServer());
  p.catch(() => { if (serverP === p) serverP = undefined; });
  return p;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function* run(opts: RunOptions): AsyncGenerator<AgentEvent> {
  let c: OpencodeClient;
  try { c = await client(); } catch (e) { yield { type: "error", message: msg(e) }; return; }
  const query = { directory: opts.cwd };
  try {
    let model: { providerID: string; modelID: string } | undefined;
    if (opts.model) {
      const i = opts.model.indexOf("/");
      if (i < 1) throw new Error("model must be 'providerID/modelID'");
      model = { providerID: opts.model.slice(0, i), modelID: opts.model.slice(i + 1) };
      const key = getApiKey("opencode");
      // Stored in opencode's isolated data dir (auth.json) for the provider named by the model.
      if (key) await c.auth.set({ path: { id: model.providerID }, body: { type: "api", key } });
    }
    let id = opts.session;
    if (!id) {
      const r = await c.session.create({ query, body: {} });
      if (!r.data) throw new Error("session.create failed");
      id = r.data.id;
    }
    yield { type: "session", id };

    // Connectors: register each MCP server on the shared server (re-adding replaces it) and enable its tools for this prompt only; MCP tools don't prompt for permission.
    const conns = opts.connectors ?? [];
    for (const k of conns) {
      const r = await c.mcp.add({ query, body: { name: k.id, config: k.type === "http"
        ? { type: "remote", url: k.url, headers: k.headers, oauth: false }
        : { type: "local", command: [k.command, ...k.args], environment: k.env } } });
      if (r.error) throw new Error(`mcp ${k.id}: ${JSON.stringify(r.error)}`);
    }
    const tools = Object.fromEntries(conns.map((k) => [`${k.id.replace(/[^a-zA-Z0-9_-]/g, "_")}_*`, true]));

    const sse = await c.event.subscribe({ query, signal: opts.signal });
    c.session.prompt({ path: { id }, query, body: { model, agent: "daedalus", ...(conns.length && { tools }), parts: [{ type: "text", text: withSystemPrompt(opts) }] }, signal: opts.signal })
      .then((r) => { if (r.error) throw new Error(JSON.stringify(r.error)); })
      .catch((e) => { if (!opts.signal.aborted) pending.push(e); });
    const pending: unknown[] = [];
    opts.signal.addEventListener("abort", () => void c.session.abort({ path: { id }, query }).catch(() => {}), { once: true });

    const windows = new Map<string, number>(); // "provider/model" -> context size, for the meter
    for (const pr of (await c.config.providers()).data?.providers ?? []) for (const m of Object.values(pr.models)) windows.set(`${pr.id}/${m.id}`, m.limit.context);
    let used = 0;
    const assistant = new Set<string>(); // only assistant messages; user prompt parts are echoed too
    const seenTools = new Set<string>();
    for await (const ev of sse.stream) {
      if (pending.length) throw pending[0];
      if (ev.type === "message.updated") {
        const i = ev.properties.info;
        if (i.sessionID === id && i.role === "assistant") { assistant.add(i.id); used = i.tokens.input + i.tokens.cache.read + i.tokens.output; }
      } else if (ev.type === "message.part.updated") {
        const { part, delta } = ev.properties;
        if (part.sessionID !== id) continue;
        if (part.type === "text" && assistant.has(part.messageID) && delta) yield { type: "text", text: delta };
        else if (part.type === "tool" && !seenTools.has(part.callID) && part.state.status !== "pending") {
          seenTools.add(part.callID);
          const i = part.state.input;
          const d = i.command ?? i.filePath ?? i.pattern ?? i.url ?? i.description;
          yield { type: "tool", name: part.tool, detail: typeof d === "string" ? d : undefined };
        }
      } else if (ev.type === "session.error" && ev.properties.sessionID === id) {
        const e = ev.properties.error as { name?: string; data?: { message?: string } } | undefined;
        yield { type: "error", message: e?.data?.message ?? e?.name ?? "opencode session error" };
        return;
      } else if (ev.type === "session.compacted" && ev.properties.sessionID === id) {
        yield { type: "compacted" }; // opencode compacts by itself as the window fills
      } else if (ev.type === "session.idle" && ev.properties.sessionID === id) {
        const w = opts.model ? windows.get(opts.model) : undefined;
        if (used && w) yield { type: "context", used, window: w };
        yield { type: "done" };
        return;
      }
    }
    if (pending.length) throw pending[0];
  } catch (e) {
    if (!opts.signal.aborted) yield { type: "error", message: msg(e) };
  }
}

async function models() {
  const r = await (await client()).config.providers();
  return (r.data?.providers ?? []).flatMap((p) =>
    Object.values(p.models).map((m) => ({ id: `${p.id}/${m.id}`, label: `${p.name}: ${m.name}` })),
  );
}

export const opencode: Engine = { id: "opencode", label: "OpenCode", systemPrompt: "prepend", connectors: true, run, models,
  auth: { account: "OpenCode login", key: { label: "Provider API key", hint: "Stored for the provider of the model each agent picks (Anthropic, OpenAI, ...)." } },
  importSources: [{ label: "OpenCode login", from: ".local/share/opencode/auth.json", to: "data/opencode/auth.json" }] };
