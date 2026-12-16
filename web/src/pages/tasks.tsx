import { useEffect, useRef, useState } from 'preact/hooks';
import { LANES, addTask, boardSettings, chats, getRepos, go, lanes, openChat, removeTask, runTaskNow, setBoardSettings, setLaneRun, settings, tasks, updateTask, type Lane, type Task } from '../state';
import { Icon } from '../icons';

const CONCLUDE = 'Conclude this card? Its worktrees are removed (kept if they have uncommitted changes or the agent is still running) and merged task branches are deleted.';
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
  const move = (t: Task, lane: Lane) => { if (lane === 'concluded' && !confirm(asking(t))) return; updateTask(t.id, { lane }).catch(fail); };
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
              {t.chat && <button type="button" class="clink" onClick={() => { if (go('chat')) openChat(t.chat!); }}>Open chat</button>}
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

function EditDialog({ task, close, fail }: { task: Task; close: () => void; fail: (e: unknown) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [lane, setLane] = useState<Lane>(task.lane);
  const [agent, setAgent] = useState(task.agent);
  const [repos, setRepos] = useState(task.repos);
  const [found, setFound] = useState<{ root: string; repos: string[] }>({ root: '', repos: [] });
  const locked = !!task.workdir; // worktrees exist, so the repos can't change any more
  useEffect(() => { ref.current?.showModal(); }, []);
  useEffect(() => { getRepos(agent).then(setFound).catch(() => setFound({ root: '', repos: [] })); }, [agent]);
  const save = (e: Event) => {
    e.preventDefault();
    if (!title.trim()) return;
    if (lane === 'concluded' && task.lane !== 'concluded' && !confirm(asking(task))) return;
    updateTask(task.id, { title: title.trim(), description, lane, agent, ...(locked ? {} : { repos: repos.filter((r) => found.repos.includes(r)) }) }).catch(fail);
    close();
  };
  const shown = locked ? task.repos : found.repos;
  return (
    <dialog ref={ref} class="taskdlg" onClose={close}>
      <form onSubmit={save}>
        <label for="ttitle">Title</label>
        <input id="ttitle" value={title} autocomplete="off" onInput={(e) => setTitle(e.currentTarget.value)} />
        <label for="tdesc">Description</label>
        <textarea id="tdesc" rows={6} value={description} onInput={(e) => setDescription(e.currentTarget.value)} />
        <label for="tlane">Status</label>
        <select id="tlane" value={lane} onChange={(e) => setLane(e.currentTarget.value as Lane)}>
          {LANES.map(([v, l]) => <option value={v}>{l}</option>)}
        </select>
        <label for="tagent">Agent</label>
        <select id="tagent" value={agent} onChange={(e) => setAgent(e.currentTarget.value)}>
          <option value="">Default agent</option>
          {settings.value.agents.map((a) => <option value={a.id}>{a.name}</option>)}
        </select>
        {shown.length > 0 && <>
          <label>Repos</label>
          <ul class="checks" aria-label="Repos">
            {shown.map((r) => (
              <li><label class="wsitem">
                <input type="checkbox" disabled={locked} checked={repos.includes(r)} onChange={(e) => setRepos(e.currentTarget.checked ? [...repos, r] : repos.filter((x) => x !== r))} />
                <span class="t">{r === '.' ? 'Workspace' : r}</span>
              </label></li>
            ))}
          </ul>
        </>}
        {task.chat && <div class="inline" style="margin-top:.75rem">
          <button class="btn" type="button" onClick={() => { close(); if (go('chat')) openChat(task.chat!); }}>Open chat</button>
          <button class="btn" type="button" onClick={() => { runTaskNow(task.id).catch(fail); close(); }}>Run again</button>
        </div>}
        <div class="row">
          <button class="btn danger" type="button" onClick={() => { removeTask(task.id).catch(fail); close(); }}>Delete</button>
          <span class="grow" />
          <button class="btn" type="button" onClick={close}>Cancel</button>
          <button class="btn primary" type="submit" disabled={!title.trim()}>Save</button>
        </div>
      </form>
    </dialog>
  );
}
