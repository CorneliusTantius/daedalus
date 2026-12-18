import { appendFileSync, rmSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { defaultAgent, enabledConnectors, expandPath, loadConfig, splitRef } from "./config.js";
import { withSkills } from "../features/skills.js";
import { memoryUpdate, withMemory } from "../features/memory.js";
import { nameChat } from "../features/title.js";
import { noteSkillUse } from "../features/skills.js";
import { withOAuth } from "../features/oauth.js";
import { dataDir } from "./paths.js";
import { getAccount } from "../accounts/registry.js";
import type { AgentEvent, Account } from "../accounts/types.js";

// model: a model reference ("<account>:<model id>")
export type Meta = { type: "meta"; id: string; model: string; thinking?: string; systemPrompt?: string; agent: { id: string; name: string }; workspace: string; cwd: string; createdAt: number; sub?: true; parent?: string }; // sub: a one-off subagent run (for parent), kept out of the list and deleted once it answers
export type ChatEvent = Exclude<AgentEvent, { type: "session" }> | { type: "user"; text: string } | { type: "learned"; text: string }; // learned: what auto-improve saved from this chat
type Listener = (index: number, ev: ChatEvent) => void;

interface Chat { meta: Meta; session?: string; seen?: string; events: ChatEvent[]; title?: string; updatedAt: number; run?: AbortController; subs: Set<Listener> }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const validId = (id: string) => UUID.test(id);
const dir = () => dataDir("chats");
const fileOf = (id: string) => join(dir(), `${id}.jsonl`);
const cache = new Map<string, Chat>();

// Overridable so tests can inject a stub account without touching the registry.
let resolve: (id: string) => Account | undefined = getAccount;
export const accountFor = (id: string) => resolve(id);
export const setAccountResolver = (f: typeof resolve) => { resolve = f; };

const load = (id: string): Chat | undefined => {
  if (!validId(id)) return;
  const hit = cache.get(id);
  if (hit) return hit;
  if (!existsSync(fileOf(id))) return;
  const lines = readFileSync(fileOf(id), "utf8").split("\n").filter(Boolean);
  const parsed = lines.flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  const meta = parsed[0];
  if (meta?.type !== "meta") return;
  const rest = parsed.slice(1);
  const session = rest.filter((e) => e.type === "meta" && typeof e.session === "string").at(-1)?.session;
  const title = rest.filter((e) => e.type === "meta" && typeof e.title === "string").at(-1)?.title;
  const seen = rest.filter((e) => e.type === "meta" && typeof e.memory === "string").at(-1)?.memory;
  const chat: Chat = { meta, title, session, seen, events: rest.filter((e) => e.type !== "meta"), updatedAt: statSync(fileOf(id)).mtimeMs, subs: new Set() };
  cache.set(id, chat);
  return chat;
};

export const createChat = (o: { model: string; thinking?: string; systemPrompt?: string; agent: { id: string; name: string }; workspace: string; cwd: string; parent?: string }) => {
  const meta: Meta = { type: "meta", id: randomUUID(), model: o.model, thinking: o.thinking, systemPrompt: o.systemPrompt, agent: o.agent, workspace: o.workspace, cwd: o.cwd || homedir(), createdAt: Date.now(), ...(o.parent && { sub: true as const, parent: o.parent }) };
  writeFileSync(fileOf(meta.id), JSON.stringify(meta) + "\n");
  cache.set(meta.id, { meta, events: [], updatedAt: meta.createdAt, subs: new Set() });
  return meta.id;
};

/** A fresh chat set up from an agent (a role in a workspace). Throws Error with a user-facing message. */
// A new chat has no model yet: the chat picks one. A subagent starts on the model and thinking of the chat that asked.
export const newAgentChat = (agentId?: string, workspaceId?: string, parent?: string, run = { model: "", thinking: "" }) => {
  const cfg = loadConfig(), agent = cfg.agents.find((x) => x.id === (agentId ?? defaultAgent()));
  if (!agent) throw new Error("unknown agent");
  const ws = cfg.workspaces.find((w) => w.id === (workspaceId ?? cfg.defaultWorkspace));
  if (!ws) throw new Error("unknown workspace");
  return createChat({ model: run.model, thinking: run.thinking, systemPrompt: agent.systemPrompt, agent: { id: agent.id, name: agent.name }, workspace: ws.id, cwd: expandPath(ws.path), parent });
};

/** Changes the model and thinking of a chat; the next message uses them. Refused while the chat is running. */
export const setChatRun = (id: string, model: string, thinking: string): "notfound" | "busy" | undefined => {
  const c = load(id);
  if (!c) return "notfound";
  if (c.run) return "busy";
  c.meta = { ...c.meta, model, thinking };
  const lines = readFileSync(fileOf(id), "utf8").split("\n");
  lines[0] = JSON.stringify(c.meta);
  writeFileSync(fileOf(id), lines.join("\n"));
  return undefined;
};

const titleOf = (c: Chat) => {
  if (c.title) return c.title;
  const u = c.events.find((e) => e.type === "user");
  return u && u.type === "user" ? u.text.slice(0, 60) : "New chat";
};

/** The chat's agent under its current name; a deleted agent keeps the name the chat was created with. */
const agentOf = (m: Meta, agents = loadConfig().agents) => {
  const a = m.agent;
  return { id: a.id, name: agents.find((x) => x.id === a.id)?.name ?? a.name };
};

export const isSub = (id: string) => !!load(id)?.meta.sub;
export const listSubs = () => readdirSync(dir()).flatMap((f) => { const c = f.endsWith(".jsonl") && validId(f.slice(0, -6)) ? load(f.slice(0, -6)) : undefined; return c?.meta.sub ? [{ id: c.meta.id, running: !!c.run, parent: c.meta.parent, agent: agentOf(c.meta).name, tools: c.events.filter((e) => e.type === "tool").length }] : []; });

export const listChats = () => {
  const { agents } = loadConfig();
  return readdirSync(dir()).filter((f) => f.endsWith(".jsonl") && validId(f.slice(0, -6)))
    .flatMap((f) => { const c = load(f.slice(0, -6)); return c && !c.meta.sub ? [c] : []; })
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((c) => ({ id: c.meta.id, title: titleOf(c), updatedAt: c.updatedAt, running: !!c.run, agent: agentOf(c.meta, agents), workspace: c.meta.workspace }));
};

export const getChat = (id: string) => {
  const c = load(id);
  return c && { id, agent: agentOf(c.meta), workspace: c.meta.workspace, model: c.meta.model, thinking: c.meta.thinking ?? "", title: titleOf(c), running: !!c.run, events: c.events };
};

const push = (c: Chat, ev: ChatEvent) => {
  appendFileSync(fileOf(c.meta.id), JSON.stringify(ev) + "\n");
  c.updatedAt = Date.now();
  c.events.push(ev);
  for (const l of c.subs) l(c.events.length - 1, ev);
};

// what the web chat can draw beyond Markdown
const CHAT_UI = "The chat draws ```mermaid blocks as diagrams. When you ask the user to pick between a few answers, end the reply with a ```choices block, one short answer per line (at most 6): each becomes a button that sends that line back to you.";


// a subagent call sends it as "from", so a bare role stays in this workspace; not every account can put $DAEDALUS_CHAT in the shell
const chatRef = (id: string) => `This chat's id is ${id}; use it wherever $DAEDALUS_CHAT is asked for.`;

// A run that makes this many tool calls is paused and handed back to the user, who can send it on again.
const TOOL_BUDGET = 100;

// no event for this long = stuck (a long shell command can be silent for a while)
const IDLE_MS = 20 * 60_000;
// errors worth one more try when they come before the run did anything
const TRANSIENT = /overloaded|rate.?limit|429|50[234]|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|fetch failed/i;

// Set by the server: runs after a chat finishes on its own (not stopped by the user).
let afterRun: (id: string) => void = () => {};
export const onRunDone = (f: typeof afterRun) => { afterRun = f; };

/** Appends the user message and starts the run in the background. Returns an error string, if any. */
export const sendMessage = (id: string, prompt: string): "notfound" | "busy" | "badaccount" | undefined => {
  const c = load(id);
  if (!c) return "notfound";
  if (c.run) return "busy";
  const { account, model } = splitRef(c.meta.model), p = resolve(account);
  if (!p) return "badaccount";
  const ac = (c.run = new AbortController());
  const ws = c.meta.workspace;
  push(c, { type: "user", text: prompt });
  // a new chat is named from its first message, on the side; routine chats already have a name
  // shortcut: an account that cannot run without tools would keep the first line as the name.
  if (!c.title && c.events.length === 1 && p.noTools) void nameChat(p, model, prompt)
    .then((title) => { if (title && !load(id)?.title) renameChat(id, title); }) // the user's own name wins
    .catch((e) => console.error("naming the chat failed:", e));
  const memory = memoryUpdate(ws, c.seen, !!c.session);
  let calls = 0, paused = false, stalled = false;
  const idle = setTimeout(() => { stalled = true; ac.abort(); }, IDLE_MS); // a run that goes quiet must not hold the chat forever
  void (async () => {
    try {
      for (let attempt = 0; ; attempt++) {
        let got = false, retry = false;
        for await (const ev of p.run({ chatId: id, prompt: prompt + memory.note, session: c.session, cwd: c.meta.cwd, model: model || undefined, systemPrompt: withMemory(ws, [withSkills(c.meta.systemPrompt, c.meta.sub ? ["subagent"] : []), CHAT_UI, chatRef(id)].filter(Boolean).join("\n\n")), connectors: await withOAuth(enabledConnectors()), thinking: p.thinkingLevels?.includes(c.meta.thinking as never) ? (c.meta.thinking as never) : undefined, signal: ac.signal })) {
          idle.refresh();
          if (ev.type === "session") { c.session = ev.id; appendFileSync(fileOf(id), JSON.stringify({ type: "meta", session: ev.id }) + "\n"); continue; }
          if (ev.type === "error" && !got && attempt < 2 && TRANSIENT.test(ev.message)) { retry = true; break; } // a hiccup before anything happened: try again
          got = true;
          push(c, ev);
          if (ev.type === "tool") noteSkillUse(ev.detail);
          if (ev.type === "tool" && ++calls >= TOOL_BUDGET && !paused) {
            paused = true;
            push(c, { type: "text", text: `\n\nPaused after ${calls} tool calls. Say if I should keep going.\n\n\`\`\`choices\nKeep going\nStop here\n\`\`\`` });
            ac.abort();
          }
        }
        if (!retry || ac.signal.aborted) break;
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
    } catch (e) {
      if (!ac.signal.aborted) push(c, { type: "error", message: String(e) });
    }
    clearTimeout(idle);
    if (stalled) push(c, { type: "error", message: `No activity for ${IDLE_MS / 60000} minutes, stopped. Send a message to go on.` });
    const last = c.events.at(-1);
    if (last?.type !== "done" && last?.type !== "error") push(c, { type: "done" });
    // only a run that did not fail counts as having seen it
    if (c.events.at(-1)?.type !== "error" && c.seen !== memory.tag) { c.seen = memory.tag; appendFileSync(fileOf(id), JSON.stringify({ type: "meta", memory: memory.tag }) + "\n"); }
    c.run = undefined;
    if (!ac.signal.aborted || paused || stalled || c.meta.sub) afterRun(id); // a stopped subagent still has to be cleaned up there
  })();
  return;
};

/** A one-line note at the end of a chat (skipped while it is running again). */
export const noteLearned = (id: string, text: string) => { const c = load(id); if (c && !c.run) push(c, { type: "learned", text }); };

export const stopChat = (id: string) => load(id)?.run?.abort();

/** Replays events with index >= after, then streams live. Returns an unsubscribe fn. */
export const subscribe = (id: string, after: number, fn: Listener) => {
  const c = load(id);
  if (!c) return;
  for (let i = Math.max(0, after); i < c.events.length; i++) fn(i, c.events[i]);
  c.subs.add(fn);
  return () => { c.subs.delete(fn); };
};

export const renameChat = (id: string, title: string) => {
  const c = load(id);
  if (!c) return false;
  appendFileSync(fileOf(id), JSON.stringify({ type: "meta", title }) + "\n");
  c.title = title;
  return true;
};

export const deleteChat = (id: string): "notfound" | "busy" | undefined => {
  const c = load(id);
  if (!c) return "notfound";
  if (c.run) return "busy";
  rmSync(fileOf(id), { force: true });
  cache.delete(id);
  return;
};

/** After a restart: a chat whose run was cut off (no done or error at its end) is picked up again. */
export const resumeInterrupted = () => {
  const day = Date.now() - 24 * 3600_000;
  for (const f of readdirSync(dir())) {
    const id = f.slice(0, -6), c = f.endsWith(".jsonl") && validId(id) ? load(id) : undefined, last = c?.events.findLast((e) => e.type !== "learned"); // a "learned" note lands after the run ended
    if (c?.meta.sub && !c.run) { deleteChat(id); continue; } // nobody waits for a cut-off subagent any more
    if (c && !c.run && last && last.type !== "done" && last.type !== "error" && c.updatedAt > day) sendMessage(id, "The server restarted mid-run, continue where you left off.");
  }
};
