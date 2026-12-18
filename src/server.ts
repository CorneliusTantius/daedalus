import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { splitRef, loadConfig, loadConnectors, saveConnectors, setApiKey, setAccountKey, loadSettings, saveSettings, setAccountConfig } from "./core/config.js";
import { curateSkills, loadSkills, saveSkills } from "./features/skills.js";
import { loadMemory, saveMemory } from "./features/memory.js";
import { startOAuth, finishOAuth, signOut, signedInIds, connectorById } from "./features/oauth.js";
import { loadTasks, runTask, addTask, patchTask, deleteTask, noteRun, addComment } from "./features/tasks.js";
import { maybeReview, recentLearned, undoLearned } from "./features/improve.js";
import { listRepos } from "./features/worktrees.js";
import { loadRoutines, saveRoutines, addRoutine, runRoutine, startScheduler } from "./features/routines.js";
import { detectImport, runImport } from "./accounts/importer.js";
import { accounts as registry } from "./accounts/registry.js";
import type { Usage } from "./accounts/types.js";
import { renameChat, deleteChat, newAgentChat, agentCwd, getChat, listChats, sendMessage, resumeInterrupted, onRunDone, accountFor, stopChat, subscribe, validId } from "./core/chats.js";

const MAX_BODY = 1_000_000;
const webDist = fileURLToPath(new URL("../web/dist/", import.meta.url));
const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".json": "application/json", ".map": "application/json", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2",
};

class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const readBody = async (req: IncomingMessage) => {
  let s = "", n = 0;
  for await (const c of req) { n += c.length; if (n > MAX_BODY) throw new HttpError(413, "body too large"); s += c; }
  try { return JSON.parse(s || "{}"); } catch { throw new HttpError(400, "invalid json"); }
};
// Text over a few KB is gzipped when the browser accepts it; the page and the API are mostly text, and Tailscale does not compress.
const packed = new Map<string, Buffer>(); // hashed build files never change, so they are gzipped once
const gz = (res: ServerResponse, status: number, type: string, data: Buffer | string, headers: Record<string, string> = {}, key?: string) => {
  const buf = Buffer.from(data);
  const ok = buf.length > 1024 && /gzip/.test(String(res.req?.headers["accept-encoding"] ?? ""));
  const out = !ok ? buf : key ? (packed.get(key) ?? packed.set(key, gzipSync(buf)).get(key)!) : gzipSync(buf);
  res.writeHead(status, { "content-type": type, ...(ok ? { "content-encoding": "gzip", vary: "accept-encoding" } : {}), ...headers }).end(out);
};
const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) =>
  gz(res, status, "application/json", JSON.stringify(body), headers);

const serveStatic = async (path: string, res: ServerResponse) => {
  const rel = normalize(decodeURIComponent(path)).replace(/^([/\\]|\.\.[/\\])+/, "");
  let file = join(webDist, rel);
  if (file !== webDist.slice(0, -1) && !file.startsWith(webDist)) file = join(webDist, "index.html");
  const tryRead = (f: string) => readFile(f).catch(() => undefined);
  let data = rel && file.startsWith(webDist) ? await tryRead(file) : undefined;
  if (!data) { file = join(webDist, "index.html"); data = await tryRead(file); }
  if (!data) return res.writeHead(503, { "content-type": "text/plain" }).end("frontend not built: run npm run build");
  // built files carry a hash in their name, so they never change; the page itself must be re-checked
  const hashed = file.startsWith(join(webDist, "assets") + sep);
  const type = mime[extname(file)] ?? "application/octet-stream";
  if (/^(text|application\/(javascript|json))|svg/.test(type) || type.includes("javascript")) gz(res, 200, type, data, { "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache" }, hashed ? file : undefined);
  else res.writeHead(200, { "content-type": type, "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache" }).end(data);
};

const stream = (req: IncomingMessage, res: ServerResponse, id: string, after: number) => {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  res.write(": open\n\n"); // flush headers now so EventSource fires onopen even when there is nothing to replay
  const off = subscribe(id, after, (i, ev) => res.write(`id: ${i}\ndata: ${JSON.stringify(ev)}\n\n`));
  const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
  req.on("close", () => { clearInterval(ping); off?.(); });
};

