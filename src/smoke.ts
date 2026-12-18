import "./smoke-home.js"; // keep first: the test must never touch the real ~/.daedalus
import assert from "node:assert/strict";
import { mock } from "node:test";
import { createServer, request } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { DATA, ACCOUNTS, accountDir } from "./core/paths.js";

import { setAccountResolver } from "./core/chats.js";
import { cleanTitle } from "./features/title.js";
import { handler } from "./server.js";
import { isDue, type Routine } from "./features/routines.js";
import { signOut, withOAuth } from "./features/oauth.js";
import { sharedLoginEnv } from "./accounts/claude-login.js";
import { applySuggestions, parseSuggestions, reviewPrompt } from "./features/improve.js";
import { curateSkills, markMade, noteSkillUse } from "./features/skills.js";
import { cleanup, listRepos, prepare } from "./features/worktrees.js";
import { askConfirm, pendingAsk } from "../web/src/confirm.js";
import { splitChoices } from "../web/src/choices.js";
import { splitBlocks } from "../web/src/blocks.js";
import { groupOpen } from "../web/src/groups.js";
import { sortAgents } from "../web/src/order.js";
import type { Account } from "./accounts/types.js";
import { pi } from "./accounts/pi.js";
import { fileURLToPath } from "node:url";
import { setAccountConfig } from "./core/config.js";
import { selectKey } from "../web/src/select.js";
import { match } from "../web/src/palette.js";
import { toast, toasts, dismiss } from "../web/src/toast.js";

const fake: Account = {
  id: "fake", label: "Fake", auth: {}, systemPrompt: "replace", connectors: false,
  async *run({ prompt, signal, systemPrompt }) {
    if (prompt === "id?") { yield { type: "text", text: systemPrompt ?? "" }; return; }
    if (prompt.startsWith("remember?")) { yield { type: "session", id: "s1" }; yield { type: "text", text: prompt }; return; }
    if (prompt.startsWith("flaky") && !flaked++) { yield { type: "error", message: "529 overloaded" }; return; }
    if (prompt.startsWith("busy")) { for (let i = 0; i < 100; i++) yield { type: "tool", name: "bash", detail: "x" }; return; }
    if (prompt.startsWith("boom")) { yield { type: "error", message: "sign-in expired" }; return; }
    yield { type: "text", text: "hi " + prompt };
    if (prompt.startsWith("slow")) await new Promise<void>((r) => signal.addEventListener("abort", () => r()));
    yield { type: "text", text: "end" };
  },
};
let flaked = 0;
setAccountResolver(() => fake); // chats now come from the default agent, so the stub answers for any account id

const srv = createServer(handler).listen(0, "127.0.0.1");
await new Promise((r) => srv.once("listening", r));
const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
const H = { "content-type": "application/json" };
const call = (path: string, method = "GET", body?: unknown, h = H) =>
  fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
const waitIdle = async (id: string) => { for (let i = 0; i < 100; i++) { const c = await (await call(`/api/chats/${id}`)).json(); if (!c.running) return c; await new Promise((r) => setTimeout(r, 20)); } throw new Error("still running"); };


// a transient error before anything happened is retried; a run of 100 tool calls is paused with a way to go on
{
  const { id: f } = await (await call("/api/chats", "POST", {})).json();
  await call(`/api/chats/${f}/messages`, "POST", { prompt: "flaky" });
  const r = await waitIdle(f);
  assert.ok(r.events.some((e: { text?: string }) => e.text === "hi flaky") && !r.events.some((e: { type: string }) => e.type === "error"));
  await call(`/api/chats/${f}/messages`, "POST", { prompt: "busy" });
  const b = await waitIdle(f);
  assert.ok(b.events.some((e: { text?: string }) => e.text?.includes("Paused after 100")));
}

// a fresh install has no data folder yet: adding a card must create it
rmSync(DATA, { recursive: true, force: true });
const first = await call("/api/tasks", "POST", { title: "First card" });
assert.equal(first.status, 201);
assert.equal((await call(`/api/tasks/${(await first.json()).id}`, "DELETE")).status, 204);

// same for saving a routine
rmSync(DATA, { recursive: true, force: true });
const firstAgent = (await (await call("/api/settings")).json()).defaultAgent;
assert.equal((await call("/api/routines", "PUT", { routines: [{ id: "first", name: "First", agent: firstAgent, prompt: "ping", schedule: { kind: "interval", minutes: 60 } }] })).status, 200);
assert.equal((await call("/api/routines", "PUT", { routines: [] })).status, 200);

// same for saving a sign-in (signOut writes oauth.json the same way sign-in does)
rmSync(DATA, { recursive: true, force: true });
signOut("none");
assert.ok(existsSync(join(DATA, "oauth.json")));

