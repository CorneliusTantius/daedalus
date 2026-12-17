import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { LANES, ago, chatId, chatMeta, chats, conn, drawer, engines, events, go, items, openChat, running, send, stop, tasks, type Item, type Task } from './state';
import { agentLabel } from './label';
import { md } from './md';
import { splitChoices } from './choices';
import { drawDiagrams } from './diagrams';
import { toast } from './toast';
import { Icon } from './icons';
import { paletteOpen } from './commands';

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

// Choices can be tapped until the user has answered.
function Bot({ text, open, drawn }: { text: string; open: boolean; drawn: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const { body, choices } = splitChoices(text);
  const html = md(body);
  useEffect(() => { addCopy(ref.current!); drawDiagrams(ref.current!).then(drawn).catch(() => {}); }, [html]);
  return (
    <div class="msg bot">
      <div class="md" ref={ref} dangerouslySetInnerHTML={{ __html: html }} />
      {choices.length > 0 && <div class="choices">
        {choices.map((c) => <button class="btn" type="button" disabled={!open} onClick={() => send(c)}>{c}</button>)}
      </div>}
    </div>
  );
}

// What shows in a chat with no messages yet: what needs you, and where you left off.
function Launch() {
  const busy = chats.value.filter((c) => c.running).length;
  // Cards waiting for you: in review, or failed. Newest activity first (last comment, else creation).
  const last = (t: Task) => t.comments[t.comments.length - 1];
  const needs = tasks.value.filter((t) => t.lane === 'review' || t.error).sort((a, b) => (last(b)?.at ?? b.createdAt) - (last(a)?.at ?? a.createdAt));
  const recent = chats.value.filter((c) => c.id !== chatId.value && c.title).slice(0, 4);
  return (
    <div class="launch">
      <div class="mark" aria-hidden="true"><Icon n="logo" /></div>
      <h2>What are we building?</h2>
      <p class="hint">{chatMeta.value.agent?.name ?? 'Daedalus'} is ready.</p>
      {busy > 0 && <div class="tiles"><div class="tile live"><b>{busy}</b><span>running now</span></div></div>}
      {needs.length > 0 && <div class="needs">
        <div class="hint">Needs you</div>
        <ul class="recent" aria-label="Needs you">
          {needs.map((t) => <li><button type="button" onClick={() => go('tasks')}>
            <span class="col">
              <span class="line"><span class="t">{t.title}</span><span class="hint">{agentLabel(t.agent)}</span></span>
              <span class={t.error ? 'sub err' : 'sub hint'}>{t.error ?? last(t)?.text.slice(0, 140)}</span>
            </span>
          </button></li>)}
        </ul>
      </div>}
      {recent.length > 0 && <ul class="recent" aria-label="Recent chats">
        {recent.map((c) => <li><button type="button" onClick={() => openChat(c.id)}>
          {c.running && <span class="dot" role="img" aria-label="running" />}
          <span class="t">{c.title}</span><span class="hint">{c.agent.name} · {ago(c.updatedAt)}</span>
        </button></li>)}
      </ul>}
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
  // consecutive tool calls collapse into one group
  const groups = list.reduce<(Item | Item[])[]>((a, i) => { const l = a[a.length - 1]; if (i.kind !== 'tool') a.push(i); else if (Array.isArray(l)) l.push(i); else a.push([i]); return a; }, []);
  const follow = () => { const el = ref.current!; if (stick.current) el.scrollTop = el.scrollHeight; };
  useLayoutEffect(follow, [list, chatId.value]);
  const lastUser = list.findLastIndex((i) => i.kind === 'user');
  useEffect(() => { stick.current = true; setAway(false); }, [chatId.value]);
  return (
    <div class="logwrap">
      <div class="log" ref={ref} role="log" aria-live="polite" aria-label="Conversation"
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; setAway(!stick.current); }}>
        {!list.length && <Launch />}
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
        {running.value && list[list.length - 1]?.kind !== 'bot' && <div class="typing" role="status" aria-label="Working"><i /><i /><i /></div>}
      </div>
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