const modelCache = new Map<string, { at: number; v: { models: { id: string; label: string }[]; error?: string } }>();
const models = async (prov: (typeof registry)[number]) => {
  const hit = modelCache.get(prov.id);
  if (hit && Date.now() - hit.at < 60_000) return hit.v;
  let v: { models: { id: string; label: string }[]; error?: string };
  try { v = { models: (await prov.models?.()) ?? [] }; }
  catch (e) { v = { models: [], error: e instanceof Error ? e.message : String(e) }; }
  modelCache.set(prov.id, { at: Date.now(), v });
  return v;
};

// Plan usage moves slowly and reading it starts a process, so it is cached for a minute per account.
const usageCache = new Map<string, { at: number; v: Usage | null }>();
const usageOf = async (a: (typeof registry)[number]) => {
  const hit = usageCache.get(a.id);
  if (hit && Date.now() - hit.at < 60_000) return hit.v;
  const v = a.usage ? await a.usage().catch(() => null) : null;
  usageCache.set(a.id, { at: Date.now(), v });
  return v;
};

const api = async (req: IncomingMessage, res: ServerResponse, url: URL) => {
  const m = req.method, p = url.pathname;

  if (m === "GET" && p === "/api/models") { // every model of every connected account, as model references
    const lists = await Promise.all(registry.map(async (a) => ({ a, r: await models(a) })));
    return json(res, 200, lists.flatMap(({ a, r }) => r.models.map((x) => ({ ref: `${a.id}:${x.id}`, label: x.label, account: a.id, accountLabel: a.label }))));
  }
  if (m === "GET" && p === "/api/accounts") {
    const { accounts: pcs } = loadConfig();
    return json(res, 200, await Promise.all(registry.map(async (p) => ({
      id: p.id, label: p.label, hasKey: !!pcs[p.id]?.apiKey, import: detectImport(p),
      thinkingLevels: p.thinkingLevels ?? [], systemPrompt: p.systemPrompt, connectors: p.connectors, login: p.login ? { loggedIn: await p.login.loggedIn() } : null, auth: p.auth, hasCatalog: !!p.catalog, subKeys: Object.keys(pcs[p.id]?.keys ?? {}).length, canProbe: !!p.testEndpoint, env: pcs[p.id]?.env ?? {},
      endpoints: (pcs[p.id]?.endpoints ?? []).map(({ name, baseUrl, apiKey, api, headers, models }) => ({ name, baseUrl, hasKey: !!apiKey, api: api ?? "openai-completions", headers: headers ?? {}, models: models ?? [] })),
    }))));
  }
  const pm = /^\/api\/accounts\/([^/]+)(\/models|\/usage|\/import|\/config|\/catalog|\/test|\/keys\/[^/]+|\/login|\/login\/code|\/logout)?$/.exec(p);
  if (pm) {
    const prov = registry.find((x) => x.id === decodeURIComponent(pm[1]));
    if (!prov) throw new HttpError(404, "not found");
    if (pm[2] === "/models" && m === "GET") return json(res, 200, await models(prov));
    if (pm[2] === "/usage" && m === "GET") return json(res, 200, await usageOf(prov));
    if (pm[2] === "/catalog" && m === "GET") return json(res, 200, prov.catalog ? await prov.catalog().catch(() => []) : []);
    if (pm[2] === "/test" && m === "POST") {
      const b = await readBody(req);
      if (!prov.testEndpoint) throw new HttpError(400, `${prov.label} has no custom endpoints`);
      if (typeof b.baseUrl !== "string" || !/^https?:\/\/\S+$/.test(b.baseUrl.trim())) throw new HttpError(400, "base URL must start with http:// or https://");
      return json(res, 200, await prov.testEndpoint({ name: String(b.name ?? ""), baseUrl: b.baseUrl.trim(), apiKey: String(b.apiKey ?? ""), api: b.api ? String(b.api) : undefined }));
    }
    if (pm[2]?.startsWith("/keys/") && m === "PUT") {
      if (!prov.catalog) throw new HttpError(400, `${prov.label} takes a single API key`);
      const { apiKey } = await readBody(req);
      if (typeof apiKey !== "string") throw new HttpError(400, "apiKey required");
      try { setAccountKey(prov.id, decodeURIComponent(pm[2].slice(6)), apiKey.trim()); } catch (e) { throw new HttpError(400, (e as Error).message); }
      modelCache.delete(prov.id);
      return json(res, 200, { ok: true });
    }
    if (pm[2] === "/import" && m === "POST") { modelCache.delete(prov.id); return json(res, 200, { copied: runImport(prov), import: detectImport(prov) }); }
    if (pm[2]?.startsWith("/log")) {
      const login = prov.login;
      if (!login) throw new HttpError(400, `${prov.label} has no login flow`);
      try {
        if (pm[2] === "/login" && m === "POST") return json(res, 200, await login.start());
        if (pm[2] === "/login" && m === "DELETE") { login.cancel(); return json(res, 200, { ok: true }); }
        if (pm[2] === "/login/code" && m === "POST") {
          const { code } = await readBody(req);
          if (typeof code !== "string" || !code.trim()) throw new HttpError(400, "code required");
          if (!login.submit) throw new HttpError(400, `${prov.label} sign-in needs no code`);
          await login.submit(code); modelCache.delete(prov.id);
          return json(res, 200, { ok: true });
        }
        if (pm[2] === "/logout" && m === "POST") { login.logout(); modelCache.delete(prov.id); return json(res, 200, { ok: true }); }
      } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, (e as Error).message); }
    }
    if (pm[2] === "/config" && m === "PUT") {
      const b = await readBody(req);
      try { setAccountConfig(prov.id, { env: b.env, endpoints: b.endpoints }); } catch (e) { throw new HttpError(400, (e as Error).message); }
      modelCache.delete(prov.id);
      return json(res, 200, { ok: true });
    }
    if (!pm[2] && m === "PUT") {
      const { apiKey } = await readBody(req);
      if (typeof apiKey !== "string") throw new HttpError(400, "apiKey required");
      modelCache.delete(prov.id);
      return json(res, 200, { hasKey: setApiKey(prov.id, apiKey.trim()) });
    }
  }
  const wsOf = () => { const w = url.searchParams.get("workspace") || loadConfig().defaultWorkspace; if (!loadConfig().workspaces.some((x) => x.id === w)) throw new HttpError(404, "unknown workspace"); return w; };
  if (p === "/api/learned" && m === "GET") return json(res, 200, recentLearned());
  const ul = /^\/api\/learned\/([^/]+)\/undo$/.exec(p);
  if (ul && m === "POST") {
    try { if (!undoLearned(ul[1])) throw new HttpError(404, "not found"); } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, (e as Error).message); }
    return json(res, 200, recentLearned());
  }
  if (p === "/api/memory" && m === "GET") return json(res, 200, { text: loadMemory(wsOf()) });
  if (p === "/api/memory" && m === "PUT") {
    const b = await readBody(req);
    try { return json(res, 200, { text: saveMemory(wsOf(), b.text) }); } catch (e) { throw new HttpError(400, (e as Error).message); }
  }
  if (p === "/api/tasks" && m === "GET") return json(res, 200, loadTasks());
  if (p === "/api/repos" && m === "GET") { const root = agentCwd(url.searchParams.get("agent") || undefined); return json(res, 200, { root, repos: listRepos(root) }); }
  const rt = /^\/api\/tasks\/([^/]+)\/run$/.exec(p);
  if (rt && m === "POST") {
    if (!loadTasks().some((t) => t.id === rt[1])) throw new HttpError(404, "not found");
    runTask(rt[1]);
    return json(res, 202, loadTasks().find((t) => t.id === rt[1]));
  }
  if (p === "/api/tasks" && m === "POST") {
    const b = await readBody(req);
    try { return json(res, 201, addTask(b, req.headers["x-daedalus-ui"] === "1")); } catch (e) { throw new HttpError(400, (e as Error).message); }
  }
  const cm = /^\/api\/tasks\/([^/]+)\/comments$/.exec(p);
  if (cm && m === "POST") {
    const b = await readBody(req);
    try { const t = addComment(cm[1], b, req.headers["x-daedalus-ui"] === "1"); if (!t) throw new HttpError(404, "not found"); return json(res, 201, t); } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, (e as Error).message); }
  }
  const tm = /^\/api\/tasks\/([^/]+)$/.exec(p);
  if (tm && m === "PATCH") {
    const b = await readBody(req);
    try { const t = patchTask(tm[1], b, req.headers["x-daedalus-ui"] === "1"); if (!t) throw new HttpError(404, "not found"); return json(res, 200, t); } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, (e as Error).message); }
  }
  if (tm && m === "DELETE") {
    let found;
    try { found = deleteTask(tm[1]); } catch (e) { throw new HttpError(400, (e as Error).message); }
    if (!found) throw new HttpError(404, "not found");
    return res.writeHead(204).end();
  }
  if (p === "/api/routines" && m === "GET") return json(res, 200, loadRoutines());
  if (p === "/api/routines" && m === "PUT") {
    const b = await readBody(req);
    try { return json(res, 200, saveRoutines(b.routines)); } catch (e) { throw new HttpError(400, (e as Error).message); }
  }
  if (p === "/api/routines" && m === "POST") { // create only, so an agent can add one without touching the rest
    const b = await readBody(req);
    try { return json(res, 201, addRoutine(b)); } catch (e) { throw new HttpError((e as Error).message.includes("already exists") ? 409 : 400, (e as Error).message); }
  }
  const rm = /^\/api\/routines\/([^/]+)\/run$/.exec(p);
  if (rm && m === "POST") {
    try { return json(res, 202, { chat: runRoutine(rm[1]) }); } catch (e) { throw new HttpError(400, (e as Error).message); }
  }
  if (p === "/api/skills" && m === "GET") return json(res, 200, loadSkills());
  if (p === "/api/skills" && m === "PUT") {
    const b = await readBody(req);
    try { return json(res, 200, saveSkills(b.skills)); } catch (e) { throw new HttpError(400, (e as Error).message); }
  }
  if (p === "/api/oauth" && m === "GET") return json(res, 200, signedInIds());
  if (p === "/api/oauth/callback" && m === "GET") { // the provider sends the browser here after sign-in
    let msg = "Signed in. You can close this tab.";
    try {
      if (url.searchParams.get("error")) throw new Error(url.searchParams.get("error_description") || url.searchParams.get("error")!);
      await finishOAuth(url.searchParams.get("state") ?? "", url.searchParams.get("code") ?? "");
    } catch (e) { msg = `Sign-in failed: ${(e as Error).message}`; }
    const esc = msg.replace(/[<&]/g, "");
    return void res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><meta charset=utf-8><title>Daedalus</title><body style="font:16px system-ui;background:#0b0b0c;color:#eee;padding:2rem"><p>${esc}</p><script>setTimeout(()=>window.close(),1500)</script>`);
  }
  const om = /^\/api\/connectors\/([^/]+)\/oauth(?:\/(start))?$/.exec(p);
  if (om) {
    const c = connectorById(om[1]);
    if (!c) throw new HttpError(404, "unknown connector");
    if (om[2] && m === "POST") {
      const b = await readBody(req), origin = req.headers.origin || `http://${req.headers.host}`;
      try { return json(res, 200, { url: await startOAuth(c, `${origin}/api/oauth/callback`, typeof b.clientId === "string" ? b.clientId : undefined, typeof b.clientSecret === "string" ? b.clientSecret : undefined) }); } catch (e) { throw new HttpError(400, (e as Error).message); }
    }
    if (!om[2] && m === "DELETE") { signOut(c.id); return json(res, 200, { ok: true }); }
  }
  if (p === "/api/connectors" && m === "GET") return json(res, 200, loadConnectors());
  if (p === "/api/connectors" && m === "PUT") {
    const b = await readBody(req);
    const before = loadConnectors();
    let next;
    try { next = saveConnectors(b.connectors); } catch (e) { throw new HttpError(400, (e as Error).message); }
    // Tokens belong to one server: only a connector that was there before, with the same type and URL, keeps them.
    for (const id of new Set([...before, ...next].map((c) => c.id))) {
      const a = before.find((c) => c.id === id), z = next.find((c) => c.id === id);
      if (!a || !z || a.type !== z.type || a.url !== z.url) signOut(id);
    }
    return json(res, 200, next);
  }
  if (p === "/api/settings" && m === "GET") return json(res, 200, loadSettings());
  if (p === "/api/settings" && m === "PUT") {
    const b = await readBody(req);
    for (const w of Array.isArray(b.workspaces) ? b.workspaces : []) {
      const prov = registry.find((x) => x.id === splitRef(String(w?.model ?? "")).account);
      if (!prov) throw new HttpError(400, `workspace "${w?.name}": pick a model`);
      if (w.thinking && !prov.thinkingLevels?.includes(w.thinking)) throw new HttpError(400, `workspace "${w.name}": ${prov.label} has no thinking level "${w.thinking}"`);
      for (const [role, o] of Object.entries((w.overrides ?? {}) as Record<string, { model?: string; thinking?: string }>)) {
        const op = o?.model ? registry.find((x) => x.id === splitRef(String(o.model)).account) : prov;
        if (!op) throw new HttpError(400, `workspace "${w.name}", ${role}: unknown model account`);
        if (o?.thinking && !op.thinkingLevels?.includes(o.thinking as never)) throw new HttpError(400, `workspace "${w.name}", ${role}: ${op.label} has no thinking level "${o.thinking}"`);
      }
    }
    try { return json(res, 200, saveSettings(b)); } catch (e) { throw new HttpError(400, (e as Error).message); }
  }
  if (p === "/api/chats") {
    if (m === "GET") return json(res, 200, listChats());
    if (m === "POST") {
      const b = await readBody(req);
      try { return json(res, 200, { id: newAgentChat(typeof b.agent === "string" ? b.agent : undefined, typeof b.cwd === "string" ? b.cwd : undefined) }); } catch (e) { throw new HttpError(400, (e as Error).message); }
    }
  }
  const mm = /^\/api\/chats\/([^/]+)(?:\/(messages|stop|stream))?$/.exec(p);
  if (mm) {
    const [, id, sub] = mm;
    if (!validId(id)) throw new HttpError(404, "not found");
    if (!sub && m === "PATCH") {
      const { title } = await readBody(req);
      if (typeof title !== "string" || !title.trim()) throw new HttpError(400, "empty title");
      if (!renameChat(id, title.trim().slice(0, 200))) throw new HttpError(404, "not found");
      return json(res, 200, { ok: true });
    }
    if (!sub && m === "DELETE") {
      const err = deleteChat(id);
      if (err === "notfound") throw new HttpError(404, "not found");
      if (err === "busy") throw new HttpError(409, "chat is running");
      return res.writeHead(204).end();
    }
    if (!sub && m === "GET") { const c = getChat(id); return c ? json(res, 200, c) : json(res, 404, { error: "not found" }); }
    if (sub === "messages" && m === "POST") {
      const { prompt } = await readBody(req);
      if (typeof prompt !== "string" || !prompt.trim()) throw new HttpError(400, "empty prompt");
      const err = sendMessage(id, prompt);
      if (err === "notfound") throw new HttpError(404, "not found");
      if (err === "busy") throw new HttpError(409, "chat is already running");
      if (err) throw new HttpError(400, "this chat's model account is gone");
      return json(res, 202, { ok: true });
    }
    if (sub === "stop" && m === "POST") { stopChat(id); return json(res, 200, { ok: true }); }
    if (sub === "stream" && m === "GET") {
      if (!getChat(id)) throw new HttpError(404, "not found");
      return stream(req, res, id, Number(url.searchParams.get("after")) || 0);
    }
  }
  throw new HttpError(404, "not found");
};

