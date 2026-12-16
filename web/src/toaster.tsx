import { render } from 'preact';
import { useLayoutEffect, useState } from 'preact/hooks';
import { dismiss, toasts } from './toast';
import { Icon } from './icons';

const Stack = () => <>{toasts.value.map((t) => (
  <div key={t.id} class={'toast ' + t.kind} role={t.kind === 'err' ? 'alert' : 'status'}>
    <span>{t.message}</span>
    {t.kind === 'err' && <button class="ico" type="button" aria-label="Close" title="Close" onClick={() => dismiss(t.id)}><Icon n="x" /></button>}
  </div>
))}</>;

// A modal dialog covers the page and makes it inert, so the stack moves into whichever dialog is open.
export function Toaster() {
  const [host] = useState(() => Object.assign(document.createElement('div'), { className: 'toasts' }));
  const any = toasts.value.length > 0;
  useLayoutEffect(() => { render(<Stack />, host); return () => { render(null, host); host.remove(); }; }, []);
  useLayoutEffect(() => {
    if (!any) return;
    const place = () => {
      const to = [...document.querySelectorAll('dialog:modal')].pop() ?? document.body;
      if (host.parentNode !== to) to.appendChild(host);
    };
    place();
    const watch = new MutationObserver(place);
    watch.observe(document.body, { subtree: true, childList: true, attributeFilter: ['open'] });
    return () => watch.disconnect();
  }, [any]);
  return null;
}
