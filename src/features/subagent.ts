import { agentId, loadConfig } from "../core/config.js";
import { getChat, newAgentChat, sendMessage } from "../core/chats.js";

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
  return answer(id);
};

/** Starts a one-off subagent in its own chat and waits for its reply. */
export const runSubagent = async (b: { agent?: unknown; prompt?: unknown; from?: unknown }, ms = WAIT) => {
  const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
  if (!prompt) throw new Error("prompt is required");
  const from = typeof b.from === "string" ? b.from : undefined;
  const id = newAgentChat(pick(b.agent, from));
  const err = sendMessage(id, prompt);
  if (err) throw new Error(`could not start: ${err}`);
  return wait(id, ms);
};

export const waitSubagent = (id: string, ms = WAIT) => (getChat(id) ? wait(id, ms) : undefined);
export const WAIT = 8 * 60_000;
