import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './icons';
import { Field, ListPage, Sec, Switch } from './ui';
import { connectors, loadModels, providers, saveSettings, settings, skills, type Agent } from './state';

const CUSTOM = '\u0000custom';
const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
const slug = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'agent';

// Picks which connectors / skills an agent may use: everything enabled (null) or a chosen subset.
function Scope({ noun, items, value, set }: { noun: string; items: { id: string; name: string; enabled: boolean }[]; value: string[] | null; set: (v: string[] | null) => void }) {
  if (!items.length) return <p class="hint">No {noun} yet. Add some from the sidebar.</p>;
  return (
    <div class="scope">
      <Switch checked={value === null} onChange={(all) => set(all ? null : items.filter((i) => i.enabled).map((i) => i.id))} label={`All enabled ${noun}`} />
      {value !== null && (
        <ul class="checks" aria-label={noun}>
          {items.map((i) => (
            <li><label class="wsitem">
              <input type="checkbox" checked={value.includes(i.id)} onChange={(e) => set(e.currentTarget.checked ? [...value, i.id] : value.filter((x) => x !== i.id))} />
              <span class="t">{i.name}</span>{!i.enabled && <span class="chip">off globally</span>}
            </label></li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Models({ a, set }: { a: Agent; set: (a: Agent) => void }) {
  const [models, setModels] = useState<{ id: string; label: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const [merr, setMerr] = useState('');
  const [custom, setCustom] = useState(false);
  const tok = useRef(0);
  const prov = providers.value.find((p) => p.id === a.provider);
  const levels = prov?.thinkingLevels ?? [];
  const fetchModels = (id: string, model: string) => {
    const t = ++tok.current;
    if (!id) return;
    setLoading(true); setMerr('');
    loadModels(id).then((r) => {
      if (t !== tok.current) return;
      setModels(r.models ?? []); setMerr(r.error ?? '');
      setCustom(!!model && !(r.models ?? []).some((m) => m.id === model));
    }).catch((e) => { if (t !== tok.current) return; setModels([]); setMerr(e.message); setCustom(!!model); })
      .finally(() => t === tok.current && setLoading(false));
  };
  useEffect(() => { setModels([]); setCustom(false); fetchModels(a.provider, a.model); }, [a.id, a.provider]);
  return (
    <div class="cols">
      <div>
        <label for="amodel">Model</label>
        <div class="inline">
          <select id="amodel" disabled={loading} value={custom ? CUSTOM : a.model}
            onChange={(e) => { const v = e.currentTarget.value; setCustom(v === CUSTOM); set({ ...a, model: v === CUSTOM ? '' : v }); }}>
            <option value="">{loading ? 'Loading…' : 'Default'}</option>
            {models.map((m) => <option value={m.id}>{m.id === 'default' || !m.label || m.label === m.id ? m.label || m.id : `${m.label} — ${m.id}`}</option>)}
            <option value={CUSTOM}>Custom…</option>
          </select>
          <button class="btn" type="button" aria-label="Refresh models" disabled={loading} onClick={() => fetchModels(a.provider, a.model)}><Icon n="refresh" /></button>
        </div>
        {custom && <input aria-label="Custom model id" style="margin-top:.5rem" value={a.model} autocomplete="off" placeholder="model id" onInput={(e) => set({ ...a, model: e.currentTarget.value })} />}
        {merr && <div class="note err">{merr}</div>}
      </div>
      <div>
        <label for="athink">Thinking level</label>
        <select id="athink" disabled={!levels.length} value={a.thinking} onChange={(e) => set({ ...a, thinking: e.currentTarget.value })}>
          <option value="">Default</option>
          {levels.map((l) => <option value={l}>{l}</option>)}
        </select>
        {!levels.length && <div class="hint">No thinking control on this engine</div>}
      </div>
    </div>
  );
}

export function AgentsPage() {
  const [s, setS] = useState(settings.value);
  const [sel, setSel] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const base = settings.value;
  const onOpen = () => { setS(base); setSel(base.defaultAgent); setErr(''); };
  const cur = s.agents.find((a) => a.id === sel);
  const set = (a: Agent) => setS({ ...s, agents: s.agents.map((x) => (x.id === a.id ? a : x)) });
  const prov = providers.value.find((p) => p.id === cur?.provider);
  const add = () => {
    const d = s.agents.find((a) => a.id === s.defaultAgent);
    const a: Agent = { id: 'agent-' + Math.random().toString(36).slice(2, 6), name: 'New agent', provider: d?.provider ?? providers.value[0]?.id ?? '', model: '', thinking: '', systemPrompt: '', cwd: '', connectors: null, skills: null };
    setS({ ...s, agents: [...s.agents, a] }); setSel(a.id);
  };
  const del = () => {
    if (!cur || cur.id === 'daedalus' || !confirm(`Delete agent "${cur.name}"? Its existing chats stay, grouped under its name.`)) return;
    const agents = s.agents.filter((a) => a.id !== cur.id);
    setS({ ...s, agents, defaultAgent: s.defaultAgent === cur.id ? 'daedalus' : s.defaultAgent });
    setSel(s.defaultAgent === cur.id ? 'daedalus' : s.defaultAgent);
  };
  const dirty = s.defaultAgent !== base.defaultAgent || !same(s.agents, base.agents);
  const save = async (e: Event) => {
    e.preventDefault();
    if (!dirty) return;
    setBusy(true);
    try {
      // a brand-new agent gets a readable id from its name (suffix keeps it unique); stored agents keep theirs
      const agents = s.agents.map((a) => ({ ...a, name: a.name.trim() || a.id, model: a.model.trim() }))
        .map((a) => (base.agents.some((o) => o.id === a.id) || a.id === 'daedalus' ? a : { ...a, id: slug(a.name) + a.id.slice(a.id.lastIndexOf('-')) }));
      const idMap = Object.fromEntries(s.agents.map((a, i) => [a.id, agents[i].id]));
      await saveSettings({ ...base, defaultAgent: idMap[s.defaultAgent] ?? s.defaultAgent, agents });
      setS(settings.value); setSel(idMap[sel] ?? sel); setErr('');
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  const wsLabel = (w: string) => w || 'Home directory (~)';
  return (
    <ListPage id="agent" title="Agents" onOpen={onOpen} sel={sel} setSel={setSel}
      entries={s.agents.map((a) => ({ key: a.id, title: a.name || a.id, sub: [providers.value.find((p) => p.id === a.provider)?.label ?? a.provider, a.model].filter(Boolean).join(' · '), badge: a.id === s.defaultAgent ? 'default' : undefined }))}
      addLabel="New agent" onAdd={add} dirty={dirty} busy={busy} err={err} onSave={save} empty="No agents.">
      {cur && <>
        <div class="phead">
          <h3 class="ptitle">{cur.name || 'Untitled'}</h3>
          {cur.id === s.defaultAgent && <span class="chip ok">default</span>}
        </div>
        <p class="hint lead">A saved setup for chats: which engine and model to use, how it behaves, where it works and what it may use. Changes apply to new chats; workspace, connector and skill access also applies to existing ones.</p>

        <Sec title="General">
          <Field id="aname" label="Name">
            <input id="aname" value={cur.name} autocomplete="off" onInput={(e) => set({ ...cur, name: e.currentTarget.value })} />
          </Field>
          <Field id="aprov" label="Engine">
            <select id="aprov" value={cur.provider} onChange={(e) => set({ ...cur, provider: e.currentTarget.value, model: '', thinking: '' })}>
              {providers.value.map((p) => <option value={p.id}>{p.label}</option>)}
            </select>
          </Field>
          <Models a={cur} set={set} />
        </Sec>

        <Sec title="System prompt" hint={prov?.systemPrompt === 'prepend' ? 'This engine cannot replace its built-in prompt, so this text is put in front of the first message. Empty means none.' : 'Replaces the engine\'s built-in prompt. Empty means none.'}>
          <textarea class="mono" aria-label="System prompt" rows={8} value={cur.systemPrompt} placeholder="You are…" onInput={(e) => set({ ...cur, systemPrompt: e.currentTarget.value })} />
        </Sec>

        <Sec title="Workspace" hint="The folder new chats of this agent start in.">
          <select aria-label="Workspace" value={cur.cwd} onChange={(e) => set({ ...cur, cwd: e.currentTarget.value })}>
            <option value="">Same as Settings ({wsLabel(s.cwd)})</option>
            <option value="~">Home directory (~)</option>
            {s.workspaces.map((w) => <option value={w}>{w}</option>)}
          </select>
          <div class="hint">Add folders in Settings → Workspaces.</div>
        </Sec>

        <Sec title="Connectors" hint="Which MCP servers this agent can use. Servers switched off in Connectors stay off.">
          <Scope noun="connectors" items={connectors.value.map((c) => ({ id: c.id, name: c.name, enabled: c.enabled }))} value={cur.connectors} set={(v) => set({ ...cur, connectors: v })} />
        </Sec>

        <Sec title="Skills" hint="Which skills this agent is told about. Skills switched off in Skills stay off.">
          <Scope noun="skills" items={skills.value.map((k) => ({ id: k.id, name: k.id, enabled: k.enabled }))} value={cur.skills} set={(v) => set({ ...cur, skills: v })} />
        </Sec>

        <Sec title="Default">
          <Switch checked={cur.id === s.defaultAgent} onChange={(on) => on && setS({ ...s, defaultAgent: cur.id })} label="Use for new chats" />
          <div class="hint">{cur.id === s.defaultAgent ? 'This is the default agent. Make another agent the default to change it.' : 'New chats use the default agent unless you pick one in the sidebar.'}</div>
        </Sec>

        <Sec title="Danger zone" hint={cur.id === 'daedalus' ? 'The built-in agent cannot be deleted.' : 'Deletes this agent. Applies when you press Save.'} danger>
          <button class="btn danger" type="button" disabled={cur.id === 'daedalus'} onClick={del}>Delete agent</button>
        </Sec>
      </>}
    </ListPage>
  );
}
