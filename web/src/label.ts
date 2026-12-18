import { settings } from './state';

// The role's name, or the bare id when the role is unknown.
export const agentLabel = (id: string) => settings.value.agents.find((x) => x.id === id)?.name ?? id;
