import { useEffect, useRef, useState } from 'preact/hooks';
import { ConnectorsPage } from './pages/connectors';
import { SkillsPage } from './pages/skills';
import { AgentsPage } from './pages/agents';
import { MemoryPage } from './pages/memory';
import { ImprovePage } from './pages/improve';
import { RoutinesPage } from './pages/routines';
import { TasksPage } from './pages/tasks';
import { EnginePane, endpointBodies, envObj, toDraft, type Draft } from './pages/engines';
import {
  chats, chatId, view, go, settings, engines, improve, modalOpen, drawer, settingsTab, tasks,
  init, openChat, newChat, saveSettings, saveProviderConfig, reloadEngines, renameChat, deleteChat, ago,
  type ChatInfo,
} from './state';
import { toast, toastError } from './toast';
import { groupOpen } from './groups';
import { byName, sortAgents } from './order';
import { Toaster } from './toaster';
import { askConfirm, pendingAsk, type Ask } from './confirm';
import { Icon } from './icons';
import { NAV } from './nav';
import { ChatView } from './chat';
import { Palette, paletteOpen } from './commands';
import { Snow } from './snow';

// Screens, as a slim rail (a bottom bar on phones). A badge means something there is waiting for you or running.
function Rail() {
  const badge: Partial<Record<string, number>> = { tasks: tasks.value.filter((t) => t.lane === 'review').length, improve: improve.value.pending.length };
  const live = chats.value.some((c) => c.running);
  return (
    <nav class="rail" aria-label="Screens">
      <span class="brand" aria-hidden="true"><Icon n="logo" /></span>
      {NAV.map((n, i) => (
        <button class={(view.value === n.view ? 'rbtn on' : 'rbtn') + (i > 2 ? ' wide-only' : '')} type="button" title={n.label} aria-current={view.value === n.view ? 'page' : undefined}
          onClick={async () => { if (await go(n.view)) drawer.value = false; }}>
          <Icon n={n.icon} /><span>{n.label}</span>
          {!!badge[n.view] && <em class="badge">{badge[n.view]}</em>}
          {n.view === 'chat' && live && <span class="dot" role="img" aria-label="running" />}
        </button>
      ))}
      <span class="grow wide-only" />
      <button class="rbtn narrow-only" type="button" onClick={() => (paletteOpen.value = true)}><Icon n="menu" /><span>More</span></button>
      <button class="rbtn wide-only" type="button" title="Settings" aria-haspopup="dialog" onClick={() => (modalOpen.value = true)}><Icon n="settings" /><span>Settings</span></button>
    </nav>
  );
}

function Sidebar() {
  const [editing, setEditing] = useState<string | null>(null);
  const [toggled, setToggled] = useState<Map<string, boolean>>(new Map()); // groups opened or closed by hand (not persisted)
  const isOpen = (k: string) => groupOpen(toggled, k, settings.value.defaultAgent);
  const flip = (k: string) => setToggled((m) => new Map(m).set(k, !groupOpen(m, k, settings.value.defaultAgent)));
  const agents = settings.value.agents;
  const known = new Set(agents.map((a) => a.id));
  // One group per agent (with its own "new chat"); chats of a deleted agent stay under its old name.
  const groups: { key: string; id?: string; name: string; list: ChatInfo[] }[] = sortAgents(agents, settings.value.defaultAgent).map((a) => ({ key: a.id, id: a.id, name: a.name, list: chats.value.filter((c) => c.agent?.id === a.id) }));
  const orphanName = (c: ChatInfo) => c.agent?.name || 'Other';
  for (const c of chats.value.filter((c) => !known.has(c.agent?.id)).sort((a, b) => byName(orphanName(a), orphanName(b)))) {
    const name = orphanName(c);
    const g = groups.find((x) => !x.id && x.name === name);
    if (g) g.list.push(c); else groups.push({ key: 'x:' + name, name, list: [c] });
  }
  const row = (c: ChatInfo) => (
    <li class={c.id === chatId.value && view.value === 'chat' ? 'cur' : ''}>
      {editing === c.id ? (
        <input aria-label="Chat title" autofocus defaultValue={c.title}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setEditing(null);
            if (e.key === 'Enter') { const t = e.currentTarget.value.trim(); setEditing(null); if (t) renameChat(c.id, t).catch(toastError); }
          }}
          onBlur={() => setEditing(null)} />
      ) : (
        <button class="item" type="button" aria-current={c.id === chatId.value} onClick={async () => { if (await go('chat')) { drawer.value = false; openChat(c.id); } }}>
          {c.running && <span class="dot" role="img" aria-label="running" />}
          <span class="t">{c.title || 'Untitled'}</span>
          <span class="hint">{ago(c.updatedAt)}</span>
        </button>
      )}
      <button class="ico" type="button" aria-label="Rename" title="Rename" onClick={() => setEditing(c.id)}><Icon n="pencil" /></button>
      <button class="ico" type="button" aria-label="Delete" title="Delete" onClick={async () => {
        if (!(await askConfirm(`Delete "${c.title || 'Untitled'}"?`, { danger: true }))) return;
        const err = await deleteChat(c.id);
        if (err) toast(err, 'err');
      }}><Icon n="trash" /></button>
    </li>
  );
  return (
    <aside class={drawer.value ? 'side open' : 'side'} aria-label="Chats">
      <div class="shead">
        <span class="wordmark">daedalus</span>
        <button class="ico" type="button" aria-label="New chat" title="New chat" onClick={async () => { if (await go('chat')) { drawer.value = false; newChat(); } }}><Icon n="plus" /></button>
      </div>
      <div class="slist">
        {groups.map((g) => {
          const list = g.list, open = isOpen(g.key);
          return (
            <section aria-label={g.name}>
              <div class="ghead">
                <button class="gtoggle" type="button" aria-expanded={open} onClick={() => flip(g.key)}>
                  <Icon n="chevron" /><span class="gname">{g.name}</span><span class="count">{g.list.length}</span>
                </button>
                {g.id && <button class="ico" type="button" aria-label={`New chat with ${g.name}`} title={`New chat with ${g.name}`}
                  onClick={async () => { if (await go('chat')) { drawer.value = false; newChat(g.id); } }}><Icon n="plus" /></button>}
              </div>
              {open && (list.length ? <ul>{list.map(row)}</ul> : <div class="hint none">No chats yet</div>)}
            </section>
          );
        })}
      </div>
    </aside>
  );
}

