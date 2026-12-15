import type { AgentProvider } from "./types.js";
import { claude } from "./claude.js";
import { pi } from "./pi.js";
import { codex } from "./codex.js";
import { opencode } from "./opencode.js";
import { amp } from "./amp.js";
import { gemini } from "./gemini.js";
import { copilot } from "./copilot.js";

// Add new providers here — nothing else in the app needs to change.
export const providers: AgentProvider[] = [claude, pi, codex, opencode, amp, gemini, copilot].sort((a, b) =>
  a.label.localeCompare(b.label),
);

export const getProvider = (id: string) => providers.find((p) => p.id === id);
