import { useEffect, useState } from 'preact/hooks';
import { Icon } from './icons';
import { KV } from './kv';
import { Sec } from './ui';
import {
  settings, setApiKey, reloadProviders, importLogin, startLogin, submitLoginCode, cancelLogin, logoutProvider, loadCatalog, setSubKey, probeEndpoint,
  type CatalogEntry, type EndpointBody, type Provider,
} from './state';

export type EpDraft = { name: string; baseUrl: string; apiKey: string; hasKey: boolean; api: string; headers: [string, string][]; models: string };
export type Draft = { env: [string, string][]; endpoints: EpDraft[] };
export const toDraft = (p: Provider): Draft => ({
  env: Object.entries(p.env ?? {}),
  endpoints: (p.endpoints ?? []).map((e) => ({ name: e.name, baseUrl: e.baseUrl, apiKey: '', hasKey: e.hasKey, api: e.api, headers: Object.entries(e.headers), models: e.models.join('\n') })),
});
const obj = (r: [string, string][]) => Object.fromEntries(r.filter(([k]) => k.trim()).map(([k, v]) => [k.trim(), v]));
export const envObj = (d: Draft) => obj(d.env);
export const endpointBodies = (d: Draft): EndpointBody[] => d.endpoints.map((x) => ({
  name: x.name.trim(), baseUrl: x.baseUrl.trim(), apiKey: x.apiKey, api: x.api, headers: obj(x.headers), models: x.models.split(/[\n,]/).map((m) => m.trim()).filter(Boolean),
}));

const API_TYPES: [string, string][] = [
  ['openai-completions', 'OpenAI-compatible (chat completions)'], ['openai-responses', 'OpenAI Responses'],
  ['anthropic-messages', 'Anthropic Messages'], ['google-generative-ai', 'Google Gemini'],
];
const SOURCE: Record<string, string> = { key: 'API key', stored: 'Login', runtime: 'Key', environment: 'Environment', fallback: 'Built in', models_json_key: 'Key', models_json_command: 'Command' };

