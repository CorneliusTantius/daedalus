import { useEffect, useRef, useState } from 'preact/hooks';
import { ConnectorsPage } from './pages/connectors';
import { SkillsPage } from './pages/skills';
import { AgentsPage } from './pages/agents';
import { MemoryPage } from './pages/memory';
import { RoutinesPage } from './pages/routines';
import { TasksPage } from './pages/tasks';
import { EnginePane, endpointBodies, envObj, toDraft, type Draft } from './pages/engines';
import {
  chats, chatId, view, go, settings, engines, modalOpen, drawer, settingsTab, tasks,
  booted, init, openChat, newChat, saveSettings, saveProviderConfig, reloadEngines, renameChat, deleteChat, ago,
  type ChatInfo,
} from './state';
import { toast, toastError } from './toast';
import { groupOpen } from './groups';
import { byName } from './order';
import { Toaster } from './toaster';
import { askConfirm, pendingAsk, type Ask } from './confirm';
import { Icon } from './icons';
import { NAV } from './nav';
import { ChatView } from './chat';
import { Palette, paletteOpen } from './commands';
import { Snow } from './snow';

const MOD = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl';
const needYou = () => tasks.value.filter((t) => t.lane === 'review').length;

// Phones only: the first screens as a bottom bar; the rest are one tap away in the palette.
function TabBar() {
  const live = chats.value.some((c) => c.running), badge = needYou();
  return (
    <nav class="tabbar" aria-label="Screens">
      {NAV.slice(0, 3).map((n) => (
        <button class={view.value === n.view ? 'tbtn on' : 'tbtn'} type="button" aria-current={view.value === n.view ? 'page' : undefined}
          onClick={async () => { if (await go(n.view)) drawer.value = false; }}>
          <Icon n={n.icon} /><span>{n.label}</span>
          {n.view === 'tasks' && !!badge && <em class="nbadge">{badge}</em>}
          {n.view === 'chat' && live && <span class="dot" role="img" aria-label="running" />}
        </button>
      ))}
      <button class="tbtn" type="button" onClick={() => (paletteOpen.value = true)}><Icon n="menu" /><span>More</span></button>
    </nav>
  );
}

