import { useEffect, useState } from 'preact/hooks';
import { accounts, go, guard, reloadAccounts, saveProviderConfig, section, settingsTab, type Section } from '../state';
import { askConfirm } from '../confirm';
import { toastError } from '../toast';
import { SECTIONS } from '../nav';
import { AccountPane, endpointBodies, envObj, toDraft, type Draft } from './accounts';
import { AgentsPage } from './agents';
import { ConnectorsPage } from './connectors';
import { SkillsPage } from './skills';
import { MemoryPage } from './memory';

// One account at a time, picked with pills; Save covers the account on screen.
function AccountsPage() {
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => Object.fromEntries(accounts.value.map((p) => [p.id, toDraft(p)])));
  const [busy, setBusy] = useState(false);
  const tab = settingsTab.value || (accounts.value[0] ? 'p:' + accounts.value[0].id : '');
  const prov = accounts.value.find((p) => 'p:' + p.id === tab);
  const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
  const dirty = !!prov && !!drafts[prov.id] && !same(toDraft(prov), drafts[prov.id]);
  guard.dirty = dirty;
  useEffect(() => () => { guard.dirty = false; }, []);
  const save = async (e: Event) => {
    e.preventDefault();
    if (!dirty || !prov) return;
    setBusy(true);
    try {
      await saveProviderConfig(prov.id, envObj(drafts[prov.id]), prov.canProbe ? endpointBodies(drafts[prov.id]) : undefined);
      await reloadAccounts();
      const fresh = accounts.value.find((p) => p.id === prov.id);
      if (fresh) setDrafts({ ...drafts, [prov.id]: toDraft(fresh) });
    } catch (x) { toastError(x); } finally { setBusy(false); }
  };
  const ids = accounts.value.map((p) => 'p:' + p.id);
  const onKey = (e: KeyboardEvent) => {
    const k = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!k) return;
    e.preventDefault();
    const n = ids[(ids.indexOf(tab) + k + ids.length) % ids.length];
    settingsTab.value = n;
    setTimeout(() => document.getElementById('tab-' + n)?.focus());
  };
  return (
    <section class="page settings" aria-label="Accounts">
      <form onSubmit={save}>
        <div class="sbody">
          <div class="panel">
            <div class="seg acctabs" role="tablist" aria-label="Accounts" onKeyDown={onKey}>
              {accounts.value.map((p) => (
                <button type="button" role="tab" id={'tab-p:' + p.id} aria-selected={tab === 'p:' + p.id} aria-controls="panel" tabIndex={tab === 'p:' + p.id ? 0 : -1}
                  class={tab === 'p:' + p.id ? 'btn on' : 'btn'} onClick={() => (settingsTab.value = 'p:' + p.id)}>{p.label}</button>
              ))}
            </div>
            <div role="tabpanel" id="panel" aria-labelledby={'tab-' + tab}>
              {prov && drafts[prov.id] && <AccountPane p={prov} d={drafts[prov.id]} setD={(d) => setDrafts({ ...drafts, [prov.id]: d })} />}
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

// Everything you set up once lives here; the daily screens (tasks, routines, chats) stay in the sidebar.
export function SettingsPage() {
  const pick = async (s: Section) => {
    if (s === section.value) return;
    if (guard.dirty && !(await askConfirm('Discard unsaved changes?'))) return;
    guard.dirty = false; section.value = s;
  };
  const s = section.value;
  return (
    <div class="page">
      <div class="sethead">
        <h2>Settings</h2>
        <nav class="seg" aria-label="Settings sections">
          {SECTIONS.map((x) => (
            <button type="button" class={x.id === s ? 'btn on' : 'btn'} aria-current={x.id === s ? 'page' : undefined} onClick={() => pick(x.id)}>{x.label}</button>
          ))}
        </nav>
      </div>
      {s === 'accounts' ? <AccountsPage key="a" />
        : s === 'workspaces' ? <AgentsPage key="w" />
        : s === 'connectors' ? <ConnectorsPage key="c" />
        : s === 'skills' ? <SkillsPage key="s" />
        : <MemoryPage key="m" />}
    </div>
  );
}
