import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// All app state (config, SDK homes, sessions) lives under ~/.daedalus — nothing in ~/.pi or ~/.claude.
export const DAEDALUS_HOME = join(homedir(), ".daedalus");

export const dataDir = (name: string) => {
  const d = join(DAEDALUS_HOME, name);
  mkdirSync(d, { recursive: true });
  return d;
};
