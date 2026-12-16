// Command palette matching, free of the DOM so the smoke test can run it: every typed word must appear.
export function match<T extends { label: string; group: string }>(items: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((i) => words.every((w) => `${i.group} ${i.label}`.toLowerCase().includes(w)));
}
