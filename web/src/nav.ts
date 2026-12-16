import type { View } from './state';

export const NAV: { view: View; label: string; icon: string }[] = [
  { view: 'chat', label: 'Chat', icon: 'chat' },
  { view: 'tasks', label: 'Tasks', icon: 'kanban' },
  { view: 'agents', label: 'Agents', icon: 'bot' },
  { view: 'skills', label: 'Skills', icon: 'note' },
  { view: 'connectors', label: 'Connectors', icon: 'plug' },
  { view: 'routines', label: 'Routines', icon: 'clock' },
  { view: 'memory', label: 'Memory', icon: 'book' },
  { view: 'improve', label: 'Improve', icon: 'refresh' },
];
