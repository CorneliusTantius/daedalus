import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { getAccountEnv } from "../core/config.js";
import { accountDir } from "../core/paths.js";
import type { LoginHandler } from "./types.js";

// Drives the Claude Code binary bundled with the Agent SDK: `claude auth login` prints an authorize URL, then reads the
// code from stdin ("Paste code here"). If the browser runs on this machine its localhost callback finishes the login itself.
const scope = fileURLToPath(new URL("../../node_modules/@anthropic-ai/", import.meta.url));
const bin = () => {
  const d = existsSync(scope) && readdirSync(scope).find((n) => n.startsWith("claude-agent-sdk-") && existsSync(join(scope, n, "claude")));
  if (!d) throw new Error("claude binary not found in node_modules (reinstall @anthropic-ai/claude-agent-sdk)");
  return join(scope, d, "claude");
};
const credsFile = () => join(accountDir("claude"), ".credentials.json");
const linked = () => !!lstatSync(credsFile(), { throwIfNoEntry: false })?.isSymbolicLink();
// An imported login is a link to the user's own file. A copy can't work: renewing replaces the refresh token, which signs the
// other one out. This makes Claude Code read, renew and lock the login in the user's folder; settings and sessions stay in ours.
export const sharedLoginEnv = (): Record<string, string> => (linked() ? { CLAUDE_SECURESTORAGE_CONFIG_DIR: dirname(readlinkSync(credsFile())) } : {});

// The file alone proves nothing: when a refresh is refused the CLI keeps it and blanks the tokens.
const usable = () => {
  try {
    const o = JSON.parse(readFileSync(credsFile(), "utf8")).claudeAiOauth;
    const live = (token?: string, expiresAt?: number) => !!token && (!expiresAt || expiresAt > Date.now());
    return live(o.accessToken, o.expiresAt) || live(o.refreshToken, o.refreshTokenExpiresAt); // an expired access token is normal: it gets refreshed
  } catch { return false; } // no file, unreadable, or no account login in it
};

let pending: { child: ChildProcess; exited: Promise<number | null>; out: string } | undefined;
const cancel = () => { pending?.child.kill(); pending = undefined; };

export const claudeLogin: LoginHandler = {
  loggedIn: usable,

  async start() {
    cancel();
    if (linked()) rmSync(credsFile()); // a new sign-in is Daedalus's own, never written into the user's file
    const child = spawn(bin(), ["auth", "login", "--claudeai"], {
      // BROWSER=true: don't pop a browser on the server; the UI shows the link instead.
      env: { ...process.env, ...getAccountEnv("claude"), CLAUDE_CONFIG_DIR: accountDir("claude"), BROWSER: "true" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const p = (pending = { child, out: "", exited: new Promise<number | null>((r) => child.once("exit", r)) });
    const grow = (b: Buffer) => { p.out += b.toString(); };
    child.stdout!.on("data", grow); child.stderr!.on("data", grow);
    child.once("error", (e) => { p.out += String(e); });
    for (let i = 0; i < 150; i++) { // up to ~15s for the URL to appear
      const url = /https:\/\/\S+/.exec(p.out)?.[0];
      if (url) return { url };
      if (child.exitCode !== null) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const msg = p.out.trim().split("\n").at(-1) || "no sign-in link produced";
    cancel();
    throw new Error(`could not start login: ${msg}`);
  },

  async submit(code) {
    const p = pending;
    if (!p) throw new Error("no login in progress; start again");
    if (p.child.exitCode === null) p.child.stdin!.write(code.trim() + "\n");
    const timeout = new Promise<"timeout">((r) => setTimeout(() => r("timeout"), 30_000));
    const res = await Promise.race([p.exited, timeout]);
    if (pending === p) pending = undefined;
    if (res === "timeout") { p.child.kill(); throw new Error("login timed out; start again"); }
    if (res !== 0 || !existsSync(credsFile())) throw new Error(p.out.trim().split("\n").at(-1) || "login failed; check the code and try again");
  },

  cancel,
  logout: () => { cancel(); rmSync(credsFile(), { force: true }); },
};
