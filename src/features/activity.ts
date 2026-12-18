import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getChat } from "../core/chats.js";
import { DATA, dataDir } from "../core/paths.js";

// Runs and tool calls per agent per day ("YYYY-MM-DD" on the server's clock), so you can see who uses an account.
type Days = Record<string, Record<string, { runs: number; tools: number }>>;
const KEEP = 30;
const file = () => (dataDir("."), join(DATA, "activity.json"));
const read = (): Days => { try { return JSON.parse(readFileSync(file(), "utf8")); } catch { return {}; } };
const day = (t = new Date()) => `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;

/** Called after each run: counts it, and its tool calls since the last user message, for the chat's agent. */
export const noteActivity = (chatId: string) => {
  const c = getChat(chatId);
  if (!c) return;
  const tools = c.events.slice(c.events.findLastIndex((e) => e.type === "user") + 1).filter((e) => e.type === "tool").length;
  const d = read(), k = day(), row = (d[k] ??= {})[c.agent.id] ??= { runs: 0, tools: 0 };
  row.runs++; row.tools += tools;
  const keep = Object.keys(d).sort().slice(-KEEP);
  writeFileSync(file(), JSON.stringify(Object.fromEntries(keep.map((x) => [x, d[x]]))));
};

/** Totals per agent over the last `n` days, today included. */
export const activity = (n = 7) => {
  const d = read(), since = day(new Date(Date.now() - (n - 1) * 86_400_000)), out: Record<string, { runs: number; tools: number }> = {};
  for (const [k, rows] of Object.entries(d)) if (k >= since) for (const [a, r] of Object.entries(rows)) { const o = (out[a] ??= { runs: 0, tools: 0 }); o.runs += r.runs; o.tools += r.tools; }
  return out;
};
