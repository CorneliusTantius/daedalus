// The ONLY contract between the app and a model account (a Claude or ChatGPT plan, Copilot, API keys).
// Each account is driven by its own SDK underneath; nothing outside src/accounts knows which.
// To add one: implement Account in src/accounts/<name>.ts and add it to registry.ts.

// Reasoning effort. "" / undefined = provider default. A provider lists the levels it can honor in `thinkingLevels`.
export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh";

export const RESULT_MAX = 600;
export const resultText = (v: unknown): string => typeof v === "string" ? v : Array.isArray(v) ? v.map((c) => (c && typeof c === "object" && "text" in c ? String((c as { text: unknown }).text) : "")).join(" ") : v && typeof v === "object" && "content" in v ? resultText((v as { content: unknown }).content) : "";
export const toolResult = (v: unknown, error?: boolean) => ({ type: "toolResult" as const, text: resultText(v).trim().slice(0, RESULT_MAX), ...(error && { error: true }) });

export type AgentEvent =
  | { type: "text"; text: string }      // streamed assistant text (delta or whole block)
  | { type: "tool"; name: string; detail?: string } // a tool call, shown as a one-line note
  | { type: "toolResult"; text: string; error?: boolean } // the start of a tool call's output (RESULT_MAX chars), kept so the review and debugging can see what came back
  | { type: "session"; id: string }      // opaque resume token; core persists it and passes it back as RunOptions.session
  | { type: "error"; message: string }
  | { type: "context"; used: number; window: number } // how full the conversation is, after a run
  | { type: "compacted" }  // older messages were summarised to make room
  | { type: "done" };

import type { Connector } from "../core/config.js";

export interface RunOptions {
  chatId: string;      // stable per conversation; providers keep their own session state keyed by it
  prompt: string;
  session?: string;    // resume token from this chat's last { type: "session" } event; undefined on the first turn
  cwd: string;         // working directory the agent operates in
  systemPrompt?: string; // the agent's own prompt. "" / omitted = the agent gets NO system prompt. Every provider must honor this (see Account.systemPrompt)
  thinking?: ThinkingLevel; // omit for provider default; only set to a level in provider.thinkingLevels
  model?: string;      // provider-specific model id; omit for provider default
  connectors?: Connector[]; // enabled MCP servers to give the agent (see Account.connectors)
  noTools?: boolean;     // run with every tool off (used to review a chat); only set for accounts with Account.noTools
  signal: AbortSignal; // aborted when the client disconnects or cancels
}

// A file from the user's existing install of the tool that Settings can copy into the account's home (~/.daedalus/accounts/<id>).
export interface ImportSource {
  label: string; // shown in the UI, e.g. "Claude login"
  from: string;  // path relative to the user's home dir, e.g. ".claude/.credentials.json"
  to: string;    // path relative to the account's home where its SDK will look for it
  link?: boolean; // symlink instead of copy, for logins whose tokens rotate: a second copy gets signed out
}

// Interactive OAuth-style sign-in for a provider. One pending login at a time per provider.
export interface LoginHandler {
  loggedIn(): boolean | Promise<boolean>;
  start(): Promise<{ url: string; code?: string }>; // begins sign-in; the user opens `url` in any browser. `code` = a one-time code to type there (device flow: no paste-back, the server finishes by itself)
  submit?(code: string): Promise<void>; // code pasted back from the browser; throws a user-readable Error on failure
  cancel(): void;
  logout(): void;
}

// What this account accepts for authentication; drives its Settings page.
export interface AuthInfo {
  account?: string;                    // name of the account sign-in the account supports (in-app `login`, or importing an existing install), e.g. "Claude account"
  key?: { label: string; hint: string }; // the single API key field; omit when keys are per sub-provider (see catalog)
}

// A model provider an account can talk to (the "api" account: anthropic, openai, ...), with whether it has credentials.
export interface CatalogEntry { id: string; name: string; configured: boolean; source: string; hasKey: boolean }

export interface EndpointProbe { name?: string; baseUrl: string; apiKey: string; api?: string }

// What a plan allows and how much of it is used. used: 0-100 percent of the window; resetsAt: epoch ms.
export interface Usage { plan?: string; limits: { label: string; used: number; resetsAt?: number; detail?: string }[] }

export interface Account {
  usage?(): Promise<Usage | null>; // plan limits, for accounts that have them (null = signed out or no plan)
  auth: AuthInfo;
  catalog?(): Promise<CatalogEntry[]>; // accounts that front many providers; keys are stored per entry id via setAccountKey
  testEndpoint?(e: EndpointProbe): Promise<{ ok: boolean; message: string }>; // accounts with custom endpoints: check one without saving
  // How run() applies opts.systemPrompt. Required for every provider; the app never sends the SDK's own prompt.
  //  "replace": the SDK's built-in prompt is swapped out for ours (preferred).
  //  "prepend": the SDK has no way to replace it, so ours is put in front of the first user message (see withSystemPrompt).
  // Tools: every provider must also expose ONLY a shell tool (Bash) and ToolSearch (if the SDK has one), nothing else.
  systemPrompt: "replace" | "prepend";
  // true if run() hands opts.connectors (MCP servers) to the SDK, pre-approved since runs are headless. false = ignored.
  connectors: boolean;
  noTools?: boolean; // true if run() honors opts.noTools
  thinkingLevels?: ThinkingLevel[]; // levels this SDK can honor (omit if it has no such control); the UI only offers these
  login?: LoginHandler;
  importSources?: ImportSource[]; // existing-install files that "Import" may copy (auth/config only, never history)
  id: string;          // stable key, e.g. "claude"; the first part of a model reference ("claude:<model id>")
  label: string;       // shown in the settings UI
  models?(): Promise<{ id: string; label: string }[]>; // lists selectable model ids for the settings UI; `id` is what is passed back as RunOptions.model
  run(opts: RunOptions): AsyncIterable<AgentEvent>;
}
