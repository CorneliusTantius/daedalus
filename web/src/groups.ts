// Sidebar chat groups: only the default agent's starts open, and what the user toggled wins.
// Worked out on each render, so it holds when settings load late. No DOM here, so the smoke test can import it.
export const groupOpen = (toggled: ReadonlyMap<string, boolean>, key: string, defaultAgent: string) => toggled.get(key) ?? key === defaultAgent;
