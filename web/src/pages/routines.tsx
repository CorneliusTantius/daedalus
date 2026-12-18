import { useState } from 'preact/hooks';
import { routines, saveRoutines, runRoutine, settings, openChat, go, accountOf, type Routine } from '../state';
import { ModelPick } from '../model';
import { askConfirm } from '../confirm';
import { Field, ListPage, Sec, Select, Switch } from '../ui';
import { toastError } from '../toast';
import { agentLabel } from '../label';

// Server-owned run history is not editable; compare and save only the fields the form controls.
type Row = Routine & { key: string; isNew: boolean };
const toRow = (r: Routine): Row => ({ ...r, key: r.id, isNew: false });
const strip = (r: Row) => ({ id: r.id.trim(), name: r.name.trim(), agent: r.agent, workspace: r.workspace, model: r.model, thinking: r.thinking, prompt: r.prompt.trim(), schedule: r.schedule, enabled: r.enabled });
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const when = (r: Routine) => r.schedule.kind === 'interval'
  ? `Every ${r.schedule.minutes} min`
  : `${r.schedule.days.length ? r.schedule.days.map((d) => DAYS[d]).join(' ') : 'Daily'} ${r.schedule.time}`;

export function RoutinesPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [sel, setSel] = useState('');
  const [busy, setBusy] = useState(false);
  const agents = settings.value.agents;
  const onOpen = () => { const r = routines.value.map(toRow); setRows(r); setSel(r[0]?.key ?? ''); };
  const cur = rows.find((r) => r.key === sel);
  const set = (patch: Partial<Row>) => setRows(rows.map((r) => (r.key === sel ? { ...r, ...patch } : r)));
  const add = () => {
    const r: Row = { key: 'new-' + Math.random().toString(36).slice(2, 7), id: '', name: '', agent: settings.value.defaultAgent || agents[0]?.id || '', workspace: settings.value.defaultWorkspace || settings.value.workspaces[0]?.id || '', model: '', thinking: '', prompt: '', schedule: { kind: 'daily', time: '09:00', days: [] }, enabled: true, isNew: true };
    setRows([...rows, r]); setSel(r.key);
  };
  const del = async () => {
    if (!cur || !(await askConfirm(`Delete routine "${cur.name || 'new routine'}"?`, { danger: true }))) return;
    const left = rows.filter((r) => r.key !== sel); setRows(left); setSel(left[0]?.key ?? '');
  };
  const dirty = JSON.stringify(rows.map(strip)) !== JSON.stringify(routines.value.map((r) => strip(toRow(r))));
  const save = async (e: Event) => {
    e.preventDefault();
    if (!dirty) return;
    setBusy(true);
    try {
      const i = rows.findIndex((r) => r.key === sel);
      await saveRoutines(rows.map((r) => ({ ...strip(r), id: r.isNew ? r.id.trim() || slug(r.name) : r.id.trim() } as Routine)));
      const fresh = routines.value.map(toRow);
      setRows(fresh); setSel(fresh.find((r) => r.id === (rows[i]?.id.trim() || slug(rows[i]?.name ?? '')))?.key ?? fresh[0]?.key ?? '');
    } catch (x) { toastError(x); } finally { setBusy(false); }
  };
  const runNow = async () => {
    if (!cur) return;
    try { await runRoutine(cur.id); const fresh = routines.value.map(toRow); setRows(rows.map((r) => fresh.find((f) => f.id === r.id && !r.isNew) ? { ...r, lastRun: fresh.find((f) => f.id === r.id)!.lastRun, lastChat: fresh.find((f) => f.id === r.id)!.lastChat, lastError: undefined } : r)); } catch (x) { toastError(x); }
  };
  const s = cur?.schedule;
  const toggleDay = (d: number) => s?.kind === 'daily' && set({ schedule: { ...s, days: s.days.includes(d) ? s.days.filter((x) => x !== d) : [...s.days, d].sort() } });

  return (
    <ListPage id="routine" title="Routines" onOpen={onOpen} sel={sel} setSel={setSel}
      entries={rows.map((r) => ({ key: r.key, title: r.name || 'New routine', sub: r.isNew ? '' : when(r), on: r.enabled }))}
      addLabel="Add routine" onAdd={add} dirty={dirty} busy={busy} onSave={save}
      empty="No routines yet.">
      {cur && s && <>
        <div class="phead">
          <h3 class="ptitle">{cur.name || 'New routine'}</h3>
          <span class="grow" />
          <Switch checked={cur.enabled} onChange={(enabled) => set({ enabled })} label="Enabled" />
        </div>

        <Sec title="General">
          <Field id="rtname" label="Name">
            <input id="rtname" value={cur.name} placeholder="Morning digest" autocomplete="off" onInput={(e) => set({ name: e.currentTarget.value })} />
          </Field>
          {cur.isNew && (
            <Field id="rtid" label="ID">
              <input id="rtid" value={cur.id} placeholder={slug(cur.name) || 'morning-digest'} autocomplete="off" onInput={(e) => set({ id: e.currentTarget.value })} />
            </Field>
          )}
          <Field id="rtagent" label="Agent">
            <Select id="rtagent" value={cur.agent} onChange={(agent) => set({ agent })}
              options={[
                ...(agents.some((a) => a.id === cur.agent) ? [] : [{ value: cur.agent, label: `${cur.agent || 'Choose an agent'} (missing)` }]),
                ...agents.map((a) => ({ value: a.id, label: agentLabel(a.id) })),
              ]} />
          </Field>
          <Field id="rtmodel" label="Model">
            <ModelPick id="rtmodel" label="Model" hideLabel value={cur.model} onChange={(model) => set({ model, thinking: model.split(':')[0] === cur.model.split(':')[0] ? cur.thinking : '' })} />
          </Field>
          {!!accountOf(cur.model)?.thinkingLevels.length && (
            <Field id="rtthink" label="Thinking level">
              <Select id="rtthink" value={cur.thinking} onChange={(thinking) => set({ thinking })}
                options={[{ value: '', label: 'Default thinking' }, ...(accountOf(cur.model)?.thinkingLevels ?? []).map((l) => ({ value: l, label: l }))]} />
            </Field>
          )}
          <Field id="rtws" label="Workspace">
            <Select id="rtws" value={cur.workspace} onChange={(workspace) => set({ workspace })}
              options={[
                ...(settings.value.workspaces.some((w) => w.id === cur.workspace) ? [] : [{ value: cur.workspace, label: `${cur.workspace || 'Choose a workspace'} (missing)` }]),
                ...settings.value.workspaces.map((w) => ({ value: w.id, label: w.name })),
              ]} />
          </Field>
        </Sec>

        <Sec title="Instruction">
          <textarea class="mono" aria-label="Instruction" rows={8} value={cur.prompt} placeholder="Check the repo for new issues and write a short summary to ~/notes/issues.md" onInput={(e) => set({ prompt: e.currentTarget.value })} />
        </Sec>

        <Sec title="Schedule">
          <Field id="rtkind" label="Repeat">
            <Select id="rtkind" value={s.kind} onChange={(kind) => set({ schedule: kind === 'interval' ? { kind: 'interval', minutes: 60 } : { kind: 'daily', time: '09:00', days: [] } })}
              options={[{ value: 'daily', label: 'At a time of day' }, { value: 'interval', label: 'Every few minutes' }]} />
          </Field>
          {s.kind === 'interval' ? (
            <Field id="rtmin" label="Minutes between runs (at least 5)">
              <input id="rtmin" type="number" min={5} max={10080} value={s.minutes} onInput={(e) => set({ schedule: { kind: 'interval', minutes: Number(e.currentTarget.value) } })} />
            </Field>
          ) : <>
            <Field id="rttime" label="Time">
              <input id="rttime" type="time" value={s.time} onInput={(e) => set({ schedule: { ...s, time: e.currentTarget.value } })} />
            </Field>
            <label>Days</label>
            <div class="seg" role="group" aria-label="Days">
              {DAYS.map((n, d) => <button type="button" class={s.days.includes(d) ? 'btn on' : 'btn'} aria-pressed={s.days.includes(d)} onClick={() => toggleDay(d)}>{n}</button>)}
            </div>
          </>}
        </Sec>

        {!cur.isNew && <Sec title="Runs">
          <p class="hint">{cur.lastRun ? `Last run ${new Date(cur.lastRun).toLocaleString()}.` : 'Has not run yet.'}</p>
          {cur.lastError && <div class="note err">{cur.lastError}</div>}
          <div class="inline">
            <button class="btn" type="button" disabled={dirty} title={dirty ? 'Save first' : ''} onClick={runNow}>Run now</button>
            {cur.lastChat && <button class="btn" type="button" onClick={async () => { if (await go('chat')) openChat(cur.lastChat!); }}>Open last chat</button>}
          </div>
        </Sec>}

        <Sec title="Danger zone" danger>
          <button class="btn danger" type="button" onClick={del}>Delete routine</button>
        </Sec>
      </>}
    </ListPage>
  );
}
