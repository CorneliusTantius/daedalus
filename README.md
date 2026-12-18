# Daedalus

A personal agent server with a web chat UI. You talk to one lead agent per workspace (a project folder with its own model and memory; every connector and skill works everywhere); it can fire one-off subagents (another role, such as a researcher) for side work and get their answer back. Accounts: a Claude or ChatGPT plan, GitHub Copilot, or API keys and your own endpoints (LiteLLM, OpenRouter, ...). Also routines (scheduled runs).

## Start

```sh
npm install
npm start
```

`npm start` builds the web UI, starts the server in the background on http://127.0.0.1:20100 and shows a menu: `T` Tailscale serve on/off, `S` install or remove the systemd user service (on Linux with systemd: starts at boot, restarts after a crash), `R` restart, `H` hide (server keeps running), `Q` stop. With the service installed, the menu starts, stops and restarts it through `systemctl --user`.

For development, `npm run dev` rebuilds and reloads on changes. Check types with `npm run typecheck`.

## Data

Everything lives in `~/.daedalus`:

- `config.json`: settings, including `port`, `host` and API keys
- `daedalus.log`, `daedalus.pid`: server log and process id (no pid file when the systemd service runs it)
- `accounts/<id>/`: each model account's own logins, sessions and settings
- `data/`: chats, routines, memory, skills, OAuth tokens

## Source layout

- `src/cli.ts`: the `npm start` menu
- `src/server.ts`: HTTP server and API
- `src/smoke.ts`: smoke test (`npx tsx src/smoke.ts`; it makes its own temp HOME, so real data is untouched)
- `src/core/`: chats, config, data paths
- `src/accounts/`: one adapter per model account (Claude, ChatGPT, Copilot, API keys); the contract is `types.ts`, the list is `registry.ts`
- `src/features/`: memory, OAuth, routines, skills, subagents

The web UI is in `web/`, with its screens in `web/src/pages/`.
