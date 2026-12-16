import { md } from './md';
import { Icon } from './icons';
import { ConnectorsPage } from './pages/connectors';
import { SkillsPage } from './pages/skills';
import { AgentsPage } from './pages/agents';
import { MemoryPage } from './pages/memory';
import { ImprovePage } from './pages/improve';
import { RoutinesPage } from './pages/routines';
import { TasksPage } from './pages/tasks';
import { EnginePane, endpointBodies, envObj, toDraft, type Draft } from './pages/engines';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  chats, chatId, connectors, skills, routines, view, go, chatMeta, running, conn, settings, engines, improve, modalOpen, items, events, drawer, settingsTab,
  tasks, LANES, init, openChat, newChat, send, stop, saveSettings, saveProviderConfig, reloadEngines, renameChat, deleteChat, ago,
  type ChatInfo, type Item,
} from './state';
import { toast, toastError } from './toast';
import { splitChoices } from './choices';
import { groupOpen } from './groups';
import { byName, sortAgents } from './order';
import { drawDiagrams } from './diagrams';
import { Toaster } from './toaster';
import { askConfirm, pendingAsk, type Ask } from './confirm';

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
  const nConn = connectors.value.filter((c) => c.enabled).length, nSkill = skills.value.filter((s) => s.enabled).length, nRout = routines.value.filter((r) => r.enabled).length;
  return (
    <aside class={drawer.value ? 'side open' : 'side'} aria-label="Chats">
      <nav class="feat" aria-label="Features">
        <button class={view.value === 'agents' ? 'item on' : 'item'} type="button" onClick={async () => { if (await go('agents')) drawer.value = false; }}>
          <span class="t"><Icon n="bot" />Agents</span><span class="count">{agents.length}</span>
        </button>
        <button class={view.value === 'connectors' ? 'item on' : 'item'} type="button" onClick={async () => { if (await go('connectors')) drawer.value = false; }}>
          <span class="t"><Icon n="plug" />Connectors</span>{nConn > 0 && <span class="count">{nConn}</span>}
        </button>
        <button class={view.value === 'skills' ? 'item on' : 'item'} type="button" onClick={async () => { if (await go('skills')) drawer.value = false; }}>
          <span class="t"><Icon n="note" />Skills</span>{nSkill > 0 && <span class="count">{nSkill}</span>}
        </button>
        <button class={view.value === 'routines' ? 'item on' : 'item'} type="button" onClick={async () => { if (await go('routines')) drawer.value = false; }}>
          <span class="t"><Icon n="clock" />Routines</span>{nRout > 0 && <span class="count">{nRout}</span>}
        </button>
        <button class={view.value === 'tasks' ? 'item on' : 'item'} type="button" onClick={async () => { if (await go('tasks')) drawer.value = false; }}>
          <span class="t"><Icon n="kanban" />Tasks</span>
        </button>
        <button class={view.value === 'memory' ? 'item on' : 'item'} type="button" onClick={async () => { if (await go('memory')) drawer.value = false; }}>
          <span class="t"><Icon n="book" />Memory</span>
        </button>
        <button class={view.value === 'improve' ? 'item on' : 'item'} type="button" onClick={async () => { if (await go('improve')) drawer.value = false; }}>
          <span class="t"><Icon n="refresh" />Improve</span>{improve.value.pending.length > 0 && <span class="count">{improve.value.pending.length}</span>}
        </button>
      </nav>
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

function Header() {
  const st = chatId.value && conn.value !== 'open' ? conn.value : '';
  return (
    <header>
      <button class="btn burger" type="button" aria-label="Chats" onClick={() => (drawer.value = !drawer.value)}><Icon n="menu" /></button>
      <h1>Daedalus</h1>
      {st && <span class={'status ' + st} role="status" aria-label={st} title={st} />}
      <button class="ico" type="button" aria-haspopup="dialog" aria-label="Settings" title="Settings" onClick={() => (modalOpen.value = true)}><Icon n="settings" /></button>
    </header>
  );
}

// Choices can be tapped until the user has answered.
function Bot({ text, open, drawn }: { text: string; open: boolean; drawn: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const { body, choices } = splitChoices(text);
  const html = md(body);
  useEffect(() => { drawDiagrams(ref.current!).then(drawn).catch(() => {}); }, [html]);
  return (
    <div class="msg bot">
      <div class="md" ref={ref} dangerouslySetInnerHTML={{ __html: html }} />
      {choices.length > 0 && <div class="choices">
        {choices.map((c) => <button class="btn" type="button" disabled={!open} onClick={() => send(c)}>{c}</button>)}
      </div>}
    </div>
  );
}

// The board cards this chat created, with where each one is now.
function ChatTasks() {
  const mine = tasks.value.filter((t) => t.origin === chatId.value && t.lane !== 'concluded');
  if (!mine.length) return null;
  return (
    <ul class="ctasks" aria-label="Cards from this chat">
      {mine.map((t) => {
        const busy = chats.value.find((c) => c.id === t.chat)?.running;
        return (
          <li><button type="button" class={busy ? 'btn busy' : 'btn'} title={t.error ?? t.title} onClick={() => go('tasks')}>
            <b>TASK-{t.id.slice(0, 4).toUpperCase()}</b><span class="t">{t.title}</span>
            <span class={t.error ? 'chip err' : 'chip'}>{t.error ? 'Failed' : LANES.find(([l]) => l === t.lane)![1]}</span>
          </button></li>
        );
      })}
    </ul>
  );
}

function Log() {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const list = items.value;
  // consecutive tool calls collapse into one group
  const groups = list.reduce<(Item | Item[])[]>((a, i) => { const l = a[a.length - 1]; if (i.kind !== 'tool') a.push(i); else if (Array.isArray(l)) l.push(i); else a.push([i]); return a; }, []);
  const follow = () => { const el = ref.current!; if (stick.current) el.scrollTop = el.scrollHeight; };
  useLayoutEffect(follow, [list, chatId.value]);
  const lastUser = list.findLastIndex((i) => i.kind === 'user');
  useEffect(() => { stick.current = true; }, [chatId.value]);
  return (
    <div class="log" ref={ref} role="log" aria-live="polite" aria-label="Conversation"
      onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
      {!list.length && <div class="empty"><Icon n="terminal" /><div>Start a conversation</div><div class="hint">{chatMeta.value.agent?.name ?? 'Daedalus'} is ready.</div></div>}
      {groups.map((g) => {
        if (!Array.isArray(g)) {
          if (g.kind === 'bot') return <Bot text={g.text} open={!running.value && list.indexOf(g) > lastUser} drawn={follow} />;
          if (g.kind === 'user') return <div class="msg user">{g.text}</div>;
          if (g.kind === 'note') return <div class="lognote">{g.text}</div>;
          return <div class="callout" role="alert">{g.text}</div>;
        }
        return (
          <details class="tools">
            <summary><Icon n="chevron" /><Icon n="terminal" />{g.length} tool {g.length === 1 ? 'call' : 'calls'}<span class="cmd">{g[g.length - 1].text.replace(/^[^:]*: /, '').split('\n')[0]}</span></summary>
            {g.map((i) => {
              const k = i.text.indexOf(': '), name = k < 0 ? i.text : i.text.slice(0, k), cmd = k < 0 ? '' : i.text.slice(k + 2);
              return (
                <details class="tool">
                  <summary><b>{name}</b><span class="cmd">{cmd.split('\n')[0]}</span></summary>
                  <pre>{cmd}</pre>
                </details>
              );
            })}
          </details>
        );
      })}
      {running.value && list[list.length - 1]?.kind !== 'bot' && <div class="typing" aria-label="Working"><i /><i /><i /></div>}
    </div>
  );
}

function Composer() {
  const [text, setText] = useState('');
  const m = chatMeta.value;
  const chips = [m.agent?.name, engines.value.find((p) => p.id === m.provider)?.label ?? m.provider, m.model, m.thinking].filter(Boolean);
  const ctx = events.value.findLast((e) => e.type === 'context');
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const t = box.current; if (t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 200) + 'px'; } }, [text]);
  const submit = () => {
    const p = text.trim();
    if (!p || running.value) return;
    setText('');
    send(p);
  };
  return (
    <form class="composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div class="cbox">
        <label for="prompt" hidden>Message</label>
        <textarea id="prompt" ref={box} rows={1} value={text} placeholder={`Message ${m.agent?.name ?? 'Daedalus'}`}
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } }} />
        <div class="cbar">
          <div class="cmeta">{chips.map((c) => <span class="cchip">{c}</span>)}
            {ctx?.type === 'context' && <span class="cchip" title={`${ctx.used.toLocaleString()} of ${ctx.window.toLocaleString()} tokens. Older messages are summarised automatically near the limit.`}>{Math.round((ctx.used / ctx.window) * 100)}% context</span>}
          </div>
          {running.value
            ? <button class="ico send stop" type="button" aria-label="Stop" title="Stop" onClick={() => stop()}><Icon n="stop" /></button>
            : <button class="ico send" type="submit" aria-label="Send" title="Send" disabled={!text.trim()}><Icon n="send" /></button>}
        </div>
      </div>
    </form>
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
  return (
    <>
      <Header />
      <div class="body">
        <Sidebar />
        {drawer.value && <div class="scrim" onClick={() => (drawer.value = false)} />}
        <main class={view.value === 'chat' ? '' : 'wide'}>
          {view.value === 'agents' ? <AgentsPage />
            : view.value === 'connectors' ? <ConnectorsPage />
            : view.value === 'skills' ? <SkillsPage />
            : view.value === 'memory' ? <MemoryPage />
            : view.value === 'routines' ? <RoutinesPage />
            : view.value === 'tasks' ? <TasksPage />
            : view.value === 'improve' ? <ImprovePage />
            : <>
              <Log />
              <ChatTasks />
              <Composer />
            </>}
        </main>
      </div>
      <SettingsModal />
      <Toaster />
      {pendingAsk.value && <ConfirmDialog key={pendingAsk.value.id} ask={pendingAsk.value} />}
    </>
  );
}
