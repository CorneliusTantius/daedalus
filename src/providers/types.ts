// The ONLY contract between the server and an agent SDK.
// To add a new SDK: implement AgentProvider in src/providers/<name>.ts and add it to registry.ts.

// Reasoning effort. "" / undefined = provider default. A provider lists the levels it can honor in `thinkingLevels`.
export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh";

export type AgentEvent =
  | { type: "text"; text: string }      // streamed assistant text (delta or whole block)
  | { type: "tool"; name: string; detail?: string } // a tool call, shown as a one-line note
  | { type: "session"; id: string }      // opaque resume token; core persists it and passes it back as RunOptions.session
  | { type: "error"; message: string }
  | { type: "done" };

export interface RunOptions {
  chatId: string;      // stable per conversation; providers keep their own session state keyed by it
  prompt: string;
  session?: string;    // resume token from this chat's last { type: "session" } event; undefined on the first turn
  cwd: string;         // working directory the agent operates in
  systemPrompt?: string; // the agent's own prompt. "" / omitted = the agent gets NO system prompt. Every provider must honor this (see AgentProvider.systemPrompt)
  thinking?: ThinkingLevel; // omit for provider default; only set to a level in provider.thinkingLevels
  model?: string;      // provider-specific model id; omit for provider default
  signal: AbortSignal; // aborted when the client disconnects or cancels
}

// A file from the user's existing install of the tool that Settings can copy into ~/.daedalus/<provider id>/.
export interface ImportSource {
  label: string; // shown in the UI, e.g. "Claude login"
  from: string;  // path relative to the user's home dir, e.g. ".claude/.credentials.json"
  to: string;    // path relative to dataDir(provider.id) where the provider will look for it
}

// Interactive OAuth-style sign-in for a provider. One pending login at a time per provider.
export interface LoginHandler {
  loggedIn(): boolean;
  start(): Promise<{ url: string }>;   // begins sign-in; the user opens `url` in any browser
  submit(code: string): Promise<void>; // code pasted back from the browser; throws a user-readable Error on failure
  cancel(): void;
  logout(): void;
}

export interface AgentProvider {
  // How run() applies opts.systemPrompt. Required for every provider; the app never sends the SDK's own prompt.
  //  "replace": the SDK's built-in prompt is swapped out for ours (preferred).
  //  "prepend": the SDK has no way to replace it, so ours is put in front of the first user message (see withSystemPrompt).
  // Tools: every provider must also expose ONLY a shell tool (Bash) and ToolSearch (if the SDK has one), nothing else.
  systemPrompt: "replace" | "prepend";
  thinkingLevels?: ThinkingLevel[]; // levels this SDK can honor (omit if it has no such control); the UI only offers these
  login?: LoginHandler;
  importSources?: ImportSource[]; // existing-install files that "Import" may copy (auth/config only, never history)
  id: string;          // stable key, e.g. "claude"
  label: string;       // shown in the settings UI
  models?(): Promise<{ id: string; label: string }[]>; // lists selectable model ids for the settings UI; `id` is what is passed back as RunOptions.model
  run(opts: RunOptions): AsyncIterable<AgentEvent>;
}
