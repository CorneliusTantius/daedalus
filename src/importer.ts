import { chmodSync, copyFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { dataDir } from "./paths.js";
import type { AgentProvider } from "./providers/types.js";

// Copies login files from the user's normal install into ~/.daedalus/<id>/ (paths are declared by each provider).
const abs = (p: AgentProvider, s: { from: string; to: string }) => ({ from: join(homedir(), s.from), to: join(dataDir(p.id), s.to) });

export const detectImport = (p: AgentProvider) => {
  const found = (p.importSources ?? []).map((s) => ({ label: s.label, shown: `~/${s.from}`, ...abs(p, s) }))
    .filter((s) => existsSync(s.from));
  return {
    found: found.map(({ label, shown }) => ({ label, from: shown })),
    imported: found.length > 0 && found.every((s) => existsSync(s.to)),
  };
};

export const runImport = (p: AgentProvider) => {
  const copied: string[] = [];
  for (const s of p.importSources ?? []) {
    const { from, to } = abs(p, s);
    if (!existsSync(from)) continue;
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to); // source stays untouched
    chmodSync(to, 0o600); // credentials: owner-only
    copied.push(s.label);
  }
  return copied;
};
