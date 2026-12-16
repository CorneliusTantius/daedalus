import { useEffect, useRef, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import { chats, drawer, go, modalOpen, newChat, openChat, settings } from './state';
import { sortAgents } from './order';
import { match } from './palette';
import { Icon } from './icons';
import { NAV } from './nav';
import { snow, toggleSnow } from './snow';

export const paletteOpen = signal(false);

interface Cmd { group: string; label: string; icon: string; run: () => unknown }

function commands(): Cmd[] {
  const toChat = async (f: () => unknown) => { if (await go('chat')) { drawer.value = false; await f(); } };
  return [
    ...NAV.map((n): Cmd => ({ group: 'Go', label: n.label, icon: n.icon, run: () => go(n.view) })),
    { group: 'Go', label: 'Settings', icon: 'settings', run: () => { modalOpen.value = true; } },
    ...sortAgents(settings.value.agents, settings.value.defaultAgent).map((a): Cmd => ({ group: 'New chat', label: a.name, icon: 'plus', run: () => toChat(() => newChat(a.id)) })),
    ...chats.value.map((c): Cmd => ({ group: 'Chat', label: c.title || 'Untitled', icon: 'chat', run: () => toChat(() => openChat(c.id)) })),
    { group: 'Fun', label: snow.value ? 'Stop the snow' : 'Let it snow', icon: 'snow', run: toggleSnow },
  ];
}

// Ctrl/Cmd+K: jump anywhere.
export function Palette() {
  const ref = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); paletteOpen.value = !paletteOpen.value; }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  const open = paletteOpen.value;
  useEffect(() => {
    const d = ref.current!;
    if (open && !d.open) { setQ(''); setAt(0); d.showModal(); }
    if (!open && d.open) d.close();
  }, [open]);
  const found = open ? match(commands(), q).slice(0, 40) : [];
  const cur = Math.min(at, found.length - 1);
  useEffect(() => { list.current?.children[cur]?.scrollIntoView({ block: 'nearest' }); }, [cur]);
  const run = (c?: Cmd) => { if (!c) return; paletteOpen.value = false; c.run(); };
  return (
    <dialog ref={ref} class="palette" aria-label="Command palette" onClose={() => (paletteOpen.value = false)}
      onMouseDown={(e) => { if (e.target === e.currentTarget) paletteOpen.value = false; }}>
      <div class="pin">
        <Icon n="search" />
        <input autofocus aria-label="Search commands and chats" placeholder="Jump to a chat, screen or agent" autocomplete="off" role="combobox" aria-expanded="true" aria-controls="plist" aria-activedescendant={cur >= 0 ? 'p' + cur : undefined}
          value={q} onInput={(e) => { setQ(e.currentTarget.value); setAt(0); }}
          onKeyDown={(e) => {
            const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
            if (step && found.length) { e.preventDefault(); setAt((cur + step + found.length) % found.length); }
            if (e.key === 'Enter') { e.preventDefault(); run(found[cur]); }
          }} />
        <kbd>esc</kbd>
      </div>
      <div class="plist" id="plist" role="listbox" aria-label="Results" ref={list}>
        {found.map((c, i) => (
          <div key={c.group + i} id={'p' + i} role="option" aria-selected={i === cur} class="pitem" onMouseMove={() => setAt(i)} onClick={() => run(c)}>
            <Icon n={c.icon} /><span class="t">{c.label}</span><span class="label">{c.group}</span>
          </div>
        ))}
        {!found.length && <p class="hint">Nothing matches.</p>}
      </div>
    </dialog>
  );
}
