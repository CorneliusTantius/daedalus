import { agentId, loadConfig } from "../core/config.js";
import { deleteChat, getChat, isSub, listSubs, newAgentChat, sendMessage } from "../core/chats.js";

// "<workspace>-<role>", or just a role ("researcher"): that role in the workspace of the chat asking (else the default one).
const pick = (v: unknown, from?: string) => {
  const a = String(v ?? "").trim(), cfg = loadConfig();
  if (cfg.agents.some((x) => x.id === a)) return a;
  const near = from ? getChat(from)?.agent.id : undefined;
  const ws = cfg.agents.find((x) => x.id === near)?.workspace ?? cfg.defaultWorkspace;
  const id = agentId(ws, a);
  if (!a || !cfg.agents.some((x) => x.id === id)) throw new Error(`unknown agent "${a}"`);
  return id;
};

/** What the subagent said after the last message it was sent. */
const answer = (id: string) => {
  const c = getChat(id)!, from = c.events.findLastIndex((e) => e.type === "user"), rest = c.events.slice(from + 1);
  const err = rest.findLast((e) => e.type === "error");
  return { chat: id, running: c.running, text: rest.map((e) => (e.type === "text" ? e.text : "")).join("").trim(), ...(err?.type === "error" && { error: err.message }) };
};

// shortcut: waits by polling twice a second; a shell tool's own timeout (often 10 min) caps a call, so long runs return {running} and the caller waits again.
const wait = async (id: string, ms: number) => {
  for (const end = Date.now() + ms; getChat(id)?.running && Date.now() < end;) await new Promise((r) => setTimeout(r, 500));
  const a = answer(id);
  if (!a.running) done(id, "answered");
  return a;
};

// A finished subagent chat is deleted once its answer was handed back AND its review is over, so auto-improve can still learn from it.
const half = new Map<string, "answered" | "reviewed">();
// shortcut: a subagent whose caller never came back for its answer stays (hidden) until the next server start deletes it.
const done = (id: string, step: "answered" | "reviewed") => {
  const other = half.get(id);
  if (other && other !== step) { half.delete(id); deleteChat(id); } else half.set(id, step);
};
/** The server calls this when a subagent chat's review is over (or skipped). */
export const subReviewed = (id: string) => done(id, "reviewed");

/** Starts a one-off subagent in its own chat and waits for its reply. */
export const runSubagent = async (b: { agent?: unknown; prompt?: unknown; from?: unknown }, ms = WAIT) => {
  const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
  if (!prompt) throw new Error("prompt is required");
  // only a real chat may start one, never a subagent: otherwise they spawn each other without end
  const from = typeof b.from === "string" ? b.from : "";
  if (!getChat(from)) throw new Error('"from" must be your chat id ($DAEDALUS_CHAT)');
  if (isSub(from)) throw new Error("a subagent cannot start subagents: do the work yourself");
  if (listSubs().filter((s) => s.running).length >= MAX) throw new Error(`${MAX} subagents are already running: wait for them first`);
  const id = newAgentChat(pick(b.agent, from), undefined, from);
  const err = sendMessage(id, prompt);
  if (err) { deleteChat(id); throw new Error(`could not start: ${err}`); }
  return wait(id, ms);
};

export const waitSubagent = (id: string, ms = WAIT) => (getChat(id) ? wait(id, ms) : undefined);
export const WAIT = 8 * 60_000, MAX = 4;
