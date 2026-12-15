import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DAEDALUS_HOME } from "./paths.js";
import { setProviderResolver } from "./chats.js";
import { handler } from "./server.js";
import { isDue, type Routine } from "./routines.js";
import type { AgentProvider } from "./providers/types.js";

const fake: AgentProvider = {
  id: "fake", label: "Fake", auth: {}, systemPrompt: "replace", connectors: false,
  async *run({ prompt, signal }) {
    yield { type: "text", text: "hi " + prompt };
    if (prompt === "slow") await new Promise<void>((r) => signal.addEventListener("abort", () => r()));
    yield { type: "text", text: "end" };
  },
};
setProviderResolver(() => fake); // chats now come from the default agent, so the stub answers for any provider id

const srv = createServer(handler).listen(0, "127.0.0.1");
await new Promise((r) => srv.once("listening", r));
const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
const H = { "content-type": "application/json" };
const call = (path: string, method = "GET", body?: unknown, h = H) =>
  fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
const waitIdle = async (id: string) => { for (let i = 0; i < 100; i++) { const c = await (await call(`/api/chats/${id}`)).json(); if (!c.running) return c; await new Promise((r) => setTimeout(r, 20)); } throw new Error("still running"); };


// run persists to jsonl
const { id } = await (await call("/api/chats", "POST", { provider: "fake" })).json();
assert.equal((await call(`/api/chats/${id}/messages`, "POST", { prompt: "" })).status, 400);
assert.equal((await call(`/api/chats/${id}/messages`, "POST", { prompt: "yo" })).status, 202);
const c = await waitIdle(id);
assert.deepEqual(c.events.map((e: { type: string }) => e.type), ["user", "text", "text", "done"]);
const lines = readFileSync(join(DAEDALUS_HOME, "chats", `${id}.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l));
assert.equal(lines[0].type, "meta");
assert.equal(lines.length, 5);

// stream replay with ?after
const sse = await fetch(`${base}/api/chats/${id}/stream?after=2`, { headers: H });
const reader = sse.body!.getReader();
let buf = "";
while (!buf.includes("id: 3")) buf += new TextDecoder().decode((await reader.read()).value);
assert.ok(buf.replace(": open\n\n", "").startsWith("id: 2\n") && !buf.includes("id: 1\n"));
await reader.cancel();

// stop aborts, 409 while running
const { id: id2 } = await (await call("/api/chats", "POST", { provider: "fake" })).json();
await call(`/api/chats/${id2}/messages`, "POST", { prompt: "slow" });
assert.equal((await call(`/api/chats/${id2}/messages`, "POST", { prompt: "x" })).status, 409);
await call(`/api/chats/${id2}/stop`, "POST");
const c2 = await waitIdle(id2);
assert.equal(c2.events.at(-1).type, "done");
// rename + delete
assert.equal((await call(`/api/chats/${id}`, "PATCH", { title: "Custom" })).status, 200);
assert.equal((await (await call(`/api/chats/${id}`)).json()).title, "Custom");
assert.equal((await (await call("/api/chats")).json()).find((x: { id: string }) => x.id === id).title, "Custom");
assert.equal((await call(`/api/chats/${id}`)).status, 200);
assert.equal((await call(`/api/chats/${id}`, "DELETE")).status, 204);
assert.equal((await call(`/api/chats/${id}`)).status, 404);
assert.equal((await call(`/api/chats/${id2}`, "DELETE")).status, 204);
const provs = await (await call("/api/providers")).json();
assert.ok(provs.every((x: { hasKey: boolean }) => typeof x.hasKey === "boolean"));
assert.deepEqual((await (await call(`/api/providers/${provs[0].id}/models`)).json()).models.constructor, Array);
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
console.log("smoke ok");
srv.close(); process.exit(0);
