import type { RunOptions } from "./types.js";

// Fallback for SDKs that cannot replace their system prompt: our prompt leads the chat's first message.
// shortcut: the SDK's own prompt still exists underneath; only use when the SDK offers no override.
export const withSystemPrompt = (o: RunOptions) =>
  o.systemPrompt && !o.session ? `${o.systemPrompt}\n\n---\n\n${o.prompt}` : o.prompt;
