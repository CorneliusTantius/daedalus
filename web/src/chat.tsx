import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { LANES, ago, chatId, chatMeta, chats, conn, drawer, engines, events, go, items, openChat, running, send, settings, stop, tasks, type Item, type Task } from './state';
import { agentLabel } from './label';
import { md } from './md';
import { splitChoices } from './choices';
import { splitBlocks, type Part } from './blocks';
import { drawDiagrams } from './diagrams';
import { toast } from './toast';
import { Icon } from './icons';
import { paletteOpen } from './commands';
import { Deck } from './pages/tasks';

function ChatHead() {
  const chat = chats.value.find((c) => c.id === chatId.value);
  const m = chatMeta.value;
  const st = chatId.value && conn.value !== 'open' ? conn.value : '';
  const chips = [engines.value.find((p) => p.id === m.provider)?.label ?? m.provider, m.model, m.thinking].filter(Boolean);
  return (
    <header class="chead">
      <button class="ico burger" type="button" aria-label="Chats" onClick={() => (drawer.value = !drawer.value)}><Icon n="menu" /></button>
      <div class="ctitles">
        <h1>{chat?.title || 'New chat'}</h1>
        <div class="csub">{m.agent && <b>{m.agent.name}</b>}{chips.map((c) => <span>{c}</span>)}</div>
      </div>
      {st && <span class={'status ' + st} role="status">{st}</span>}
      <button class="jump" type="button" onClick={() => (paletteOpen.value = true)}><Icon n="search" /><span>Jump to</span><kbd>{navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl'} K</kbd></button>
    </header>
  );
}

// Adds a copy button to each code block of a rendered reply.
function addCopy(el: HTMLElement) {
  for (const pre of el.querySelectorAll('pre')) {
    if (pre.querySelector('.copy, code.language-mermaid')) continue;
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'copy', textContent: 'Copy' });
    b.onclick = () => navigator.clipboard?.writeText(pre.querySelector('code')?.textContent ?? '').then(() => toast('Copied', 'ok'));
    pre.append(b);
  }
}

