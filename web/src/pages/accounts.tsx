import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../icons';
import { KV } from '../kv';
import { Sec, Select } from '../ui';
import {
  settings, setApiKey, reloadAccounts, importLogin, startLogin, submitLoginCode, cancelLogin, logoutAccount, loadCatalog, setSubKey, probeEndpoint, loadUsage, loadActivity,
  type CatalogEntry, type EndpointBody, type Account, type Usage,
} from '../state';
import { toastError } from '../toast';
import { askConfirm } from '../confirm';

export type EpDraft = { name: string; baseUrl: string; apiKey: string; hasKey: boolean; api: string; headers: [string, string][]; models: string };
export type Draft = { env: [string, string][]; endpoints: EpDraft[] };
export const toDraft = (p: Account): Draft => ({
  env: Object.entries(p.env ?? {}),
  endpoints: (p.endpoints ?? []).map((e) => ({ name: e.name, baseUrl: e.baseUrl, apiKey: '', hasKey: e.hasKey, api: e.api, headers: Object.entries(e.headers), models: e.models.join('\n') })),
});
const obj = (r: [string, string][]) => Object.fromEntries(r.filter(([k]) => k.trim()).map(([k, v]) => [k.trim(), v]));
export const envObj = (d: Draft) => obj(d.env);
export const endpointBodies = (d: Draft): EndpointBody[] => d.endpoints.map((x) => ({
  name: x.name.trim(), baseUrl: x.baseUrl.trim(), apiKey: x.apiKey, api: x.api, headers: obj(x.headers), models: [], // always discovered from the server
}));

const API_TYPES: [string, string][] = [
  ['openai-completions', 'OpenAI-compatible (chat completions)'], ['openai-responses', 'OpenAI Responses'],
  ['anthropic-messages', 'Anthropic Messages'], ['google-generative-ai', 'Google Gemini'],
];
const SOURCE: Record<string, string> = { key: 'API key', stored: 'Login', runtime: 'Key', environment: 'Environment', fallback: 'Built in', models_json_key: 'Key', models_json_command: 'Command' };

// Model providers of the API keys account: one key each, saved immediately.
function Catalog({ p }: { p: Account }) {
  const [list, setList] = useState<CatalogEntry[] | null>(null);
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState('');
  const [val, setVal] = useState('');
  const load = () => loadCatalog(p.id).then(setList).catch((e) => { setList([]); toastError(e); });
  useEffect(() => { setList(null); load(); }, [p.id]);
  const save = async (id: string, key: string) => {
    try { await setSubKey(p.id, id, key); setEdit(''); setVal(''); await Promise.all([load(), reloadAccounts()]); } catch (e) { toastError(e); }
  };
  const shown = (list ?? []).filter((c) => !q.trim() || `${c.name} ${c.id}`.toLowerCase().includes(q.trim().toLowerCase()));
  const n = (list ?? []).filter((c) => c.configured).length;
  return (
    <Sec title="Providers">
      <input type="search" aria-label="Filter providers" placeholder="Filter providers" value={q} autocomplete="off" onInput={(e) => setQ(e.currentTarget.value)} />
      <ul class="cat">
        {shown.map((c) => (
          <li>
            <div class="crow">
              <span class="t">{c.name}</span>
              <span class={c.configured ? 'chip ok' : 'chip'}>{c.configured ? SOURCE[c.source] ?? 'Ready' : 'No key'}</span>
              <button class="btn" type="button" onClick={() => { setEdit(edit === c.id ? '' : c.id); setVal(''); }}>{c.hasKey ? 'Change key' : 'Set key'}</button>
            </div>
            {edit === c.id && (
              <div class="inline cedit">
                <input type="password" autofocus aria-label={`${c.name} API key`} value={val} autocomplete="off" placeholder="API key" onInput={(e) => setVal(e.currentTarget.value)} />
                <button class="btn primary" type="button" disabled={!val} onClick={() => save(c.id, val)}>Save</button>
                {c.hasKey && <button class="btn" type="button" onClick={() => save(c.id, '')}>Remove</button>}
              </div>
            )}
          </li>
        ))}
        {list && !shown.length && <li class="hint none">No providers match.</li>}
      </ul>
    </Sec>
  );
}

