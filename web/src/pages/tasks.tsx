import { useEffect, useRef, useState } from 'preact/hooks';
import { LANES, addTask, chats, commentTask, getRepos, go, openChat, removeTask, runTaskNow, settings, tasks, updateTask, type Lane, type Task } from '../state';
import { Icon } from '../icons';
import { md } from '../md';
import { toastError as fail } from '../toast';
import { askConfirm } from '../confirm';
import { Select } from '../ui';
import { agentLabel } from '../label';

const APPROVE = 'Mark this done? Its worktrees are removed. Nothing is merged or pushed, and a branch that is not pushed is kept.';

// Cards waiting for you, one at a time. The shown card stays put when others arrive; replying sends it back to its agent.
export function Deck({ cards, open }: { cards: Task[]; open: (t: Task) => void }) {
  const [id, setId] = useState(cards[0].id);
  const [text, setText] = useState('');
  const i = Math.max(0, cards.findIndex((c) => c.id === id));
  const t = cards[i];
  const c = t.comments[t.comments.length - 1];
  const step = (d: number) => setId(cards[(i + d + cards.length) % cards.length].id);
  const act = (f: () => Promise<unknown>) => f().then(() => setText('')).catch((e) => fail(e));
  return (
    <section class="deck" onKeyDown={(e) => { if (e.target instanceof HTMLInputElement) return; if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); }}>
      <h3 class="tag home-sec">Needs you <span class="tcount">{cards.length}</span></h3>
      <div class="deck-card hud" key={t.id}>
        <div class="home-line"><button type="button" class="t deck-title" onClick={() => open(t)}>{t.title}</button><span class="hint">{agentLabel(t.agent)}</span></div>
        <p class={t.error ? 'deck-body err' : 'deck-body'}>{t.error ?? c?.text ?? 'Waiting for you.'}</p>
        <form class="deck-reply" onSubmit={(e) => { e.preventDefault(); const v = text.trim(); if (v) act(async () => { await commentTask(t.id, v); await updateTask(t.id, { lane: 'working' }); }); }}>
          <input value={text} placeholder="Anything to add?" aria-label="Reply to the agent" onInput={(e) => setText(e.currentTarget.value)} />
          <button class="btn" type="submit" disabled={!text.trim()}>Send back</button>
        </form>
        <div class="deck-acts">
          {t.error ? <button class="btn" type="button" onClick={() => act(() => runTaskNow(t.id))}>Retry</button> : <button class="btn primary" type="button" onClick={() => askConfirm(APPROVE).then((ok) => { if (ok) act(() => updateTask(t.id, { lane: 'done' })); })}>Approve</button>}
          {t.chat && <button class="btn" type="button" onClick={async () => { if (await go('chat')) openChat(t.chat!); }}>Open chat</button>}
          {cards.length > 1 && <span class="deck-pager"><button class="ico" type="button" aria-label="Previous card" onClick={() => step(-1)}>‹</button><span>{i + 1} / {cards.length}</span><button class="ico" type="button" aria-label="Next card" onClick={() => step(1)}>›</button></span>}
        </div>
      </div>
    </section>
  );
}

// Tasks: a plain list. Needs you first, then Working, then Done. Click one to open it.
export function TasksPage() {
  const [adding, setAdding] = useState(false);
  const [edit, setEdit] = useState<Task | undefined>();
  const [all, setAll] = useState(false); // Done list expanded
  const groups: [Lane, string][] = [['review', 'Needs you'], ['working', 'Working'], ['done', 'Done']];
  const none = !tasks.value.length && !adding;
  const count = (lane: Lane) => tasks.value.filter((t) => t.lane === lane).length;
  return (
    <section class="page board-page" aria-labelledby="taskT">
      <header class="thead">
        <h2 id="taskT">Tasks</h2>
        <div class="tsum">
          {groups.map(([lane, label]) => <span class="tstat" data-lane={lane}><i class="tdot" />{label}<b>{count(lane)}</b></span>)}
          <button class="btn primary" type="button" onClick={() => setAdding(true)}><Icon n="plus" />New task</button>
        </div>
      </header>
      <div class="tlist">
        {adding && <AddBox done={() => setAdding(false)} />}
        {none && <div class="empty"><Icon n="kanban" /><div class="hint">Nothing yet. Ask Daedalus in a chat, or add one here.</div></div>}
        {groups.map(([lane, label]) => {
          const list = tasks.value.filter((t) => t.lane === lane).reverse();
          if (!list.length) return null;
          if (lane === 'review') return <Deck cards={list} open={setEdit} />;
          const shown = lane === 'done' && !all ? list.slice(0, 5) : list;
          return (
            <div class="tgroup" data-lane={lane}>
              <div class="tag">{label} <span class="tcount">{list.length}</span></div>
              <ul aria-label={label}>{shown.map((t, i) => <Row key={t.id} t={t} i={i} edit={() => setEdit(t)} />)}</ul>
              {lane === 'done' && list.length > 5 && !all && <button class="clink" type="button" onClick={() => setAll(true)}>Show all {list.length}</button>}
            </div>
          );
        })}
      </div>
      {edit && <EditDialog task={edit} close={() => setEdit(undefined)} />}
    </section>
  );
}

