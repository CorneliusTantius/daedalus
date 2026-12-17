import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentId, loadConfig } from "../core/config.js";
import { agentCwd, deleteChat, getChat, newAgentChat, renameChat, sendMessage } from "../core/chats.js";
import { DATA, dataDir } from "../core/paths.js";
import { branchOf, cleanup, listRepos, prepare } from "./worktrees.js";

// The task board: ~/.daedalus/data/tasks.json. A lane's order is the task list's order; moving a task puts it last in its new lane.
// A lane can be "triggered": a card entering it (added, moved, or dragged) starts a new chat with the card's agent.
// "concluded" is the approved lane: entering it cleans up the card's worktrees (and optionally its chats) and can only be done from the web page.
export const LANES = ["todo", "ready", "progress", "review", "done", "concluded"] as const;
export type Lane = (typeof LANES)[number];
const LABEL: Record<Lane, string> = { todo: "To do", ready: "Ready", progress: "In progress", review: "Review", done: "Done", concluded: "Concluded" };
// agent: "" = the default agent; repos: git repos (names inside the agent's workspace) the card works in via its own worktrees;
// chat: the latest run's chat, chats: all of them; root/workdir/branch: where the worktrees live once created; warn: what cleanup kept
export interface Comment { by: string; text: string; at: number } // by: an agent id, "you" (the web page) or "agent"
export interface Task {
  id: string; title: string; description: string; lane: Lane; agent: string; repos: string[];
  comments: Comment[]; chat?: string; chats: string[]; error?: string; warn?: string; root?: string; workdir?: string; branch?: string; createdAt: number;
  origin?: string; told?: boolean; // the chat that asked for this card, and whether it has heard how it ended
}
type Lanes = Record<Lane, boolean>;
interface Board { lanes: Lanes; tasks: Task[]; maxRunning: number; deleteChats: boolean }
const DEFAULT_MAX = 5;
// agents hand a card back and forth on their own; this stops a pair that never agrees
const MAX_AGENT_RUNS = 8;

const file = () => (dataDir("."), join(DATA, "tasks.json"));
const read = (): Board => {
  const lanes = Object.fromEntries(LANES.map((l) => [l, false])) as Lanes;
  try {
    const d = existsSync(file()) ? JSON.parse(readFileSync(file(), "utf8")) : {};
    return { lanes: { ...lanes, ...d.lanes }, maxRunning: d.maxRunning ?? DEFAULT_MAX, deleteChats: d.deleteChats === true,
      tasks: (d.tasks ?? []).map((t: Task) => ({ ...t, agent: t.agent ?? "", repos: t.repos ?? [], chats: t.chats ?? (t.chat ? [t.chat] : []), comments: t.comments ?? [] })) };
  } catch { return { lanes, tasks: [], maxRunning: DEFAULT_MAX, deleteChats: false }; }
};
const save = (b: Board) => writeFileSync(file(), JSON.stringify(b, null, 2));
const write = (tasks: Task[]) => { save({ ...read(), tasks }); return tasks; };

export const loadTasks = () => read().tasks;
export const loadLanes = () => read().lanes;
export const loadSettings = () => { const { maxRunning, deleteChats } = read(); return { max: maxRunning, deleteChats }; };
export const setSettings = (x: any) => {
  const b = read();
  if (x?.max !== undefined) {
    const v = Number(x.max);
    if (!Number.isInteger(v) || v < 1 || v > 50) throw new Error("max running must be a whole number from 1 to 50");
    b.maxRunning = v;
  }
  if (x?.deleteChats !== undefined) b.deleteChats = x.deleteChats === true;
  save(b);
  return loadSettings();
};
export const setLane = (l: unknown, run: unknown) => {
  if (!LANES.includes(l as Lane)) throw new Error(`lane must be one of ${LANES.join(", ")}`);
  if (l === "concluded" && run === true) throw new Error("Concluded cannot run an agent");
  const b = read(); b.lanes[l as Lane] = run === true; save(b);
  return b.lanes;
};

const lane = (v: unknown): Lane => { if (!LANES.includes(v as Lane)) throw new Error(`lane must be one of ${LANES.join(", ")}`); return v as Lane; };
const title = (v: unknown) => { const t = String(v ?? "").trim(); if (!t || t.length > 200) throw new Error("a title (max 200 chars) is required"); return t; };
const desc = (v: unknown) => { const d = String(v ?? ""); if (d.length > 20_000) throw new Error("description is too long (max 20,000 chars)"); return d; };
// "<workspace>-<role>", or just a role ("reviewer"): that role in the workspace of `near`, the agent asking (else the default one).
const agent = (v: unknown, near = "") => {
  const a = String(v ?? ""), cfg = loadConfig(), ws = cfg.agents.find((x) => x.id === near)?.workspace ?? cfg.defaultWorkspace;
  const id = cfg.agents.some((x) => x.id === a) || !a ? a : agentId(ws, a);
  if (id && !cfg.agents.some((x) => x.id === id)) throw new Error(`unknown agent "${a}"`);
  return id;
};
const repos = (v: unknown, agentId: string) => {
  if (!Array.isArray(v) || v.some((r) => typeof r !== "string")) throw new Error("repos must be a list of names");
  const known = listRepos(agentCwd(agentId || undefined));
  for (const r of v) if (!known.includes(r)) throw new Error(`"${r}" is not a git repo in the agent's workspace`);
  return [...new Set<string>(v)];
};
const approve = (to: Lane, fromUi: boolean) => { if (to === "concluded" && !fromUi) throw new Error("only you can approve a card into Concluded, from the web page"); };

