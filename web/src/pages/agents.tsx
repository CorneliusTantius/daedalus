import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons';
import { Field, ListPage, Sec, Select, Switch } from '../ui';
import { accountOf, accounts, loadAllModels, saveSettings, settings, type ModelRef, type Role, type Workspace } from '../state';
import { toastError } from '../toast';
import { askConfirm } from '../confirm';

const CUSTOM = '\u0000custom';
const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
const rnd = () => Math.random().toString(36).slice(2, 6);
// readable id from a name; the random suffix keeps it unique
const slug = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30).replace(/^-|-$/g, '') || 'item';

// One list of every model from every connected account; the account behind a model is never asked for.
// value is a model reference ("<account>:<model id>"); a model no account lists (e.g. on a LiteLLM endpoint) is typed in under Custom.
let shared: Promise<ModelRef[]> | undefined;
function ModelPick({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  const [models, setModels] = useState<ModelRef[] | null>(null);
  const [merr, setMerr] = useState('');
  const [custom, setCustom] = useState(false);
  const fetchModels = (fresh = false) => {
    if (fresh || !shared) shared = loadAllModels();
    setModels(null); setMerr('');
    shared.then((list) => { setModels(list); if (value && !list.some((m) => m.ref === value) && !value.endsWith(':')) setCustom(true); })
      .catch((e) => { shared = undefined; setModels([]); setMerr(e.message); setCustom(!!value); });
  };
  useEffect(() => fetchModels(), []);
  const loading = !models;
  const ready = accounts.value.filter((a) => a.hasKey || a.subKeys || a.login?.loggedIn || a.import.imported || a.endpoints?.length);
  const acc = value.includes(':') ? value.slice(0, value.indexOf(':')) : ready[0]?.id ?? accounts.value[0]?.id ?? '';
  return (
    <>
      <label for={id}>{label}</label>
      <div class="inline">
        <Select id={id} disabled={loading} value={custom ? CUSTOM : value}
          onChange={(v) => { setCustom(v === CUSTOM); onChange(v === CUSTOM ? acc + ':' : v); }}
          options={[
            ...(loading ? [{ value: value, label: 'Loading…' }] : []),
            ...ready.map((a) => ({ value: a.id + ':', label: `${a.label} · default` })),
            ...(models ?? []).filter((m) => ready.some((a) => a.id === m.account)).map((m) => ({ value: m.ref, label: `${m.label} · ${m.accountLabel}` })),
            { value: CUSTOM, label: 'Custom…' },
          ]} />
        <button class="btn" type="button" aria-label="Refresh models" disabled={loading} onClick={() => fetchModels(true)}><Icon n="refresh" /></button>
      </div>
      {custom && (
        <div class="inline" style="margin-top:.5rem">
          <Select aria-label="Account" value={acc} onChange={(a) => onChange(a + ':' + value.slice(value.indexOf(':') + 1))}
            options={accounts.value.map((a) => ({ value: a.id, label: a.label }))} />
          <input aria-label="Model id" value={value.slice(value.indexOf(':') + 1)} autocomplete="off" placeholder="model id" onInput={(e) => onChange(acc + ':' + e.currentTarget.value)} />
        </div>
      )}
      {merr && <div class="note err">{merr}</div>}
    </>
  );
}

export function AgentsPage() {
  const [s, setS] = useState(settings.value);
  const [sel, setSel] = useState('');
  const [busy, setBusy] = useState(false);
  const base = settings.value;
  const onOpen = () => { setS(base); setSel('w:' + (base.defaultWorkspace || base.workspaces[0]?.id)); };
  const cw = s.workspaces.find((w) => 'w:' + w.id === sel);
  const cr = s.roles.find((r) => 'r:' + r.id === sel);
  const setW = (w: Workspace) => setS({ ...s, workspaces: s.workspaces.map((x) => (x.id === w.id ? w : x)) });
  const setR = (r: Role) => setS({ ...s, roles: s.roles.map((x) => (x.id === r.id ? r : x)) });
  const levels = cr && accountOf(cr.model)?.thinkingLevels || [];
  const addW = () => {
    const w: Workspace = { id: 'tmp-' + rnd(), name: 'New workspace', path: '~' };
    setS({ ...s, workspaces: [...s.workspaces, w] }); setSel('w:' + w.id);
  };
  const addR = () => {
    const lead = s.roles.find((x) => x.id === 'lead');
    const r: Role = { id: 'tmp-' + rnd(), name: 'New role', description: '', systemPrompt: '', model: lead?.model ?? '', thinking: '' };
    setS({ ...s, roles: [...s.roles, r] }); setSel('r:' + r.id);
  };
  const delW = async () => {
    if (!cw || s.workspaces.length < 2 || !(await askConfirm(`Delete workspace "${cw.name}"?`, { danger: true }))) return;
    const workspaces = s.workspaces.filter((w) => w.id !== cw.id);
    const defaultWorkspace = s.defaultWorkspace === cw.id ? workspaces[0].id : s.defaultWorkspace;
    setS({ ...s, workspaces, defaultWorkspace }); setSel('w:' + defaultWorkspace);
  };
  const delR = async () => {
    if (!cr || cr.id === 'lead' || !(await askConfirm(`Delete role "${cr.name}"?`, { danger: true }))) return;
    setS({ ...s, roles: s.roles.filter((r) => r.id !== cr.id) }); setSel('r:lead');
  };
  const dirty = s.defaultWorkspace !== base.defaultWorkspace || !same(s.workspaces, base.workspaces) || !same(s.roles, base.roles);
  const save = async (e: Event) => {
    e.preventDefault();
    if (!dirty) return;
    setBusy(true);
    try {
      // a brand-new item gets a readable id from its name; stored ids never change
      const fix = <T extends { id: string; name: string }>(list: T[], old: { id: string }[]) =>
        list.map((x) => { const name = x.name.trim() || x.id; return { ...x, name, id: old.some((o) => o.id === x.id) ? x.id : slug(name) + '-' + rnd() }; });
      const workspaces = fix(s.workspaces, base.workspaces).map((w) => ({ ...w, path: w.path.trim() || '~' }));
      const roles = fix(s.roles, base.roles).map((r) => ({ ...r, model: r.model.trim() }));
      const idOf = Object.fromEntries([...s.workspaces.map((w, i) => ['w:' + w.id, 'w:' + workspaces[i].id]), ...s.roles.map((r, i) => ['r:' + r.id, 'r:' + roles[i].id])]);
      const wi = s.workspaces.findIndex((w) => w.id === s.defaultWorkspace);
      await saveSettings({ roles, workspaces, defaultWorkspace: wi < 0 ? s.defaultWorkspace : workspaces[wi].id });
      setS(settings.value); setSel(idOf[sel] ?? sel);
    } catch (x) { toastError(x); } finally { setBusy(false); }
  };
  return (
    <ListPage id="ws" title="Workspaces" onOpen={onOpen} sel={sel} setSel={setSel}
      entries={[
        ...s.workspaces.map((w) => ({ group: 'Workspaces', key: 'w:' + w.id, title: w.name || w.id, sub: w.path, badge: w.id === s.defaultWorkspace ? 'default' : undefined })),
        ...s.roles.map((r) => ({ group: 'Roles', key: 'r:' + r.id, title: r.name || r.id, sub: r.description })),
      ]}
      addLabel="New workspace" onAdd={addW} addLabel2="New role" onAdd2={addR}
      dirty={dirty} busy={busy} onSave={save} empty="Nothing here yet.">
      {cw && <>
        <div class="phead">
          <h3 class="ptitle">{cw.name || 'Untitled'}</h3>
          {cw.id === s.defaultWorkspace && <span class="chip ok">default</span>}
        </div>

        <Sec title="General">
          <Field id="wname" label="Name">
            <input id="wname" value={cw.name} autocomplete="off" onInput={(e) => setW({ ...cw, name: e.currentTarget.value })} />
          </Field>
          <Field id="wpath" label="Folder">
            <input id="wpath" value={cw.path} autocomplete="off" placeholder="~/project" onInput={(e) => setW({ ...cw, path: e.currentTarget.value })} />
          </Field>
        </Sec>

        <Sec title="Default">
          <Switch checked={cw.id === s.defaultWorkspace} onChange={(on) => on && setS({ ...s, defaultWorkspace: cw.id })} label="Use for new chats" />
        </Sec>

        <Sec title="Danger zone" danger>
          <button class="btn danger" type="button" disabled={s.workspaces.length < 2} onClick={delW}>Delete workspace</button>
        </Sec>
      </>}
      {cr && <>
        <div class="phead">
          <h3 class="ptitle">{cr.name || 'Untitled'}</h3>
        </div>

        <Sec title="General">
          <Field id="rname" label="Name">
            <input id="rname" value={cr.name} autocomplete="off" onInput={(e) => setR({ ...cr, name: e.currentTarget.value })} />
          </Field>
          <Field id="rdesc" label="Description">
            <input id="rdesc" value={cr.description} autocomplete="off" maxLength={100} placeholder="what it does, in a few words" onInput={(e) => setR({ ...cr, description: e.currentTarget.value })} />
          </Field>
        </Sec>

        <Sec title="Model">
          <div class="cols run">
            <div>
              <ModelPick key={cr.id + ':model'} id="rmodel" label="Model" value={cr.model} onChange={(model) => setR({ ...cr, model, ...(accountOf(model) !== accountOf(cr.model) ? { thinking: '' } : {}) })} />
            </div>
            <div>
              <label for="rthink">Thinking level</label>
              <Select id="rthink" disabled={!levels.length} value={cr.thinking} onChange={(thinking) => setR({ ...cr, thinking })}
                options={[{ value: '', label: 'Default' }, ...levels.map((l) => ({ value: l, label: l }))]} />
              {!levels.length && <div class="hint">No thinking control for this model</div>}
            </div>
          </div>
        </Sec>

        <Sec title="System prompt">
          <textarea class="mono" aria-label="System prompt" rows={8} value={cr.systemPrompt} placeholder="You are…" onInput={(e) => setR({ ...cr, systemPrompt: e.currentTarget.value })} />
        </Sec>

        <Sec title="Danger zone" danger>
          <button class="btn danger" type="button" disabled={cr.id === 'lead'} onClick={delR}>Delete role</button>
        </Sec>
      </>}
    </ListPage>
  );
}
