import { useState } from 'preact/hooks';
import { routines, saveRoutines, runRoutine, settings, openChat, go, type Routine } from './state';
import { Field, ListPage, Sec, Switch } from './ui';

// Server-owned run history is not editable; compare and save only the fields the form controls.
type Row = Routine & { key: string; isNew: boolean };
const toRow = (r: Routine): Row => ({ ...r, key: r.id, isNew: false });
const strip = (r: Row) => ({ id: r.id.trim(), name: r.name.trim(), agent: r.agent, prompt: r.prompt.trim(), schedule: r.schedule, enabled: r.enabled });
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const when = (r: Routine) => r.schedule.kind === 'interval'
  ? `Every ${r.schedule.minutes} min`
  : `${r.schedule.days.length ? r.schedule.days.map((d) => DAYS[d]).join(' ') : 'Daily'} ${r.schedule.time}`;

export function RoutinesPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [sel, setSel] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const agents = settings.value.agents;
  const onOpen = () => { const r = routines.value.map(toRow); setRows(r); setSel(r[0]?.key ?? ''); setErr(''); };
  const cur = rows.find((r) => r.key === sel);
  const set = (patch: Partial<Row>) => setRows(rows.map((r) => (r.key === sel ? { ...r, ...patch } : r)));
  const add = () => {
    const r: Row = { key: 'new-' + Math.random().toString(36).slice(2, 7), id: '', name: '', agent: settings.value.defaultAgent || agents[0]?.id || '', prompt: '', schedule: { kind: 'daily', time: '09:00', days: [] }, enabled: true, isNew: true };
    setRows([...rows, r]); setSel(r.key);
  };
  const del = () => {
    if (!cur || !confirm(`Delete routine "${cur.name || 'new routine'}"?`)) return;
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
      setRows(fresh); setSel(fresh.find((r) => r.id === (rows[i]?.id.trim() || slug(rows[i]?.name ?? '')))?.key ?? fresh[0]?.key ?? ''); setErr('');
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  const runNow = async () => {
    if (!cur) return;
    try { await runRoutine(cur.id); const fresh = routines.value.map(toRow); setRows(rows.map((r) => fresh.find((f) => f.id === r.id && !r.isNew) ? { ...r, lastRun: fresh.find((f) => f.id === r.id)!.lastRun, lastChat: fresh.find((f) => f.id === r.id)!.lastChat, lastError: undefined } : r)); setErr(''); } catch (x) { setErr((x as Error).message); }
  };
  const s = cur?.schedule;
  const toggleDay = (d: number) => s?.kind === 'daily' && set({ schedule: { ...s, days: s.days.includes(d) ? s.days.filter((x) => x !== d) : [...s.days, d].sort() } });

  return (
    <ListPage id="routine" title="Routines" onOpen={onOpen} sel={sel} setSel={setSel}
      entries={rows.map((r) => ({ key: r.key, title: r.name || 'New routine', sub: r.isNew ? '' : when(r), on: r.enabled }))}
      addLabel="Add routine" onAdd={add} dirty={dirty} busy={busy} err={err} onSave={save}
      empty="No routines yet. Add one to have an agent do a job on a schedule.">
      {cur && s && <>
        <div class="phead">
          <h3 class="ptitle">{cur.name || 'New routine'}</h3>
          <span class="grow" />
          <Switch checked={cur.enabled} onChange={(enabled) => set({ enabled })} label="Enabled" />
        </div>
        <p class="hint lead">An agent does a job on a schedule. Each run opens a new chat with the agent and sends it the instruction. Runs use the server's clock and only happen while Daedalus is running.</p>

        <Sec title="General">
          <Field id="rtname" label="Name">
            <input id="rtname" value={cur.name} placeholder="Morning digest" autocomplete="off" onInput={(e) => set({ name: e.currentTarget.value })} />
          </Field>
          {cur.isNew && (
            <Field id="rtid" label="ID" hint="Lowercase letters, digits and dashes. Leave empty to use the name. Cannot be changed later.">
              <input id="rtid" value={cur.id} placeholder={slug(cur.name) || 'morning-digest'} autocomplete="off" onInput={(e) => set({ id: e.currentTarget.value })} />
            </Field>
          )}
          <Field id="rtagent" label="Agent" hint="The agent's engine, workspace, connectors and skills all apply to the run.">
            <select id="rtagent" value={cur.agent} onChange={(e) => set({ agent: e.currentTarget.value })}>
              {!agents.some((a) => a.id === cur.agent) && <option value={cur.agent}>{cur.agent || 'Choose an agent'} (missing)</option>}
              {agents.map((a) => <option value={a.id}>{a.name}</option>)}
            </select>
          </Field>
        </Sec>

        <Sec title="Instruction" hint="Sent as the first message. Nobody is there to answer questions, so make it complete, including where to put the result.">
          <textarea class="mono" aria-label="Instruction" rows={8} value={cur.prompt} placeholder="Check the repo for new issues and write a short summary to ~/notes/issues.md" onInput={(e) => set({ prompt: e.currentTarget.value })} />
        </Sec>

        <Sec title="Schedule" hint="Server local time.">
          <Field id="rtkind" label="Repeat">
            <select id="rtkind" value={s.kind} onChange={(e) => set({ schedule: e.currentTarget.value === 'interval' ? { kind: 'interval', minutes: 60 } : { kind: 'daily', time: '09:00', days: [] } })}>
              <option value="daily">At a time of day</option>
              <option value="interval">Every few minutes</option>
            </select>
          </Field>
          {s.kind === 'interval' ? (
            <Field id="rtmin" label="Minutes between runs" hint="At least 5. 60 = hourly, 1440 = daily.">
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
            <div class="hint">{s.days.length ? 'Only on the selected days.' : 'None selected means every day.'} If Daedalus was off at the time, it runs once when it starts again that day.</div>
          </>}
        </Sec>

        {!cur.isNew && <Sec title="Runs">
          <p class="hint">{cur.lastRun ? `Last run ${new Date(cur.lastRun).toLocaleString()}.` : 'Has not run yet.'}</p>
          {cur.lastError && <div class="note err">{cur.lastError}</div>}
          <div class="inline">
            <button class="btn" type="button" disabled={dirty} title={dirty ? 'Save first' : ''} onClick={runNow}>Run now</button>
            {cur.lastChat && <button class="btn" type="button" onClick={() => { if (go('chat')) openChat(cur.lastChat!); }}>Open last chat</button>}
          </div>
        </Sec>}

        <Sec title="Danger zone" hint={cur.isNew ? 'Discards this unsaved routine.' : 'Deletes the routine. Applies when you press Save. Past chats are kept.'} danger>
          <button class="btn danger" type="button" onClick={del}>Delete routine</button>
        </Sec>
      </>}
    </ListPage>
  );
}