const update = (id: string, p: Partial<Task>) => write(loadTasks().map((t) => (t.id === id ? { ...t, ...p } : t)));
const running = (t: Task) => !!t.chat && !!getChat(t.chat)?.running;

export const taskKey = (id: string) => `TASK-${id.slice(0, 4).toUpperCase()}`;

export const addComment = (id: string, x: any, fromUi = false) => {
  const t = loadTasks().find((y) => y.id === id);
  if (!t) return undefined;
  const text = String(x?.text ?? "").trim();
  if (!text || text.length > 10_000) throw new Error("a comment (max 10,000 chars) is required");
  if (t.comments.length >= 200) throw new Error("this card has too many comments");
  // only the web page speaks as the user; an agent names itself
  const by = fromUi ? "you" : agent(x?.by, t.agent) || "agent";
  update(id, { comments: [...t.comments, { by, text, at: Date.now() }] });
  return loadTasks().find((y) => y.id === id)!;
};

/** Starts a new chat with the card's agent (in the card's worktrees, if it has repos) and sends it the card. Never throws: a failure is kept on the card. Skips a card whose last run is still going. */
export const runTask = (id: string, moved = false) => {
  const t = loadTasks().find((x) => x.id === id);
  if (!t || (!moved && running(t))) return; // a move starts the next stage even while the agent that moved it is wrapping up
  try {
    // agents can create and move cards too, so cap what a chain of triggers can start at once
    const max = read().maxRunning;
    // the card's own last run is only wrapping up, so it does not take a slot
    if (loadTasks().filter((x) => x.id !== id && running(x)).length >= max) throw new Error(`${max} task agents are already running; use Run again later`);
    let cwd: string | undefined, delivery = "";
    if (t.repos.length) {
      const root = t.root ?? agentCwd(t.agent || undefined), p = prepare(t.id, t.title, root, t.repos);
      cwd = p.cwd;
      update(id, { root, workdir: p.cwd, branch: p.branch });
      delivery = `\n\nYou are on branch ${p.branch}, started from the latest remote code. Commit your work there. Push, open pull requests or merge only as the card asks. If the card is reviewed, the reviewer does that once it passes. Approving the card does none of it.`;
    }
    const chat = newAgentChat(t.agent || undefined, cwd);
    renameChat(chat, taskKey(t.id));
    const notes = t.comments.slice(-20).map((c) => `${c.by}: ${c.text}`).join("\n\n");
    const err = sendMessage(chat, `${t.title}${t.description ? `\n\n${t.description}` : ""}${notes ? `\n\nComments so far:\n${notes}` : ""}${delivery}\n\n(Task board card ${t.id}, now in the "${LABEL[t.lane]}" lane. ${t.agent ? ` Your agent id is "${t.agent}".` : ""} The task-board skill shows how to update and comment on it.)`);
    if (err) throw new Error(err);
    update(id, { chat, chats: [...new Set([...loadTasks().find((x) => x.id === id)!.chats, chat])], error: undefined, told: undefined }); // a new run is news again
  } catch (e) { update(id, { error: (e as Error).message }); }
};

const FAILED = "run failed: ";
const finished = (t: Task) => !running(t) && (t.lane === "done" || t.lane === "concluded" || !!t.error);
const inFlight = (t: Task) => running(t) || (!t.error && (t.lane === "ready" || t.lane === "progress" || t.lane === "review"));

/** Once none of a chat's cards is still being worked, that chat is told how they ended, so the conversation picks up again. */
const report = (origin: string) => {
  const mine = loadTasks().filter((t) => t.origin === origin && !t.told), news = mine.filter(finished);
  if (!news.length || mine.some(inFlight)) return;
  const lines = news.map((t) => `- ${taskKey(t.id)} (card ${t.id}) "${t.title}": ${t.error ?? LABEL[t.lane]}`).join("\n");
  // a busy chat hears when its own run ends
  if (sendMessage(origin, `[task board] Cards you created have finished:\n${lines}\n\nRead their comments and tell me how it went in a few plain sentences. I approve cards myself.`) !== "busy")
    write(loadTasks().map((t) => (news.some((n) => n.id === t.id) ? { ...t, told: true } : t)));
};

