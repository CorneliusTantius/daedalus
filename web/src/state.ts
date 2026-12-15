import { signal, computed } from '@preact/signals';

export type ChatEvent =
  | { type: 'user'; text: string }
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string; detail?: string }
  | { type: 'error'; message: string }
  | { type: 'done' };
export interface ChatInfo { id: string; title: string; updatedAt: number; running: boolean; agent: { id: string; name: string } }
// cwd: '' = global workspace, '~' = home, else one of the workspaces; connectors/skills: allowed ids, null = every enabled one
export interface Agent { id: string; name: string; provider: string; model: string; thinking: string; systemPrompt: string; cwd: string; connectors: string[] | null; skills: string[] | null }
export interface Settings { cwd: string; workspaces: string[]; defaultAgent: string; agents: Agent[] }

// UI state only; the backend owns everything authoritative.
export const chats = signal<ChatInfo[]>([]);
export const chatId = signal<string | null>(null);
export const events = signal<ChatEvent[]>([]);
export const running = signal(false);
export const conn = signal<'connecting' | 'open' | 'disconnected'>('connecting');
export const settings = signal<Settings>({ cwd: '', workspaces: [], defaultAgent: 'daedalus', agents: [] });
export interface Provider { id: string; label: string; hasKey?: boolean; thinkingLevels: string[]; connectors: boolean; systemPrompt: "replace" | "prepend"; env: Record<string, string>; auth: { account?: string; key?: { label: string; hint: string } }; hasCatalog: boolean; subKeys: number; canProbe: boolean; endpoints?: { name: string; baseUrl: string; hasKey: boolean; api: string; headers: Record<string, string>; models: string[] }[]; login?: null | { loggedIn: boolean }; import: { found: { label: string; from: string }[]; imported: boolean } }
export const providers = signal<Provider[]>([]);
export const chatMeta = signal<{ agent?: { id: string; name: string }; provider?: string; model?: string; thinking?: string }>({});
export const settingsTab = signal('workspaces');
export const drawer = signal(false);
export const modalOpen = signal(false);
export interface Connector { id: string; name: string; enabled: boolean; type: 'stdio' | 'http'; command: string; args: string[]; env: Record<string, string>; url: string; headers: Record<string, string> }
export const connectors = signal<Connector[]>([]);
export interface Skill { id: string; description: string; body: string; enabled: boolean }
export const skills = signal<Skill[]>([]);
export const memory = signal('');
export type Schedule = { kind: 'interval'; minutes: number } | { kind: 'daily'; time: string; days: number[] };
export interface Routine { id: string; name: string; agent: string; prompt: string; schedule: Schedule; enabled: boolean; lastRun?: number; lastChat?: string; lastError?: string }
export const routines = signal<Routine[]>([]);
export const oauthIds = signal<string[]>([]);
// What fills the main area: the chat, or one of the list screens. Leaving a screen with unsaved edits asks first.
export type View = 'chat' | 'agents' | 'connectors' | 'skills' | 'memory' | 'routines';
export const view = signal<View>('chat');
export const guard = { dirty: false };
export function go(v: View) {
  if (guard.dirty && !confirm('Discard unsaved changes?')) return false;
  guard.dirty = false; view.value = v;
  return true;
}
export const notice = signal('');

export class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export async function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const r = await fetch('/api' + path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) {
    const j = await r.json().catch(() => null);
    throw new HttpError(r.status, j?.error ?? 'HTTP ' + r.status);
  }
  return r.status === 204 || r.status === 202 ? (undefined as T) : r.json().catch(() => undefined as T);
}

let poll: ReturnType<typeof setInterval> | undefined;
let es: EventSource | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;

function apply(ev: ChatEvent) {
  events.value = [...events.value, ev];
  if (ev.type === 'user') running.value = true;
  else if (ev.type === 'done' || ev.type === 'error') running.value = false;
  if (ev.type !== 'text' && ev.type !== 'tool') refreshChats().catch(() => {});
}

function stream(id: string) {
  es?.close();
  clearTimeout(retry);
  conn.value = 'connecting';
  // after= is the count received so far, so reconnects never duplicate.
  es = new EventSource(`/api/chats/${id}/stream?after=${events.value.length}`);
  const cur = es;
  cur.onopen = () => { conn.value = 'open'; };
  cur.onmessage = (m) => { try { apply(JSON.parse(m.data)); } catch { /* ignore malformed */ } };
  cur.onerror = () => {
    cur.close();
    conn.value = 'disconnected';
    retry = setTimeout(() => chatId.value === id && stream(id), 2000);
  };
}

export async function openChat(id: string) {
  es?.close();
  clearTimeout(retry);
  chatId.value = id;
  events.value = [];
  const c = await api<{ events: ChatEvent[]; running: boolean; agent?: { id: string; name: string }; provider?: string; model?: string; thinking?: string }>(`/chats/${id}`);
  if (chatId.value !== id) return;
  chatMeta.value = { agent: c.agent, provider: c.provider, model: c.model, thinking: c.thinking };
  events.value = c.events;
  running.value = c.running;
  stream(id);
}

export async function refreshChats() {
  chats.value = await api<ChatInfo[]>('/chats');
}

export async function renameChat(id: string, title: string) {
  await api(`/chats/${id}`, 'PATCH', { title });
  await refreshChats();
}

// Returns an error message, or '' on success.
export async function deleteChat(id: string): Promise<string> {
  try { await api(`/chats/${id}`, 'DELETE'); } catch (e) {
    return e instanceof HttpError && e.status === 409 ? 'Chat is running; stop it first.' : (e as Error).message;
  }
  await refreshChats();
  if (chatId.value === id) {
    if (chats.value.length) await openChat(chats.value[0].id); else await newChat();
  }
  return '';
}

