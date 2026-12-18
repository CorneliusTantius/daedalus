import { useEffect, useRef, useState } from 'preact/hooks';
import { SettingsPage } from './pages/settings';
import { RoutinesPage } from './pages/routines';
import { TasksPage } from './pages/tasks';
import {
  chats, chatId, view, go, settings, drawer, tasks,
  booted, init, openChat, newChat, saveSettings, saveProviderConfig, reloadAccounts, renameChat, deleteChat, ago,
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
                  <Icon n="chevron" /><span class="gname">{g.name}</span>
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
        <button class={view.value === 'settings' ? 'nitem on' : 'nitem'} type="button" aria-current={view.value === 'settings' ? 'page' : undefined}
          onClick={async () => { if (await go('settings')) drawer.value = false; }}><Icon n="settings" /><span>Settings</span></button>
      </div>
    </aside>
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
          {view.value === 'settings' ? <SettingsPage />
            : view.value === 'routines' ? <RoutinesPage />
            : view.value === 'tasks' ? <TasksPage />
            : <ChatView />}
        </main>
      </div>
      <Palette />
      <Toaster />
      {pendingAsk.value && <ConfirmDialog key={pendingAsk.value.id} ask={pendingAsk.value} />}
      <Snow />
    </>
  );
}
