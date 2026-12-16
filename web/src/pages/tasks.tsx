import { useEffect, useRef, useState } from 'preact/hooks';
import { LANES, addTask, boardSettings, chats, commentTask, getRepos, go, lanes, openChat, removeTask, runTaskNow, setBoardSettings, setLaneRun, settings, tasks, updateTask, type Lane, type Task } from '../state';
import { Icon } from '../icons';
import { md } from '../md';
import { askConfirm } from '../confirm';

const CONCLUDE = 'Approve this card? Its branch is merged into the repo (not pushed), then its worktrees and merged branch are removed.';
const asking = (t: Task) => CONCLUDE + (boardSettings.value.deleteChats && t.chats.length ? ` Its ${t.chats.length} chat(s) are deleted too.` : '');

// Task board: drag a card to move it, click it to edit. Saves on every change.
// A bolt on a lane means a card entering it starts an agent. Concluded is the approved lane: it stays collapsed until opened.
export function TasksPage() {
  const [adding, setAdding] = useState<Lane | ''>('');
  const [over, setOver] = useState<Lane | ''>('');
  const [open, setOpen] = useState(false); // Concluded lane expanded
  const [edit, setEdit] = useState<Task | undefined>();
  const [err, setErr] = useState('');
  const fail = (e: unknown) => setErr((e as Error).message);
  const move = async (t: Task, lane: Lane) => { if (lane === 'concluded' && !(await askConfirm(asking(t)))) return; updateTask(t.id, { lane }).catch(fail); };
  const drop = (lane: Lane, e: DragEvent) => {
    e.preventDefault(); setOver('');
    const t = tasks.value.find((x) => x.id === e.dataTransfer?.getData('text/plain'));
    if (t && t.lane !== lane) move(t, lane);
  };
  const { max, deleteChats } = boardSettings.value;
  return (
    <section class="page board-page" aria-labelledby="taskT">
      <h2 id="taskT">Tasks
        <span class="bset">
          <label class="maxrun">Delete chats when concluded
            <input type="checkbox" checked={deleteChats} onChange={(e) => setBoardSettings({ deleteChats: e.currentTarget.checked }).catch(fail)} />
          </label>
          <label class="maxrun">Max running
            <input type="number" min={1} max={50} value={max} aria-label="Maximum agents running at a time"
              onChange={(e) => { const n = Number(e.currentTarget.value); setBoardSettings({ max: n }).catch((x) => { e.currentTarget.value = String(boardSettings.value.max); fail(x); }); }} />
          </label>
        </span>
      </h2>
      {err && <div class="note err" role="alert" style="padding:0 1.25rem">{err}</div>}
      <div class="board">
        {LANES.map(([lane, label]) => {
          const list = tasks.value.filter((t) => t.lane === lane);
          const closed = lane === 'concluded' && !open;
          return (
            <div class={(over === lane ? 'lane over' : 'lane') + (closed ? ' closed' : '')} onDragOver={(e) => { e.preventDefault(); setOver(lane); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(''); }} onDrop={(e) => drop(lane, e)}>
              <div class="lhead"><span class="lname">{label}</span><span class="count">{list.length}</span><span class="grow" />
                {lane === 'concluded'
                  ? <button class="ico" type="button" aria-expanded={open} aria-label={open ? 'Collapse Concluded' : 'Expand Concluded'} onClick={() => setOpen(!open)}><span class={open ? 'chev open' : 'chev'}><Icon n="chevron" /></span></button>
                  : <>
                    <button class={lanes.value[lane] ? 'ico trig on' : 'ico trig'} type="button" aria-pressed={lanes.value[lane]} aria-label={`Run an agent when a card enters ${label}`} title={lanes.value[lane] ? 'An agent runs when a card enters this lane' : 'Run an agent when a card enters this lane'} onClick={() => setLaneRun(lane, !lanes.value[lane]).catch(fail)}><Icon n="bolt" /></button>
                    <button class="ico" type="button" aria-label={`Add to ${label}`} title="Add task" onClick={() => setAdding(lane)}><Icon n="plus" /></button>
                  </>}
              </div>
              {!closed && <div class="cards">
                {adding === lane && <AddBox lane={lane} done={() => setAdding('')} fail={fail} />}
                {list.map((t) => <Card t={t} edit={() => setEdit(t)} />)}
              </div>}
            </div>
          );
        })}
      </div>
      {edit && <EditDialog task={edit} close={() => setEdit(undefined)} fail={fail} />}
    </section>
  );
}