// There is no login, so the browser is the attack surface: another website must not be able to drive this server.
// - Host: a domain the attacker points at this machine (DNS rebinding) is not one of ours. IPs, short names, tailnet and local names are.
// - Origin: a write sent by another site's page carries that site's Origin. curl and the agents send none.
const hostName = (h: string) => { try { return new URL(`http://${h}`).hostname; } catch { return ""; } };
const ownHost = (h: string) => /^(\[.*\]|[\d.]+|[^.]+|.+\.(ts\.net|local|localhost))$/.test(h) || [loadConfig().host, ...loadConfig().allowedHosts].includes(h);
const guard = (req: IncomingMessage) => {
  if (!ownHost(hostName(req.headers.host ?? ""))) throw new HttpError(403, 'unknown host name; add it to "allowedHosts" in ~/.daedalus/config.json');
  const origin = req.headers.origin;
  if (!origin || req.method === "GET" || req.method === "HEAD") return;
  let from = "";
  try { from = new URL(origin).host; } catch { /* "null" and other junk is refused */ }
  if (!from || (from !== req.headers.host && from !== req.headers["x-forwarded-host"])) throw new HttpError(403, "cross-site request refused");
};

export const handler = async (req: IncomingMessage, res: ServerResponse) => {
  try {
    guard(req);
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname.startsWith("/api/")) await api(req, res, url);
    else if (req.method === "GET" || req.method === "HEAD") await serveStatic(url.pathname, res);
    else throw new HttpError(404, "not found");
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (!res.headersSent) json(res, status, { error: e instanceof Error ? e.message : String(e) });
    else res.end();
  }
};

onRunDone((id) => { noteRun(id); void maybeReview(id, accountFor).catch((e) => console.error("review failed:", e)); });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { host, port } = loadConfig();
  createServer(handler).listen(port, host, () => {
    startScheduler();
    resumeInterrupted();
    curateSkills(); setInterval(curateSkills, 864e5).unref();
    console.log(`daedalus on http://${host}:${port}`);
  });
}
