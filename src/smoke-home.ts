// Imported first by smoke.ts: core/paths.ts reads the home folder at import time, so it must be swapped before that.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "daedalus-smoke-"));
process.env.HOME = process.env.USERPROFILE = home; // USERPROFILE is what Windows uses
process.on("exit", () => rmSync(home, { recursive: true, force: true }));