function Card({ t, edit }: { t: Task; edit: () => void }) {
  const running = !!t.chat && !!chats.value.find((c) => c.id === t.chat)?.running;
  return (
    <div class={running ? 'card busy' : 'card'} draggable onDragStart={(e) => e.dataTransfer?.setData('text/plain', t.id)}>
      <button type="button" class="cmain" onClick={edit}>
        <span class="ctitle">{t.title}</span>
        {t.description && <span class="cdesc">{t.description}</span>}
      </button>
      {t.repos.length > 0 && <div class="crepos">{t.repos.map((r) => <span>{r === '.' ? 'workspace' : r}</span>)}</div>}
      {t.warn && <div class="cwarn" title={t.warn}>{t.warn}</div>}
      {(t.chat || t.error || t.agent) && (
        <div class="cfoot">
          {running ? <span class="work"><i />Working</span>
            : <>
              {t.error && <span class="cerr" title={t.error}>{t.error}</span>}
              {t.chat && <button type="button" class="clink" onClick={async () => { if (await go('chat')) openChat(t.chat!); }}>Open chat</button>}
            </>}
          {t.agent && <span class="cagent">{settings.value.agents.find((a) => a.id === t.agent)?.name ?? t.agent}</span>}
        </div>
      )}
    </div>
  );
}

function AddBox({ lane, done, fail }: { lane: Lane; done: () => void; fail: (e: unknown) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const sent = useRef(false); // Enter and the blur it causes must not add twice
  const submit = () => { if (sent.current) return; sent.current = true; const t = ref.current!.value.trim(); if (t) addTask(t, lane).catch(fail); done(); };
  return <input ref={ref} class="addbox" aria-label="Task title" placeholder="Task title" autocomplete="off"
    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } else if (e.key === 'Escape') done(); }} onBlur={submit} />;
}

