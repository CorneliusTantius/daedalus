// Keyboard behaviour of <Select> (ui.tsx), kept free of the DOM so the smoke test can run it.
export interface SelState { open: boolean; active: number; pick?: number }

// The state after a key press, or null for a key the select leaves alone.
export function selectKey(key: string, s: SelState, count: number, current: number): SelState | null {
  const at = (i: number) => Math.max(0, Math.min(i, count - 1));
  if (!s.open) return ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(key) && count ? { open: true, active: at(current) } : null;
  if (key === 'Escape') return { open: false, active: s.active };
  if (key === 'Enter' || key === ' ') return { open: false, active: s.active, pick: at(s.active) };
  const to = key === 'ArrowDown' ? s.active + 1 : key === 'ArrowUp' ? s.active - 1 : key === 'Home' ? 0 : key === 'End' ? count - 1 : null;
  return to === null ? null : { open: true, active: at(to) };
}
