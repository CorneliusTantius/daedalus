// Sidebar chat groups start open; what the user toggled wins. No DOM here, so the smoke test can import it.
export const groupOpen = (toggled: ReadonlyMap<string, boolean>, key: string) => toggled.get(key) ?? true;
