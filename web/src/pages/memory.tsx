import { useEffect, useState } from 'preact/hooks';
import { Select } from '../ui';
import { go, guard, loadLearned, loadMemory, undoLearn, type Learned, memory, memoryWs, saveMemory, settings } from '../state';
import { askConfirm } from '../confirm';
import { toastError } from '../toast';

// Each workspace has its own memory notes, which every agent in it sees; agents can append to them themselves.
export function MemoryPage() {
  const [text, setText] = useState(memory.value);
  const [busy, setBusy] = useState(false);
  const [learned, setLearned] = useState<Learned[]>([]);
  useEffect(() => { loadLearned().then(setLearned, toastError); }, []);
  const undo = async (id: string) => { try { setLearned(await undoLearn(id)); await loadMemory(memoryWs.value); setText(memory.value); } catch (x) { toastError(x); } };
  const dirty = text !== memory.value;
  guard.dirty = dirty;
  useEffect(() => () => { guard.dirty = false; }, []);
  const ws = settings.value.workspaces.find((w) => w.id === memoryWs.value);
  // open the default workspace's memory on first show, or when the one open is gone
  useEffect(() => {
    if (ws) return;
    loadMemory(settings.value.defaultWorkspace).then(() => setText(memory.value), toastError);
  }, []);
  const pick = async (id: string) => {
    if (id === memoryWs.value) return;
    if (dirty && !(await askConfirm('Discard unsaved changes?'))) return;
    try { await loadMemory(id); setText(memory.value); } catch (x) { toastError(x); }
  };
  const save = async (e: Event) => {
    e.preventDefault();
    if (!dirty) return;
    setBusy(true);
    try { await saveMemory(text); setText(memory.value); } catch (x) { toastError(x); } finally { setBusy(false); }
  };
  return (
    <section class="page settings" aria-labelledby="memT">
      <form onSubmit={save}>
        <h2 id="memT">Memory</h2>
        <div class="sbody">
          <div class="panel">
            <div class="pane wide">
              <div class="mhdr">
                <Select class="wspick" aria-label="Workspace" value={memoryWs.value} options={settings.value.workspaces.map((w) => ({ value: w.id, label: w.name }))} onChange={pick} />
                <span class="hint">{text ? text.split('\n').length : 0} lines · {text.length} chars</span>
              </div>
              <textarea class="mono memory" aria-label="Memory" value={text} onInput={(e) => setText(e.currentTarget.value)} />
              {learned.length > 0 && (
                <div class="learned">
                  <span class="hint">Recently learned</span>
                  {learned.map((l) => (
                    <div class="lrow" key={l.id}>
                      <span><b>{l.kind === 'prompt' ? `${l.target} prompt` : l.kind === 'skill' ? `skill ${l.target}` : 'memory'}</b> {l.kind === 'prompt' ? l.why : l.text}</span>
                      <button class="btn" type="button" onClick={() => undo(l.id)}>Undo</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
        <div class="row">
          {dirty && <span class="hint ferr">Unsaved changes</span>}
          <button class="btn" type="button" onClick={() => go('chat')}>Close</button>
          <button class="btn primary" type="submit" disabled={busy || !dirty}>Save</button>
        </div>
      </form>
    </section>
  );
}
