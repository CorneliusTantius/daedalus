import { randomBytes, createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConnectors, type Connector } from "../core/config.js";
import { DATA, dataDir } from "../core/paths.js";

// OAuth sign-in for remote (http) MCP connectors: discovery, optional dynamic client registration, PKCE, refresh.
// Tokens live in ~/.daedalus/data/oauth.json (mode 600), apart from config.json.
interface Tokens { access: string; refresh?: string; expires?: number }
interface Entry { tokenUrl: string; redirect: string; clientId: string; clientSecret?: string; tokens?: Tokens }
const file = () => (dataDir("."), join(DATA, "oauth.json"));
const read = (): Record<string, Entry> => { try { return existsSync(file()) ? JSON.parse(readFileSync(file(), "utf8")) : {}; } catch { return {}; } };
const write = (d: Record<string, Entry>) => writeFileSync(file(), JSON.stringify(d, null, 2), { mode: 0o600 });

export const signedInIds = () => Object.entries(read()).filter(([, e]) => e.tokens).map(([id]) => id);
export const signOut = (id: string) => { const d = read(); delete d[id]; write(d); };

const pending = new Map<string, { id: string; verifier: string; redirect: string; resource: string; exp: number }>();
const b64 = (b: Buffer) => b.toString("base64url");
const getJson = async (url: string) => { try { const r = await fetch(url); return r.ok ? await r.json() : undefined; } catch { return undefined; } };
const form = (o: Record<string, string | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v) as [string, string][]);

async function post(url: string, body: URLSearchParams) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body });
  const t: any = await r.json().catch(() => ({}));
  const access = t.access_token ?? t.authed_user?.access_token;
  if (!r.ok || !access) throw new Error(`token request failed: ${t.error_description ?? t.error ?? r.status}`);
  return { access, refresh: t.refresh_token ?? t.authed_user?.refresh_token, expires: t.expires_in ? Date.now() + Number(t.expires_in) * 1000 : undefined } as Tokens;
}

/** Starts a sign-in; returns the URL the user must open. redirect is where the provider sends the browser back. */
export async function startOAuth(c: Connector, redirect: string, clientId?: string, clientSecret?: string) {
  if (c.type !== "http" || !c.url) throw new Error("only remote connectors can sign in with OAuth");
  const u = new URL(c.url);
  const prm = (await getJson(`${u.origin}/.well-known/oauth-protected-resource${u.pathname === "/" ? "" : u.pathname}`)) ?? (await getJson(`${u.origin}/.well-known/oauth-protected-resource`));
  const issuer = new URL(prm?.authorization_servers?.[0] ?? u.origin);
  const meta = (await getJson(`${issuer.origin}/.well-known/oauth-authorization-server${issuer.pathname === "/" ? "" : issuer.pathname}`)) ?? (await getJson(`${issuer.origin}/.well-known/openid-configuration`));
  if (!meta?.authorization_endpoint || !meta?.token_endpoint) throw new Error("this server does not advertise OAuth sign-in");
  const old = read()[c.id];
  clientId = clientId?.trim() || (old?.redirect === redirect ? old.clientId : undefined); // a registered client is tied to its redirect URL
  if (!clientId) {
    if (!meta.registration_endpoint) throw new Error("this server needs a Client ID (it does not allow automatic registration)");
    const r = await fetch(meta.registration_endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Daedalus", redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || !j.client_id) throw new Error(`client registration failed: ${j.error_description ?? j.error ?? r.status}`);
    clientId = j.client_id as string;
  }
  const d = read();
  d[c.id] = { tokenUrl: meta.token_endpoint, redirect, clientId: clientId!, clientSecret: clientSecret?.trim() || (old?.clientId === clientId ? old.clientSecret : undefined) };
  write(d);
  const verifier = b64(randomBytes(32)), state = b64(randomBytes(16));
  for (const [k, v] of pending) if (v.exp < Date.now()) pending.delete(k);
  pending.set(state, { id: c.id, verifier, redirect, resource: c.url, exp: Date.now() + 10 * 60_000 });
  const a = new URL(meta.authorization_endpoint);
  for (const [k, v] of Object.entries({ response_type: "code", client_id: clientId!, redirect_uri: redirect, state, code_challenge: b64(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256", resource: c.url, ...(prm?.scopes_supported ? { scope: prm.scopes_supported.join(" ") } : {}) })) a.searchParams.set(k, v as string);
  return a.toString();
}

export async function finishOAuth(state: string, code: string) {
  const p = pending.get(state);
  if (!p || p.exp < Date.now()) throw new Error("this sign-in link expired; start again");
  pending.delete(state);
  const e = read()[p.id];
  if (!e) throw new Error("unknown connector");
  const tokens = await post(e.tokenUrl, form({ grant_type: "authorization_code", code, redirect_uri: p.redirect, client_id: e.clientId, client_secret: e.clientSecret, code_verifier: p.verifier, resource: p.resource }));
  // read again: the file may have changed while we waited, and a stale copy would bring back deleted entries
  const d = read(), now = d[p.id];
  if (!now || now.clientId !== e.clientId || now.tokenUrl !== e.tokenUrl) throw new Error("the connector changed during sign-in; start again");
  now.tokens = tokens;
  write(d);
}

/** Adds a Bearer header to signed-in remote connectors, refreshing an expired token first. Never throws: a failed refresh just leaves the connector as configured. */
export async function withOAuth(list: Connector[]) {
  const d = read();
  return Promise.all(list.map(async (c) => {
    const e = d[c.id];
    if (c.type !== "http" || !e?.tokens) return c;
    try {
      if (e.tokens.expires && e.tokens.expires < Date.now() + 60_000 && e.tokens.refresh) {
        const old = e.tokens.refresh;
        const t = await post(e.tokenUrl, form({ grant_type: "refresh_token", refresh_token: old, client_id: e.clientId, client_secret: e.clientSecret, resource: c.url }));
        const now = read(), cur = now[c.id]; // read again: signing out during the request must stick
        if (!cur?.tokens) return c;
        if (cur.tokens.refresh === old) { cur.tokens = { ...t, refresh: t.refresh ?? old }; write(now); }
        e.tokens = cur.tokens;
      }
    } catch (x) { console.error(`oauth refresh for ${c.id}: ${(x as Error).message}`); }
    return { ...c, headers: { ...c.headers, Authorization: `Bearer ${e.tokens.access}` } };
  }));
}

export const connectorById = (id: string) => loadConnectors().find((c) => c.id === id);
