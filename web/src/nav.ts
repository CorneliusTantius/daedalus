import type { Section, View } from './state';

export const NAV: { view: View; label: string; icon: string }[] = [
  { view: 'chat', label: 'Chat', icon: 'chat' },
  { view: 'tasks', label: 'Tasks', icon: 'kanban' },
  { view: 'routines', label: 'Routines', icon: 'clock' },
];

// Settings sections, in pill order
export const SECTIONS: { id: Section; label: string; icon: string }[] = [
  { id: 'accounts', label: 'Accounts', icon: 'settings' },
  { id: 'workspaces', label: 'Workspaces', icon: 'bot' },
  { id: 'connectors', label: 'Connectors', icon: 'plug' },
  { id: 'skills', label: 'Skills', icon: 'note' },
  { id: 'memory', label: 'Memory', icon: 'book' },
];
