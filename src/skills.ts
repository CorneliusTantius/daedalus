import { existsSync, readdirSync, readFileSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig, saveDisabledSkills } from "./config.js";
import { dataDir } from "./paths.js";

// A skill is ~/.daedalus/skills/<id>/SKILL.md (frontmatter: name, description; then instructions). Extra files in the folder are the skill's own.
// Engine-independent on purpose: the agent only sees an index in its system prompt and reads SKILL.md with its shell when a task matches.
export interface Skill { id: string; description: string; body: string; enabled: boolean }

const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const root = () => dataDir("skills");
const fileOf = (id: string) => join(root(), id, "SKILL.md");

function parse(txt: string) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(txt);
  const fm: Record<string, string> = {};
  for (const l of (m?.[1] ?? "").split(/\r?\n/)) { const kv = /^(\w+):\s*(.*)$/.exec(l); if (kv) fm[kv[1]] = kv[2].trim().replace(/^(["'])(.*)\1$/, "$2"); }
  return { description: fm.description ?? "", body: (m ? m[2] : txt).trim() };
}

// Built-in skills are rewritten on every load so they track the configured port; disable (not delete) to turn one off.
const builtin = (): Record<string, string> => ({ "create-agent": `---
name: create-agent
description: Create a new agent profile (name, engine, model, system prompt) when the user asks for a new agent
---

Create the agent with one HTTP call to this app (all agents run on the same server):

1. List engines and their models: \`curl -s http://127.0.0.1:${loadConfig().port}/api/providers\`
2. Create it (id = lowercase letters, digits, dashes; thinking may be ""; model "" = the engine's default). Optional: \"cwd\" (a folder from the workspaces list, "~" for home, default "" = the global one), \"connectors\" and \"skills\" (lists of ids the agent may use; leave out for all enabled):
   \`curl -s -X POST http://127.0.0.1:${loadConfig().port}/api/agents -H 'content-type: application/json' -d '{"id":"researcher","name":"Researcher","provider":"claude","model":"","thinking":"","systemPrompt":"..."}'\`
   Use a file or a heredoc for the JSON if the prompt is long or has quotes.
3. A 201 reply means it exists. It never overwrites: a taken id returns 409, so pick another. Tell the user the new agent appears under + in the sidebar after they reload the page.

Write the systemPrompt as the finished instructions for that agent, from what the user asked for. Do not invent an engine or model; use ones from step 1.
`,
"create-routine": `---
name: create-routine
description: Create a routine (a scheduled job that runs an agent with an instruction) when the user asks for something to run repeatedly or at a set time
---

A routine opens a new chat with an agent at the scheduled time and sends it the instruction. Create one with HTTP calls to this app:

1. Find the agent id to use: \`curl -s http://127.0.0.1:${loadConfig().port}/api/settings\` (see "agents"). Ask the user which agent if it is unclear.
2. Create it (id = lowercase letters, digits, dashes). Use a file or heredoc for the JSON if the prompt is long or has quotes:
   \`curl -s -X POST http://127.0.0.1:${loadConfig().port}/api/routines -H 'content-type: application/json' -d '{"id":"daily-digest","name":"Daily digest","agent":"daedalus","prompt":"Summarize ...","schedule":{"kind":"daily","time":"08:30","days":[]}}'\`
   Schedule is one of:
   - \`{"kind":"daily","time":"HH:MM","days":[]}\` — 24 hour time on the server's clock; days are 0 (Sunday) to 6 (Saturday), [] means every day.
   - \`{"kind":"interval","minutes":60}\` — every N minutes, at least 5.
   Optional: \`"enabled": false\` to create it paused.
3. A 201 reply means it exists. A taken id returns 409, so pick another. Tell the user it shows up under Routines in the sidebar after a reload.

The prompt runs unattended with nobody to answer questions, so write it as complete, self-contained instructions, including where to put or send the result. Chats from a run appear under the agent in the sidebar.
`,
});

const seed = () => {
  for (const [id, text] of Object.entries(builtin())) {
    const f = fileOf(id);
    mkdirSync(join(root(), id), { recursive: true });
    if (!existsSync(f) || readFileSync(f, "utf8") !== text) writeFileSync(f, text);
  }
};

export const loadSkills = (): Skill[] => {
  seed();
  const off = new Set(loadConfig().disabledSkills);
  return readdirSync(root(), { withFileTypes: true })
    .filter((d) => d.isDirectory() && ID.test(d.name) && existsSync(fileOf(d.name)))
    .map((d) => ({ id: d.name, ...parse(readFileSync(fileOf(d.name), "utf8")), enabled: !off.has(d.name) }));
};

// Replaces the whole list; skills missing from it are deleted with their folder.
export const saveSkills = (list: unknown): Skill[] => {
  if (!Array.isArray(list)) throw new Error("skills must be a list");
  const seen = new Set<string>();
  const next = list.map((x): Skill => {
    const id = String(x?.id ?? ""), description = String(x?.description ?? "").trim();
    if (!ID.test(id) || seen.has(id)) throw new Error(`bad skill name: ${id || "(empty)"} (lowercase letters, digits, dashes)`);
    if (!description || /[\r\n]/.test(description) || description.length > 300) throw new Error(`${id}: description is required, one line, max 300 chars`);
    seen.add(id);
    return { id, description, body: String(x.body ?? "").trim(), enabled: !!x.enabled };
  });
  for (const old of loadSkills()) if (!seen.has(old.id)) rmSync(join(root(), old.id), { recursive: true, force: true });
  for (const s of next) {
    mkdirSync(join(root(), s.id), { recursive: true });
    writeFileSync(fileOf(s.id), `---\nname: ${s.id}\ndescription: ${s.description}\n---\n\n${s.body}\n`);
  }
  saveDisabledSkills(next.filter((s) => !s.enabled).map((s) => s.id));
  return loadSkills();
};

// The agent's own prompt plus an index of enabled skills; undefined when both are empty.
// only: an agent's allowed skill ids (null/undefined = every enabled skill)
export const withSkills = (prompt?: string, only?: string[] | null) => {
  const on = loadSkills().filter((s) => s.enabled && (!only || only.includes(s.id)));
  const index = on.length
    ? `You have these skills. Each is a folder with a SKILL.md of instructions. When a task matches a skill's description, first read its SKILL.md with your shell and follow it.\n${on.map((s) => `- ${s.id}: ${s.description} (${fileOf(s.id)})`).join("\n")}`
    : "";
  return [prompt ?? "", index].filter(Boolean).join("\n\n") || undefined;
};
