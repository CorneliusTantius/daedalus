import { signal, computed } from '@preact/signals';
import { toastError } from './toast';
import { askConfirm } from './confirm';

export type ChatEvent =
  | { type: 'user'; text: string }
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string; detail?: string }
  | { type: 'toolError'; detail: string } // only the server-side review reads these
  | { type: 'error'; message: string }
  | { type: 'context'; used: number; window: number }
  | { type: 'compacted' }
  | { type: 'learned'; text: string }
  | { type: 'done' };
export interface ChatInfo { id: string; title: string; updatedAt: number; running: boolean; agent: { id: string; name: string } }
// A workspace: a folder ('~' = home), its model, and which connectors and skills it may use (null = every enabled one); it has its own memory.
// A role (lead, coder, reviewer...) is who does the work, shared by all workspaces; a workspace can give each role its own model and thinking (overrides). An agent is one role in one workspace, derived by the server (id "<workspace>-<role>").
export interface Workspace { id: string; name: string; path: string; model: string; thinking: string; overrides: Record<string, Run>; prompt: string; connectors: string[] | null; skills: string[] | null }
// model: a model reference, "<account>:<model id>" (empty model id = the account's default)
export interface Run { model: string; thinking: string }
export interface Role { id: string; name: string; description: string; systemPrompt: string }
export interface Agent { id: string; name: string; description: string; workspace: string; role: string; model: string; thinking: string; systemPrompt: string; cwd: string; connectors: string[] | null; skills: string[] | null }
export interface Settings { roles: Role[]; workspaces: Workspace[]; defaultWorkspace: string; defaultAgent: string; agents: Agent[] }