function Row({ t, i, edit }: { t: Task; i: number; edit: () => void }) {
  const running = !!t.chat && !!chats.value.find((c) => c.id === t.chat)?.running;
  const last = t.comments[t.comments.length - 1];
  return (
    <li class={running ? 'trow busy' : 'trow'} style={`--i:${i}`}>
      <i class="tdot" aria-hidden="true" />
      <button type="button" class="cmain" onClick={edit}>
        <span class="ctitle">{t.title}</span>
        {t.error ? <span class="sub err">{t.error}</span> : t.warn ? <span class="sub warn">{t.warn}</span>
          : last ? <span class="sub hint">{last.text.slice(0, 140)}</span> : t.description && <span class="sub hint">{t.description.slice(0, 140)}</span>}
      </button>
      {running && <span class="work"><i />Working</span>}
      {t.agent && <span class="chip">{agentLabel(t.agent)}</span>}
    </li>
  );
}

function AddBox({ done }: { done: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const sent = useRef(false); // Enter and the blur it causes must not add twice
  const submit = () => { if (sent.current) return; sent.current = true; const t = ref.current!.value.trim(); if (t) addTask(t).catch(fail); done(); };
  return <input ref={ref} class="addbox" aria-label="Task title" placeholder="Task title, then Enter" autocomplete="off"
    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } else if (e.key === 'Escape') done(); }} onBlur={submit} />;
}

