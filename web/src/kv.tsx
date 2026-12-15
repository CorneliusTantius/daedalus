import { Icon } from './icons';

// Editable list of key/value rows (environment variables, HTTP headers).
export function KV({ rows, set, keyLabel, keyPh, valPh, addLabel }: {
  rows: [string, string][]; set: (r: [string, string][]) => void; keyLabel: string; keyPh: string; valPh: string; addLabel: string;
}) {
  return <>
    {rows.map(([k, v], i) => (
      <div class="inline rowed">
        <input aria-label={keyLabel} value={k} placeholder={keyPh} autocomplete="off" onInput={(e) => set(rows.map((r, j) => (j === i ? [e.currentTarget.value, r[1]] : r)))} />
        <input aria-label={`Value of ${k || keyLabel}`} value={v} placeholder={valPh} autocomplete="off" onInput={(e) => set(rows.map((r, j) => (j === i ? [r[0], e.currentTarget.value] : r)))} />
        <button class="ico" type="button" aria-label={`Remove ${k || keyLabel}`} onClick={() => set(rows.filter((_, j) => j !== i))}><Icon n="x" /></button>
      </div>
    ))}
    <button class="btn" type="button" onClick={() => set([...rows, ['', '']])}><Icon n="plus" />{addLabel}</button>
  </>;
}
