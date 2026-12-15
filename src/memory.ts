import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DAEDALUS_HOME, dataDir } from "./paths.js";

// ~/.daedalus/memory.md: long-term notes shared by every agent. The user edits it in the Memory screen; agents read and append to it with their shell.
export const memoryFile = () => (dataDir("."), join(DAEDALUS_HOME, "memory.md"));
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
