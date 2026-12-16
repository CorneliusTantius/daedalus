import { useState } from 'preact/hooks';
import { connectors, oauthIds, oauthSignIn, oauthSignOut, saveConnectors, type Connector } from '../state';
import { askConfirm } from '../confirm';
import { KV } from '../kv';
import { Field, ListPage, Sec, Switch } from '../ui';

// Form shape: args as one line, env/headers as rows; `key` identifies a row before a new connector has an id.
type Row = { key: string; id: string; name: string; enabled: boolean; type: 'stdio' | 'http'; command: string; args: string; env: [string, string][]; url: string; headers: [string, string][] };
const toRow = (c: Connector): Row => ({ key: c.id, id: c.id, name: c.name, enabled: c.enabled, type: c.type, command: c.command,
  args: c.args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' '), env: Object.entries(c.env), url: c.url, headers: Object.entries(c.headers) });
const words = (s: string) => (s.match(/"(?:[^"\\]|\\.)*"|'[^']*'|\S+/g) ?? []).map((w) => (/^["']/.test(w) ? (w[0] === '"' ? JSON.parse(w) : w.slice(1, -1)) : w));
const obj = (r: [string, string][]) => Object.fromEntries(r.filter(([k]) => k.trim()).map(([k, v]) => [k.trim(), v]));
const slug = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'connector';
const toConnector = (r: Row, taken: Set<string>): Connector => {
  let id = r.id;
  if (!id) { const b = slug(r.name); id = b; for (let n = 2; taken.has(id); n++) id = `${b}-${n}`; }
  taken.add(id);
  return { id, name: r.name.trim(), enabled: r.enabled, type: r.type, command: r.command.trim(), args: words(r.args), env: obj(r.env), url: r.url.trim(), headers: obj(r.headers) };
};

export function ConnectorsPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [sel, setSel] = useState('');
  const [err, setErr] = useState('');
  const [oid, setOid] = useState('');
  const [osec, setOsec] = useState('');
  const [busy, setBusy] = useState(false);
  const onOpen = () => { const r = connectors.value.map(toRow); setRows(r); setSel(r[0]?.key ?? ''); setErr(''); };
  const cur = rows.find((r) => r.key === sel);
  const set = (patch: Partial<Row>) => setRows(rows.map((r) => (r.key === sel ? { ...r, ...patch } : r)));
  const add = () => {
    const r: Row = { key: 'new-' + Math.random().toString(36).slice(2, 7), id: '', name: 'New connector', enabled: true, type: 'stdio', command: '', args: '', env: [], url: '', headers: [] };
    setRows([...rows, r]); setSel(r.key);
  };
  const del = async () => {
    if (!cur || !(await askConfirm(`Delete connector "${cur.name || cur.id}"?`, { danger: true }))) return;
    const left = rows.filter((r) => r.key !== sel); setRows(left); setSel(left[0]?.key ?? '');
  };
  const dirty = JSON.stringify(rows.map((r) => ({ ...r, key: '' }))) !== JSON.stringify(connectors.value.map((c) => ({ ...toRow(c), key: '' })));
  const save = async (e: Event) => {
    e.preventDefault();
    if (!dirty) return;
    setBusy(true);
    try {
      const taken = new Set(rows.map((r) => r.id).filter(Boolean));
      await saveConnectors(rows.map((r) => toConnector(r, taken)));
      const fresh = connectors.value.map(toRow);
      setRows(fresh);
      // keep the same connector selected: new rows got their id as key
      const i = rows.findIndex((r) => r.key === sel);
      setSel(fresh[i]?.key ?? fresh[0]?.key ?? '');
      setErr('');
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };

  return (
    <ListPage id="conn" title="Connectors" onOpen={onOpen} sel={sel} setSel={setSel}
      entries={rows.map((r) => ({ key: r.key, title: r.name || r.id || 'Untitled', sub: r.type === 'http' ? r.url : r.command, on: r.enabled }))}
      addLabel="Add connector" onAdd={add} dirty={dirty} busy={busy} err={err} onSave={save}
      empty="No connectors yet.">
      {cur && <>
        <div class="phead">
          <h3 class="ptitle">{cur.name || 'Untitled'}</h3>
          <span class="chip">{cur.type === 'http' ? 'Remote' : 'Local'}</span>
          <span class="grow" />
          <Switch checked={cur.enabled} onChange={(enabled) => set({ enabled })} label="Enabled" />
        </div>

        <Sec title="General">
          <Field id="cname" label="Name">
            <input id="cname" value={cur.name} autocomplete="off" onInput={(e) => set({ name: e.currentTarget.value })} />
          </Field>
          <Field id="ctype" label="Type">
            <select id="ctype" value={cur.type} onChange={(e) => set({ type: e.currentTarget.value as Row['type'] })}>
              <option value="stdio">Local command</option>
              <option value="http">Remote URL</option>
            </select>
          </Field>
        </Sec>

        {cur.type === 'stdio' ? <>
          <Sec title="Command">
            <Field id="ccmd" label="Command">
              <input id="ccmd" value={cur.command} placeholder="npx" autocomplete="off" onInput={(e) => set({ command: e.currentTarget.value })} />
            </Field>
            <Field id="cargs" label="Arguments">
              <input id="cargs" value={cur.args} placeholder="-y @modelcontextprotocol/server-filesystem /data" autocomplete="off" onInput={(e) => set({ args: e.currentTarget.value })} />
            </Field>
          </Sec>
          <Sec title="Environment">
            <KV rows={cur.env} set={(env) => set({ env })} keyLabel="Variable name" keyPh="KEY" valPh="value" addLabel="Add variable" />
          </Sec>
        </> : <>
          <Sec title="Connection">
            <Field id="curl" label="URL">
              <input id="curl" value={cur.url} placeholder="https://example.com/mcp" autocomplete="off" onInput={(e) => set({ url: e.currentTarget.value })} />
            </Field>
          </Sec>
          <Sec title="Sign in">
            {cur.id && oauthIds.value.includes(cur.id) ? (
              <div class="inline signed"><span class="chip ok">Signed in</span><button class="btn" type="button" onClick={() => oauthSignOut(cur.id).catch((x) => setErr(x.message))}>Sign out</button></div>
            ) : !cur.id ? <p class="hint">Save the connector first.</p> : <>
              <div class="cols">
                <div><label for="ocid">Client ID</label><input id="ocid" value={oid} placeholder="Optional" autocomplete="off" onInput={(e) => setOid(e.currentTarget.value)} /></div>
                <div><label for="ocsec">Client secret</label><input id="ocsec" type="password" value={osec} placeholder="Optional" autocomplete="off" onInput={(e) => setOsec(e.currentTarget.value)} /></div>
              </div>
              <button class="btn" type="button" disabled={!cur.url || dirty} onClick={() => { setErr(''); oauthSignIn(cur.id, oid, osec).catch((x) => setErr(x.message)); }}>Sign in with OAuth</button>
            </>}
          </Sec>
          <Sec title="Headers">
            <KV rows={cur.headers} set={(headers) => set({ headers })} keyLabel="Header name" keyPh="Authorization" valPh="Bearer …" addLabel="Add header" />
          </Sec>
        </>}

        <Sec title="Danger zone" danger>
          <button class="btn danger" type="button" onClick={del}>Delete connector</button>
        </Sec>
      </>}
    </ListPage>
  );
}