// run persists to jsonl
const { id } = await (await call("/api/chats", "POST", {})).json();
assert.equal((await call(`/api/chats/${id}/messages`, "POST", { prompt: "" })).status, 400);
assert.equal((await call(`/api/chats/${id}/messages`, "POST", { prompt: "yo" })).status, 202);
const c = await waitIdle(id);
assert.deepEqual(c.events.map((e: { type: string }) => e.type), ["user", "text", "text", "done"]);
const lines = readFileSync(join(DATA, "chats", `${id}.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l));
assert.equal(lines[0].type, "meta");
assert.equal(lines.length, 6); // meta, user, two texts, done, and which memory the chat saw

// stream replay with ?after
const sse = await fetch(`${base}/api/chats/${id}/stream?after=2`, { headers: H });
const reader = sse.body!.getReader();
let buf = "";
while (!buf.includes("id: 3")) buf += new TextDecoder().decode((await reader.read()).value);
assert.ok(buf.replace(": open\n\n", "").startsWith("id: 2\n") && !buf.includes("id: 1\n"));
await reader.cancel();

// stop aborts, 409 while running
const { id: id2 } = await (await call("/api/chats", "POST", {})).json();
await call(`/api/chats/${id2}/messages`, "POST", { prompt: "slow" });
assert.equal((await call(`/api/chats/${id2}/messages`, "POST", { prompt: "x" })).status, 409);
await call(`/api/chats/${id2}/stop`, "POST");
const c2 = await waitIdle(id2);
assert.equal(c2.events.at(-1).type, "done");
// a new chat gets a few-word name from its first message, with tools off; later messages and the user's own name leave it alone
assert.equal(cleanTitle('Title: "Fix login bug."\nSure!'), "Fix login bug");
assert.equal(cleanTitle("Sure, I can help you with fixing that login bug today"), "");
let named = 0;
setAccountResolver(() => ({ ...fake, noTools: true, run: (o) => (o.chatId.startsWith("name-") && o.noTools ? (async function* () { named++; yield { type: "text" as const, text: "Fix Login Bug." }; })() : fake.run(o)) }));
const { id: id3 } = await (await call("/api/chats", "POST", {})).json();
for (const prompt of ["please fix the login bug", "thanks"]) { await call(`/api/chats/${id3}/messages`, "POST", { prompt }); await waitIdle(id3); }
assert.equal((await (await call(`/api/chats/${id3}`)).json()).title, "Fix Login Bug");
assert.equal(named, 1);
setAccountResolver(() => fake);
// rename + delete
assert.equal((await call(`/api/chats/${id}`, "PATCH", { title: "Custom" })).status, 200);
assert.equal((await (await call(`/api/chats/${id}`)).json()).title, "Custom");
assert.equal((await (await call("/api/chats")).json()).find((x: { id: string }) => x.id === id).title, "Custom");
assert.equal((await call(`/api/chats/${id}`)).status, 200);
assert.equal((await call(`/api/chats/${id}`, "DELETE")).status, 204);
assert.equal((await call(`/api/chats/${id}`)).status, 404);
assert.equal((await call(`/api/chats/${id2}`, "DELETE")).status, 204);
const provs = await (await call("/api/accounts")).json();
assert.deepEqual(provs.map((x: { id: string }) => x.id), ["claude", "chatgpt", "copilot", "api"]);
assert.ok(Array.isArray(await (await call("/api/models")).json()));
assert.equal(await (await call("/api/accounts/api/usage")).json(), null); // API keys have no plan limits
assert.ok(provs.every((x: { hasKey: boolean }) => typeof x.hasKey === "boolean"));
assert.deepEqual((await (await call(`/api/accounts/${provs[0].id}/models`)).json()).models.constructor, Array);
// Claude shows signed in only while its credentials can still work, not just because the file exists
const creds = join(accountDir("claude"), ".credentials.json");
const claudeSignedIn = async (o?: object) => {
  writeFileSync(creds, o ? JSON.stringify({ claudeAiOauth: o }) : "{}");
  return (await (await call("/api/accounts")).json()).find((x: { id: string }) => x.id === "claude").login.loggedIn;
};
const past = 1000, future = Date.now() + 3_600_000;
assert.equal(await claudeSignedIn({ accessToken: "a", expiresAt: past, refreshToken: "r", refreshTokenExpiresAt: future }), true);
assert.equal(await claudeSignedIn({ accessToken: "a", expiresAt: future }), true);
assert.equal(await claudeSignedIn({ accessToken: "", expiresAt: 0, refreshToken: "", refreshTokenExpiresAt: future }), false); // what the CLI leaves after a refused refresh
assert.equal(await claudeSignedIn({ accessToken: "a", expiresAt: past, refreshToken: "r", refreshTokenExpiresAt: past }), false);
assert.equal(await claudeSignedIn(), false);
rmSync(creds);
// routines: validation, create-only, run opens a chat with the instruction, schedule math
const agentId = (await (await call("/api/settings")).json()).defaultAgent;
const rt = { id: "t1", name: "T", agent: agentId, prompt: "ping", schedule: { kind: "interval", minutes: 60 } };
assert.equal((await call("/api/routines", "POST", { ...rt, schedule: { kind: "interval", minutes: 1 } })).status, 400);
assert.equal((await call("/api/routines", "POST", { ...rt, agent: "nope" })).status, 400);
assert.equal((await call("/api/routines", "POST", rt)).status, 201);
assert.equal((await call("/api/routines", "POST", rt)).status, 409);
const { chat } = await (await call("/api/routines/t1/run", "POST")).json();
assert.equal((await waitIdle(chat)).events[0].text, "ping");
assert.ok((await (await call("/api/routines")).json())[0].lastChat === chat);
assert.equal((await call("/api/routines", "PUT", { routines: [] })).status, 200);
const at = (h: number, m: number) => new Date(2026, 0, 5, h, m); // a Monday
const base2: Routine = { ...rt, schedule: { kind: "daily", time: "08:30", days: [1] }, enabled: true, createdAt: at(0, 0).getTime() } as Routine;
assert.ok(!isDue(base2, at(8, 29)) && isDue(base2, at(8, 30)));
assert.ok(!isDue({ ...base2, lastRun: at(8, 30).getTime() }, at(9, 0))); // already ran this slot
assert.ok(!isDue({ ...base2, schedule: { kind: "daily", time: "08:30", days: [2] } }, at(9, 0))); // wrong weekday
assert.ok(isDue({ ...base2, schedule: { kind: "interval", minutes: 60 } }, at(1, 0)) && !isDue({ ...base2, schedule: { kind: "interval", minutes: 60 } }, at(0, 59)));
// task board: create (a new card starts working), validation, move lane (goes last), delete
const t1 = await (await call("/api/tasks", "POST", { title: "A", lane: "review" })).json();
const t2 = await (await call("/api/tasks", "POST", { title: "B" })).json();
assert.equal(t1.lane, "review");
assert.equal(t2.lane, "working");
assert.equal((await call("/api/tasks", "POST", { title: "" })).status, 400);
assert.equal((await call("/api/tasks", "POST", { title: "x", lane: "nope" })).status, 400);
assert.equal((await call(`/api/tasks/${t1.id}`, "PATCH", { lane: "working" })).status, 200);
assert.deepEqual((await (await call("/api/tasks")).json()).map((t: { id: string; lane: string }) => [t.id, t.lane]), [[t2.id, "working"], [t1.id, "working"]]);
assert.equal((await call("/api/tasks/nope", "PATCH", { title: "z" })).status, 404);
assert.equal((await call(`/api/tasks/${t1.id}`, "DELETE")).status, 204);
assert.equal((await call(`/api/tasks/${t2.id}`, "DELETE")).status, 204);
// entering Working starts a chat with the card's agent
assert.equal((await call("/api/tasks", "POST", { title: "x", agent: "ghost" })).status, 400);
const t3 = await (await call("/api/tasks", "POST", { title: "Ship it", description: "details", agent: agentId, lane: "review" })).json();
assert.ok(!t3.chat); // review does not run an agent
const moved = await (await call(`/api/tasks/${t3.id}`, "PATCH", { lane: "working" })).json();
assert.ok(moved.chat);
const rc = await waitIdle(moved.chat);
assert.ok(rc.events[0].text.includes("Ship it") && rc.events[0].text.includes("Working"));
assert.equal((await call(`/api/tasks/${t3.id}`, "DELETE")).status, 204);
// old chats follow a role rename
const cfg0 = await (await call("/api/settings")).json();
const renamed = { ...cfg0, roles: cfg0.roles.map((r: { id: string }) => (r.id === "lead" ? { ...r, name: "Renamed" } : r)) };
assert.equal((await call("/api/settings", "PUT", renamed)).status, 200);
assert.equal((await (await call("/api/chats")).json()).find((c: { id: string }) => c.id === moved.chat).agent.name, "Renamed");
assert.equal((await (await call(`/api/chats/${moved.chat}`)).json()).agent.name, "Renamed");
assert.equal((await call("/api/settings", "PUT", cfg0)).status, 200);
// agents cannot bounce a card forever
let hop = await (await call("/api/tasks", "POST", { title: "slow" })).json();
await call(`/api/chats/${hop.chat}/stop`, "POST"); await waitIdle(hop.chat);
for (let i = 0; i < 40 && !hop.error; i++) {
  hop = await (await call(`/api/tasks/${hop.id}`, "PATCH", { lane: i % 2 ? "working" : "review" })).json();
  if (hop.chat) { await call(`/api/chats/${hop.chat}/stop`, "POST"); await waitIdle(hop.chat); }
}
assert.equal(hop.chats.length, 8);
assert.ok(hop.error.includes("stopped after 8"));
await call(`/api/tasks/${hop.id}`, "DELETE");

// a failed run shows on its card; a later good run in the same chat clears it
let bad = await (await call("/api/tasks", "POST", { title: "boom" })).json();
await call(`/api/tasks/${bad.id}/run`, "POST");
const cardOf = async () => (await (await call("/api/tasks")).json()).find((x: { id: string }) => x.id === bad.id);
bad = await cardOf();
await waitIdle(bad.chat);
assert.equal((await cardOf()).error, "run failed: sign-in expired");
await call(`/api/chats/${bad.chat}/messages`, "POST", { prompt: "again" });
await waitIdle(bad.chat);
assert.equal((await cardOf()).error, undefined);
// so does moving the card on by hand
bad = await (await call(`/api/tasks/${bad.id}`, "DELETE"), await call("/api/tasks", "POST", { title: "boom" })).json();
await call(`/api/tasks/${bad.id}/run`, "POST");
await waitIdle((await cardOf()).chat);
assert.equal((await cardOf()).error, "run failed: sign-in expired");
await call(`/api/tasks/${bad.id}`, "PATCH", { lane: "review" });
assert.equal((await cardOf()).error, undefined);
await call(`/api/tasks/${bad.id}`, "DELETE");

// comments: agents sign their own, only the web page speaks as "you", and the next agent is handed them
let talk = await (await call("/api/tasks", "POST", { title: "talk", lane: "review" })).json();
assert.equal((await call(`/api/tasks/${talk.id}/comments`, "POST", { text: " " })).status, 400);
assert.equal((await call(`/api/tasks/${talk.id}/comments`, "POST", { by: "you", text: "x" })).status, 400);
talk = await (await call(`/api/tasks/${talk.id}/comments`, "POST", { text: "mine" }, { ...H, "x-daedalus-ui": "1" } as typeof H)).json();
assert.deepEqual(talk.comments.map((c: { by: string }) => c.by), ["you"]);
talk = await (await call(`/api/tasks/${talk.id}`, "PATCH", { lane: "working" })).json();
const said = await waitIdle(talk.chat);
assert.ok(said.events[0].text.includes("you: mine"));
assert.equal((await (await call("/api/chats")).json()).find((c: { id: string }) => c.id === talk.chat).title, `TASK-${talk.id.slice(0, 4).toUpperCase()}`);
await call(`/api/tasks/${talk.id}`, "DELETE");

// Done: only from the web page
const UI = { ...H, "x-daedalus-ui": "1" };
const t4 = await (await call("/api/tasks", "POST", { title: "Approve me", lane: "review" })).json();
assert.equal((await call(`/api/tasks/${t4.id}`, "PATCH", { lane: "done" })).status, 400);
assert.equal((await call(`/api/tasks/${t4.id}`, "PATCH", { lane: "done" }, UI)).status, 200);
assert.equal((await call(`/api/tasks/${t4.id}`, "DELETE")).status, 204);
assert.equal((await call("/api/tasks", "POST", { title: "x", repos: ["nope"] })).status, 400);

// worktrees: one per repo under a per-card folder; cleanup keeps dirty ones and branches that are nowhere else
const ws = mkdtempSync(join(tmpdir(), "dws-"));
const sh = (cwd: string, c: string) => execSync(c, { cwd, stdio: "pipe" });
for (const r of ["api", "web"]) { mkdirSync(join(ws, r)); sh(join(ws, r), "git init -q -b main && git -c user.email=a@b -c user.name=t commit -q --allow-empty -m init"); }
mkdirSync(join(ws, "notrepo"));
assert.deepEqual(listRepos(ws), ["api", "web"]);
const p1 = prepare("abcd1234", "Fix it", ws, ["api", "web"]);
assert.equal(p1.cwd, join(DATA, "worktrees", "abcd1234"));
assert.ok(existsSync(join(p1.cwd, "api", ".git")) && existsSync(join(p1.cwd, "web", ".git")));
assert.throws(() => prepare("abcd1234", "Fix it", ws, ["notrepo"]));
writeFileSync(join(p1.cwd, "web", "wip.txt"), "x");
sh(join(p1.cwd, "api"), "git -c user.email=a@b -c user.name=t commit -q --allow-empty -m work");
const kept = cleanup("abcd1234", ws, ["api", "web"], p1.branch);
assert.equal(kept.length, 2);
assert.ok(kept.some((k) => k.startsWith("web: uncommitted")) && kept.some((k) => k.startsWith("api: branch") && k.includes("not pushed or merged")));
rmSync(join(p1.cwd, "web", "wip.txt"));
assert.deepEqual(cleanup("abcd1234", ws, ["web"], p1.branch), []);
assert.ok(!existsSync(join(p1.cwd, "web")));
const point = async (dir: string) => { const s = await (await call("/api/settings")).json(); await call("/api/settings", "PUT", { workspaces: s.workspaces.map((w: { id: string }) => (w.id === s.defaultWorkspace ? { ...w, path: dir } : w)) }); };
// concluding a card whose agent is still running keeps its worktree and says so; once it stops, concluding again removes it
await point(ws);
const t5 = await (await call("/api/tasks", "POST", { title: "slow", repos: ["web"] })).json();
await call(`/api/tasks/${t5.id}/run`, "POST");
const busy = await (await call(`/api/tasks/${t5.id}`, "PATCH", { lane: "done" }, UI)).json();
assert.ok(busy.warn.includes("still running") && existsSync(join(busy.workdir, ".git")));
assert.equal((await call(`/api/tasks/${t5.id}`, "DELETE")).status, 400);
assert.ok(existsSync(join(busy.workdir, ".git")));
await call(`/api/chats/${busy.chat}/stop`, "POST");
await waitIdle(busy.chat);
await call(`/api/tasks/${t5.id}`, "PATCH", { lane: "review" });
const gone = await (await call(`/api/tasks/${t5.id}`, "PATCH", { lane: "done" }, UI)).json();
assert.ok(!gone.warn && !gone.workdir && !existsSync(busy.workdir));
await call(`/api/tasks/${t5.id}`, "DELETE");
rmSync(ws, { recursive: true, force: true }); rmSync(p1.cwd, { recursive: true, force: true });
// a card starts from the latest remote code; approving merges and pushes nothing, and drops the branch only once it is on a remote
const ws2 = mkdtempSync(join(tmpdir(), "dmg-"));
const web = join(ws2, "web"), other = join(ws2, ".other"), commit = "git add -A && git commit -qm x";
const gitUser = "git config user.email a@b && git config user.name t";
sh(ws2, "git init -q --bare -b main .origin && git clone -q .origin web 2>&1");
sh(web, `${gitUser} && git checkout -qb main && echo base > f && ${commit} && git push -qu origin main`);
sh(ws2, "git clone -q .origin .other");
sh(other, `${gitUser} && echo newer > f && ${commit} && git push -q`);
await point(ws2);
const made = async (title: string) => {
  const t = await (await call("/api/tasks", "POST", { title, repos: ["web"] })).json();
  const r = await (await call(`/api/tasks/${t.id}/run`, "POST")).json();
  await waitIdle(r.chat);
  return r;
};
const one = await made("one"), two = await made("two");
assert.equal(readFileSync(join(one.workdir, "f"), "utf8"), "newer\n");
assert.equal(readFileSync(join(web, "f"), "utf8"), "base\n"); // the checkout itself is left alone
sh(one.workdir, `echo one > f && ${commit} && git push -q origin HEAD`);
sh(two.workdir, `echo two > f && ${commit}`);
const done1 = await (await call(`/api/tasks/${one.id}`, "PATCH", { lane: "done" }, UI)).json();
const done2 = await (await call(`/api/tasks/${two.id}`, "PATCH", { lane: "done" }, UI)).json();
assert.ok(!done1.warn && done2.warn.includes("not pushed or merged"));
assert.equal(execSync("git branch --list 'task/*'", { cwd: web }).toString().trim(), done2.branch);
assert.equal(readFileSync(join(web, "f"), "utf8"), "base\n");
await call(`/api/tasks/${one.id}`, "DELETE");
await call(`/api/tasks/${two.id}`, "DELETE");
rmSync(ws2, { recursive: true, force: true });
// the chat that asked for cards is told once none is still being worked
const { id: boss } = await (await call("/api/chats", "POST", {})).json();
const k1 = await (await call("/api/tasks", "POST", { title: "a", lane: "review", from: boss })).json();
const k2 = await (await call("/api/tasks", "POST", { title: "b", from: boss })).json();
const ran = async (id: string) => { const r = await (await call(`/api/tasks/${id}/run`, "POST")).json(); await waitIdle(r.chat); return r; };
await waitIdle(k2.chat);
assert.equal((await (await call(`/api/chats/${boss}`)).json()).events.length, 0); // b is still working
await call(`/api/tasks/${k2.id}`, "PATCH", { lane: "review" });
await ran(k2.id);
const heard = (await waitIdle(boss)).events.filter((e: { type: string; text?: string }) => e.type === "user");
assert.ok(heard.length === 1 && heard[0].text.includes('"a": Needs you') && heard[0].text.includes('"b": Needs you'));
await call(`/api/tasks/${k1.id}`, "DELETE");
await call(`/api/tasks/${k2.id}`, "DELETE");

// a role's short description is trimmed and kept
const { roles: was } = await (await call("/api/settings")).json();
assert.equal((await call("/api/settings", "PUT", { roles: was.map((r: object, i: number) => (i ? r : { ...r, description: "  [personal] helper  " })) })).status, 200);
assert.equal((await (await call("/api/settings")).json()).agents[0].description, "[personal] helper");

// auto-improve: bad or unchanged suggestions are dropped, the rest apply at once and are logged with what they replaced
mkdirSync(join(DATA, "memory"), { recursive: true });
writeFileSync(join(DATA, "memory", "home.md"), "# Memory\n- Likes spaces\n");
const reply = JSON.stringify({ suggestions: [{ kind: "memory", text: "Likes tabs", replace: "Likes spaces" }, { kind: "memory", text: "Uses x270" }, { kind: "prompt", text: "Be brief." }, { kind: "skill", id: "task-board", description: "d", body: "b" }] });
const found = parseSuggestions(`Sure: ${reply}`, "c1", "home-lead");
assert.deepEqual(found.map((x) => x.kind), ["memory", "memory", "prompt"]); // built-in skills cannot be overwritten
assert.equal((await call("/api/skills", "PUT", { skills: [{ id: "deploy", description: "how to deploy", body: "run the deploy script", enabled: true }] })).status, 200);
assert.ok(reviewPrompt({ id: "c1", agent: { id: "home-lead", name: "d" }, events: [] } as never).includes("run the deploy script")); // the reviewer reads whole skills
const asked = parseSuggestions(JSON.stringify({ suggestions: [{ kind: "skill", id: "deploy", description: "how to deploy", body: "run deploy, then check" }] }), "c1", "home-lead");
applySuggestions([...found, ...asked]);
assert.equal(readFileSync(join(DATA, "memory", "home.md"), "utf8"), "# Memory\n- Likes tabs\n- Uses x270\n"); // replaced one line, added one
assert.equal((await (await call("/api/settings")).json()).roles[0].systemPrompt, "Be brief.");
assert.equal(JSON.parse(readFileSync(join(DATA, "improve.json"), "utf8")).applied.at(-1).before, "run the deploy script");
assert.equal((await (await call("/api/skills")).json()).find((k: { id: string }) => k.id === "deploy").body, "run deploy, then check");
// a patch edits only what it names and is dropped unless its text is there exactly once; a skill nobody reads for a month is archived, not deleted
const pk = parseSuggestions(JSON.stringify({ suggestions: [{ kind: "skill", id: "deploy", description: "how to deploy", patch: [{ old: "run deploy", new: "run deploy twice" }] }, { kind: "skill", id: "deploy", description: "d", patch: [{ old: "nope", new: "x" }] }] }), "c1", "home-lead");
assert.deepEqual(pk.map((x) => x.text), ["run deploy twice, then check"]);
markMade("deploy");
assert.deepEqual(curateSkills(Date.now() + 5 * 864e5), []);
noteSkillUse("cat /x/skills/deploy/SKILL.md");
assert.deepEqual(curateSkills(Date.now() + 40 * 864e5), ["deploy"]);
assert.ok(!(await (await call("/api/skills")).json()).some((k: { id: string }) => k.id === "deploy"));
// undo: the memory line comes back as it was, and a skill that changed since is left alone
const learned = await (await call("/api/learned")).json();
const replaced = learned.find((l: { text: string }) => l.text === "Likes tabs");
assert.equal((await call(`/api/learned/${replaced.id}/undo`, "POST")).status, 200);
assert.equal(readFileSync(join(DATA, "memory", "home.md"), "utf8"), "# Memory\n- Likes spaces\n- Uses x270\n");
applySuggestions([{ ...found[2], before: "something older" }]); // a prompt that changed meanwhile is skipped
assert.equal((await (await call("/api/settings")).json()).roles[0].systemPrompt, "Be brief.");

// workspaces: each has its own memory, and a card assigned to a bare role stays in the asker's workspace
await point("~"); // earlier tests left the default workspace on a deleted folder
const ws0 = await (await call("/api/settings")).json();
const work = { ...ws0.workspaces[0], id: "work", name: "Work", connectors: [], skills: ["task-board"] };
assert.equal((await call("/api/settings", "PUT", { workspaces: [...ws0.workspaces, work], roles: [...ws0.roles, { id: "reviewer", name: "Athena", description: "", systemPrompt: "review" }] })).status, 200);
assert.equal((await call("/api/settings", "PUT", { workspaces: [{ ...work, path: "/no/such/dir" }] })).status, 400);
assert.deepEqual((await (await call("/api/settings")).json()).agents.map((a: { id: string }) => a.id), ["home-lead", "home-reviewer", "work-lead", "work-reviewer"]);
// a role can use its own model/thinking in one workspace; a bad thinking level is refused
const ov = (o: object) => call("/api/settings", "PUT", { workspaces: [{ ...work, overrides: { reviewer: o } }, ...ws0.workspaces.slice(0, 1)], roles: [...ws0.roles, { id: "reviewer", name: "Athena", description: "", systemPrompt: "review" }] });
assert.equal((await ov({ model: "claude:big-model", thinking: "" })).status, 200);
assert.equal((await (await call("/api/settings")).json()).agents.find((a: { id: string }) => a.id === "work-reviewer").model, "claude:big-model");
assert.equal((await ov({ model: "", thinking: "nope" })).status, 400);
assert.equal((await ov({ model: "nope:big-model", thinking: "" })).status, 400);
assert.equal((await call("/api/settings", "PUT", { workspaces: [work, ...ws0.workspaces.slice(0, 1)], roles: [...ws0.roles, { id: "reviewer", name: "Athena", description: "", systemPrompt: "review" }] })).status, 200);
assert.equal((await call("/api/memory?workspace=work", "PUT", { text: "- only at work\n" })).status, 200);
assert.ok(!(await (await call("/api/memory")).json()).text.includes("only at work"));
assert.equal((await call("/api/memory?workspace=nope")).status, 404);
const wsBoss = await (await call("/api/chats", "POST", { agent: "work-lead" })).json();
const wsCard = await (await call("/api/tasks", "POST", { title: "review it", agent: "reviewer", from: wsBoss.id })).json();
assert.equal(wsCard.agent, "work-reviewer");
await call(`/api/tasks/${wsCard.id}`, "DELETE");
await call(`/api/chats/${wsBoss.id}`, "DELETE");
assert.equal((await call("/api/settings", "PUT", { workspaces: ws0.workspaces, roles: ws0.roles })).status, 200);

// deleting a connector drops its OAuth entry; the ones that stay keep theirs
const conn = (cid: string) => ({ id: cid, name: cid, enabled: true, type: "http", url: "https://example.com/mcp" });
const entry = { tokenUrl: "https://example.com/token", redirect: "r", clientId: "c", tokens: { access: "a" } };
assert.equal((await call("/api/connectors", "PUT", { connectors: [conn("gone"), conn("kept")] })).status, 200);
writeFileSync(join(DATA, "oauth.json"), JSON.stringify({ gone: entry, kept: entry }));
assert.equal((await call("/api/connectors", "PUT", { connectors: [{ ...conn("kept"), url: "bad" }] })).status, 400);
assert.deepEqual(await (await call("/api/oauth")).json(), ["gone", "kept"]); // a rejected save signs nothing out
assert.equal((await call("/api/connectors", "PUT", { connectors: [conn("kept")] })).status, 200);
assert.deepEqual(JSON.parse(readFileSync(join(DATA, "oauth.json"), "utf8")), { kept: entry });
// same id at a new address, or a brand new connector, never inherits tokens
writeFileSync(join(DATA, "oauth.json"), JSON.stringify({ kept: entry, fresh: entry }));
assert.equal((await call("/api/connectors", "PUT", { connectors: [{ ...conn("kept"), url: "https://other.example/mcp" }, conn("fresh")] })).status, 200);
assert.deepEqual(await (await call("/api/oauth")).json(), []);

// signing out while a token refresh is in flight stays signed out
let answer = () => {};
const tokenSrv = createServer((_q, r) => { answer = () => r.end(JSON.stringify({ access_token: "new" })); }).listen(0, "127.0.0.1");
await new Promise((r) => tokenSrv.once("listening", r));
writeFileSync(join(DATA, "oauth.json"), JSON.stringify({ kept: { ...entry, tokenUrl: `http://127.0.0.1:${(tokenSrv.address() as { port: number }).port}`, tokens: { access: "a", refresh: "r", expires: 1 } } }));
const refreshing = withOAuth([conn("kept") as never]);
await new Promise((r) => setTimeout(r, 200));
signOut("kept");
answer();
assert.ok(!("Authorization" in ((await refreshing)[0].headers ?? {})));
assert.deepEqual(await (await call("/api/oauth")).json(), []);
tokenSrv.close();

// an imported Claude login is shared with the user's own file, never copied: two copies would sign each other out
const own = join(homedir(), ".claude", ".credentials.json");
const ours = join(ACCOUNTS, "claude", ".credentials.json");
mkdirSync(join(homedir(), ".claude"));
writeFileSync(own, "one");
mkdirSync(join(ACCOUNTS, "claude"), { recursive: true });
writeFileSync(ours, "old copy"); // left by an earlier import
for (let i = 0; i < 2; i++) assert.equal((await call("/api/accounts/claude/import", "POST", {})).status, 200); // and again: re-import
assert.equal(readlinkSync(ours), own);
assert.deepEqual(sharedLoginEnv(), { CLAUDE_SECURESTORAGE_CONFIG_DIR: join(homedir(), ".claude") });
assert.equal((await call("/api/accounts/claude/logout", "POST", {})).status, 200);
assert.ok(!existsSync(ours));
assert.equal(readFileSync(own, "utf8"), "one"); // logging out here leaves Claude Code signed in
assert.deepEqual(sharedLoginEnv(), {});

// another website cannot write, and an unknown host name is refused
const from = (headers: Record<string, string>, method = "POST") => new Promise<number>((done) => request(`${base}/api/chats`, { method, headers: { ...H, ...headers } }, (r) => { r.resume(); done(r.statusCode!); }).end(method === "POST" ? "{}" : undefined));
assert.equal(await from({ origin: "https://evil.example" }), 403);
assert.equal(await from({ origin: "null" }), 403);
assert.equal(await from({ origin: base }), 200);
assert.equal(await from({}), 200);
assert.equal(await from({ host: "evil.example", origin: "http://evil.example" }), 403);
assert.equal(await from({ host: "evil.example" }, "GET"), 403);
assert.equal(await from({ host: "box.tail1234.ts.net", origin: "https://box.tail1234.ts.net" }), 200);
assert.equal(await from({ host: "127.0.0.1:1", origin: "https://box.ts.net", "x-forwarded-host": "box.ts.net" }), 200);
// web toasts: newest last; errors outlast the others and can be closed early
mock.timers.enable({ apis: ["setTimeout"] });
toast("saved", "ok"); toast("broke", "err"); toast("closed", "err"); toast("note");
const shown = () => toasts.value.map((t) => t.message);
assert.deepEqual(shown(), ["saved", "broke", "closed", "note"]);
dismiss(toasts.value[2].id);
mock.timers.tick(4000);
assert.deepEqual(shown(), ["broke"]);
mock.timers.tick(2000);
assert.deepEqual(shown(), []);
mock.timers.reset();
// the web page's confirm dialog: each question is answered exactly once, and a newer one says No to the older
const older = askConfirm("one?"), newer = askConfirm("two?", { danger: true });
assert.equal(await Promise.race([older, "unanswered"]), false);
assert.equal(pendingAsk.value?.message, "two?");
assert.equal(pendingAsk.value?.danger, true);
pendingAsk.value?.done(true);
assert.equal(await newer, true);
assert.equal(pendingAsk.value, null);
// an older conversation is told once when memory changes; the chat itself shows only what was typed
const { id: old } = await (await call("/api/chats", "POST", {})).json();
const saw = async () => {
  await call(`/api/chats/${old}/messages`, "POST", { prompt: "remember?" });
  const { events } = await waitIdle(old);
  assert.equal(events.findLast((e: { type: string }) => e.type === "user").text, "remember?");
  return events.findLast((e: { type: string }) => e.type === "text").text as string;
};
assert.equal(await saw(), "remember?"); // a new conversation has it in its system prompt
assert.equal(await saw(), "remember?");
writeFileSync(join(DATA, "memory", "home.md"), "- likes tea\n");
assert.ok((await saw()).includes("- likes tea"));
assert.equal(await saw(), "remember?");
// tappable answers: the block leaves the text and each line is one button
assert.deepEqual(splitChoices("Which?\n```choices\n- Yes\n2. Not now\n\n```\n"), { body: "Which?\n\n", choices: ["Yes", "Not now"] });
assert.deepEqual(splitChoices("```choices\nstill typing").choices, []);
assert.deepEqual(splitBlocks("a\n```stat\nOpen: 3\n```\nb").map((p) => p.kind), ["md", "stat", "md"]);
const long = "```choices\n" + "x".repeat(201) + "\n```";
assert.deepEqual(splitChoices(long), { body: long, choices: [] });
// agent lists: default first, then by display name (id when unnamed), ignoring case; the stored array is untouched
const stored = [{ id: "z", name: "beta" }, { id: "a", name: "Gamma" }, { id: "daedalus", name: "Zed" }, { id: "c", name: "" }, { id: "y", name: "Alpha" }];
assert.deepEqual(sortAgents(stored, "daedalus").map((a) => a.id), ["daedalus", "y", "z", "c", "a"]);
const cmds = [{ group: "Go", label: "Tasks" }, { group: "New chat", label: "Apollo" }, { group: "Chat", label: "Fix the tasks page" }];
assert.deepEqual(match(cmds, " ").length, 3);
assert.deepEqual(match(cmds, "TASKS").map((c) => c.label), ["Tasks", "Fix the tasks page"]);
assert.deepEqual(match(cmds, "new apo").map((c) => c.label), ["Apollo"]);
assert.deepEqual(stored.map((a) => a.id), ["z", "a", "daedalus", "c", "y"]);
// Select keyboard: arrows move within the list, Enter picks, Escape closes without picking
const shut = { open: false, active: 0 };
assert.deepEqual(selectKey("ArrowDown", shut, 3, 1), { open: true, active: 1 }); // opens on the current value
assert.deepEqual(selectKey("Enter", shut, 3, -1), { open: true, active: 0 });
assert.equal(selectKey("Escape", shut, 3, 0), null); // a closed select leaves Escape to the dialog
assert.equal(selectKey("Tab", { open: true, active: 0 }, 3, 0), null);
assert.deepEqual(selectKey("ArrowDown", { open: true, active: 2 }, 3, 0), { open: true, active: 2 });
assert.deepEqual(selectKey("ArrowUp", { open: true, active: 2 }, 3, 0), { open: true, active: 1 });
assert.deepEqual(selectKey("Enter", { open: true, active: 2 }, 3, 0), { open: false, active: 2, pick: 2 });
assert.deepEqual(selectKey("Escape", { open: true, active: 2 }, 3, 0), { open: false, active: 2 });
// sidebar groups: only the default agent's starts open; a toggle by hand wins, even if the default changes
assert.equal(groupOpen(new Map(), "coder"), true);
assert.equal(groupOpen(new Map([["coder", false]]), "coder"), false);
// every account's agent is told its chat id, so the cards it makes can report back
const { id: who } = await (await call("/api/chats", "POST", {})).json();
await call(`/api/chats/${who}/messages`, "POST", { prompt: "id?" });
assert.ok((await waitIdle(who)).events.some((e: { text?: string }) => e.text?.includes(`This chat's id is ${who};`)));
// pi hands connectors to the model (found with tool_search, then called) and stops their processes afterwards
const toolsSeen: string[] = [];
let toolResults: string[] = [];
const llm = createServer((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => {
  if (req.url!.endsWith("/models")) return void res.end(JSON.stringify({ data: [{ id: "m" }] }));
  const j = JSON.parse(b);
  toolsSeen.push((j.tools ?? []).map((t: any) => t.function.name).join(","));
  toolResults = j.messages.filter((m: any) => m.role === "tool").map((m: any) => JSON.stringify(m.content));
  const tool = (name: string, args: object) => ({ tool_calls: [{ index: 0, id: "c" + toolsSeen.length, type: "function", function: { name, arguments: JSON.stringify(args) } }] });
  const delta = toolResults.length === 0 ? tool("tool_search", { query: "ping" }) : toolResults.length === 1 ? tool("mcp__fake_svc__ping", {}) : { content: "done" };
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const choice of [{ delta, finish_reason: null }, { delta: {}, finish_reason: "tool_calls" in delta ? "tool_calls" : "stop" }])
    res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", choices: [{ index: 0, ...choice }] })}\n\n`);
  res.end("data: [DONE]\n\n");
}); }).listen(0, "127.0.0.1");
await new Promise((r) => llm.once("listening", r));
setAccountConfig("api", { endpoints: [{ name: "fk", baseUrl: `http://127.0.0.1:${(llm.address() as { port: number }).port}/v1`, apiKey: "k", api: "openai-completions" }] });
const mark = join(DATA, "mcp-exit");
const fakeConnector = { id: "fake-svc", name: "f", enabled: true, type: "stdio" as const, command: process.execPath, args: [fileURLToPath(new URL("./smoke-mcp.mjs", import.meta.url))], env: { MARK: mark }, url: "", headers: {} };
for await (const ev of pi.run({ chatId: "p", prompt: "ping it", cwd: DATA, model: "fk/m", systemPrompt: "x", signal: new AbortController().signal, connectors: [fakeConnector] })) assert.notEqual(ev.type, "error");
assert.deepEqual(toolsSeen.slice(0, 2), ["bash,tool_search", "bash,tool_search,mcp__fake_svc__ping"]);
assert.ok(toolResults[1].includes("PONG-42"));
for (let i = 0; i < 100 && !existsSync(mark); i++) await new Promise((r) => setTimeout(r, 20));
assert.ok(existsSync(mark));
// chat review reads an untrusted transcript, so with noTools nothing is offered, connectors included
for await (const ev of pi.run({ chatId: "r", prompt: "review", cwd: DATA, model: "fk/m", systemPrompt: "x", noTools: true, signal: new AbortController().signal, connectors: [fakeConnector] })) if (ev.type === "done") break;
assert.equal(toolsSeen.at(-1), "");
llm.close();
console.log("smoke ok");
srv.close(); process.exit(0);
