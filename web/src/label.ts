import { settings } from './state';

// "<workspace name> · <agent name>", or the bare id when the agent is unknown.
export const agentLabel = (id: string) => {
  const a = settings.value.agents.find((x) => x.id === id);
  if (!a) return id;
  return `${settings.value.workspaces.find((w) => w.id === a.workspace)?.name ?? a.workspace} · ${a.name}`;
};