// The card opened up, laid out like a Jira issue: title and description on the left, status and details on the right.
function EditDialog({ task, close, fail }: { task: Task; close: () => void; fail: (e: unknown) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [writing, setWriting] = useState(false); // description shows as text until clicked
  const descRef = useRef<HTMLTextAreaElement>(null);
  const [lane, setLane] = useState<Lane>(task.lane);
  const [agent, setAgent] = useState(task.agent);
  const [repos, setRepos] = useState(task.repos);
  const [found, setFound] = useState<{ root: string; repos: string[] }>({ root: '', repos: [] });
  const locked = !!task.workdir; // worktrees exist, so the repos can't change any more
  const live = tasks.value.find((t) => t.id === task.id) ?? task; // run state keeps up while the card is open
  const running = !!live.chat && !!chats.value.find((c) => c.id === live.chat)?.running;
  const dirty = title !== task.title || description !== task.description || lane !== task.lane || agent !== task.agent
    || repos.length !== task.repos.length || repos.some((r) => !task.repos.includes(r));
  useEffect(() => { ref.current?.showModal(); }, []);
  useEffect(() => descRef.current?.focus(), [writing]);
  useEffect(() => { getRepos(agent).then(setFound).catch(() => setFound({ root: '', repos: [] })); }, [agent]);
  const [comment, setComment] = useState('');
  const post = () => { const text = comment.trim(); if (!text) return; commentTask(task.id, text).then(() => setComment('')).catch(fail); };
  const who = (by: string) => (by === 'you' ? 'You' : settings.value.agents.find((a) => a.id === by)?.name ?? 'Agent');
  // every run of this card that still exists, oldest first
  const runs = live.chats.flatMap((id) => chats.value.find((c) => c.id === id) ?? []);
  const save = async () => {
    if (!title.trim()) return;
    if (lane === 'concluded' && task.lane !== 'concluded' && !(await askConfirm(asking(task)))) return;
    updateTask(task.id, { title: title.trim(), description, lane, agent, ...(locked ? {} : { repos: repos.filter((r) => found.repos.includes(r)) }) }).catch(fail);
    close();
  };
  const remove = async () => { if (!(await askConfirm('Delete this card?', { danger: true }))) return; removeTask(task.id).catch(fail); close(); };
  const shown = locked ? task.repos : found.repos;
  const repoName = (r: string) => (r === '.' ? 'Workspace' : r);
  return (
    // a click on the backdrop closes the card, unless that would throw away changes
    <dialog ref={ref} class="taskdlg" aria-labelledby="tkey" onClose={close} onMouseDown={(e) => { if (e.target === e.currentTarget && !dirty && !comment.trim()) close(); }}>
      <div class="issue">
        <div class="ihead">
          <span id="tkey" class="ikey"><Icon n="kanban" />TASK-{task.id.slice(0, 4).toUpperCase()}</span>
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
            <div class="isect"><h3>Comments</h3></div>
            {live.comments.map((c) => (
              <div class="icomment">
                <div class="iby"><b>{who(c.by)}</b><time>{new Date(c.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time></div>
                <div class="md" dangerouslySetInnerHTML={{ __html: md(c.text, true) }} />
              </div>
            ))}
            <textarea class="inew" aria-label="New comment" rows={2} placeholder="Add a comment…" value={comment} onInput={(e) => setComment(e.currentTarget.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); post(); } }} />
            {comment.trim() && <div class="inline"><button class="btn" type="button" onClick={post}>Comment</button></div>}
          </div>
          <div class="iside">
            <select class={'istatus ' + lane} aria-label="Status" value={lane} onChange={(e) => setLane(e.currentTarget.value as Lane)}>
              {LANES.map(([v, l]) => <option value={v}>{l}</option>)}
            </select>
            {running && <span class="work"><i />Agent working</span>}
            {live.error && <div class="iflag err">{live.error}</div>}
            {live.warn && <div class="iflag">{live.warn}</div>}
            <div class="idetails">
              <h3>Details</h3>
              <label for="tagent">Assignee</label>
              <select id="tagent" value={agent} onChange={(e) => setAgent(e.currentTarget.value)}>
                <option value="">Default agent</option>
                {settings.value.agents.map((a) => <option value={a.id}>{a.name}</option>)}
              </select>
              {shown.length > 0 && <>
                <span class="ilabel">Repos</span>
                {locked
                  ? <div class="crepos">{shown.map((r) => <span>{repoName(r)}</span>)}</div>
                  : <ul class="checks" aria-label="Repos">
                    {shown.map((r) => (
                      <li><label class="wsitem">
                        <input type="checkbox" checked={repos.includes(r)} onChange={(e) => setRepos(e.currentTarget.checked ? [...repos, r] : repos.filter((x) => x !== r))} />
                        <span class="t">{repoName(r)}</span>
                      </label></li>
                    ))}
                  </ul>}
              </>}
              <span class="ilabel">Created</span>
              <span>{new Date(task.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</span>
            </div>
            {runs.length > 0 && <div class="ichats">
              {runs.map((c) => <button class="btn" type="button" onClick={async () => { close(); if (await go('chat')) openChat(c.id); }}>Open {c.agent.name || 'agent'} chat</button>)}
            </div>}
            {live.chat && <div class="inline">
              <button class="btn" type="button" disabled={running} onClick={() => { runTaskNow(task.id).catch(fail); close(); }}>Run again</button>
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
