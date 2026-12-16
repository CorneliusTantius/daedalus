// Display order of agents: the default one first, the rest by name. No DOM here, so the smoke test can import it.
export const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });

// Returns a copy: the stored order stays as it is.
export const sortAgents = <T extends { id: string; name: string }>(agents: readonly T[], defaultId: string) =>
  [...agents].sort((a, b) => Number(b.id === defaultId) - Number(a.id === defaultId) || byName(a.name || a.id, b.name || b.id));
