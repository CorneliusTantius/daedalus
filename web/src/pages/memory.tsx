import { useEffect, useState } from 'preact/hooks';
import { Sec } from '../ui';
import { go, guard, memory, saveMemory } from '../state';

// ~/.daedalus/data/memory.md: notes every agent sees; agents can append to it themselves.
export function MemoryPage() {
  const [text, setText] = useState(memory.value);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const dirty = text !== memory.value;
  guard.dirty = dirty;
  useEffect(() => () => { guard.dirty = false; }, []);
  const save = async (e: Event) => {
    e.preventDefault();
    if (!dirty) return;
    setBusy(true);
    try { await saveMemory(text); setText(memory.value); setErr(''); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <section class="page settings" aria-labelledby="memT">
      <form onSubmit={save}>
        <h2 id="memT">Memory</h2>
        <div class="sbody">
          <div class="panel">
            <div class="pane wide">
              <Sec title="memory.md">
                <textarea class="mono memory" aria-label="Memory" value={text} onInput={(e) => setText(e.currentTarget.value)} />
              </Sec>
            </div>
          </div>
        </div>
        <div class="row">
          {err ? <div class="note err ferr" role="alert">{err}</div> : dirty && <span class="hint ferr">Unsaved changes</span>}
          <button class="btn" type="button" onClick={() => go('chat')}>Close</button>
          <button class="btn primary" type="submit" disabled={busy || !dirty}>Save</button>
        </div>
      </form>
    </section>
  );
}