function Sidebar() {
  const [editing, setEditing] = useState<string | null>(null);
  const [toggled, setToggled] = useState<Map<string, boolean>>(new Map()); // groups opened or closed by hand (not persisted)
  const def = settings.value.defaultWorkspace;
  const isOpen = (k: string) => groupOpen(toggled, k);
  const flip = (k: string) => setToggled((m) => new Map(m).set(k, !groupOpen(m, k)));
  const agentOf = new Map(settings.value.agents.map((a) => [a.id, a]));
  const wsIds = new Set(settings.value.workspaces.map((w) => w.id));
  const wsOf = (c: ChatInfo) => agentOf.get(c.agent?.id)?.workspace;
  // Crew chats (coder, reviewer) are reached from their task card, so they stay out of the list.
  const crew = (c: ChatInfo) => { const a = agentOf.get(c.agent?.id); return !!a && a.role !== 'lead' && tasks.value.some((t) => t.chats.includes(c.id)); };
  const shown = chats.value.filter((c) => !crew(c));
  // One group per workspace (with its own "new chat" for its lead); chats of a deleted workspace or agent stay under their old name.
  const groups: { key: string; id?: string; name: string; list: ChatInfo[] }[] = [...settings.value.workspaces]
    .sort((a, b) => Number(b.id === def) - Number(a.id === def) || byName(a.name || a.id, b.name || b.id))
    .map((w) => ({ key: w.id, id: `${w.id}-lead`, name: w.name || w.id, list: shown.filter((c) => wsOf(c) === w.id) }));
  const orphanName = (c: ChatInfo) => c.agent?.name || 'Other';
  const orphan = (c: ChatInfo) => { const w = wsOf(c); return !w || !wsIds.has(w); };
  for (const c of shown.filter(orphan).sort((a, b) => byName(orphanName(a), orphanName(b)))) {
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
  const live = chats.value.filter((c) => c.running).length, badge = needYou();
  return (
    <aside class={drawer.value ? 'side open' : 'side'} aria-label="Sidebar">
      <div class="shead">
        <span class="brandmark" aria-hidden="true"><Icon n="logo" /></span>
        <span class="wordmark">Daedalus</span>
        <span class="grow" />
        {live > 0 && <span class="livecount" title={`${live} running`}><span class="dot" aria-hidden="true" />{live}</span>}
      </div>
      <button class="snew" type="button" onClick={async () => { if (await go('chat')) { drawer.value = false; newChat(); } }}><Icon n="plus" />New chat</button>
      <button class="ssearch" type="button" onClick={() => (paletteOpen.value = true)}><Icon n="search" />Search<kbd>{MOD} K</kbd></button>
      <nav class="snav" aria-label="Screens">
        {NAV.filter((n) => n.view !== 'chat').map((n) => (
          <button class={view.value === n.view ? 'nitem on' : 'nitem'} type="button" aria-current={view.value === n.view ? 'page' : undefined}
            onClick={async () => { if (await go(n.view)) drawer.value = false; }}>
            <Icon n={n.icon} /><span>{n.label}</span>
            {n.view === 'tasks' && !!badge && <em class="nbadge" aria-label={`${badge} need you`}>{badge}</em>}
          </button>
        ))}
      </nav>
      <div class="slist" aria-label="Chats">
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
      <div class="sfoot">
        <button class="nitem" type="button" aria-haspopup="dialog" onClick={() => (modalOpen.value = true)}><Icon n="settings" /><span>Settings</span></button>
      </div>
    </aside>
  );
}

function SettingsModal() {
  const ref = useRef<HTMLDialogElement>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState(false);
  const tab = settingsTab.value || (engines.value[0] ? 'p:' + engines.value[0].id : '');
  useEffect(() => {
    const d = ref.current!;
    if (modalOpen.value && !d.open) {
      setDrafts(Object.fromEntries(engines.value.map((p) => [p.id, toDraft(p)])));
      d.showModal();
    }
    if (!modalOpen.value && d.open) d.close();
  }, [modalOpen.value]);

  const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
  const pid = tab.startsWith('p:') ? tab.slice(2) : '';
  const prov = engines.value.find((p) => p.id === pid);
  // Save scope is the current tab: one engine.
  const dirty = !!prov && !!drafts[prov.id] && !same(toDraft(prov), drafts[prov.id]);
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
      }
    } catch (x) { toastError(x); } finally { setBusy(false); }
  };
  const tabs: [string, string, string][] = engines.value.map((p): [string, string, string] => ['Engines', 'p:' + p.id, p.label]);
  const groups = ['Engines'];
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
              {tabs.filter((t) => t[0] === g).map(([, id, label]) => (
                <button type="button" role="tab" id={'tab-' + id} aria-selected={tab === id} aria-controls="panel" tabIndex={tab === id ? 0 : -1}
                  class={tab === id ? 'tab on' : 'tab'} onClick={() => (settingsTab.value = id)}>{label}</button>
              ))}
            </>)}
          </div>
          <div class="panel" role="tabpanel" id="panel" aria-labelledby={'tab-' + tab} tabIndex={0}>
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
  if (!booted.value) return <Snow />;
  const chat = view.value === 'chat';
  return (
    <>
      <div class={chat ? 'shell chatting' : 'shell'}>
        <Sidebar />
        <TabBar />
        {drawer.value && <div class="scrim" onClick={() => (drawer.value = false)} />}
        <main class={chat ? 'chat' : ''} key={view.value}>
          {view.value === 'agents' ? <AgentsPage />
            : view.value === 'connectors' ? <ConnectorsPage />
            : view.value === 'skills' ? <SkillsPage />
            : view.value === 'memory' ? <MemoryPage />
            : view.value === 'routines' ? <RoutinesPage />
            : view.value === 'tasks' ? <TasksPage />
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
