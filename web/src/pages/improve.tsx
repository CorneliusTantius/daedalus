import { useState } from 'preact/hooks';
import { actImprove, improve, openChat, go, settings, setImprove, type Suggestion } from '../state';
import { Sec, Switch } from '../ui';

const KIND = { memory: 'Memory', skill: 'Skill', prompt: 'Agent prompt' } as const;

// Suggestions from reviewing past chats. Nothing changes until Accept; accepted prompt edits can be undone.
export function ImprovePage() {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const { enabled, after, pending, applied, lastError } = improve.value;
  const act = async (f: () => Promise<void>) => { setBusy(true); try { await f(); setErr(''); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); } };
  const name = (x: Suggestion) => x.kind === 'prompt' ? settings.value.agents.find((a) => a.id === x.target)?.name ?? x.target : x.target;
  const Head = (x: Suggestion) => (
    <div class="sghead">
      <span class="chip">{KIND[x.kind]}</span>
      {x.target && <span class="sgname">{name(x)}{x.kind === 'skill' && !x.before ? ' (new)' : ''}</span>}
      <span class="grow" />
      <button type="button" class="clink" onClick={async () => { if (await go('chat')) openChat(x.chat); }}>From chat</button>
    </div>
  );
  return (
    <section class="page settings" aria-labelledby="impT">
      <form onSubmit={(e) => e.preventDefault()}>
        <h2 id="impT">Improve</h2>
        <div class="sbody">
          <div class="panel">
            <div class="pane wide">
              <div class="inline">
                <Switch checked={enabled} onChange={(v) => act(() => setImprove({ enabled: v }))} label="Review chats" />
                <label class="maxrun">after
                  <input type="number" min={0} max={500} value={after} aria-label="Tool calls before a chat is reviewed"
                    onChange={(e) => { const el = e.currentTarget; act(async () => { try { await setImprove({ after: Number(el.value) }); } catch (x) { el.value = String(improve.value.after); throw x; } }); }} />
                tool calls</label>
              </div>
              {(err || lastError) && <div class="note err" role="alert">{err || `Last review failed: ${lastError}`}</div>}
              <Sec title="Suggestions">
                {!pending.length && <p class="hint">Nothing to review.</p>}
                {pending.map((x) => (
                  <article class="sg">
                    {Head(x)}
                    {x.why && <p class="hint">{x.why}</p>}
                    {x.description && <p>{x.description}</p>}
                    <pre class="sgtext">{x.text}</pre>
                    {x.before !== undefined && <details><summary>Current version</summary><pre class="sgtext">{x.before || '(empty)'}</pre></details>}
                    <div class="inline">
                      <button class="btn primary" type="button" disabled={busy} onClick={() => act(() => actImprove(x.id, 'accept'))}>Accept</button>
                      <button class="btn" type="button" disabled={busy} onClick={() => act(() => actImprove(x.id, 'discard'))}>Discard</button>
                    </div>
                  </article>
                ))}
              </Sec>
              {applied.length > 0 && <Sec title="Accepted prompt changes">
                {[...applied].reverse().map((x) => (
                  <article class="sg">
                    {Head(x)}
                    {x.why && <p class="hint">{x.why}</p>}
                    <div class="inline"><button class="btn" type="button" disabled={busy} onClick={() => act(() => actImprove(x.id, 'undo'))}>Undo</button></div>
                  </article>
                ))}
              </Sec>}
            </div>
          </div>
        </div>
        <div class="row"><button class="btn" type="button" onClick={() => go('chat')}>Close</button></div>
      </form>
    </section>
  );
}