// UI state only; the backend owns everything authoritative.
export const chats = signal<ChatInfo[]>([]);
export const chatId = signal<string | null>(null);
export const events = signal<ChatEvent[]>([]);
export const running = signal(false);
export const conn = signal<'connecting' | 'open' | 'disconnected'>('connecting');
export const settings = signal<Settings>({ roles: [], workspaces: [], defaultWorkspace: '', defaultAgent: '', agents: [] });
export interface Account { id: string; label: string; hasKey?: boolean; thinkingLevels: string[]; connectors: boolean; systemPrompt: "replace" | "prepend"; env: Record<string, string>; auth: { account?: string; key?: { label: string; hint: string } }; hasCatalog: boolean; subKeys: number; canProbe: boolean; endpoints?: { name: string; baseUrl: string; hasKey: boolean; api: string; headers: Record<string, string>; models: string[] }[]; login?: null | { loggedIn: boolean }; import: { found: { label: string; from: string }[]; imported: boolean } }
export const accounts = signal<Account[]>([]);
export const accountOf = (ref: string) => { const i = ref.indexOf(':'); return accounts.value.find((a) => a.id === ref.slice(0, i)); };
export const modelOf = (ref: string) => ref.slice(ref.indexOf(':') + 1);
export const chatMeta = signal<{ id?: string; agent?: { id: string; name: string }; model?: string; thinking?: string }>({});
export const settingsTab = signal('');
export const drawer = signal(false);
export interface Connector { id: string; name: string; enabled: boolean; type: 'stdio' | 'http'; command: string; args: string[]; env: Record<string, string>; url: string; headers: Record<string, string> }
export const connectors = signal<Connector[]>([]);
export interface Skill { id: string; description: string; body: string; enabled: boolean }
export const skills = signal<Skill[]>([]);
export const memory = signal('');
export type Schedule = { kind: 'interval'; minutes: number } | { kind: 'daily'; time: string; days: number[] };
export interface Routine { id: string; name: string; agent: string; prompt: string; schedule: Schedule; enabled: boolean; lastRun?: number; lastChat?: string; lastError?: string }
export const routines = signal<Routine[]>([]);
export const oauthIds = signal<string[]>([]);
export const LANES = [['working', 'Working'], ['review', 'Needs you'], ['done', 'Done']] as const;
export type Lane = (typeof LANES)[number][0];
export interface Task { id: string; title: string; description: string; lane: Lane; agent: string; repos: string[]; chat?: string; chats: string[]; comments: { by: string; text: string; at: number }[]; error?: string; warn?: string; workdir?: string; origin?: string; createdAt: number }
export const tasks = signal<Task[]>([]);
// What fills the main area: the chat, or one of the list screens. Leaving a screen with unsaved edits asks first.
export type View = 'chat' | 'routines' | 'tasks' | 'settings';
// Settings is one screen; its sections are picked with pills
export type Section = 'accounts' | 'workspaces' | 'connectors' | 'skills' | 'memory';
export const section = signal<Section>('accounts');
export const view = signal<View>('chat');
export const guard = { dirty: false };
export async function go(v: View) {
  // nothing to ask: switch in this same tick, without an await in between
  if (guard.dirty && !(await askConfirm('Discard unsaved changes?'))) return false;
  guard.dirty = false; view.value = v;
  return true;
}
export class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export async function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const r = await fetch('/api' + path, {
    method,
    headers: { 'x-daedalus-ui': '1', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, // the header marks requests from this page: only they may approve a card into Concluded
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) {
    const j = await r.json().catch(() => null);
    throw new HttpError(r.status, j?.error ?? 'HTTP ' + r.status);
  }
  return r.status === 204 || r.status === 202 ? (undefined as T) : r.json().catch(() => undefined as T);
}

let poll: ReturnType<typeof setInterval> | undefined, boardPoll: ReturnType<typeof setInterval> | undefined;
let es: EventSource | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;

function apply(ev: ChatEvent) {
  events.value = [...events.value, ev];
  if (ev.type === 'user') running.value = true;
  else if (ev.type === 'done' || ev.type === 'error') running.value = false;
  if (ev.type !== 'text' && ev.type !== 'tool' && ev.type !== 'toolError') refreshChats().catch(() => {});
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
  chatId.value = id; // the old chat stays on screen until the new one arrives, then they swap together
  const c = await api<{ events: ChatEvent[]; running: boolean; agent?: { id: string; name: string }; model?: string; thinking?: string }>(`/chats/${id}`);
  if (chatId.value !== id) return;
  chatMeta.value = { id, agent: c.agent, model: c.model, thinking: c.thinking };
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

// false until the first load has settled: drawing earlier shows chats before the workspaces that group them
export const booted = signal(false);

export async function init() {
  try {
    const [, s, p, c, k, mem, rt, oa, tk] = await Promise.all([refreshChats(), api<Settings>('/settings'), api('/accounts'), api<Connector[]>('/connectors'), api<Skill[]>('/skills'), api<{ text: string }>('/memory'), api<Routine[]>('/routines'), api<string[]>('/oauth'), api<Task[]>('/tasks')]);
    settings.value = s; accounts.value = p; connectors.value = c; skills.value = k; memory.value = mem.text; memoryWs.value = s.defaultWorkspace; routines.value = rt; oauthIds.value = oa; tasks.value = tk;
    if (chats.value.length) await openChat(chats.value[0].id); else await newChat();
    if (!poll) poll = setInterval(() => { if (document.hidden) return; refreshChats().catch(() => {}); reloadTasks().catch(() => {}); }, 10000);
    // the board changes on its own while agents hand cards on, so it refreshes faster
    if (!boardPoll) boardPoll = setInterval(() => { if (!document.hidden && view.value === 'tasks') Promise.all([refreshChats(), reloadTasks()]).catch(() => {}); }, 3000);
  } catch (e) {
    toastError(e);
  } finally {
    booted.value = true;
  }
}


export async function send(prompt: string) {
  const id = chatId.value;
  if (!id) return;
  try {
    await api(`/chats/${id}/messages`, 'POST', { prompt });
    refreshChats().catch(() => {});
  } catch (e) { toastError(e); }
}

export const stop = () => chatId.value && api(`/chats/${chatId.value}/stop`, 'POST').catch(() => {});

export async function importLogin(id: string) {
  await api(`/accounts/${id}/import`, 'POST', {});
  accounts.value = await api<Account[]>('/accounts');
}

export async function setApiKey(id: string, apiKey: string) {
  await api(`/accounts/${id}`, 'PUT', { apiKey });
  accounts.value = await api<Account[]>('/accounts');
}

export const loadModels = (id: string) =>
  api<{ models: { id: string; label: string }[]; error?: string }>(`/accounts/${id}/models`);
// every model of every connected account
export interface ModelRef { ref: string; label: string; account: string; accountLabel: string }
export const loadAllModels = () => api<ModelRef[]>('/models');
// plan limits of one account; null when it has none or is signed out
export interface Usage { plan?: string; limits: { label: string; used: number; resetsAt?: number; detail?: string }[] }
export const loadUsage = (id: string) => api<Usage | null>(`/accounts/${id}/usage`);

export function ago(t: number) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  return Math.floor(s / 86400) + 'd';
}

export async function reloadAccounts() {
  accounts.value = await api<Account[]>('/accounts');
}

export async function saveSkills(list: Skill[]) {
  skills.value = await api<Skill[]>('/skills', 'PUT', { skills: list });
}

export async function saveConnectors(list: Connector[]) {
  connectors.value = await api<Connector[]>('/connectors', 'PUT', { connectors: list });
  oauthIds.value = await api<string[]>('/oauth'); // removed connectors are signed out
}

// roles and workspaces are replaced as given; agents are derived by the server
export async function saveSettings(s: Pick<Settings, 'roles' | 'workspaces' | 'defaultWorkspace'>) {
  await api('/settings', 'PUT', s);
  settings.value = await api<Settings>('/settings');
}

export interface EndpointBody { name: string; baseUrl: string; apiKey: string; api: string; headers: Record<string, string>; models: string[] }
export async function saveProviderConfig(id: string, env: Record<string, string>, endpoints?: EndpointBody[]) {
  await api(`/accounts/${id}/config`, 'PUT', endpoints ? { env, endpoints } : { env });
}

// Group consecutive text events into one bubble.
export type Item = { kind: 'user' | 'bot' | 'tool' | 'err' | 'note'; text: string };
export const items = computed<Item[]>(() => {
  const out: Item[] = [];
  for (const e of events.value) {
    if (e.type === 'text') {
      const l = out[out.length - 1];
      if (l?.kind === 'bot') l.text += e.text; else out.push({ kind: 'bot', text: e.text });
    } else if (e.type === 'user') out.push({ kind: 'user', text: e.text });
    else if (e.type === 'tool') out.push({ kind: 'tool', text: e.name + (e.detail ? ': ' + e.detail : '') });
    else if (e.type === 'error') out.push({ kind: 'err', text: e.message });
    else if (e.type === 'learned') out.push({ kind: 'note', text: 'Learned ' + e.text });
    else if (e.type === 'compacted') out.push({ kind: 'note', text: 'Earlier messages were summarised to free up context' });
  }
  return out;
});

export const startLogin = (id: string) => api<{ url: string; code?: string }>(`/accounts/${id}/login`, 'POST', {});
export const submitLoginCode = (id: string, code: string) => api(`/accounts/${id}/login/code`, 'POST', { code });
export const cancelLogin = (id: string) => api(`/accounts/${id}/login`, 'DELETE');
export async function logoutAccount(id: string) {
  await api(`/accounts/${id}/logout`, 'POST', {});
  await reloadAccounts();
}

export interface CatalogEntry { id: string; name: string; configured: boolean; source: string; hasKey: boolean }
export const loadCatalog = (id: string) => api<CatalogEntry[]>(`/accounts/${id}/catalog`);
export const setSubKey = (id: string, sub: string, apiKey: string) => api(`/accounts/${id}/keys/${encodeURIComponent(sub)}`, 'PUT', { apiKey });
export const probeEndpoint = (id: string, body: { name: string; baseUrl: string; apiKey: string; api: string }) =>
  api<{ ok: boolean; message: string }>(`/accounts/${id}/test`, 'POST', body);

// Memory belongs to one workspace; memoryWs is the one the Memory screen shows.
export const memoryWs = signal('');
export async function loadMemory(ws: string) {
  memory.value = (await api<{ text: string }>(`/memory?workspace=${encodeURIComponent(ws)}`)).text;
  memoryWs.value = ws;
}
export interface Learned { id: string; kind: string; target: string; why: string; createdAt: number; text: string }
export const loadLearned = () => api<Learned[]>('/learned');
export const undoLearn = (id: string) => api<Learned[]>(`/learned/${id}/undo`, 'POST');
export async function saveMemory(text: string) {
  memory.value = (await api<{ text: string }>(`/memory?workspace=${encodeURIComponent(memoryWs.value)}`, 'PUT', { text })).text;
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

// Board edits show at once and are saved in the background; a failure reloads the server's copy.
// A card entering Working starts a chat on the server, so changes that may do that reload the tasks and chats.
const reloadTasks = async () => { tasks.value = await api<Task[]>('/tasks'); };
export async function addTask(title: string, agent = '') {
  tasks.value = [...tasks.value, await api<Task>('/tasks', 'POST', { title, agent })];
  await Promise.all([reloadTasks(), refreshChats()]);
}
export async function updateTask(id: string, patch: Partial<Pick<Task, 'title' | 'description' | 'lane' | 'agent' | 'repos'>>) {
  const cur = tasks.value.find((t) => t.id === id);
  if (!cur) return;
  const next = { ...cur, ...patch };
  tasks.value = patch.lane && patch.lane !== cur.lane ? [...tasks.value.filter((t) => t.id !== id), next] : tasks.value.map((t) => (t.id === id ? next : t));
  try { await api(`/tasks/${id}`, 'PATCH', patch); if (patch.lane && patch.lane !== cur.lane || patch.agent !== undefined && patch.agent !== cur.agent) await Promise.all([reloadTasks(), refreshChats()]); } catch (e) { await reloadTasks(); throw e; }
}
export async function removeTask(id: string) {
  tasks.value = tasks.value.filter((t) => t.id !== id);
  try { await api(`/tasks/${id}`, 'DELETE'); } catch (e) { await reloadTasks(); throw e; }
}
export async function commentTask(id: string, text: string) {
  await api(`/tasks/${id}/comments`, 'POST', { text });
  await reloadTasks();
}
export async function runTaskNow(id: string) {
  await api(`/tasks/${id}/run`, 'POST');
  await Promise.all([reloadTasks(), refreshChats()]);
}
export const getRepos = (agent: string) => api<{ root: string; repos: string[] }>(`/repos?agent=${encodeURIComponent(agent)}`);

