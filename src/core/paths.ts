import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// All app state lives under ~/.daedalus — nothing in ~/.pi or ~/.claude (an imported Claude login is shared, see claude-login.ts).
//   config.json, daedalus.log/pid   the app itself
//   engines/<id>/                   each engine's own home (logins, sessions, settings)
//   data/                           your content: chats, tasks, routines, memory, skills, oauth tokens, task worktrees
export const DAEDALUS_HOME = join(homedir(), ".daedalus");
export const DATA = join(DAEDALUS_HOME, "data");
export const ENGINES = join(DAEDALUS_HOME, "engines");

const ensure = (root: string, name: string) => {
  const d = join(root, name);
  mkdirSync(d, { recursive: true });
  return d;
};
export const dataDir = (name: string) => ensure(DATA, name);
export const engineDir = (name: string) => ensure(ENGINES, name);
