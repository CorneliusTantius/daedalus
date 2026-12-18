import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig, splitRef } from "../core/config.js";
import { DATA, dataDir } from "../core/paths.js";
import { accountFor, getChat, newAgentChat, renameChat, sendMessage } from "../core/chats.js";

// A routine = an agent + an instruction + a schedule. Each run opens a fresh chat with that agent and sends the instruction.
// Stored in ~/.daedalus/data/routines.json. Times are the server's local time.
export type Schedule = { kind: "interval"; minutes: number } | { kind: "daily"; time: string; days: number[] }; // days: 0 = Sunday; [] = every day
export interface Routine {
  id: string; name: string; agent: string; workspace: string; model: string; thinking: string; prompt: string; schedule: Schedule; enabled: boolean;
  createdAt: number; lastRun?: number; lastChat?: string; lastError?: string;
}

const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const file = () => (dataDir("."), join(DATA, "routines.json"));
const MIN_MINUTES = 5; // guards against a runaway loop burning the user's quota

export const loadRoutines = (): Routine[] => {
  try { return existsSync(file()) ? JSON.parse(readFileSync(file(), "utf8")) : []; } catch { return []; }
};
const write = (l: Routine[]) => { writeFileSync(file(), JSON.stringify(l, null, 2)); return l; };

function clean(x: any, prev?: Routine): Routine {
  const id = String(x?.id ?? ""), name = String(x?.name ?? "").trim(), prompt = String(x?.prompt ?? "").trim(), agent = String(x?.agent ?? ""), workspace = String(x?.workspace ?? ""), model = String(x?.model ?? "").trim(), thinking = String(x?.thinking ?? "");
  if (!ID.test(id)) throw new Error(`bad routine id: ${id || "(empty)"} (lowercase letters, digits, dashes)`);
  if (!name || name.length > 100) throw new Error(`${id}: a name (max 100 chars) is required`);
  if (!prompt || prompt.length > 20_000) throw new Error(`${id}: an instruction (max 20,000 chars) is required`);
  if (!loadConfig().agents.some((a) => a.id === agent)) throw new Error(`${id}: unknown agent "${agent}"`);
  if (!loadConfig().workspaces.some((w) => w.id === workspace)) throw new Error(`${id}: unknown workspace "${workspace}"`);
  if (!model || !accountFor(splitRef(model).account)) throw new Error(`${id}: pick a model`);
  const s = x?.schedule;
  let schedule: Schedule;
  if (s?.kind === "interval") {
    const minutes = Math.floor(Number(s.minutes));
    if (!(minutes >= MIN_MINUTES && minutes <= 10_080)) throw new Error(`${id}: interval must be ${MIN_MINUTES} to 10080 minutes`);
    schedule = { kind: "interval", minutes };
  } else if (s?.kind === "daily") {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(s.time))) throw new Error(`${id}: time must be HH:MM (24 hour)`);
    const days = Array.isArray(s.days) ? [...new Set<number>(s.days.map(Number))].filter((d) => d >= 0 && d <= 6).sort() : [];
    schedule = { kind: "daily", time: s.time, days };
  } else throw new Error(`${id}: schedule.kind must be "interval" or "daily"`);
  return { id, name, agent, workspace, model, thinking, prompt, schedule, enabled: x?.enabled !== false, createdAt: prev?.createdAt ?? Date.now(), lastRun: prev?.lastRun, lastChat: prev?.lastChat, lastError: prev?.lastError };
}

// Replaces the whole list; run history is kept for ids that stay.
export const saveRoutines = (list: unknown) => {
  if (!Array.isArray(list)) throw new Error("routines must be a list");
  const old = new Map(loadRoutines().map((r) => [r.id, r]));
  const seen = new Set<string>();
  return write(list.map((x) => { const r = clean(x, old.get(String(x?.id))); if (seen.has(r.id)) throw new Error(`duplicate routine id: ${r.id}`); seen.add(r.id); return r; }));
};

export const addRoutine = (x: unknown) => {
  const cur = loadRoutines(), r = clean(x);
  if (cur.some((c) => c.id === r.id)) throw new Error(`routine "${r.id}" already exists`);
  write([...cur, r]);
  return r;
};

const patch = (id: string, p: Partial<Routine>) => write(loadRoutines().map((r) => (r.id === id ? { ...r, ...p } : r)));

/** Starts a run now (new chat, instruction sent). Returns the chat id. */
export const runRoutine = (id: string) => {
  const r = loadRoutines().find((x) => x.id === id);
  if (!r) throw new Error("unknown routine");
  try {
    const chat = newAgentChat(r.agent, r.workspace, undefined, { model: r.model, thinking: r.thinking });
    renameChat(chat, `${r.name} · ${new Date().toLocaleString()}`.slice(0, 200));
    const err = sendMessage(chat, r.prompt);
    if (err) throw new Error(err);
    patch(id, { lastRun: Date.now(), lastChat: chat, lastError: undefined });
    return chat;
  } catch (e) {
    patch(id, { lastRun: Date.now(), lastError: (e as Error).message });
    throw e;
  }
};

/** Whether the routine should start now: the latest slot at or before `now` has not been run yet. */
export const isDue = (r: Routine, now: Date) => {
  if (!r.enabled) return false;
  const last = r.lastRun ?? r.createdAt;
  if (r.schedule.kind === "interval") return now.getTime() - last >= r.schedule.minutes * 60_000;
  const [h, m] = r.schedule.time.split(":").map(Number);
  const slot = new Date(now); slot.setHours(h, m, 0, 0);
  if (r.schedule.days.length && !r.schedule.days.includes(now.getDay())) return false;
  return now >= slot && last < slot.getTime();
};

const tick = () => {
  const now = new Date();
  for (const r of loadRoutines()) {
    if (!isDue(r, now)) continue;
    if (r.lastChat && getChat(r.lastChat)?.running) continue; // never overlap with its own previous run
    try { runRoutine(r.id); } catch (e) { console.error(`routine ${r.id}: ${(e as Error).message}`); }
  }
};

export const startScheduler = () => { setInterval(tick, 30_000).unref(); };
