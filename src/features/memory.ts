import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA, dataDir } from "../core/paths.js";

// ~/.daedalus/data/memory.md: long-term notes shared by every agent. The user edits it in the Memory screen; agents read and append to it with their shell.
export const memoryFile = () => (dataDir("."), join(DATA, "memory.md"));
const STARTER = "# Memory\n\nThings every agent should remember across chats.\n";
const MAX_INLINE = 6000; // longer memory is not pasted into the prompt; the agent is told to read the file

export const loadMemory = () => { const f = memoryFile(); if (!existsSync(f)) writeFileSync(f, STARTER); return readFileSync(f, "utf8"); };
export const saveMemory = (text: unknown) => {
  if (typeof text !== "string") throw new Error("text must be a string");
  if (text.length > 200_000) throw new Error("memory is too long (max 200,000 characters)");
  writeFileSync(memoryFile(), text);
  return text;
};

// The agent's prompt plus a pointer to the memory file (and its contents while short).
export const withMemory = (prompt?: string) => {
  const text = loadMemory().trim(), f = memoryFile();
  const body = text.length <= MAX_INLINE ? `Current contents:\n---\n${text}\n---` : `It is long, so read it with your shell when it could matter.`;
  const block = `You have a long-term memory shared by all agents: the file ${f}. ${body}\nWhen you learn something durable (the user's preferences, facts about their setup, decisions made), append one short line to that file with your shell. Keep it concise and never store secrets.`;
  return [prompt ?? "", block].filter(Boolean).join("\n\n");
};

// A conversation keeps the system prompt it started with, so a later change to memory travels with the next message.
export const memoryUpdate = (seen: string | undefined, resumed: boolean) => {
  const text = loadMemory().trim(), tag = createHash("sha1").update(text).digest("hex");
  if (!resumed || seen === tag) return { tag, note: "" };
  const now = text.length <= MAX_INLINE ? `It now reads:\n---\n${text}\n---` : `Read ${memoryFile()} again when it could matter.`;
  return { tag, note: `\n\n(Note from the app, not from the user: your long-term memory changed since you last saw it. ${now})` };
};
