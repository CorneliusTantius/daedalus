import { useState } from 'preact/hooks';
import { skills, saveSkills, type Skill } from '../state';
import { askConfirm } from '../confirm';
import { Field, ListPage, Sec, Switch } from '../ui';

type Row = Skill & { key: string; isNew: boolean };
const toRow = (s: Skill): Row => ({ ...s, key: s.id, isNew: false });
const strip = (r: Row): Skill => ({ id: r.id.trim(), description: r.description.trim(), body: r.body, enabled: r.enabled });

export function SkillsPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [sel, setSel] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const onOpen = () => { const r = skills.value.map(toRow); setRows(r); setSel(r[0]?.key ?? ''); setErr(''); };
  const cur = rows.find((r) => r.key === sel);
  const set = (patch: Partial<Row>) => setRows(rows.map((r) => (r.key === sel ? { ...r, ...patch } : r)));
  const add = () => {
    const r: Row = { key: 'new-' + Math.random().toString(36).slice(2, 7), id: '', description: '', body: '', enabled: true, isNew: true };
    setRows([...rows, r]); setSel(r.key);
  };
  const del = async () => {
    if (!cur || !(await askConfirm(`Delete skill "${cur.id || 'new skill'}"${cur.isNew ? '' : ' and its folder'}?`, { danger: true }))) return;
    const left = rows.filter((r) => r.key !== sel); setRows(left); setSel(left[0]?.key ?? '');
  };
  const dirty = JSON.stringify(rows.map(strip)) !== JSON.stringify(skills.value);
  const save = async (e: Event) => {
    e.preventDefault();
    if (!dirty) return;
    setBusy(true);
    try {
      const i = rows.findIndex((r) => r.key === sel);
      await saveSkills(rows.map(strip));
      const fresh = skills.value.map(toRow);
      setRows(fresh); setSel(fresh.find((r) => r.id === rows[i]?.id)?.key ?? fresh[0]?.key ?? ''); setErr('');
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };

  return (
    <ListPage id="skill" title="Skills" onOpen={onOpen} sel={sel} setSel={setSel}
      entries={rows.map((r) => ({ key: r.key, title: r.id || 'New skill', sub: r.description, on: r.enabled }))}
      addLabel="Add skill" onAdd={add} dirty={dirty} busy={busy} err={err} onSave={save}
      empty="No skills yet.">
      {cur && <>
        <div class="phead">
          <h3 class="ptitle">{cur.id || 'New skill'}</h3>
          <span class="grow" />
          <Switch checked={cur.enabled} onChange={(enabled) => set({ enabled })} label="Enabled" />
        </div>

        <Sec title="Details">
          <Field id="skname" label="Name">
            <input id="skname" value={cur.id} disabled={!cur.isNew} placeholder="release-notes" autocomplete="off" onInput={(e) => set({ id: e.currentTarget.value })} />
          </Field>
          <Field id="skdesc" label="Description">
            <input id="skdesc" value={cur.description} placeholder="Use when the user wants release notes written" autocomplete="off" onInput={(e) => set({ description: e.currentTarget.value })} />
          </Field>
        </Sec>

        <Sec title="Instructions">
          <textarea class="mono" aria-label="Instructions" rows={14} value={cur.body} placeholder="1. Do this&#10;2. Then that" onInput={(e) => set({ body: e.currentTarget.value })} />
        </Sec>

        <Sec title="Danger zone" danger>
          <button class="btn danger" type="button" onClick={del}>Delete skill</button>
        </Sec>
      </>}
    </ListPage>
  );
}
