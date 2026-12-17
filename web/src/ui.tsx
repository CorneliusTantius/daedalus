import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { go, guard } from './state';
import { Icon } from './icons';
import { selectKey, type SelState } from './select';

// Shared pieces of the settings-style screens (Connectors, Skills).
export const Switch = ({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) => (
  <label class="switch"><input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.currentTarget.checked)} />{label}</label>
);

export const Sec = ({ title, hint, danger, children }: { title: string; hint?: string; danger?: boolean; children?: ComponentChildren }) => (
  <section class={danger ? 'sec danger' : 'sec'}><h4 class="tag">{title}</h4>{hint && <p class="hint">{hint}</p>}{children}</section>
);

export const Field = ({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ComponentChildren }) => (
  <><label for={id}>{label}</label>{children}{hint && <div class="hint">{hint}</div>}</>
);

// Dropdown in the app's own style, used instead of <select>. Focus stays on the button; the list is position:fixed so scrolling panels and dialogs don't clip it.
export function Select<T extends string>(p: {
  value: T; options: readonly { value: T; label: string }[]; onChange: (v: T) => void;
  id?: string; 'aria-label'?: string; disabled?: boolean; class?: string;
}) {
  const auto = useId();
  const id = p.id ?? auto;
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [st, setSt] = useState<SelState>({ open: false, active: 0 });
  const [pos, setPos] = useState<Record<string, string>>({});
  const open = st.open && !p.disabled;
  const current = p.options.findIndex((o) => o.value === p.value);
  const apply = (next: SelState) => {
    if (next.open && !open) {
      const r = btn.current!.getBoundingClientRect();
      const below = innerHeight - r.bottom, up = below < 240 && r.top > below;
      setPos({ left: `${r.left}px`, minWidth: `${r.width}px`, maxWidth: `${innerWidth - r.left - 8}px`, maxHeight: `${Math.min(288, (up ? r.top : below) - 12)}px`,
        ...(up ? { bottom: `${innerHeight - r.top + 4}px` } : { top: `${r.bottom + 4}px` }) });
    }
    setSt({ open: next.open, active: next.active });
    const o = next.pick === undefined ? undefined : p.options[next.pick];
    if (o && o.value !== p.value) p.onChange(o.value); // like a native select: re-picking the current value is no change
  };
  const close = () => setSt((s) => ({ ...s, open: false }));
  useEffect(() => {
    if (!open) return;
    // the list doesn't follow the button, so close it when the page moves under it
    const moved = (e: Event) => { if ((e.target as Node).contains(btn.current)) close(); };
    // a click on a dialog's backdrop only closes the list, not the dialog as well
    const down = (e: Event) => { if (e.target instanceof HTMLDialogElement) e.stopPropagation(); };
    addEventListener('scroll', moved, true); addEventListener('resize', close); addEventListener('mousedown', down, true);
    return () => { removeEventListener('scroll', moved, true); removeEventListener('resize', close); removeEventListener('mousedown', down, true); };
  }, [open]);
  useEffect(() => { if (open) list.current?.children[st.active]?.scrollIntoView({ block: 'nearest' }); }, [open, st.active]);
  return (
    <>
      <button ref={btn} type="button" id={id} class={p.class ? 'sel ' + p.class : 'sel'} disabled={p.disabled}
        role="combobox" aria-label={p['aria-label']} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? `${id}-list` : undefined}
        aria-activedescendant={open ? `${id}-o${st.active}` : undefined}
        onClick={() => { btn.current!.focus({ preventScroll: true }); apply({ open: !open, active: Math.max(current, 0) }); }}
        onBlur={close}
        onKeyDown={(e) => {
          const next = selectKey(e.key, { open, active: st.active }, p.options.length, current);
          if (!next) return;
          e.preventDefault(); e.stopPropagation(); // also keeps Escape from closing the dialog around it
          apply(next);
        }}
        onKeyUp={(e) => { if (e.key === ' ') e.preventDefault(); }}>
        <span>{p.options[current]?.label}</span><Icon n="chevron" />
      </button>
      {open && (
        <div ref={list} id={`${id}-list`} class="sellist" role="listbox" aria-labelledby={id} style={pos} onMouseDown={(e) => e.preventDefault()}>
          {p.options.map((o, i) => (
            <div id={`${id}-o${i}`} role="option" aria-selected={i === current} class={i === st.active ? 'on' : undefined}
              onMouseMove={() => setSt({ open: true, active: i })} onClick={() => apply({ open: false, active: i, pick: i })}>{o.label}</div>
          ))}
        </div>
      )}
    </>
  );
}

export interface Entry { key: string; title: string; sub?: string; on?: boolean; badge?: string; group?: string } // group: a heading shown where it changes

// Two-pane screen: list on the left, editor on the right, per-screen Save. Fills the main area; same shell as Settings.
export function ListPage(p: {
  id: string; title: string; onOpen: () => void;
  entries: Entry[]; sel: string; setSel: (k: string) => void; addLabel: string; onAdd: () => void; addLabel2?: string; onAdd2?: () => void;
  dirty: boolean; busy: boolean; onSave: (e: Event) => void;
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
        <h2 id={p.id + 'T'}>{p.title}<span class="tag">{p.entries.length} {p.entries.length === 1 ? 'item' : 'items'}</span></h2>
        <div class="sbody">
          <div class="tabs lister" onKeyDown={onKey}>
            <div class="ladds">
              <button class="btn ladd" type="button" onClick={p.onAdd}><Icon n="plus" />{p.addLabel}</button>
              {p.addLabel2 && p.onAdd2 && <button class="btn ladd" type="button" onClick={p.onAdd2}><Icon n="plus" />{p.addLabel2}</button>}
            </div>
            <ul aria-label={p.title}>
              {p.entries.map((x, i) => <>
                {x.group && x.group !== p.entries[i - 1]?.group && <li class="grp tag" aria-hidden="true">{x.group}</li>}
                <li><button type="button" id={`${p.id}-${x.key}`} class={(x.key === p.sel ? 'tab litem on' : 'tab litem') + (x.on === false ? ' off' : '')} aria-current={x.key === p.sel} onClick={() => p.setSel(x.key)}>
                  <span class="lt">{x.title}{x.badge && <span class="chip ok">{x.badge}</span>}</span>
                  {x.sub && <span class="hint">{x.sub}</span>}
                </button></li>
              </>)}
            </ul>
          </div>
          <div class="panel">
            {has ? <div class="pane">{p.children}</div> : <div class="empty"><Icon n="plus" /><div class="hint">{p.empty}</div></div>}
          </div>
        </div>
        <div class="row">
          {p.dirty && <span class="hint ferr">Unsaved changes</span>}
          <button class="btn" type="button" onClick={() => go('chat')}>Close</button>
          <button class="btn primary" type="submit" disabled={p.busy || !p.dirty}>Save</button>
        </div>
      </form>
    </section>
  );
}