// Built-in providers of an engine that fronts many (pi): one key each, saved immediately.
function Catalog({ p, setErr }: { p: Provider; setErr: (s: string) => void }) {
  const [list, setList] = useState<CatalogEntry[] | null>(null);
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState('');
  const [val, setVal] = useState('');
  const load = () => loadCatalog(p.id).then(setList).catch((e) => { setList([]); setErr(e.message); });
  useEffect(() => { setList(null); load(); }, [p.id]);
  const save = async (id: string, key: string) => {
    try { await setSubKey(p.id, id, key); setEdit(''); setVal(''); setErr(''); await Promise.all([load(), reloadProviders()]); } catch (e) { setErr((e as Error).message); }
  };
  const shown = (list ?? []).filter((c) => !q.trim() || `${c.name} ${c.id}`.toLowerCase().includes(q.trim().toLowerCase()));
  const n = (list ?? []).filter((c) => c.configured).length;
  return (
    <Sec title="Providers" hint={list ? `${n} of ${list.length} ready to use. Each provider takes its own API key.` : 'Loading providers…'}>
      <input type="search" aria-label="Filter providers" placeholder="Filter providers" value={q} autocomplete="off" onInput={(e) => setQ(e.currentTarget.value)} />
      <ul class="cat">
        {shown.map((c) => (
          <li>
            <div class="crow">
              <span class="t">{c.name}<span class="hint">{c.id}</span></span>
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

function Endpoints({ p, d, setD }: { p: Provider; d: Draft; setD: (d: Draft) => void }) {
  const [res, setRes] = useState<Record<number, { ok: boolean; message: string } | 'busy'>>({});
  const up = (i: number, patch: Partial<EpDraft>) => setD({ ...d, endpoints: d.endpoints.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const test = async (i: number) => {
    const e = d.endpoints[i];
    setRes({ ...res, [i]: 'busy' });
    try { setRes({ ...res, [i]: await probeEndpoint(p.id, { name: e.name.trim(), baseUrl: e.baseUrl.trim(), apiKey: e.apiKey, api: e.api }) }); }
    catch (x) { setRes({ ...res, [i]: { ok: false, message: (x as Error).message } }); }
  };
  return (
    <Sec title="Custom endpoints" hint="Your own model servers: a LiteLLM proxy, Ollama, vLLM, OpenRouter-style gateways. Each appears as <name>/<model id>. Saved with the Save button.">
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
              <select id={`eapi${i}`} value={r.api} onChange={(e) => up(i, { api: e.currentTarget.value })}>
                {API_TYPES.map(([v, l]) => <option value={v}>{l}</option>)}
              </select>
            </div>
            <div>
              <label for={`ekey${i}`}>API key</label>
              <input id={`ekey${i}`} type="password" value={r.apiKey} placeholder={r.hasKey ? 'A key is saved' : 'Optional'} autocomplete="off" onInput={(e) => up(i, { apiKey: e.currentTarget.value })} />
            </div>
          </div>
          <label for={`emod${i}`}>Models</label>
          <textarea id={`emod${i}`} class="mono" rows={3} value={r.models} placeholder="Leave empty to discover from the server, or list model ids, one per line" onInput={(e) => up(i, { models: e.currentTarget.value })} />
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

export function ProviderPane({ p, d, setD, setErr }: { p: Provider; d: Draft; setD: (d: Draft) => void; setErr: (s: string) => void }) {
  const [key, setKey] = useState('');
  const [mode, setMode] = useState<'account' | 'key'>(p.hasKey ? 'key' : 'account');
  const [url, setUrl] = useState('');
  const [code, setCode] = useState('');
  const [ok, setOk] = useState(false);
  const [lerr, setLerr] = useState('');
  const loggedIn = !!p.login?.loggedIn;
  const { account, key: keyInfo } = p.auth;
  const signedIn = loggedIn || p.import.imported;
  const keyAct = async (v: string) => { try { await setApiKey(p.id, v); setKey(''); setErr(''); } catch (x) { setErr((x as Error).message); } };
  useEffect(() => { setUrl(''); setCode(''); setOk(false); setLerr(''); setKey(''); setMode(p.hasKey ? 'key' : 'account'); }, [p.id]);
  useEffect(() => {
    if (!url) return;
    const t = setInterval(() => reloadProviders().catch(() => {}), 2000);
    return () => clearInterval(t);
  }, [url]);
  useEffect(() => { if (url && loggedIn) { setUrl(''); setCode(''); setOk(true); } }, [loggedIn, url]);
  const run = async (f: () => Promise<unknown>) => { try { await f(); setLerr(''); } catch (x) { setLerr((x as Error).message); } };
  const users = settings.value.agents.filter((a) => a.provider === p.id);
  const how = [account && 'an account', keyInfo && 'an API key', p.hasCatalog && 'a key per provider'].filter(Boolean).join(' or ');
  const status = p.hasKey ? 'Using API key' : p.subKeys ? `${p.subKeys} provider key${p.subKeys > 1 ? 's' : ''}` : signedIn ? 'Signed in' : 'Not set up';
  return (
    <div class="pane">
      <div class="phead">
        <h3 class="ptitle">{p.label}</h3>
        <span class={p.hasKey || p.subKeys || signedIn ? 'chip ok' : 'chip'}>{status}</span>
      </div>
      <p class="hint lead">Credentials and environment for this engine. Agents choose it in Agents.</p>

      <Sec title="Authentication" hint={`${p.label} works with ${how || 'its own configuration'}.${account && keyInfo ? ' Pick one.' : ''}`}>
        {account && keyInfo && (
          <div class="seg" role="group" aria-label="Sign-in method">
            <button type="button" class={mode === 'account' ? 'btn on' : 'btn'} aria-pressed={mode === 'account'} onClick={() => { if (mode === 'account') return; if (!p.hasKey || confirm('Switching to the account removes the saved API key. Continue?')) { setMode('account'); if (p.hasKey) keyAct(''); } }}>Account</button>
            <button type="button" class={mode === 'key' ? 'btn on' : 'btn'} aria-pressed={mode === 'key'} onClick={() => setMode('key')}>API key</button>
          </div>
        )}
        {account && (!keyInfo || mode === 'account') && (
          <div class="method">
            <div class="mhead"><b>{account}</b><span class={signedIn ? 'chip ok' : 'chip'}>{signedIn ? (loggedIn ? 'Signed in' : 'Imported') : 'Not signed in'}</span></div>
            {p.login && !url && (loggedIn ? (
              <div class="inline"><button class="btn" type="button" onClick={() => confirm(`Log out of ${p.label}?`) && run(async () => { await logoutProvider(p.id); setOk(false); })}>Log out</button></div>
            ) : (
              <div class="inline"><button class="btn" type="button" onClick={() => run(async () => { setOk(false); setUrl((await startLogin(p.id)).url); })}>Sign in with {account}</button></div>
            ))}
            {url && (
              <div class="import" style="flex-direction:column;align-items:stretch">
                <span class="t">1. Open this link and sign in</span>
                <div class="inline">
                  <a class="t" href={url} target="_blank" rel="noopener" style="flex:1;min-width:0;overflow-wrap:anywhere">{url}</a>
                  <button class="btn" type="button" onClick={() => navigator.clipboard?.writeText(url)}>Copy</button>
                </div>
                <span class="t">2. If the page shows a code, paste it here</span>
                <div class="inline">
                  <input aria-label="Login code" value={code} autocomplete="off" onInput={(e) => setCode(e.currentTarget.value)} />
                  <button class="btn" type="button" disabled={!code.trim()} onClick={() => run(async () => { await submitLoginCode(p.id, code.trim()); await reloadProviders(); })}>Submit</button>
                </div>
                <div><button class="btn" type="button" onClick={() => run(async () => { await cancelLogin(p.id); setUrl(''); setCode(''); })}>Cancel</button></div>
              </div>
            )}
            {ok && <div class="hint">Logged in.</div>}
            {lerr && <div class="note err">{lerr}</div>}
            {p.import.found.length > 0 ? (
              <div class="import">
                <span class="t">Existing login found: {p.import.found.map((f) => f.from).join(', ')}</span>
                <button class="btn" type="button" onClick={async () => { try { await importLogin(p.id); setErr(''); } catch (x) { setErr((x as Error).message); } }}>{p.import.imported ? 'Re-import' : 'Import'}</button>
              </div>
            ) : !p.login && <div class="hint">Sign in with the {p.label} command line tool on this machine, then import it here. Only the login file is copied, never history.</div>}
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
            <div class="hint">{keyInfo.hint} Applied immediately.</div>
          </div>
        )}
        {!account && !keyInfo && <div class="hint">Authentication is set per provider below.</div>}
      </Sec>

      {p.hasCatalog && <Catalog p={p} setErr={setErr} />}
      {p.canProbe && <Endpoints p={p} d={d} setD={setD} />}

      <Sec title="Environment" hint="Extra variables passed to this engine when it runs (for example a base URL). Saved with the Save button.">
        <KV rows={d.env} set={(env) => setD({ ...d, env })} keyLabel="Variable name" keyPh="KEY" valPh="value" addLabel="Add variable" />
      </Sec>

      <Sec title="Agents using this engine">
        {users.length
          ? <ul class="uses">{users.map((a) => <li><span class="t">{a.name}</span><span class="hint">{a.model || 'default model'}</span></li>)}</ul>
          : <p class="hint">None yet. Pick this engine on an agent in Agents.</p>}
      </Sec>
    </div>
  );
}
