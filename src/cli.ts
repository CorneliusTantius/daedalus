// `npm start`: runs the server as a detached background process and shows a tiny menu.
// H (or Ctrl+C) leaves the server running; Q stops it; T toggles `tailscale serve` on the app port.
import { spawn, spawnSync } from "node:child_process";
import { closeSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { emitKeypressEvents } from "node:readline";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./core/config.js";
import { DAEDALUS_HOME } from "./core/paths.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const pidFile = join(DAEDALUS_HOME, "daedalus.pid");
const logFile = join(DAEDALUS_HOME, "daedalus.log");
const { port } = loadConfig();
const local = `http://127.0.0.1:${port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// shortcut: a recycled pid after a reboot would look alive; delete daedalus.pid by hand if the menu shows a wrong "running".
const serverPid = () => { try { const p = Number(readFileSync(pidFile, "utf8")); return alive(p) ? p : undefined; } catch { return undefined; } };
const ready = () => fetch(`${local}/api/settings`).then((r) => r.ok, () => false);
const tail = () => { try { return readFileSync(logFile, "utf8").trim().split("\n").slice(-8).join("\n"); } catch { return ""; } };

async function start() {
  const log = openSync(logFile, "a");
  const child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], { cwd: root, detached: true, stdio: ["ignore", log, log] });
  closeSync(log);
  let died = false;
  child.on("exit", () => (died = true));
  for (let i = 0; i < 100 && !died; i++) {
    if (await ready()) { child.unref(); writeFileSync(pidFile, String(child.pid)); return; }
    await sleep(100);
  }
  if (!died) child.kill();
  throw new Error(`server did not start. Last log lines:\n${tail()}`);
}

async function stop() {
  const pid = serverPid();
  if (!pid) return;
  process.kill(-pid, "SIGTERM"); // the whole group, so provider child processes go too
  for (let i = 0; i < 50 && alive(pid); i++) await sleep(100);
  if (alive(pid)) process.kill(-pid, "SIGKILL");
  rmSync(pidFile, { force: true });
}

// --- tailscale serve (tailnet-only, never Funnel) ---
const ts = (...a: string[]) => spawnSync("tailscale", a, { encoding: "utf8" });
const note = (r: ReturnType<typeof ts>) => (r.error ? String(r.error.message) : (r.stderr + r.stdout).split("\n").filter((l) => l.trim() && !l.startsWith("Warning:")).join("\n"));
const tsServe = () => { try { return JSON.parse(ts("serve", "status", "--json").stdout)?.TCP?.[port] as { HTTPS?: boolean } | undefined; } catch { return undefined; } };
const tsHost = () => { try { return String(JSON.parse(ts("status", "--json").stdout).Self.DNSName).replace(/\.$/, ""); } catch { return ""; } };

// Returns a message for the menu to show under the status (empty on success).
function tsToggle(): string {
  const on = tsServe();
  if (on) return note(ts("serve", `--${on.HTTPS ? "https" : "http"}=${port}`, "off"));
  // https needs HTTPS certs enabled on the tailnet; plain http is still WireGuard-encrypted, so fall back to it.
  let last = "";
  for (const scheme of ["https", "http"]) {
    const r = ts("serve", "--bg", `--${scheme}=${port}`, local);
    if (r.status === 0) return "";
    const msg = note(r);
    if (/denied|operator/i.test(msg)) return `${msg}\nOne-time fix (lets your user manage serve): sudo tailscale set --operator=$USER`;
    last = msg;
  }
  return last;
}

function show(msg = "") {
  if (process.stdout.isTTY) process.stdout.write("\x1b[2J\x1b[H"); // clear screen and move to top
  const pid = serverPid();
  const t = tsServe();
  console.log(`\nDaedalus  ${pid ? `running (pid ${pid})` : "stopped"}  ${local}`);
  console.log(`Tailscale ${t ? `serving ${t.HTTPS ? "https" : "http"}://${tsHost()}:${port}` : "not served"}`);
  console.log(`Log       ${logFile}`);
  console.log("\n[T] Tailscale on/off\n[H] Hide (keep server running)\n[Q] Quit (stop server)");
  if (msg) console.log(`\n${msg}`);
}

if (!serverPid()) await start().catch((e) => { console.error(String(e.message ?? e)); process.exit(1); });
show();
if (!process.stdin.isTTY) process.exit(0); // e.g. run from a service: server is up, nothing to show

emitKeypressEvents(process.stdin);
process.stdin.setRawMode(true);
process.stdin.resume();
process.stdin.on("keypress", async (_s, k) => {
  if (k.ctrl && k.name === "c" || k.name === "h") { console.log("\nHidden: the server keeps running. Run `npm start` to reopen this menu."); process.exit(0); }
  if (k.name === "q") { if (tsServe()) tsToggle(); await stop(); console.log("\nStopped."); process.exit(0); }
  if (k.name === "t") show(tsToggle());
});