function SettingsModal() {
  const ref = useRef<HTMLDialogElement>(null);
  const [s, setS] = useState(settings.value);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState(false);
  const [ws, setWs] = useState('');
  const tab = settingsTab.value;
  useEffect(() => {
    const d = ref.current!;
    if (modalOpen.value && !d.open) {
      const cur = settings.value;
      setS(cur);
      setDrafts(Object.fromEntries(engines.value.map((p) => [p.id, toDraft(p)])));
      d.showModal();
    }
    if (!modalOpen.value && d.open) d.close();
  }, [modalOpen.value]);

  const addWs = () => {
    const w = ws.trim().replace(/(.)\/+$/, '$1');
    if (w && !s.workspaces.includes(w)) setS({ ...s, workspaces: [...s.workspaces, w], cwd: w });
    setWs('');
  };
  const base = settings.value;
  const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
  const pid = tab.startsWith('p:') ? tab.slice(2) : '';
  const prov = engines.value.find((p) => p.id === pid);
  // Save scope is the current tab: workspaces or one engine.
  const dirty = tab === 'workspaces' ? s.cwd !== base.cwd || !same(s.workspaces, base.workspaces)
    : !!prov && !!drafts[prov.id] && !same(toDraft(prov), drafts[prov.id]);
  const save = async (e: Event) => {
    e.preventDefault();
    if (!dirty) return;
    setBusy(true);
    try {
      if (prov) {
        const d = drafts[prov.id];
        await saveProviderConfig(prov.id, envObj(d), prov.canProbe ? endpointBodies(d) : undefined);
        await reloadEngines();
        const fresh = engines.value.find((p) => p.id === prov.id);
        if (fresh) setDrafts({ ...drafts, [prov.id]: toDraft(fresh) });
      } else if (tab === 'workspaces') {
        await saveSettings({ ...base, cwd: s.cwd, workspaces: s.workspaces });
        setS({ ...s, cwd: settings.value.cwd, workspaces: settings.value.workspaces });
      }
    } catch (x) { toastError(x); } finally { setBusy(false); }
  };
  const tabs: [string, string, string][] = [['General', 'workspaces', 'Workspaces'],
    ...engines.value.map((p): [string, string, string] => ['Engines', 'p:' + p.id, p.label])];
  const groups = ['General', 'Engines'];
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
              {tabs.filter((t) => t[0] === g && (g !== 'Engines' || true)).map(([, id, label]) => (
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
                      onClick={() => setS({ ...s, workspaces: s.workspaces.filter((x) => x !== w), cwd: s.cwd === w ? '' : s.cwd })}><Icon n="x" /></button>}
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
            {prov && drafts[prov.id] && <EnginePane p={prov} d={drafts[prov.id]}
              setD={(d) => setDrafts({ ...drafts, [prov.id]: d })} />}
          </div>
        </div>
        <div class="row">
          {dirty && <span class="hint ferr">Unsaved changes</span>}
          <button class="btn" type="button" onClick={() => (modalOpen.value = false)}>Close</button>
          <button class="btn primary" type="submit" disabled={busy || !dirty}>Save</button>
        </div>
      </form>
    </dialog>
  );
}

// Escape, No and a click outside all leave returnValue other than 'yes'. Closing natively puts focus back where it was.
function ConfirmDialog({ ask }: { ask: Ask }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current!.showModal(); }, []);
  return (
    <dialog ref={ref} class="confirm" aria-labelledby="confirmT" aria-describedby="confirmM" onClose={(e) => ask.done(e.currentTarget.returnValue === 'yes')}
      onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); e.currentTarget.close(); } }}>
      <form method="dialog">
        <h2 id="confirmT">{ask.title}</h2>
        <p id="confirmM">{ask.message}</p>
        <div class="row">
          <button class="btn" value="no" autofocus={ask.danger}>No</button>
          <button class={ask.danger ? 'btn danger' : 'btn primary'} value="yes" autofocus={!ask.danger}>{ask.okLabel}</button>
        </div>
      </form>
    </dialog>
  );
}

export function App() {
  useEffect(() => { init(); }, []);
  const chat = view.value === 'chat';
  return (
    <>
      <div class={chat ? 'shell chatting' : 'shell'}>
        <Rail />
        {chat && <Sidebar />}
        {chat && drawer.value && <div class="scrim" onClick={() => (drawer.value = false)} />}
        <main class={chat ? 'chat' : ''} key={view.value}>
          {view.value === 'agents' ? <AgentsPage />
            : view.value === 'connectors' ? <ConnectorsPage />
            : view.value === 'skills' ? <SkillsPage />
            : view.value === 'memory' ? <MemoryPage />
            : view.value === 'routines' ? <RoutinesPage />
            : view.value === 'tasks' ? <TasksPage />
            : view.value === 'improve' ? <ImprovePage />
            : <ChatView />}
        </main>
      </div>
      <SettingsModal />
      <Palette />
      <Toaster />
      {pendingAsk.value && <ConfirmDialog key={pendingAsk.value.id} ask={pendingAsk.value} />}
      <Snow />
    </>
  );
}