// The card opened up, laid out like a Jira issue: title and description on the left, status and details on the right.
function EditDialog({ task, close }: { task: Task; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [writing, setWriting] = useState(false); // description shows as text until clicked
  const descRef = useRef<HTMLTextAreaElement>(null);
  const [agent, setAgent] = useState(task.agent);
  const [repos, setRepos] = useState(task.repos);
  const [found, setFound] = useState<{ root: string; repos: string[] }>({ root: '', repos: [] });
  const locked = !!task.workdir; // worktrees exist, so the repos can't change any more
  const live = tasks.value.find((t) => t.id === task.id) ?? task; // run state keeps up while the card is open
  const running = !!live.chat && !!chats.value.find((c) => c.id === live.chat)?.running;
  const dirty = title !== task.title || description !== task.description || agent !== task.agent
    || repos.length !== task.repos.length || repos.some((r) => !task.repos.includes(r));
  useEffect(() => { ref.current?.showModal(); }, []);
  useEffect(() => descRef.current?.focus(), [writing]);
  useEffect(() => { getRepos(agent).then(setFound).catch(() => setFound({ root: '', repos: [] })); }, [agent]);
  const [comment, setComment] = useState('');
  const post = () => { const text = comment.trim(); if (!text) return; commentTask(task.id, text).then(() => setComment('')).catch(fail); };
  const who = (by: string) => (by === 'you' ? 'You' : settings.value.agents.some((a) => a.id === by) ? agentLabel(by) : 'Agent');
  // every run of this card that still exists, oldest first
  const runs = live.chats.flatMap((id) => chats.value.find((c) => c.id === id) ?? []);
  const save = async () => {
    if (!title.trim()) return;
    updateTask(task.id, { title: title.trim(), description, agent, ...(locked ? {} : { repos: repos.filter((r) => found.repos.includes(r)) }) }).catch(fail);
    close();
  };
  const remove = async () => { if (!(await askConfirm('Delete this card?', { danger: true }))) return; removeTask(task.id).catch(fail); close(); };
  const shown = locked ? task.repos : found.repos;
  const repoName = (r: string) => (r === '.' ? 'Workspace' : r);
  return (
    // a click on the backdrop closes the card, unless that would throw away changes
    <dialog ref={ref} class="taskdlg hud" aria-labelledby="tkey" onClose={close} onMouseDown={(e) => { if (e.target === e.currentTarget && !dirty && !comment.trim()) close(); }}>
      <div class="issue">
        <div class="ihead">
          <span id="tkey" class="tag ikey"><Icon n="kanban" />TASK-{task.id.slice(0, 4).toUpperCase()}</span>
          <span class="grow" />
          <button class="ico" type="button" aria-label="Delete card" title="Delete card" onClick={remove}><Icon n="trash" /></button>
          <button class="ico" type="button" aria-label="Close" title="Close" autofocus onClick={close}><Icon n="x" /></button>
        </div>
        <div class="ibody">
          <div class="imain">
            <div class="ititle" data-value={title}>
              <textarea rows={1} aria-label="Title" value={title} onInput={(e) => setTitle(e.currentTarget.value.replace(/\n/g, ' '))}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (dirty) save(); } }} />
            </div>
            <div class="isect"><h3>Description</h3>
              {!writing && <button class="ico" type="button" aria-label="Edit description" title="Edit description" onClick={() => setWriting(true)}><Icon n="pencil" /></button>}
            </div>
            {writing
              ? <textarea class="idesc" aria-label="Description" rows={10} value={description} ref={descRef} onInput={(e) => setDescription(e.currentTarget.value)} />
              : description.trim()
                // clicking the text edits it, but links still open and selecting text still works
                ? <div class="idesc md" onClick={(e) => { if (!(e.target as Element).closest('a') && !getSelection()?.toString()) setWriting(true); }} dangerouslySetInnerHTML={{ __html: md(description, true) }} />
                : <button class="idesc" type="button" onClick={() => setWriting(true)}>Add a description…</button>}
            <div class="isect"><h3>Comments</h3><span class="tcount">{live.comments.length}</span></div>
            <div class="thread">
              {live.comments.map((c, i) => (
                <div class="icomment" key={i}>
                  <div class="iby"><b>{who(c.by)}</b><time>{new Date(c.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time></div>
                  <div class="md" dangerouslySetInnerHTML={{ __html: md(c.text, true) }} />
                </div>
              ))}
            </div>
            <textarea class="inew" aria-label="New comment" rows={2} placeholder="Add a comment…" value={comment} onInput={(e) => setComment(e.currentTarget.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); post(); } }} />
            {comment.trim() && <div class="inline"><button class="btn" type="button" onClick={post}>Post comment</button></div>}
          </div>
          <div class="iside">
            <div class="istatus">
              <span class="chip">{LANES.find(([l]) => l === task.lane)![1]}</span>
              {running && <span class="work"><i />Agent working</span>}
            </div>
            {live.error && <div class="iflag err">{live.error}</div>}
            {live.warn && <div class="iflag">{live.warn}</div>}
            <div class="idetails">
              <h3>Details</h3>
              <div class="kv">
                <label for="tagent">Assignee</label>
                <Select id="tagent" value={agent} onChange={setAgent}
                  options={[{ value: '', label: 'Default agent' }, ...settings.value.agents.map((a) => ({ value: a.id, label: agentLabel(a.id) }))]} />
              </div>
              {shown.length > 0 && <div class="kv kv-repos">
                <span class="ilabel">Repos</span>
                {locked
                  ? <div class="crepos">{shown.map((r) => <span key={r}>{repoName(r)}</span>)}</div>
                  : <ul class="checks" aria-label="Repos">
                    {shown.map((r) => (
                      <li key={r}><label class="wsitem">
                        <input type="checkbox" checked={repos.includes(r)} onChange={(e) => setRepos(e.currentTarget.checked ? [...repos, r] : repos.filter((x) => x !== r))} />
                        <span class="t">{repoName(r)}</span>
                      </label></li>
                    ))}
                  </ul>}
              </div>}
              <div class="kv">
                <span class="ilabel">Created</span>
                <span>{new Date(task.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</span>
              </div>
            </div>
            {runs.length > 0 && <div class="ichats">
              {runs.map((c) => <button class="btn" type="button" onClick={async () => { close(); if (await go('chat')) openChat(c.id); }}>Open {c.agent.name || 'agent'} chat</button>)}
            </div>}
            {live.chat && <div class="inline">
              <button class="btn" type="button" disabled={running} onClick={() => { runTaskNow(task.id).catch(fail); close(); }}>{live.error ? 'Retry' : 'Run again'}</button>
            </div>}
          </div>
        </div>
        {dirty && <div class="row">
          <span class="hint grow">Unsaved changes</span>
          <button class="btn" type="button" onClick={close}>Cancel</button>
          <button class="btn primary" type="button" disabled={!title.trim()} onClick={save}>Save</button>
        </div>}
      </div>
    </dialog>
  );
}
