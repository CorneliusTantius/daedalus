import { existsSync, mkdirSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

// All app state lives under ~/.daedalus — nothing in ~/.pi or ~/.claude (an imported Claude login is shared, see claude-login.ts).
//   config.json, daedalus.log/pid   the app itself
//   engines/<id>/                   each engine's own home (logins, sessions, settings)
//   data/                           your content: chats, tasks, routines, memory, skills, oauth tokens, task worktrees
export const DAEDALUS_HOME = join(homedir(), ".daedalus");
export const DATA = join(DAEDALUS_HOME, "data");
export const ENGINES = join(DAEDALUS_HOME, "engines");

// One-time move from the old flat layout. Renames only, so it is instant and keeps logins intact.
// Worktrees are not moved: git records their absolute paths (none existed in the flat layout's lifetime worth keeping).
const move = (from: string, to: string) => {
  if (!existsSync(from) || existsSync(to)) return;
  mkdirSync(dirname(to), { recursive: true });
  renameSync(from, to);
};
for (const e of ["claude", "codex", "copilot", "opencode", "pi"]) move(join(DAEDALUS_HOME, e), join(ENGINES, e));
for (const d of ["chats", "skills", "tasks.json", "routines.json", "memory.md", "oauth.json"]) move(join(DAEDALUS_HOME, d), join(DATA, d));

const ensure = (root: string, name: string) => {
  const d = join(root, name);
  mkdirSync(d, { recursive: true });
  return d;
};
export const dataDir = (name: string) => ensure(DATA, name);
export const engineDir = (name: string) => ensure(ENGINES, name);