/** A run ended: show its failure on the card it was working, or clear an earlier one if the chat has since succeeded. */
export const noteRun = (chat: string) => {
  const t = loadTasks().find((x) => x.chat === chat);
  if (t) noteCard(t, chat);
  const origin = loadTasks().find((x) => x.chat === chat)?.origin ?? chat;
  report(origin);
};

const noteCard = (t: Task, chat: string) => {
  const events = getChat(chat)?.events ?? [], last = events.slice(events.findLastIndex((e) => e.type === "user")).findLast((e) => e.type === "error");
  if (last?.type === "error") update(t.id, { error: FAILED + last.message });
  else if (t.error?.startsWith(FAILED)) update(t.id, { error: undefined });
};

/** Approved: remove the card's worktrees where safe, and its chats if that setting is on. What was kept is noted on the card. */
const conclude = (id: string) => {
  const t = loadTasks().find((x) => x.id === id), b = read();
  if (!t) return;
  // any of its chats, not just the latest: an earlier stage may still be wrapping up in the same worktrees
  const busy = t.chats.some((c) => getChat(c)?.running);
  const kept = !t.workdir || !t.root ? [] : busy ? ["agent was still running, worktree kept"] : cleanup(t.id, t.root, t.repos, t.branch ?? branchOf(t.id, t.title));
  let chats = t.chats;
  if (b.deleteChats) chats = t.chats.filter((c) => deleteChat(c) === "busy"); // keep a chat that is still running
  update(id, { warn: kept.length ? kept.join("; ") : undefined, workdir: kept.length ? t.workdir : undefined, chats, chat: chats.includes(t.chat ?? "") ? t.chat : undefined, error: undefined });
};

export const addTask = (x: any, fromUi = false) => {
  const l = x?.lane === undefined ? "todo" : lane(x.lane);
  approve(l, fromUi);
  // a card made by another card's agent reports to whoever asked for that one
  const from = typeof x?.from === "string" && getChat(x.from) ? x.from as string : undefined;
  const a = agent(x?.agent, from && getChat(from)?.agent.id);
  const parent = from ? loadTasks().find((y) => y.chats.includes(from)) : undefined;
  const t: Task = { origin: parent ? parent.origin : from, id: randomUUID(), title: title(x?.title), description: desc(x?.description), lane: l, agent: a, repos: x?.repos === undefined ? [] : repos(x.repos, a), comments: [], chats: [], createdAt: Date.now() };
  write([...loadTasks(), t]);
  if (read().lanes[t.lane]) runTask(t.id, true);
  return loadTasks().find((y) => y.id === t.id)!;
};

export const patchTask = (id: string, x: any, fromUi = false) => {
  const list = loadTasks(), cur = list.find((t) => t.id === id);
  if (!cur) return undefined;
  const a = x?.agent !== undefined ? agent(x.agent, cur.agent) : cur.agent, l = x?.lane !== undefined ? lane(x.lane) : cur.lane;
  if (l !== cur.lane) approve(l, fromUi);
  if (x?.repos !== undefined && cur.workdir) throw new Error("this card already has worktrees; its repos can no longer change");
  const next: Task = { ...cur, agent: a, lane: l, ...(l !== cur.lane && l !== "done" && l !== "concluded" && { told: undefined }), ...(l !== cur.lane && cur.error?.startsWith(FAILED) && { error: undefined }), ...(x?.title !== undefined && { title: title(x.title) }), ...(x?.description !== undefined && { description: desc(x.description) }), ...(x?.repos !== undefined && { repos: repos(x.repos, a) }) };
  write(next.lane === cur.lane ? list.map((t) => (t.id === id ? next : t)) : [...list.filter((t) => t.id !== id), next]);
  if (next.lane !== cur.lane) {
    if (next.lane === "concluded") conclude(id);
    else if (read().lanes[next.lane]) {
      if (!fromUi && next.chats.length >= MAX_AGENT_RUNS) update(id, { error: `stopped after ${MAX_AGENT_RUNS} agent runs; use Run to continue` });
      else runTask(id, true);
    }
  }
  return loadTasks().find((t) => t.id === id)!;
};

/** Deleting a card also removes its worktrees where that is safe; its chats are left alone. */
export const deleteTask = (id: string) => {
  const t = loadTasks().find((x) => x.id === id);
  if (!t) return false;
  if (t.workdir && t.chats.some((c) => getChat(c)?.running)) throw new Error("stop the card's agent before deleting it");
  if (t.workdir && t.root) cleanup(t.id, t.root, t.repos, t.branch ?? branchOf(t.id, t.title));
  write(loadTasks().filter((x) => x.id !== id));
  return true;
};
