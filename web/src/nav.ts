import type { Section, View } from './state';

export const NAV: { view: View; label: string; icon: string }[] = [
  { view: 'chat', label: 'Chat', icon: 'chat' },
  { view: 'routines', label: 'Routines', icon: 'clock' },
  { view: 'connectors', label: 'Connectors', icon: 'plug' },
  { view: 'skills', label: 'Skills', icon: 'note' },
  { view: 'memory', label: 'Memory', icon: 'book' },
];

// Settings sections, in pill order
export const SECTIONS: { id: Section; label: string; icon: string }[] = [
  { id: 'accounts', label: 'Accounts', icon: 'settings' },
  { id: 'workspaces', label: 'Workspaces', icon: 'bot' },
];
