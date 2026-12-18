import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons';
import { Field, ListPage, Sec, Switch } from '../ui';
import { saveSettings, settings, type Role, type Workspace } from '../state';
import { toastError } from '../toast';
import { askConfirm } from '../confirm';

const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
const rnd = () => Math.random().toString(36).slice(2, 6);
// readable id from a name; the random suffix keeps it unique
const slug = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30).replace(/^-|-$/g, '') || 'item';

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
  const addW = () => {
    const w: Workspace = { id: 'tmp-' + rnd(), name: 'New workspace', path: '~' };
    setS({ ...s, workspaces: [...s.workspaces, w] }); setSel('w:' + w.id);
  };
  const addR = () => {
    const r: Role = { id: 'tmp-' + rnd(), name: 'New role', description: '', systemPrompt: '' };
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
      const roles = fix(s.roles, base.roles);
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
