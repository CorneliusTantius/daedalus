import { execute } from "@sourcegraph/amp-sdk";
import { join } from "node:path";
import { getApiKey, getProviderEnv } from "../config.js";
import { dataDir } from "../paths.js";
import { withSystemPrompt } from "./common.js";
import type { AgentEvent, AgentProvider, RunOptions } from "./types.js";

async function* run(opts: RunOptions): AsyncGenerator<AgentEvent> {
  const key = getApiKey("amp");
  const home = dataDir("amp");
  let session: string | undefined;
  try {
    for await (const msg of execute({
      prompt: withSystemPrompt(opts),
      signal: opts.signal,
      options: {
        cwd: opts.cwd,
        mode: opts.model || undefined,
        continue: opts.session || undefined,
        // shortcut: no safer non-interactive equivalent; Amp asks otherwise, which fails headless. Narrow with `permissions` if needed.
        dangerouslyAllowAll: true,
        // Amp honors XDG dirs; keep its config/threads/cache out of ~/.config, ~/.local/share, ~/.cache.
        env: {
          ...getProviderEnv("amp"),
          XDG_CONFIG_HOME: join(home, "config"),
          XDG_DATA_HOME: join(home, "data"),
          XDG_CACHE_HOME: join(home, "cache"),
          ...(key ? { AMP_API_KEY: key } : {}),
        },
      },
    })) {
      if (msg.session_id && msg.session_id !== session) {
        session = msg.session_id;
        yield { type: "session", id: session };
      }
      if (msg.type === "assistant") {
        for (const b of msg.message.content) {
          if (b.type === "text") yield { type: "text", text: b.text };
          else {
            const i = b.input;
            const detail = i.cmd ?? i.command ?? i.path ?? i.filePath ?? i.pattern ?? i.url ?? i.description;
            yield { type: "tool", name: b.name, detail: typeof detail === "string" ? detail : undefined };
          }
        }
      } else if (msg.type === "result") {
        yield msg.is_error ? { type: "error", message: msg.error } : { type: "done" };
      }
    }
  } catch (e) {
    if (opts.signal.aborted) return;
    const m = e instanceof Error ? e.message : String(e);
    yield { type: "error", message: /Could not find a usable Amp CLI|ENOENT/.test(m) ? `${m}. The Amp CLI binary is missing: run \`npm rebuild @ampcode/cli\` (or \`npm install -g @ampcode/cli\`) and restart.` : m };
  }
}

const models = async () => [
  { id: "smart", label: "Smart" },
  { id: "rush", label: "Rush" },
  { id: "deep", label: "Deep" },
];

export const amp: AgentProvider = { id: "amp", systemPrompt: "prepend", label: "Amp", run, models,
  importSources: [{ label: "Amp login", from: ".local/share/amp/secrets.json", to: "data/amp/secrets.json" }] };
