// Sidebar chat groups: only the default workspace's starts open, and what the user toggled wins.
// Worked out on each render, so it holds when settings load late. No DOM here, so the smoke test can import it.
export const groupOpen = (toggled: ReadonlyMap<string, boolean>, key: string, defaultKey: string) => toggled.get(key) ?? key === defaultKey;
