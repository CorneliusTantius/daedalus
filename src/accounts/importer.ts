import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { accountDir } from "../core/paths.js";
import type { Account } from "./types.js";

// Copies (or links) login files from the user's normal install into the account's home (paths are declared by each account).
const abs = (p: Account, s: { from: string; to: string }) => ({ from: join(homedir(), s.from), to: join(accountDir(p.id), s.to) });

export const detectImport = (p: Account) => {
  const found = (p.importSources ?? []).map((s) => ({ label: s.label, shown: `~/${s.from}`, ...abs(p, s) }))
    .filter((s) => existsSync(s.from));
  return {
    found: found.map(({ label, shown }) => ({ label, from: shown })),
    imported: found.length > 0 && found.every((s) => existsSync(s.to)),
  };
};

export const runImport = (p: Account) => {
  const copied: string[] = [];
  for (const s of p.importSources ?? []) {
    const { from, to } = abs(p, s);
    if (!existsSync(from)) continue;
    mkdirSync(dirname(to), { recursive: true });
    rmSync(to, { force: true }); // may be a link to `from`, or an older copy
    if (s.link) symlinkSync(from, to);
    else {
      copyFileSync(from, to); // source stays untouched
      chmodSync(to, 0o600); // credentials: owner-only
    }
    copied.push(s.label);
  }
  return copied;
};
