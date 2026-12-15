import type { Engine } from "./types.js";
import { claude } from "./claude.js";
import { pi } from "./pi.js";
import { codex } from "./codex.js";
import { opencode } from "./opencode.js";
import { copilot } from "./copilot.js";

// Add new engines here — nothing else in the app needs to change.
export const engines: Engine[] = [claude, pi, codex, opencode, copilot].sort((a, b) =>
  a.label.localeCompare(b.label),
);

export const getEngine = (id: string) => engines.find((p) => p.id === id);
