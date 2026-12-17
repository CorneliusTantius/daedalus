import { useEffect, useRef, useState } from 'preact/hooks';
import { LANES, addTask, chats, commentTask, getRepos, go, openChat, removeTask, runTaskNow, settings, tasks, updateTask, type Lane, type Task } from '../state';
import { Icon } from '../icons';
import { md } from '../md';
import { toastError as fail } from '../toast';
import { askConfirm } from '../confirm';
import { Select } from '../ui';
import { agentLabel } from '../label';

const APPROVE = 'Mark this done? Its worktrees are removed. Nothing is merged or pushed, and a branch that is not pushed is kept.';

// Tasks: a plain list. Needs you first, then Working, then Done. Click one to open it.
export function TasksPage() {
  const [adding, setAdding] = useState(false);
  const [edit, setEdit] = useState<Task | undefined>();
  const [all, setAll] = useState(false); // Done list expanded
  const approve = async (t: Task) => { if (await askConfirm(APPROVE)) updateTask(t.id, { lane: 'done' }).catch(fail); };
  const groups: [Lane, string][] = [['review', 'Needs you'], ['working', 'Working'], ['done', 'Done']];
  const none = !tasks.value.length && !adding;
  return (
    <section class="page board-page" aria-labelledby="taskT">
      <h2 id="taskT">Tasks<button class="btn" type="button" onClick={() => setAdding(true)}><Icon n="plus" />New task</button></h2>
      <div class="tlist">
        {adding && <AddBox done={() => setAdding(false)} />}
        {none && <p class="hint">Nothing yet. Ask Daedalus in a chat, or add one here.</p>}
        {groups.map(([lane, label]) => {
          const list = tasks.value.filter((t) => t.lane === lane).reverse();
          if (!list.length) return null;
          const shown = lane === 'done' && !all ? list.slice(0, 5) : list;
          return (
            <div class="tgroup" data-lane={lane}>
              <div class="hint">{label} · {list.length}</div>
              <ul aria-label={label}>{shown.map((t) => <Row t={t} edit={() => setEdit(t)} approve={() => approve(t)} />)}</ul>
              {lane === 'done' && list.length > 5 && !all && <button class="clink" type="button" onClick={() => setAll(true)}>Show all {list.length}</button>}
            </div>
          );
        })}
      </div>
      {edit && <EditDialog task={edit} close={() => setEdit(undefined)} />}
    </section>
  );
}

function Row({ t, edit, approve }: { t: Task; edit: () => void; approve: () => void }) {
  const running = !!t.chat && !!chats.value.find((c) => c.id === t.chat)?.running;
  const last = t.comments[t.comments.length - 1];
  return (
    <li class={running ? 'trow busy' : 'trow'}>
      <button type="button" class="cmain" onClick={edit}>
        <span class="line"><span class="ctitle">{t.title}</span>{t.agent && <span class="hint">{agentLabel(t.agent)}</span>}</span>
        {t.error ? <span class="sub err">{t.error}</span> : t.warn ? <span class="sub warn">{t.warn}</span>
          : last ? <span class="sub hint">{last.text.slice(0, 140)}</span> : t.description && <span class="sub hint">{t.description.slice(0, 140)}</span>}
      </button>
      {running && <span class="work"><i />Working</span>}
      {t.lane === 'review' && <button class="btn" type="button" onClick={approve}>Done</button>}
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
  const who = (by: string) => (by === 'you' ? 'You' : settings.value.agents.some((a) => a.id === by) ? agentLabel(by) : 'Agent');
  // every run of this card that still exists, oldest first
  const runs = live.chats.flatMap((id) => chats.value.find((c) => c.id === id) ?? []);
  const save = async () => {
    if (!title.trim()) return;
    if (lane === 'done' && task.lane !== 'done' && !(await askConfirm(APPROVE))) return;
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
            <Select class={'istatus ' + lane} aria-label="Status" value={lane} onChange={setLane}
              options={LANES.map(([value, label]) => ({ value, label }))} />
            {running && <span class="work"><i />Agent working</span>}
            {live.error && <div class="iflag err">{live.error}</div>}
            {live.warn && <div class="iflag">{live.warn}</div>}
            <div class="idetails">
              <h3>Details</h3>
              <label for="tagent">Assignee</label>
              <Select id="tagent" value={agent} onChange={setAgent}
                options={[{ value: '', label: 'Default agent' }, ...settings.value.agents.map((a) => ({ value: a.id, label: agentLabel(a.id) }))]} />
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
