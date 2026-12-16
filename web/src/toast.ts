import { signal } from '@preact/signals';

export type ToastKind = 'ok' | 'err' | 'info';
export const toasts = signal<{ id: number; message: string; kind: ToastKind }[]>([]);
let next = 0;

export const dismiss = (id: number) => { toasts.value = toasts.value.filter((t) => t.id !== id); };

// Newest goes at the bottom of the stack. Errors stay a little longer.
export function toast(message: string, kind: ToastKind = 'info') {
  const id = ++next;
  toasts.value = [...toasts.value, { id, message, kind }];
  setTimeout(() => dismiss(id), kind === 'err' ? 6000 : 4000);
}

export const toastError = (e: unknown) => toast((e as Error).message, 'err');
