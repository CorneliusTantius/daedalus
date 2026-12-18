import { useEffect, useState } from 'preact/hooks';
import { Icon } from './icons';
import { Select } from './ui';
import { accountOf, accounts, loadAllModels, type ModelRef } from './state';

const CUSTOM = '\u0000custom';
// One list of every model from every connected account; the account behind a model is never asked for.
// value is a model reference ("<account>:<model id>"); a model no account lists (e.g. on a LiteLLM endpoint) is typed in under Custom.
let shared: Promise<ModelRef[]> | undefined;
export function ModelPick({ id, label, value, onChange, hideLabel }: { id: string; label: string; value: string; onChange: (v: string) => void; hideLabel?: boolean }) {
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
      <label for={id} hidden={hideLabel}>{label}</label>
      <div class="inline">
        <Select id={id} disabled={loading} value={custom ? CUSTOM : value}
          onChange={(v) => { setCustom(v === CUSTOM); onChange(v === CUSTOM ? acc + ':' : v); }}
          options={[
            ...(!value ? [{ value: '', label: 'Pick a model' }] : []),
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
