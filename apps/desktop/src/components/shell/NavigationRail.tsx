import type React from 'react';
import { useMenuAnchor } from '../../lib/menu-anchor.js';
import type { Route } from '../../state/slices/navigation.js';
import { useAppStore } from '../../state/store.js';
import {
  IconActivity,
  IconArtifact,
  IconButton,
  IconChat,
  IconCommand,
  IconFiles,
  IconFolder,
  IconHelp,
  IconHome,
  IconListChecks,
  type IconProps,
  IconSearch,
  IconSettings,
  Menu,
  type MenuEntry,
} from '../../ui/index.js';

type RailEntry = {
  key: string;
  label: string;
  icon: React.ComponentType<IconProps>;
  buildRoute(sessionId: string | null): Route;
  isActive(routeName: string): boolean;
};

const RAIL_ENTRIES: RailEntry[] = [
  {
    key: 'chat',
    label: 'Chat',
    icon: IconChat,
    buildRoute: (sessionId) => ({ name: 'chat', sessionId: sessionId ?? '' }),
    isActive: (n) => n === 'chat',
  },
  {
    key: 'projects',
    label: 'Projects',
    icon: IconFolder,
    buildRoute: () => ({ name: 'projects' }),
    isActive: (n) => n === 'projects',
  },
  {
    key: 'files',
    label: 'Files',
    icon: IconFiles,
    buildRoute: () => ({ name: 'files' }),
    isActive: (n) => n === 'files',
  },
  {
    key: 'activity',
    label: 'Activity',
    icon: IconActivity,
    buildRoute: () => ({ name: 'activity' }),
    isActive: (n) => n === 'activity',
  },
  {
    key: 'artifacts',
    label: 'Artifacts',
    icon: IconArtifact,
    buildRoute: () => ({ name: 'artifacts' }),
    isActive: (n) => n === 'artifacts',
  },
  {
    key: 'tasks',
    label: 'Tasks',
    icon: IconListChecks,
    buildRoute: () => ({ name: 'tasks' }),
    isActive: (n) => n === 'tasks',
  },
];

export function NavigationRail({ expanded = false }: { expanded?: boolean }): React.ReactElement {
  const route = useAppStore((s) => s.route);
  const navigate = useAppStore((s) => s.navigate);
  const sessionId = useAppStore((s) => s.id);
  const openOverlay = useAppStore((s) => s.openOverlay);
  const hasProject = useAppStore((s) => Boolean(s.cwd));
  const home = route.name === 'home' || (!hasProject && route.name === 'chat');
  const helpMenu = useMenuAnchor();

  const helpEntries: MenuEntry[] = [
    {
      id: 'shortcuts',
      label: 'Keyboard shortcuts',
      onSelect: () => navigate({ name: 'settings', section: 'keyboard' }),
    },
    {
      id: 'diagnostics',
      label: 'Diagnostics',
      onSelect: () => navigate({ name: 'settings', section: 'advanced' }),
    },
    { kind: 'separator' },
    {
      id: 'about',
      label: 'About Helion',
      onSelect: () => navigate({ name: 'settings', section: 'about' }),
    },
  ];

  return (
    <nav
      className={expanded ? 'nav-rail nav-expanded' : 'nav-rail'}
      aria-label="Primary navigation"
    >
      <IconButton
        label="Home"
        aria-current={home ? 'page' : undefined}
        className={home ? 'rail-item rail-item-active' : 'rail-item'}
        onClick={() => navigate({ name: 'home' })}
      >
        <IconHome size={20} />
        {expanded && 'Home'}
      </IconButton>
      <div className="nav-rail-group">
        <IconButton
          label="Search"
          className="rail-item"
          onClick={() => openOverlay('globalSearch')}
        >
          <IconSearch size={20} />
          {expanded && 'Search'}
        </IconButton>
        {expanded && (
          <IconButton
            label="Commands"
            className="rail-item"
            onClick={() => openOverlay('commandCenter')}
          >
            <IconCommand size={20} />
            Commands
          </IconButton>
        )}
      </div>
      <div className="nav-rail-group">
        {expanded && <span className="nav-caption">Workspace</span>}
        {RAIL_ENTRIES.map((entry) => {
          if (entry.key === 'chat' && !hasProject) return null;
          const active = entry.isActive(route.name);
          return (
            <IconButton
              key={entry.key}
              label={entry.label}
              aria-current={active ? 'page' : undefined}
              className={active ? 'rail-item rail-item-active' : 'rail-item'}
              onClick={() => navigate(entry.buildRoute(sessionId))}
            >
              <entry.icon size={20} />
              {expanded && entry.label}
            </IconButton>
          );
        })}
      </div>
      <div className="nav-rail-group nav-rail-end">
        <IconButton label="Help" className="rail-item" onClick={helpMenu.openFrom}>
          <IconHelp size={20} />
          {expanded && 'Help'}
        </IconButton>
        <IconButton
          label="Settings"
          aria-current={route.name === 'settings' ? 'page' : undefined}
          className={route.name === 'settings' ? 'rail-item rail-item-active' : 'rail-item'}
          onClick={() => navigate({ name: 'settings', section: 'general' })}
        >
          <IconSettings size={20} />
          {expanded && 'Settings'}
        </IconButton>
      </div>
      <Menu
        open={helpMenu.isOpen}
        onClose={helpMenu.close}
        entries={helpEntries}
        aria-label="Help menu"
        style={helpMenu.fixedStyle}
      />
    </nav>
  );
}
