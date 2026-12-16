import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DATA } from "../core/paths.js";

// Each card that names repos works in its own git worktrees under ~/.daedalus/data/worktrees/<card>/, so parallel cards never share files.
// A repo is a folder name inside the workspace; "." means the workspace itself is the repo.
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const msg = (e: unknown) => ((e as { stderr?: string }).stderr || (e as Error).message || String(e)).trim().split("\n")[0];
const isRepo = (d: string) => existsSync(join(d, ".git"));

/** The repos a card can pick: the workspace itself if it is one, else its direct subfolders that are. */
export const listRepos = (root: string): string[] => {
  if (isRepo(root)) return ["."];
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules" && isRepo(join(root, e.name)))
      .map((e) => e.name).sort();
  } catch { return []; }
};

const folder = (id: string) => join(DATA, "worktrees", id);
const dest = (id: string, root: string, repo: string) => (repo === "." ? join(folder(id), basename(root)) : join(folder(id), repo));
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "task";
export const branchOf = (id: string, title: string) => `task/${slug(title)}-${id.slice(0, 4)}`;

/** Creates the card's worktrees (re-runs reuse them) and returns the folder the agent should work in. Throws on a bad repo or a git failure. */
export function prepare(id: string, title: string, root: string, repos: string[]) {
  const known = listRepos(root), branch = branchOf(id, title);
  for (const r of repos) if (!known.includes(r)) throw new Error(`"${r}" is not a git repo in ${root}`);
  for (const r of repos) {
    const d = dest(id, root, r), src = r === "." ? root : join(root, r);
    if (existsSync(d)) continue;
    mkdirSync(dirname(d), { recursive: true });
    try { git(src, "worktree", "add", "-b", branch, d); }
    catch (e) { if (!/already exists/.test(msg(e))) throw new Error(`${r}: ${msg(e)}`); try { git(src, "worktree", "add", d, branch); } catch (e2) { throw new Error(`${r}: ${msg(e2)}`); } }
  }
  return { cwd: repos.length === 1 ? dest(id, root, repos[0]) : folder(id), branch };
}

/** Merges the card's branch into whatever each repo has checked out; nothing is pushed. Throws, leaving that repo as it was, if it can't. */
export function merge(id: string, root: string, repos: string[], branch: string) {
  for (const r of repos) {
    const d = dest(id, root, r), src = r === "." ? root : join(root, r);
    if (existsSync(d) && git(d, "status", "--porcelain")) throw new Error(`${r}: the card's worktree has uncommitted changes`);
    let ahead = "0";
    try { ahead = git(src, "rev-list", "--count", `HEAD..${branch}`); } catch { /* no such branch: nothing to merge */ }
    if (ahead === "0") continue;
    try { git(src, "merge", "--no-edit", branch); }
    catch { try { git(src, "merge", "--abort"); } catch { /* it never started */ } throw new Error(`${r}: could not merge ${branch} (conflicts or local changes). Move the card to Ready so the agent can update its branch.`); }
  }
}

/** Removes the card's worktrees where that is safe. Returns what was kept and why; an empty list means all gone. */
export function cleanup(id: string, root: string, repos: string[], branch: string): string[] {
  const kept: string[] = [];
  for (const r of repos) {
    const d = dest(id, root, r), src = r === "." ? root : join(root, r);
    if (existsSync(d)) {
      try {
        if (git(d, "status", "--porcelain")) { kept.push(`${r}: uncommitted changes, worktree kept`); continue; }
        git(src, "worktree", "remove", d);
      } catch (e) { kept.push(`${r}: ${msg(e)}`); continue; }
    }
    try { git(src, "branch", "-d", branch); } catch (e) { if (/not fully merged/.test(msg(e))) kept.push(`${r}: branch ${branch} kept (not merged)`); }
  }
  try { if (!readdirSync(folder(id)).length) rmdirSync(folder(id)); } catch { /* still has kept worktrees, or never created */ }
  return kept;
}