function Endpoints({ p, d, setD }: { p: Account; d: Draft; setD: (d: Draft) => void }) {
  const [res, setRes] = useState<Record<number, { ok: boolean; message: string } | 'busy'>>({});
  const up = (i: number, patch: Partial<EpDraft>) => setD({ ...d, endpoints: d.endpoints.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const test = async (i: number) => {
    const e = d.endpoints[i];
    setRes({ ...res, [i]: 'busy' });
    try { setRes({ ...res, [i]: await probeEndpoint(p.id, { name: e.name.trim(), baseUrl: e.baseUrl.trim(), apiKey: e.apiKey, api: e.api }) }); }
    catch (x) { setRes({ ...res, [i]: { ok: false, message: (x as Error).message } }); }
  };
  return (
    <Sec title="Custom endpoints">
      {d.endpoints.map((r, i) => (
        <div class="ep">
          <div class="inline">
            <input aria-label="Endpoint name" value={r.name} placeholder="name, e.g. litellm" autocomplete="off" onInput={(e) => up(i, { name: e.currentTarget.value })} />
            <button class="ico" type="button" aria-label={`Remove ${r.name || 'endpoint'}`} onClick={() => { setD({ ...d, endpoints: d.endpoints.filter((_, j) => j !== i) }); setRes({}); }}><Icon n="trash" /></button>
          </div>
          <label for={`ebase${i}`}>Base URL</label>
          <input id={`ebase${i}`} value={r.baseUrl} placeholder="https://litellm.example.com/v1" autocomplete="off" onInput={(e) => up(i, { baseUrl: e.currentTarget.value })} />
          <div class="cols">
            <div>
              <label for={`eapi${i}`}>API type</label>
              <Select id={`eapi${i}`} value={r.api} onChange={(api) => up(i, { api })}
                options={API_TYPES.filter(([v]) => v.startsWith('openai') || v === r.api).map(([value, label]) => ({ value, label }))} /> {/* models are discovered from <base>/models, which only OpenAI-style servers answer */}
            </div>
            <div>
              <label for={`ekey${i}`}>API key</label>
              <input id={`ekey${i}`} type="password" value={r.apiKey} placeholder={r.hasKey ? 'A key is saved' : 'Optional'} autocomplete="off" onInput={(e) => up(i, { apiKey: e.currentTarget.value })} />
            </div>
          </div>
          <label>Extra headers</label>
          <KV rows={r.headers} set={(headers) => up(i, { headers })} keyLabel="Header name" keyPh="X-Team" valPh="value" addLabel="Add header" />
          {p.canProbe && <div class="inline probe">
            <button class="btn" type="button" disabled={!r.baseUrl.trim() || res[i] === 'busy'} onClick={() => test(i)}>{res[i] === 'busy' ? 'Testing…' : 'Test connection'}</button>
            {res[i] && res[i] !== 'busy' && <span class={(res[i] as { ok: boolean }).ok ? 'hint okmsg' : 'note err'}>{(res[i] as { message: string }).message}</span>}
          </div>}
        </div>
      ))}
      <button class="btn" type="button" onClick={() => setD({ ...d, endpoints: [...d.endpoints, { name: '', baseUrl: '', apiKey: '', hasKey: false, api: 'openai-completions', headers: [], models: '' }] })}><Icon n="plus" />Add endpoint</button>
    </Sec>
  );
}

// "in 3h", "in 2d": when a usage window starts over
const until = (t: number) => { const h = Math.max(0, (t - Date.now()) / 3_600_000); return h < 1 ? `in ${Math.ceil(h * 60)}m` : h < 48 ? `in ${Math.round(h)}h` : `in ${Math.round(h / 24)}d`; };

function UsageSec({ u }: { u: Usage }) {
  if (!u.limits.length) return null;
  return (
    <Sec title="Usage">
      <ul class="usage">
        {u.limits.map((l) => (
          <li>
            <div class="urow"><span>{l.label}</span><span class="hint">{l.detail ?? `${Math.round(l.used)}%`}{l.resetsAt ? ` · resets ${until(l.resetsAt)}` : ''}</span></div>
            <div class={l.used >= 100 ? 'ubar full' : l.used >= 80 ? 'ubar warn' : 'ubar'} role="meter" aria-label={l.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(l.used)}>
              <i style={{ width: `${Math.min(100, Math.max(0, l.used))}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </Sec>
  );
}

export function AccountPane({ p, d, setD }: { p: Account; d: Draft; setD: (d: Draft) => void }) {
  const [key, setKey] = useState('');
  const [mode, setMode] = useState<'account' | 'key'>(p.hasKey ? 'key' : 'account');
  const [url, setUrl] = useState('');
  const [dcode, setDcode] = useState(''); // one-time code to type at the link (device sign-in: no paste-back)
  const [code, setCode] = useState('');
  const [ok, setOk] = useState(false);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [act, setAct] = useState<Record<string, { runs: number; tools: number }>>({});
  useEffect(() => { loadActivity().then(setAct, () => {}); }, [p.id]);
  const loggedIn = !!p.login?.loggedIn;
  const { account, key: keyInfo } = p.auth;
  const signedIn = p.login ? loggedIn : p.import.imported; // an imported file can hold a dead login: the account's own check wins
  const keyAct = async (v: string) => { try { await setApiKey(p.id, v); setKey(''); } catch (x) { toastError(x); } };
  useEffect(() => { setUrl(''); setCode(''); setOk(false); setKey(''); setMode(p.hasKey ? 'key' : 'account'); }, [p.id]);
  useEffect(() => { let live = true; setUsage(null); loadUsage(p.id).then((u) => live && setUsage(u), () => {}); return () => { live = false; }; }, [p.id, loggedIn]);
  useEffect(() => {
    if (!url) return;
    const t = setInterval(() => reloadAccounts().catch(() => {}), 2000);
    return () => clearInterval(t);
  }, [url]);
  useEffect(() => { if (url && loggedIn) { setUrl(''); setCode(''); setDcode(''); setOk(true); } }, [loggedIn, url]);
  const run = async (f: () => Promise<unknown>) => { try { await f(); } catch (x) { toastError(x); } };
  const users = settings.value.agents.filter((a) => a.model.startsWith(p.id + ':'));
  const how = [account && 'an account', keyInfo && 'an API key', p.hasCatalog && 'a key per provider'].filter(Boolean).join(' or ');
  const eps = p.endpoints?.length ?? 0;
  const status = p.hasKey ? 'Using API key' : eps ? `${eps} endpoint${eps > 1 ? 's' : ''}` : p.subKeys ? `${p.subKeys} provider key${p.subKeys > 1 ? 's' : ''}` : signedIn ? 'Signed in' : 'Not set up';
  return (
    <div class="pane">
      <div class="phead">
        <h3 class="ptitle">{p.label}</h3>
        <span class={p.hasKey || p.subKeys || signedIn ? 'chip ok' : 'chip'}>{status}</span>
        {usage?.plan && <span class="chip">{usage.plan}</span>}
      </div>

      {usage && <UsageSec u={usage} />}

      {(account || keyInfo) && <Sec title="Authentication">
        {account && keyInfo && (
          <div class="seg" role="group" aria-label="Sign-in method">
            <button type="button" class={mode === 'account' ? 'btn on' : 'btn'} aria-pressed={mode === 'account'} onClick={async () => { if (mode === 'account') return; if (!p.hasKey || await askConfirm('Switching to the account removes the saved API key. Continue?', { danger: true })) { setMode('account'); if (p.hasKey) keyAct(''); } }}>Account</button>
            <button type="button" class={mode === 'key' ? 'btn on' : 'btn'} aria-pressed={mode === 'key'} onClick={() => setMode('key')}>API key</button>
          </div>
        )}
        {account && (!keyInfo || mode === 'account') && (
          <div class="method">
            <div class="mhead"><b>{account}</b><span class={signedIn ? 'chip ok' : 'chip'}>{signedIn ? (loggedIn ? 'Signed in' : 'Imported') : 'Not signed in'}</span></div>
            {p.login && !url && (loggedIn ? (
              <div class="inline"><button class="btn" type="button" onClick={async () => { if (await askConfirm(`Log out of ${p.label}?`, { danger: true })) run(async () => { await logoutAccount(p.id); setOk(false); }); }}>Log out</button></div>
            ) : (
              <div class="inline"><button class="btn" type="button" onClick={() => run(async () => { setOk(false); { const r = await startLogin(p.id); setUrl(r.url); setDcode(r.code ?? ''); } })}>Sign in with {account}</button></div>
            ))}
            {url && (
              <div class="import" style="flex-direction:column;align-items:stretch">
                <span class="t">{dcode ? 'Open this link and enter the code' : '1. Open this link and sign in'}</span>
                <div class="inline">
                  <a class="t" href={url} target="_blank" rel="noopener" style="flex:1;min-width:0;overflow-wrap:anywhere">{url}</a>
                  <button class="btn" type="button" onClick={() => navigator.clipboard?.writeText(url)}>Copy</button>
                </div>
                {dcode ? <div class="inline"><code class="devcode">{dcode}</code><button class="btn" type="button" onClick={() => navigator.clipboard?.writeText(dcode)}>Copy</button><span class="hint">Waiting for you to approve…</span></div> : <>
                  <span class="t">2. If the page shows a code, paste it here</span>
                  <div class="inline">
                    <input aria-label="Login code" value={code} autocomplete="off" onInput={(e) => setCode(e.currentTarget.value)} />
                    <button class="btn" type="button" disabled={!code.trim()} onClick={() => run(async () => { await submitLoginCode(p.id, code.trim()); await reloadAccounts(); })}>Submit</button>
                  </div>
                </>}
                <div><button class="btn" type="button" onClick={() => run(async () => { await cancelLogin(p.id); setUrl(''); setCode(''); setDcode(''); })}>Cancel</button></div>
              </div>
            )}
            {p.import.found.length > 0 ? (
              <div class="import">
                <span class="t">Existing login found: {p.import.found.map((f) => f.from).join(', ')}</span>
                <button class="btn" type="button" onClick={async () => { try { await importLogin(p.id); } catch (x) { toastError(x); } }}>{p.import.imported ? 'Re-import' : 'Import'}</button>
              </div>
            ) : !p.login && <div class="hint">Sign in with the {p.label} CLI first, then import.</div>}
          </div>
        )}
        {keyInfo && (!account || mode === 'key') && (
          <div class="method">
            <div class="mhead"><b>{keyInfo.label}</b><span class={p.hasKey ? 'chip ok' : 'chip'}>{p.hasKey ? 'Saved' : 'Not set'}</span></div>
            <div class="inline">
              <input type="password" aria-label={keyInfo.label} value={key} autocomplete="off" placeholder={p.hasKey ? 'A key is saved' : 'Paste key'} onInput={(e) => setKey(e.currentTarget.value)} />
              <button class="btn" type="button" disabled={!key} onClick={() => keyAct(key)}>Save key</button>
              <button class="btn" type="button" disabled={!p.hasKey} onClick={() => keyAct('')}>Clear</button>
            </div>
            
          </div>
        )}
      </Sec>}

      {p.hasCatalog && <Catalog p={p} />}
      {p.canProbe && <Endpoints p={p} d={d} setD={setD} />}

      <Sec title="Environment">
        <KV rows={d.env} set={(env) => setD({ ...d, env })} keyLabel="Variable name" keyPh="KEY" valPh="value" addLabel="Add variable" />
      </Sec>

      <Sec title="Agents using this account">
        {users.length
          ? <ul class="uses">{users.map((a) => {
            const ws = settings.value.workspaces.find((w) => w.id === a.workspace)?.name ?? a.workspace, w = act[a.id];
            return <li><span class="t">{a.name} · {ws}</span><span class="hint">{w ? `${w.runs} run${w.runs === 1 ? '' : 's'} · ${w.tools} tool calls this week` : 'idle this week'} · {a.model.split(':').slice(1).join(':') || 'default model'}</span></li>;
          })}</ul>
          : <p class="hint">None yet.</p>}
      </Sec>
    </div>
  );
}
