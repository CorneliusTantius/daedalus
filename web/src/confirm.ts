import { signal } from '@preact/signals';

// In-app replacement for the browser's confirm box; <ConfirmDialog> in app.tsx shows whatever is pending here.
// No DOM in this file, so the smoke test can import it.
export interface Ask { id: number; message: string; title: string; okLabel: string; danger: boolean; done: (ok: boolean) => void }
export const pendingAsk = signal<Ask | null>(null);
let seq = 0;

export function askConfirm(message: string, opts: { title?: string; okLabel?: string; danger?: boolean } = {}) {
  pendingAsk.value?.done(false); // one question at a time: a newer one answers the older with No
  return new Promise<boolean>((resolve) => {
    const ask: Ask = {
      id: ++seq, message, title: opts.title ?? 'Confirm', okLabel: opts.okLabel ?? 'Yes', danger: !!opts.danger,
      done: (ok) => { if (pendingAsk.value === ask) pendingAsk.value = null; resolve(ok); },
    };
    pendingAsk.value = ask;
  });
}
