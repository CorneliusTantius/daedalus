import { md } from './md';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  chats, chatId, chatMeta, running, conn, settings, providers, modalOpen, notice, items, drawer, newAgent, settingsTab,
  init, openChat, newChat, send, stop, saveSettings, saveProviderConfig, reloadProviders, renameChat, deleteChat, setApiKey, loadModels, importLogin, ago, startLogin, submitLoginCode, cancelLogin, logoutProvider,
  type Agent, type Provider,
} from './state';

function Sidebar() {
  const [editing, setEditing] = useState<string | null>(null);
  const [err, setErr] = useState('');
  return (
    <aside class={drawer.value ? 'side open' : 'side'} aria-label="Chats">
      <div class="inline">
        <button class="btn primary" type="button" onClick={() => { drawer.value = false; newChat(); }}>New chat</button>
        <select aria-label="Agent for new chat" value={newAgent.value || settings.value.defaultAgent} onChange={(e) => (newAgent.value = e.currentTarget.value)}>
          {settings.value.agents.map((a) => <option value={a.id}>{a.name}</option>)}
        </select>
      </div>
      {err && <div class="note err" role="alert">{err}</div>}
      <ul>
        {chats.value.map((c) => (
          <li class={c.id === chatId.value ? 'cur' : ''}>
            {editing === c.id ? (
              <input aria-label="Chat title" autofocus defaultValue={c.title}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setEditing(null);
                  if (e.key === 'Enter') { const t = e.currentTarget.value.trim(); setEditing(null); if (t) renameChat(c.id, t).catch((x) => setErr(x.message)); }
                }}
                onBlur={() => setEditing(null)} />
            ) : (
              <button class="item" type="button" onClick={() => { drawer.value = false; openChat(c.id); }}>
                {c.running && <span class="dot" role="img" aria-label="running" />}
                <span class="t">{c.title || 'Untitled'}</span>
                <span class="hint">{ago(c.updatedAt)}</span>
              </button>
            )}
            <button class="ico" type="button" aria-label="Rename" title="Rename" onClick={() => setEditing(c.id)}>✎</button>
            <button class="ico" type="button" aria-label="Delete" title="Delete" onClick={async () => {
              if (!confirm(`Delete "${c.title || 'Untitled'}"?`)) return;
              setErr(await deleteChat(c.id));
            }}>🗑</button>
          </li>
        ))}
      </ul>
    </aside>
  );
}

function Header() {
  const hint = conn.value === 'open' || !chatId.value ? '' : conn.value === 'connecting' ? 'connecting…' : 'disconnected';
  const m = chatMeta.value;
  const label = [m.agent?.name, [providers.value.find((p) => p.id === m.provider)?.label ?? m.provider, m.model, m.thinking].filter(Boolean).join(' · ')].filter(Boolean).join('  ');
  return (
    <header>
      <button class="btn burger" type="button" aria-label="Chats" onClick={() => (drawer.value = !drawer.value)}>☰</button>
      <h1>Daedalus</h1>
      {label && <span class="hint">{label}</span>}
      {hint && <span class="hint" role="status">{hint}</span>}
      <button class="btn" type="button" aria-haspopup="dialog" onClick={() => (modalOpen.value = true)}>⚙ Settings</button>
    </header>
  );
}

function Log() {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const list = items.value;
  useLayoutEffect(() => {
    const el = ref.current!;
    if (stick.current) el.scrollTop = el.scrollHeight;
  }, [list, chatId.value]);
  useEffect(() => { stick.current = true; }, [chatId.value]);
  return (
    <div class="log" ref={ref} role="log" aria-live="polite" aria-label="Conversation"
      onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
      {list.map((i) => (
        i.kind === 'bot'
          ? <div class="msg bot md" dangerouslySetInnerHTML={{ __html: md(i.text) }} />
          : <div class={i.kind === 'user' ? 'msg user' : i.kind === 'err' ? 'note err' : 'note'}>{i.text}</div>
      ))}
    </div>
  );
}