export async function newChat(agent?: string) {
  const s = settings.value;
  const { id } = await api<{ id: string }>('/chats', 'POST', { agent: agent || s.defaultAgent || undefined });
  await refreshChats();
  await openChat(id);
}

export async function init() {
  try {
    const [, s, p, c, k, mem, rt, oa] = await Promise.all([refreshChats(), api<Settings>('/settings'), api('/providers'), api<Connector[]>('/connectors'), api<Skill[]>('/skills'), api<{ text: string }>('/memory'), api<Routine[]>('/routines'), api<string[]>('/oauth')]);
    settings.value = s; providers.value = p; connectors.value = c; skills.value = k; memory.value = mem.text; routines.value = rt; oauthIds.value = oa;
    if (chats.value.length) await openChat(chats.value[0].id); else await newChat();
    if (!poll) poll = setInterval(() => refreshChats().catch(() => {}), 10000);
  } catch (e) {
    notice.value = String((e as Error).message);
  }
}


export async function send(prompt: string) {
  const id = chatId.value;
  if (!id) return;
  try {
    await api(`/chats/${id}/messages`, 'POST', { prompt });
    notice.value = '';
    refreshChats().catch(() => {});
  } catch (e) { notice.value = (e as Error).message; }
}

export const stop = () => chatId.value && api(`/chats/${chatId.value}/stop`, 'POST').catch(() => {});

export async function importLogin(id: string) {
  await api(`/providers/${id}/import`, 'POST', {});
  providers.value = await api<Provider[]>('/providers');
}

export async function setApiKey(id: string, apiKey: string) {
  await api(`/providers/${id}`, 'PUT', { apiKey });
  providers.value = await api<Provider[]>('/providers');
}

export const loadModels = (id: string) =>
  api<{ models: { id: string; label: string }[]; error?: string }>(`/providers/${id}/models`);

export function ago(t: number) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  return Math.floor(s / 86400) + 'd';
}

export async function reloadProviders() {
  providers.value = await api<Provider[]>('/providers');
}

export async function saveSkills(list: Skill[]) {
  skills.value = await api<Skill[]>('/skills', 'PUT', { skills: list });
}

export async function saveConnectors(list: Connector[]) {
  connectors.value = await api<Connector[]>('/connectors', 'PUT', { connectors: list });
}

export async function saveSettings(s: Settings) {
  await api('/settings', 'PUT', s);
  settings.value = await api<Settings>('/settings');
}

export interface EndpointBody { name: string; baseUrl: string; apiKey: string; api: string; headers: Record<string, string>; models: string[] }
export async function saveProviderConfig(id: string, env: Record<string, string>, endpoints?: EndpointBody[]) {
  await api(`/providers/${id}/config`, 'PUT', endpoints ? { env, endpoints } : { env });
}

// Group consecutive text events into one bubble.
export type Item = { kind: 'user' | 'bot' | 'tool' | 'err'; text: string };
export const items = computed<Item[]>(() => {
  const out: Item[] = [];
  for (const e of events.value) {
    if (e.type === 'text') {
      const l = out[out.length - 1];
      if (l?.kind === 'bot') l.text += e.text; else out.push({ kind: 'bot', text: e.text });
    } else if (e.type === 'user') out.push({ kind: 'user', text: e.text });
    else if (e.type === 'tool') out.push({ kind: 'tool', text: e.name + (e.detail ? ': ' + e.detail : '') });
    else if (e.type === 'error') out.push({ kind: 'err', text: e.message });
  }
  return out;
});

export const startLogin = (id: string) => api<{ url: string }>(`/providers/${id}/login`, 'POST', {});
export const submitLoginCode = (id: string, code: string) => api(`/providers/${id}/login/code`, 'POST', { code });
export const cancelLogin = (id: string) => api(`/providers/${id}/login`, 'DELETE');
export async function logoutProvider(id: string) {
  await api(`/providers/${id}/logout`, 'POST', {});
  await reloadProviders();
}

export interface CatalogEntry { id: string; name: string; configured: boolean; source: string; hasKey: boolean }
export const loadCatalog = (id: string) => api<CatalogEntry[]>(`/providers/${id}/catalog`);
export const setSubKey = (id: string, sub: string, apiKey: string) => api(`/providers/${id}/keys/${encodeURIComponent(sub)}`, 'PUT', { apiKey });
export const probeEndpoint = (id: string, body: { name: string; baseUrl: string; apiKey: string; api: string }) =>
  api<{ ok: boolean; message: string }>(`/providers/${id}/test`, 'POST', body);

export async function saveMemory(text: string) {
  memory.value = (await api<{ text: string }>('/memory', 'PUT', { text })).text;
}

export async function saveRoutines(list: Routine[]) {
  routines.value = await api<Routine[]>('/routines', 'PUT', { routines: list });
}

export async function runRoutine(id: string) {
  const { chat } = await api<{ chat: string }>(`/routines/${id}/run`, 'POST');
  routines.value = await api<Routine[]>('/routines');
  await refreshChats();
  return chat;
}

// Opens the provider's sign-in page, then waits (up to 3 minutes) for the server to report the tokens.
export async function oauthSignIn(id: string, clientId: string, clientSecret: string) {
  const { url } = await api<{ url: string }>(`/connectors/${id}/oauth/start`, 'POST', { clientId, clientSecret });
  window.open(url, '_blank');
  for (let i = 0; i < 90; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    oauthIds.value = await api<string[]>('/oauth');
    if (oauthIds.value.includes(id)) return;
  }
  throw new Error('Sign-in did not finish');
}

export async function oauthSignOut(id: string) {
  await api(`/connectors/${id}/oauth`, 'DELETE');
  oauthIds.value = await api<string[]>('/oauth');
}
