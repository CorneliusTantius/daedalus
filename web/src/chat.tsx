import { Fragment } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { accountOf, ago, chatId, chatMeta, chats, conn, drawer, events, modelOf, go, items, openChat, running, send, setChatRun, settings, stop, loadSubs, type Item } from './state';
import { agentLabel } from './label';
import { md } from './md';
import { splitChoices } from './choices';
import { splitBlocks, type Part } from './blocks';
import { drawDiagrams, warmDiagrams } from './diagrams';
import { toast } from './toast';
import { Icon } from './icons';
import { Select } from './ui';
import { ModelPick } from './model';

function ChatHead() {
  const m = chatMeta.value;
  const chat = chats.value.find((c) => c.id === m.id);
  const st = chatId.value && conn.value !== 'open' ? conn.value : '';
  const chips = [m.model && (modelOf(m.model) || accountOf(m.model)?.label), m.thinking].filter(Boolean);
  return (
    <header class="chead">
      <button class="ico burger" type="button" aria-label="Chats" onClick={() => (drawer.value = !drawer.value)}><Icon n="menu" /></button>
      <div class="ctitles">
        <h1>{chat?.title || 'New chat'}</h1>
        <div class="csub">{m.agent && <b>{m.agent.name}</b>}{chips.map((c) => <span>{c}</span>)}</div>
      </div>
      {st && <span class={'status ' + st} role="status">{st}</span>}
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
  if (text.includes('```mermaid')) warmDiagrams();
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

// Subagents this chat started that are still working, polled while the chat runs.
function Subs({ id }: { id: string }) {
  const [subs, setSubs] = useState<{ id: string; agent: string; tools: number }[]>([]);
  useEffect(() => {
    let live = true;
    const tick = () => loadSubs(id).then((s) => live && setSubs(s), () => {});
    tick(); const t = setInterval(tick, 2000);
    return () => { live = false; clearInterval(t); };
  }, [id]);
  if (!subs.length) return null;
  return <ul class="subs" aria-label="Subagents working">{subs.map((s) => <li><span class="dot" aria-hidden="true" /><b>{s.agent}</b><span>working · {s.tools} tool {s.tools === 1 ? 'call' : 'calls'}</span></li>)}</ul>;
}

// What shows in a chat with no messages yet: a mission-control home (what runs, where you left off).
function Launch() {
  const m = chatMeta.value;
  const ws = settings.value.workspaces.find((w) => w.id === m.workspace)?.name;
  const model = m.model && (modelOf(m.model) || accountOf(m.model)?.label);
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const busy = chats.value.filter((c) => c.running).length;
  const recent = chats.value.filter((c) => c.id !== chatId.value && c.title).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 4);
  return (
    <div class="home-wrap">
      <div class="home-head">
        <p class="home-meta"><span class="home-mark" aria-hidden="true"><Icon n="logo" /></span>{[ws, m.agent?.name, model].filter(Boolean).join(' · ') || 'Daedalus'}</p>
        <h2>{greet}.</h2>
        <p class="home-ready">Ready when you are.</p>
      </div>
      <div class="home-stats">
        <div class={'home-stat hud' + (busy ? ' hot' : '')}><b>{busy}</b><span>running</span></div>
        <div class="home-stat hud"><b>{chats.value.length}</b><span>chats</span></div>
      </div>
      {recent.length > 0 && <section>
        <h3 class="tag home-sec">Recent</h3>
        <ul class="home-list" aria-label="Recent chats">
          {recent.map((c) => <li><button type="button" class="home-row" onClick={() => openChat(c.id)}>
            {c.running ? <span class="dot" role="img" aria-label="running" /> : <span class="home-pad" aria-hidden="true" />}
            <span class="t">{c.title}</span><span class="meta">{c.agent.name} · {ago(c.updatedAt)}</span>
          </button></li>)}
        </ul>
      </section>}
      <p class="home-keys"><kbd>{navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl'}</kbd> <kbd>K</kbd> <span class="hint">search anywhere</span></p>
    </div>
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
    <>
    <div class="logwrap">
      <div class="log" ref={ref} role="log" aria-live="polite" aria-label="Conversation"
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; setAway(!stick.current); }}>
        {!list.length && <Launch />}
        <Fragment key={`${chatMeta.value.id}:${cur}`}>{shown.map((g) => {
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
                  <details class={i.failed ? 'tool failed' : 'tool'}>
                    <summary><b>{name}</b><span class="cmd">{cmd.split('\n')[0]}</span></summary>
                    <pre>{cmd}</pre>
                    {!!i.out && <pre class="out">{i.out}</pre>}
                  </details>
                );
              })}
            </details>
          );
        })}</Fragment>
        {running.value && !!chatMeta.value.id && <Subs id={chatMeta.value.id} />}
        {running.value && list[list.length - 1]?.kind !== 'bot' && <div class="typing" role="status" aria-label="Working"><i /><i /><i /></div>}
      </div>
      {away && <button class="down" type="button" aria-label="Scroll to latest" title="Latest" onClick={() => { const el = ref.current!; stick.current = true; el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); }}><Icon n="chevron" /></button>}
    </div>
      {n > 1 && <div class="pager" role="group" aria-label="Messages">
        <button class="ico" type="button" aria-label="Older" disabled={cur === 0} onClick={() => page(-1)}><Icon n="chevron" /></button>
        <span>{cur + 1} / {n}</span>
        <button class="ico" type="button" aria-label="Newer" disabled={cur === n - 1} onClick={() => page(1)}><Icon n="chevron" /></button>
      </div>}
    </>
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
    if (!p || running.value || !chatMeta.value.model) return;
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
          : <button class="send" type="submit" aria-label="Send" title="Send" disabled={!text.trim() || !chatMeta.value.model}><Icon n="send" /></button>}
      </div>
      <div class="cfootnote">
        <div style={{ display: 'flex', gap: '.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <ModelPick id="cmodel" label="Model" hideLabel value={chatMeta.value.model ?? ''} onChange={(model) => setChatRun(model, model.split(':')[0] === (chatMeta.value.model ?? '').split(':')[0] ? chatMeta.value.thinking ?? '' : '')} />
          {!!accountOf(chatMeta.value.model ?? '')?.thinkingLevels.length && (
            <Select id="cthink" aria-label="Thinking level" value={chatMeta.value.thinking ?? ''} onChange={(thinking) => setChatRun(chatMeta.value.model ?? '', thinking)}
              options={[{ value: '', label: 'Default thinking' }, ...(accountOf(chatMeta.value.model ?? '')?.thinkingLevels ?? []).map((l) => ({ value: l, label: l }))]} />
          )}
        </div>
        {ctx?.type === 'context' && <span class="meter" title={`${ctx.used.toLocaleString()} of ${ctx.window.toLocaleString()} tokens. Older messages are summarised automatically near the limit.`}>
          <span class="bar"><i style={{ width: Math.min(pct, 100) + '%' }} /></span>{pct}% context
        </span>}
      </div>
    </form>
  );
}

export const ChatView = () => <><ChatHead /><Log /><Composer /></>;
