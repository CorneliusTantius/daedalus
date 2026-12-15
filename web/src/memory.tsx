import { useEffect, useState } from 'preact/hooks';
import { Sec } from './ui';
import { go, guard, memory, saveMemory } from './state';

// ~/.daedalus/memory.md: notes every agent sees; agents can append to it themselves.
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
              <p class="hint lead">Long-term notes shared by every agent. They are shown to the agent at the start of each message, and agents add to them on their own when they learn something worth keeping.</p>
              <Sec title="memory.md" hint="Stored at ~/.daedalus/memory.md. Plain Markdown; edit it here or in any editor.">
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