function Composer() {
  const [text, setText] = useState('');
  const submit = () => {
    const p = text.trim();
    if (!p || running.value) return;
    setText('');
    send(p);
  };
  return (
    <form class="composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <label for="prompt" hidden>Message</label>
      <textarea id="prompt" rows={2} value={text} placeholder="Message Daedalus… (Enter to send, Shift+Enter for newline)"
        onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } }} />
      {running.value
        ? <button class="btn danger" type="button" onClick={() => stop()}>Stop</button>
        : <button class="btn primary" type="submit">Send</button>}
    </form>
  );
}

const CUSTOM = '\u0000custom';
type Draft = { env: [string, string][]; endpoints: { name: string; baseUrl: string; apiKey: string; hasKey: boolean }[] };
const toDraft = (p: Provider): Draft => ({ env: Object.entries(p.env ?? {}), endpoints: (p.endpoints ?? []).map((e) => ({ name: e.name, baseUrl: e.baseUrl, apiKey: '', hasKey: e.hasKey })) });
const envObj = (d: Draft) => Object.fromEntries(d.env.filter(([k]) => k.trim()).map(([k, v]) => [k.trim(), v]));
const slug = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'agent';

function AgentEditor({ a, set, drafts }: { a: Agent; set: (a: Agent) => void; drafts: Record<string, Draft> }) {
  const [models, setModels] = useState<{ id: string; label: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const [merr, setMerr] = useState('');
  const [custom, setCustom] = useState(false);
  const tok = useRef(0);
  const prov = providers.value.find((p) => p.id === a.provider);
  const levels = prov?.thinkingLevels ?? [];
  const fetchModels = (id: string, model: string) => {
    const t = ++tok.current;
    if (!id) return;
    setLoading(true); setMerr('');
    loadModels(id).then((r) => {
      if (t !== tok.current) return;
      setModels(r.models ?? []); setMerr(r.error ?? '');
      setCustom(!!model && !(r.models ?? []).some((m) => m.id === model));
    }).catch((e) => { if (t !== tok.current) return; setModels([]); setMerr(e.message); setCustom(!!model); })
      .finally(() => t === tok.current && setLoading(false));
  };
  useEffect(() => { setModels([]); setCustom(false); fetchModels(a.provider, a.model); }, [a.id, a.provider]);
  void drafts;
  return (
    <div class="editor">
      <label for="aname">Name</label>
      <input id="aname" value={a.name} autocomplete="off" onInput={(e) => set({ ...a, name: e.currentTarget.value })} />
      <label for="aprov">Provider</label>
      <select id="aprov" value={a.provider} onChange={(e) => set({ ...a, provider: e.currentTarget.value, model: '', thinking: '', systemPrompt: a.systemPrompt })}>
        {providers.value.map((p) => <option value={p.id}>{p.label}</option>)}
      </select>
      <label for="amodel">Model</label>
      <div class="inline">
        <select id="amodel" disabled={loading} value={custom ? CUSTOM : a.model}
          onChange={(e) => { const v = e.currentTarget.value; setCustom(v === CUSTOM); set({ ...a, model: v === CUSTOM ? '' : v }); }}>
          <option value="">{loading ? 'Loading…' : 'Default'}</option>
          {models.map((m) => <option value={m.id}>{m.id === 'default' || !m.label || m.label === m.id ? m.label || m.id : `${m.label} — ${m.id}`}</option>)}
          <option value={CUSTOM}>Custom…</option>
        </select>
        <button class="btn" type="button" aria-label="Refresh models" disabled={loading} onClick={() => fetchModels(a.provider, a.model)}>↻</button>
      </div>
      {merr && <div class="note err">{merr}</div>}
      {custom && <input aria-label="Custom model id" value={a.model} autocomplete="off" placeholder="model id" onInput={(e) => set({ ...a, model: e.currentTarget.value })} />}
      <label for="athink">Thinking level</label>
      <select id="athink" disabled={!levels.length} value={a.thinking} onChange={(e) => set({ ...a, thinking: e.currentTarget.value })}>
        <option value="">Default</option>
        {levels.map((l) => <option value={l}>{l}</option>)}
      </select>
      {!levels.length && <div class="hint">This provider has no thinking control</div>}
      <label for="asys">System prompt</label>
      <textarea id="asys" rows={6} value={a.systemPrompt} placeholder="Empty = no system prompt"
        onInput={(e) => set({ ...a, systemPrompt: e.currentTarget.value })} />
      <div class="hint">{prov?.systemPrompt === 'prepend' ? 'This provider cannot replace its built-in prompt, so this text is put in front of the first message. Applies to new chats.' : 'Replaces the provider\'s built-in prompt. Applies to new chats.'}</div>
    </div>
  );
}

function ProviderPane({ p, d, setD, setErr }: { p: Provider; d: Draft; setD: (d: Draft) => void; setErr: (s: string) => void }) {
  const [key, setKey] = useState('');
  const keyAct = async (v: string) => {
    try { await setApiKey(p.id, v); setKey(''); setErr(''); } catch (x) { setErr((x as Error).message); }
  };
  const isPi = p.id === 'pi';
  const [url, setUrl] = useState('');
  const [code, setCode] = useState('');
  const [ok, setOk] = useState(false);
  const [lerr, setLerr] = useState('');
  const loggedIn = !!p.login?.loggedIn;
  useEffect(() => { setUrl(''); setCode(''); setOk(false); setLerr(''); }, [p.id]);
  useEffect(() => {
    if (!url) return;
    const t = setInterval(() => reloadProviders().catch(() => {}), 2000);
    return () => clearInterval(t);
  }, [url]);
  useEffect(() => { if (url && loggedIn) { setUrl(''); setCode(''); setOk(true); } }, [loggedIn, url]);
  const run = async (f: () => Promise<unknown>) => { try { await f(); setLerr(''); } catch (x) { setLerr((x as Error).message); } };
  return (
    <div>
      <div class="phead">
        <h3 class="ptitle">{p.label}</h3>
        <span class={p.hasKey ? 'chip ok' : 'chip'}>{p.hasKey ? 'key set' : 'no key'}</span>
        {p.import.imported && <span class="chip ok">login imported</span>}
        {loggedIn && <span class="chip ok">logged in</span>}
      </div>
      {p.login && !url && (loggedIn ? (
        <div class="inline">
          <button class="btn" type="button" onClick={() => confirm(`Log out of ${p.label}?`) && run(async () => { await logoutProvider(p.id); setOk(false); })}>Log out</button>
        </div>
      ) : (
        <div class="inline">
          <button class="btn" type="button" onClick={() => run(async () => { setOk(false); setUrl((await startLogin(p.id)).url); })}>Log in with {p.label} account</button>
        </div>
      ))}
      {url && (
        <div class="import" style="flex-direction:column;align-items:stretch">
          <span class="t">1. Open this link and sign in</span>
          <div class="inline">
            <a class="t" href={url} target="_blank" rel="noopener" style="flex:1;min-width:0;overflow-wrap:anywhere">{url}</a>
            <button class="btn" type="button" onClick={() => navigator.clipboard?.writeText(url)}>Copy</button>
          </div>
          <span class="t">2. If the page shows a code, paste it here</span>
          <div class="inline">
            <input aria-label="Login code" value={code} autocomplete="off" onInput={(e) => setCode(e.currentTarget.value)} />
            <button class="btn" type="button" disabled={!code.trim()} onClick={() => run(async () => { await submitLoginCode(p.id, code.trim()); await reloadProviders(); })}>Submit</button>
          </div>
          <div><button class="btn" type="button" onClick={() => run(async () => { await cancelLogin(p.id); setUrl(''); setCode(''); })}>Cancel</button></div>
        </div>
      )}
      {ok && <div class="hint">Logged in.</div>}
      {lerr && <div class="hint" style="color:#e66">{lerr}</div>}
      <label for="apikey">API key</label>
      <div class="inline">
        <input id="apikey" type="password" value={key} autocomplete="off" onInput={(e) => setKey(e.currentTarget.value)} />
        <button class="btn" type="button" disabled={!key} onClick={() => keyAct(key)}>Save key</button>
        <button class="btn" type="button" disabled={!p.hasKey} onClick={() => keyAct('')}>Clear</button>
      </div>
      <div class="hint">Leave empty to use the provider's own login. Applied immediately.</div>
      {p.login && <div class="hint">API key takes priority over login when set.</div>}
      {p.import.found.length > 0 && (
        <div class="import">
          <span class="t">Existing login found: {p.import.found.map((f) => f.from).join(', ')}</span>
          <button class="btn" type="button" onClick={async () => {
            try { await importLogin(p.id); setErr(''); } catch (x) { setErr((x as Error).message); }
          }}>{p.import.imported ? 'Re-import' : 'Import'}</button>
        </div>
      )}
      <h4>Extra environment</h4>
      {d.env.map(([k, v], i) => (
        <div class="inline rowed">
          <input aria-label="Variable name" value={k} placeholder="KEY" autocomplete="off"
            onInput={(e) => setD({ ...d, env: d.env.map((r, j) => (j === i ? [e.currentTarget.value, r[1]] : r)) })} />
          <input aria-label={`Value of ${k || 'variable'}`} value={v} placeholder="value" autocomplete="off"
            onInput={(e) => setD({ ...d, env: d.env.map((r, j) => (j === i ? [r[0], e.currentTarget.value] : r)) })} />
          <button class="ico" type="button" aria-label={`Remove ${k || 'variable'}`} onClick={() => setD({ ...d, env: d.env.filter((_, j) => j !== i) })}>✕</button>
        </div>
      ))}
      <button class="btn" type="button" onClick={() => setD({ ...d, env: [...d.env, ['', '']] })}>+ Add variable</button>
      {isPi && <>
        <h4>Custom endpoints</h4>
        <div class="hint">OpenAI-compatible APIs such as a LiteLLM proxy. Models are discovered from &lt;base URL&gt;/models and appear as &lt;name&gt;/&lt;model id&gt;.</div>
        {d.endpoints.map((r, i) => {
          const up = (patch: Partial<typeof r>) => setD({ ...d, endpoints: d.endpoints.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
          return (
            <div class="inline rowed">
              <input aria-label="Endpoint name" value={r.name} placeholder="litellm" autocomplete="off" onInput={(e) => up({ name: e.currentTarget.value })} />
              <input aria-label="Base URL" value={r.baseUrl} placeholder="https://litellm.example.com/v1" autocomplete="off" onInput={(e) => up({ baseUrl: e.currentTarget.value })} />
              <input aria-label="API key" type="password" value={r.apiKey} placeholder={r.hasKey ? 'unchanged' : 'API key'} autocomplete="off" onInput={(e) => up({ apiKey: e.currentTarget.value })} />
              <button class="ico" type="button" aria-label={`Remove ${r.name || 'endpoint'}`} onClick={() => setD({ ...d, endpoints: d.endpoints.filter((_, j) => j !== i) })}>✕</button>
            </div>
          );
        })}
        <button class="btn" type="button" onClick={() => setD({ ...d, endpoints: [...d.endpoints, { name: '', baseUrl: '', apiKey: '', hasKey: false }] })}>+ Add endpoint</button>
      </>}
    </div>
  );
}

function SettingsModal() {
  const ref = useRef<HTMLDialogElement>(null);
  const [s, setS] = useState(settings.value);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [ws, setWs] = useState('');
  const [sel, setSel] = useState('');
  const tab = settingsTab.value;
  useEffect(() => {
    const d = ref.current!;
    if (modalOpen.value && !d.open) {
      const cur = settings.value;
      setS(cur); setErr(''); setSel(cur.defaultAgent);
      setDrafts(Object.fromEntries(providers.value.map((p) => [p.id, toDraft(p)])));
      d.showModal();
    }
    if (!modalOpen.value && d.open) d.close();
  }, [modalOpen.value]);

  const addWs = () => {
    const w = ws.trim().replace(/(.)\/+$/, '$1');
    if (w && !s.workspaces.includes(w)) setS({ ...s, workspaces: [...s.workspaces, w], cwd: w });
    setWs('');
  };
  const setAgent = (a: Agent) => setS({ ...s, agents: s.agents.map((x) => (x.id === a.id ? a : x)) });
  const addAgent = () => {
    const base = s.agents.find((a) => a.id === s.defaultAgent);
    const a: Agent = { id: slug('agent') + '-' + Math.random().toString(36).slice(2, 6), name: 'New agent', provider: base?.provider ?? providers.value[0]?.id ?? '', model: '', thinking: '', systemPrompt: '' };
    setS({ ...s, agents: [...s.agents, a] }); setSel(a.id);
  };
  const delAgent = (id: string) => {
    const agents = s.agents.filter((a) => a.id !== id);
    setS({ ...s, agents, defaultAgent: s.defaultAgent === id ? 'daedalus' : s.defaultAgent });
    setSel(agents.some((a) => a.id === s.defaultAgent) && s.defaultAgent !== id ? s.defaultAgent : 'daedalus');
  };
  const base = settings.value;
  const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
  const pid = tab.startsWith('p:') ? tab.slice(2) : '';
  const prov = providers.value.find((p) => p.id === pid);
  // Save scope is the current tab: workspaces, agents, or one provider.
  const dirty = tab === 'workspaces' ? s.cwd !== base.cwd || !same(s.workspaces, base.workspaces)
    : tab === 'agents' ? s.defaultAgent !== base.defaultAgent || !same(s.agents, base.agents)
    : !!prov && !!drafts[prov.id] && !same(toDraft(prov), drafts[prov.id]);
  const save = async (e: Event) => {
    e.preventDefault();
    if (!dirty) return;
    setBusy(true);
    try {
      if (prov) {
        const d = drafts[prov.id];
        await saveProviderConfig(prov.id, envObj(d), prov.id === 'pi' ? d.endpoints.map((x) => ({ name: x.name.trim(), baseUrl: x.baseUrl.trim(), apiKey: x.apiKey })) : undefined);
        await reloadProviders();
        const fresh = providers.value.find((p) => p.id === prov.id);
        if (fresh) setDrafts({ ...drafts, [prov.id]: toDraft(fresh) });
      } else if (tab === 'workspaces') {
        await saveSettings({ ...base, cwd: s.cwd, workspaces: s.workspaces });
        setS({ ...s, cwd: settings.value.cwd, workspaces: settings.value.workspaces });
      } else {
        const agents = s.agents.map((a) => ({ ...a, name: a.name.trim() || a.id, model: a.model.trim() }))
          // slug id only for brand-new agents (not in the stored list); suffix keeps it unique
          .map((a) => (base.agents.some((o) => o.id === a.id) || a.id === 'daedalus' ? a : { ...a, id: slug(a.name) + a.id.slice(a.id.lastIndexOf('-')) }));
        const idMap = Object.fromEntries(s.agents.map((a, i) => [a.id, agents[i].id]));
        await saveSettings({ ...base, defaultAgent: idMap[s.defaultAgent] ?? s.defaultAgent, agents });
        setS({ ...s, agents: settings.value.agents, defaultAgent: settings.value.defaultAgent });
        setSel(idMap[sel] ?? sel);
      }
      setErr('');
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  const cur = s.agents.find((a) => a.id === sel) ?? s.agents.find((a) => a.id === s.defaultAgent) ?? s.agents[0];
  const tabs: [string, string, string][] = [['General', 'workspaces', 'Workspaces'], ['Agents', 'agents', 'Agents'],
    ...providers.value.map((p): [string, string, string] => ['Providers', 'p:' + p.id, p.label])];
  const groups = ['General', 'Agents', 'Providers'];
  const onKey = (e: KeyboardEvent) => {
    const k = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!k) return;
    e.preventDefault();
    const i = tabs.findIndex((t) => t[1] === tab);
    const n = tabs[(i + k + tabs.length) % tabs.length][1];
    settingsTab.value = n;
    setTimeout(() => document.getElementById('tab-' + n)?.focus());
  };
  return (
    <dialog ref={ref} class="settings" aria-labelledby="dlgTitle" onClose={() => (modalOpen.value = false)}>
      <form onSubmit={save}>
        <h2 id="dlgTitle">Settings</h2>
        <div class="sbody">
          <div class="tabs" role="tablist" aria-orientation="vertical" aria-label="Settings sections" onKeyDown={onKey}>
            {groups.map((g) => <>
              <div class="grp" aria-hidden="true">{g}</div>
              {tabs.filter((t) => t[0] === g && (g !== 'Providers' || true)).map(([, id, label]) => (
                <button type="button" role="tab" id={'tab-' + id} aria-selected={tab === id} aria-controls="panel" tabIndex={tab === id ? 0 : -1}
                  class={tab === id ? 'tab on' : 'tab'} onClick={() => (settingsTab.value = id)}>{label}</button>
              ))}
            </>)}
          </div>
          <div class="panel" role="tabpanel" id="panel" aria-labelledby={'tab-' + tab} tabIndex={0}>
            {tab === 'workspaces' && <>
              <h3 class="ptitle">Workspaces</h3>
              <ul class="ws" role="radiogroup" aria-label="Workspace for new chats">
                {['', ...s.workspaces].map((w) => (
                  <li>
                    <label class="wsitem">
                      <input type="radio" name="ws" checked={s.cwd === w} onChange={() => setS({ ...s, cwd: w })} />
                      <span class="t" title={w}>{w || 'Home directory (~)'}</span>
                    </label>
                    {w && <button class="ico" type="button" aria-label={`Remove ${w}`}
                      onClick={() => setS({ ...s, workspaces: s.workspaces.filter((x) => x !== w), cwd: s.cwd === w ? '' : s.cwd })}>✕</button>}
                  </li>
                ))}
              </ul>
              <div class="inline">
                <input aria-label="Add workspace path" value={ws} autocomplete="off" placeholder="/path/to/project or ~/project"
                  onInput={(e) => setWs(e.currentTarget.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addWs(); } }} />
                <button class="btn" type="button" disabled={!ws.trim()} onClick={addWs}>Add</button>
              </div>
            </>}
            {tab === 'agents' && <div class="agents">
              <div class="alist">
                <ul aria-label="Agents">
                  {s.agents.map((a) => (
                    <li><button type="button" class={a.id === cur?.id ? 'aitem on' : 'aitem'} aria-current={a.id === cur?.id} onClick={() => setSel(a.id)}>
                      <span class="t">{a.name || a.id}{a.id === s.defaultAgent && <span class="chip ok">default</span>}</span>
                      <span class="hint">{[providers.value.find((p) => p.id === a.provider)?.label ?? a.provider, a.model].filter(Boolean).join(' · ')}</span>
                    </button></li>
                  ))}
                </ul>
                <button class="btn" type="button" onClick={addAgent}>+ New agent</button>
              </div>
              {cur && <div>
                <AgentEditor a={cur} set={setAgent} drafts={drafts} />
                <div class="inline arow">
                  <button class="btn" type="button" disabled={cur.id === s.defaultAgent} onClick={() => setS({ ...s, defaultAgent: cur.id })}>Set as default agent</button>
                  <button class="btn" type="button" disabled={cur.id === 'daedalus'} onClick={() => delAgent(cur.id)}>Delete</button>
                </div>
              </div>}
            </div>}
            {prov && drafts[prov.id] && <ProviderPane p={prov} d={drafts[prov.id]} setErr={setErr}
              setD={(d) => setDrafts({ ...drafts, [prov.id]: d })} />}
          </div>
        </div>
        <div class="row">
          {err && <div class="note err ferr" role="alert">{err}</div>}
          <button class="btn" type="button" onClick={() => (modalOpen.value = false)}>Close</button>
          <button class="btn primary" type="submit" disabled={busy || !dirty}>Save</button>
        </div>
      </form>
    </dialog>
  );
}

export function App() {
  useEffect(() => { init(); }, []);
  return (
    <>
      <Header />
      <div class="body">
        <Sidebar />
        {drawer.value && <div class="scrim" onClick={() => (drawer.value = false)} />}
        <main>
          <Log />
          {notice.value && <div class="note err" style="padding:0 1rem" role="alert">{notice.value}</div>}
          <Composer />
        </main>
      </div>
      <SettingsModal />
    </>
  );
}
