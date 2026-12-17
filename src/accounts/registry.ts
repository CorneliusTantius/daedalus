import type { Account } from "./types.js";
import { claude } from "./claude.js";
import { codex } from "./codex.js";
import { copilot } from "./copilot.js";
import { pi } from "./pi.js";

// Every account the app can use, in the order Settings shows them. Add new ones here; nothing else needs to change.
export const accounts: Account[] = [claude, codex, copilot, pi];

export const getAccount = (id: string) => accounts.find((a) => a.id === id);