// Markdown with a copy button on code blocks and Mermaid diagrams drawn.
function Md({ text, drawn }: { text: string; drawn: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const html = md(text);
  useEffect(() => { addCopy(ref.current!); drawDiagrams(ref.current!).then(drawn).catch(() => {}); }, [html]);
  return <div class="md" ref={ref} dangerouslySetInnerHTML={{ __html: html }} />;
}

const MARK: Record<string, string> = { x: 'done', '~': 'doing', ' ': 'todo' };

function Block({ p }: { p: Exclude<Part, { kind: 'md' }> }) {
  if (p.kind === 'stat') return <div class="blk-stats">{p.lines.map((l) => { const [k, ...v] = l.split(':'); return <div class="hud"><b>{v.join(':').trim()}</b><span>{k.trim()}</span></div>; })}</div>;
  if (p.kind === 'alert') return <div class={'blk-alert ' + (p.tone || 'warn')} role="note">{p.lines.join(' ')}</div>;
  const rows = p.lines.map((l) => { const m = l.match(/^[-*]?\s*\[([x~ ])\]\s*(.*)$/i); return { s: MARK[m?.[1].toLowerCase() ?? ' '], t: m ? m[2] : l }; });
  const done = rows.filter((r) => r.s === 'done').length;
  return <div class="blk-steps"><div class="bar" aria-label={`${done} of ${rows.length} done`}><i style={{ width: `${(done / rows.length) * 100}%` }} /></div>
    <ol>{rows.map((r) => <li class={r.s}><span aria-hidden="true" />{r.t}</li>)}</ol></div>;
}

// Choices can be tapped until the user has answered.
function Bot({ text, open, drawn }: { text: string; open: boolean; drawn: () => void }) {
  const { body, choices } = splitChoices(text);
  return (
    <div class="msg bot">
      {splitBlocks(body).map((p) => p.kind === 'md' ? <Md text={p.text} drawn={drawn} /> : <Block p={p} />)}
      {choices.length > 0 && <div class="choices">
        {choices.map((c) => <button class="btn" type="button" disabled={!open} onClick={() => send(c)}>{c}</button>)}
      </div>}
    </div>
  );
}

// What shows in a chat with no messages yet: a mission-control home (what needs you, what runs, where you left off).
function Launch() {
  const m = chatMeta.value;
  const agent = settings.value.agents.find((a) => a.id === m.agent?.id);
  const ws = settings.value.workspaces.find((w) => w.id === agent?.workspace)?.name;
  const engine = engines.value.find((p) => p.id === m.provider)?.label ?? m.provider;
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const busy = chats.value.filter((c) => c.running).length;
  // Cards waiting for you: in review, or failed. Newest activity first (last comment, else creation).
  const last = (t: Task) => t.comments[t.comments.length - 1];
  const needs = tasks.value.filter((t) => t.lane === 'review' || t.error).sort((a, b) => (last(b)?.at ?? b.createdAt) - (last(a)?.at ?? a.createdAt));
  // A running chat usually owns a working card: take the larger count rather than adding them.
  const working = Math.max(busy, tasks.value.filter((t) => t.lane === 'working').length);
  const recent = chats.value.filter((c) => c.id !== chatId.value && c.title).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 4);
  return (
    <div class="home-wrap">
      <div class="home-head">
        <span class="home-mark" aria-hidden="true"><Icon n="logo" /></span>
        <div class="home-title">
          <h2><span class="home-prompt" aria-hidden="true">&gt;</span>{greet}, ready.</h2>
          <p class="home-meta">{[ws, agent?.name ?? m.agent?.name, engine].filter(Boolean).join(' · ') || 'Daedalus'}</p>
        </div>
      </div>
      <div class="home-stats">
        <button type="button" class={'home-stat hud' + (needs.length ? ' warn' : '')} onClick={() => go('tasks')}><b>{needs.length}</b><span>needs you</span></button>
        <button type="button" class={'home-stat hud' + (working ? ' hot' : '')} onClick={() => go('tasks')}><b>{working}</b><span>working</span></button>
        <div class="home-stat hud"><b>{chats.value.length}</b><span>chats</span></div>
      </div>
      {needs.length > 0 && <Deck cards={needs} open={() => go('tasks')} />}
      {recent.length > 0 && <section>
        <h3 class="tag home-sec">Jump back in</h3>
        <ul class="home-list" aria-label="Recent chats">
          {recent.map((c) => <li><button type="button" class="home-row" onClick={() => openChat(c.id)}>
            {c.running ? <span class="dot" role="img" aria-label="running" /> : <span class="home-pad" aria-hidden="true" />}
            <span class="t">{c.title}</span><span class="hint">{c.agent.name} · {ago(c.updatedAt)}</span>
          </button></li>)}
        </ul>
      </section>}
      <p class="home-keys"><kbd>{navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl'}</kbd> <kbd>K</kbd> <span class="hint">jump anywhere</span></p>
    </div>
  );
}

// The board cards this chat created, with where each one is now.
function ChatTasks() {
  const mine = tasks.value.filter((t) => t.origin === chatId.value && t.lane !== 'done');
  if (!mine.length) return null;
  return (
    <ul class="ctasks" aria-label="Cards from this chat">
      {mine.map((t) => {
        const busy = chats.value.find((c) => c.id === t.chat)?.running;
        return (
          <li><button type="button" class={busy ? 'ctask busy' : 'ctask'} title={t.error ?? t.title} onClick={() => go('tasks')}>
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
  const [away, setAway] = useState(false); // scrolled up: offer the way back
  const list = items.value;
  // Per reply: everything folds into one collapsible (tool calls and the agent's running commentary) except its last text, the answer, which shows below it.
  // While the reply is still running, text followed by more tool calls is not the answer yet.
  const groups: (Item | Item[])[] = [];
  const starts: number[] = []; // where each exchange (a message and its reply) starts in groups
  for (let from = 0; from < list.length;) {
    let to = list.findIndex((i, k) => k > from && i.kind === 'user'); if (to < 0) to = list.length;
    const seg = list.slice(from, to), live = running.value && to === list.length;
    starts.push(groups.length);
    let ans = seg.findLastIndex((i) => i.kind === 'bot');
    if (live && seg.findLastIndex((i) => i.kind === 'tool') > ans) ans = -1;
    const fold = seg.filter((i, k) => k !== ans && (i.kind === 'tool' || i.kind === 'bot'));
    if (seg[0].kind === 'user') groups.push(seg[0]); // a reply starts with the user's message
    if (fold.some((i) => i.kind === 'tool')) groups.push(fold);
    else if (fold.length) groups.push(...fold);
    groups.push(...seg.filter((i, k) => k === ans || !['tool', 'bot', 'user'].includes(i.kind)));
    from = to;
  }
  const [at, setAt] = useState<number | null>(null); // the exchange being read; null follows the newest
  useEffect(() => setAt(null), [chatId.value]);
  const n = starts.length, cur = Math.min(at ?? n - 1, n - 1);
  const shown = groups.slice(starts[cur] ?? 0, starts[cur + 1]);
  const page = (d: number) => { const k = cur + d; if (k >= 0 && k < n) { stick.current = false; setAt(k === n - 1 ? null : k); ref.current?.scrollTo({ top: 0 }); } };
  const follow = () => { const el = ref.current!; if (stick.current) el.scrollTop = el.scrollHeight; };
  useLayoutEffect(follow, [list, chatId.value, cur]);
  const lastUser = list.findLastIndex((i) => i.kind === 'user');
  useEffect(() => { stick.current = true; setAway(false); }, [chatId.value]);
  return (
    <div class="logwrap">
      <div class="log" ref={ref} role="log" aria-live="polite" aria-label="Conversation"
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; setAway(!stick.current); }}>
        {!list.length && <Launch />}
        {shown.map((g) => {
          if (!Array.isArray(g)) {
            if (g.kind === 'bot') return <Bot text={g.text} open={!running.value && list.indexOf(g) > lastUser} drawn={follow} />;
            if (g.kind === 'user') return <div class="msg user">{g.text}</div>;
            if (g.kind === 'note') return <div class="lognote">{g.text}</div>;
            return <div class="callout" role="alert">{g.text}</div>;
          }
          return (
            <details class="tools">
              <summary><Icon n="chevron" />{g.filter((i) => i.kind === 'tool').length} tool {g.filter((i) => i.kind === 'tool').length === 1 ? 'call' : 'calls'}<span class="cmd">{g.findLast((i) => i.kind === 'tool')!.text.replace(/^[^:]*: /, '').split('\n')[0]}</span></summary>
              {g.map((i) => {
                if (i.kind === 'bot') return <div class="step md" dangerouslySetInnerHTML={{ __html: md(i.text) }} />;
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
        {running.value && list[list.length - 1]?.kind !== 'bot' && <div class="typing" role="status" aria-label="Working"><i /><i /><i /></div>}
      </div>
      {n > 1 && <div class="pager" role="group" aria-label="Messages">
        <button class="ico" type="button" aria-label="Older" disabled={cur === 0} onClick={() => page(-1)}><Icon n="chevron" /></button>
        <span>{cur + 1} / {n}</span>
        <button class="ico" type="button" aria-label="Newer" disabled={cur === n - 1} onClick={() => page(1)}><Icon n="chevron" /></button>
      </div>}
      {away && <button class="down" type="button" aria-label="Scroll to latest" title="Latest" onClick={() => { const el = ref.current!; stick.current = true; el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); }}><Icon n="chevron" /></button>}
    </div>
  );
}

function Composer() {
  const [text, setText] = useState('');
  const ctx = events.value.findLast((e) => e.type === 'context');
  const pct = ctx?.type === 'context' ? Math.round((ctx.used / ctx.window) * 100) : 0;
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const t = box.current; if (t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 200) + 'px'; } }, [text]);
  const submit = () => {
    const p = text.trim();
    if (!p || running.value) return;
    setText('');
    send(p);
  };
  return (
    <form class={running.value ? 'composer busy' : 'composer'} onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div class="cbox">
        <label for="prompt" hidden>Message</label>
        <textarea id="prompt" ref={box} rows={1} value={text} placeholder={`Message ${chatMeta.value.agent?.name ?? 'Daedalus'}`}
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } }} />
        {running.value
          ? <button class="send stop" type="button" aria-label="Stop" title="Stop" onClick={() => stop()}><Icon n="stop" /></button>
          : <button class="send" type="submit" aria-label="Send" title="Send" disabled={!text.trim()}><Icon n="send" /></button>}
      </div>
      <div class="cfootnote">
        {ctx?.type === 'context' && <span class="meter" title={`${ctx.used.toLocaleString()} of ${ctx.window.toLocaleString()} tokens. Older messages are summarised automatically near the limit.`}>
          <span class="bar"><i style={{ width: Math.min(pct, 100) + '%' }} /></span>{pct}% context
        </span>}
      </div>
    </form>
  );
}

export const ChatView = () => <><ChatHead /><Log /><ChatTasks /><Composer /></>;
