import { useEffect } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { go, guard } from './state';
import { Icon } from './icons';

// Shared pieces of the settings-style screens (Connectors, Skills).
export const Switch = ({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) => (
  <label class="switch"><input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.currentTarget.checked)} />{label}</label>
);

export const Sec = ({ title, hint, danger, children }: { title: string; hint?: string; danger?: boolean; children?: ComponentChildren }) => (
  <section class={danger ? 'sec danger' : 'sec'}><h4>{title}</h4>{hint && <p class="hint">{hint}</p>}{children}</section>
);

export const Field = ({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ComponentChildren }) => (
  <><label for={id}>{label}</label>{children}{hint && <div class="hint">{hint}</div>}</>
);

export interface Entry { key: string; title: string; sub?: string; on?: boolean; badge?: string }

// Two-pane screen: list on the left, editor on the right, per-screen Save. Fills the main area; same shell as Settings.
export function ListPage(p: {
  id: string; title: string; onOpen: () => void;
  entries: Entry[]; sel: string; setSel: (k: string) => void; addLabel: string; onAdd: () => void;
  dirty: boolean; busy: boolean; err: string; onSave: (e: Event) => void;
  empty: string; children: ComponentChildren;
}) {
  useEffect(() => { p.onOpen(); return () => { guard.dirty = false; }; }, []);
  guard.dirty = p.dirty;
  const onKey = (e: KeyboardEvent) => {
    const k = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!k || !p.entries.length) return;
    e.preventDefault();
    const i = p.entries.findIndex((x) => x.key === p.sel);
    const n = p.entries[(i + k + p.entries.length) % p.entries.length].key;
    p.setSel(n);
    setTimeout(() => document.getElementById(`${p.id}-${n}`)?.focus());
  };
  const has = p.entries.some((x) => x.key === p.sel);
  return (
    <section class="page settings" aria-labelledby={p.id + 'T'}>
      <form onSubmit={p.onSave}>
        <h2 id={p.id + 'T'}>{p.title}</h2>
        <div class="sbody">
          <div class="tabs lister" onKeyDown={onKey}>
            <button class="btn ladd" type="button" onClick={p.onAdd}><Icon n="plus" />{p.addLabel}</button>
            <ul aria-label={p.title}>
              {p.entries.map((x) => (
                <li><button type="button" id={`${p.id}-${x.key}`} class={x.key === p.sel ? 'tab litem on' : 'tab litem'} aria-current={x.key === p.sel} onClick={() => p.setSel(x.key)}>
                  <span class="lt">{x.on !== undefined && <i class={x.on ? 'pip on' : 'pip'} title={x.on ? 'Enabled' : 'Disabled'} />}{x.title}{x.badge && <span class="chip ok">{x.badge}</span>}</span>
                  {x.sub && <span class="hint">{x.sub}</span>}
                </button></li>
              ))}
            </ul>
          </div>
          <div class="panel">
            {has ? <div class="pane">{p.children}</div> : <div class="empty"><Icon n="plus" /><div class="hint">{p.empty}</div></div>}
          </div>
        </div>
        <div class="row">
          {p.err ? <div class="note err ferr" role="alert">{p.err}</div> : p.dirty && <span class="hint ferr">Unsaved changes</span>}
          <button class="btn" type="button" onClick={() => go('chat')}>Close</button>
          <button class="btn primary" type="submit" disabled={p.busy || !p.dirty}>Save</button>
        </div>
      </form>
    </section>
  );
}
