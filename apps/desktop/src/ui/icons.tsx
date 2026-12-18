import { LION_PATH } from './lion-path.js';

export type IconProps = {
  size?: 16 | 18 | 20 | 24 | 32;
};

type IconBaseProps = IconProps & {
  children: React.ReactNode;
};

function IconBase({ size = 16, children }: IconBaseProps): React.ReactElement {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

export function IconLogoMark(props: IconProps): React.ReactElement {
  const size = props.size ?? 16;
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 764 804" fill="currentColor">
      <path d={LION_PATH} fillRule="evenodd" />
    </svg>
  );
}

export function IconChat(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M21 12a8 8 0 0 1-8 8H5l-2 2V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8Z" />
    </IconBase>
  );
}

export function IconFolder(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
    </IconBase>
  );
}

export function IconFiles(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
      <path d="M14 3v5h5" />
    </IconBase>
  );
}

export function IconActivity(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M3 12h4l3-8 4 16 3-8h4" />
    </IconBase>
  );
}

export function IconArtifact(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z" />
      <path d="M4 7.5 12 12l8-4.5" />
      <path d="M12 12v9" />
    </IconBase>
  );
}

export function IconCheck(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="m5 12 5 5 9-10" />
    </IconBase>
  );
}

export function IconSettings(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </IconBase>
  );
}

export function IconCommand(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M15 6a3 3 0 1 1 3 3h-3V6Zm0 3v6m0 0h3a3 3 0 1 1-3 3v-3Zm-6 0H6a3 3 0 1 0 3 3v-3Zm0-6H6a3 3 0 1 1 3-3v3Zm0 0h6m-6 6h6" />
    </IconBase>
  );
}

export function IconSearch(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </IconBase>
  );
}

export function IconPlus(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M12 5v14M5 12h14" />
    </IconBase>
  );
}

export function IconSend(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M12 19V5" />
      <path d="m5 12 7-7 7 7" />
    </IconBase>
  );
}

export function IconStop(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <rect x="7" y="7" width="10" height="10" rx="1.5" />
    </IconBase>
  );
}

export function IconClose(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="m6 6 12 12M18 6 6 18" />
    </IconBase>
  );
}

export function IconChevronDown(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="m6 9 6 6 6-6" />
    </IconBase>
  );
}

export function IconChevronRight(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="m9 6 6 6-6 6" />
    </IconBase>
  );
}

export function IconChevronLeft(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="m15 6-6 6 6 6" />
    </IconBase>
  );
}

export function IconChevronUp(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="m6 15 6-6 6 6" />
    </IconBase>
  );
}

export function IconMoreHorizontal(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <circle cx="5" cy="12" r="0.8" fill="currentColor" />
      <circle cx="12" cy="12" r="0.8" fill="currentColor" />
      <circle cx="19" cy="12" r="0.8" fill="currentColor" />
    </IconBase>
  );
}

export function IconPin(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M9 4h6l1 6 2 2v2H6v-2l2-2 1-6Z" />
      <path d="M12 14v6" />
    </IconBase>
  );
}

export function IconEdit(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 3 21l.5-4.5L17 3Z" />
    </IconBase>
  );
}

export function IconTrash(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M3 6h18" />
      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </IconBase>
  );
}

export function IconCopy(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </IconBase>
  );
}

export function IconExternalLink(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </IconBase>
  );
}

export function IconTerminal(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="m4 17 6-5-6-5" />
      <path d="M12 19h8" />
    </IconBase>
  );
}

export function IconAlert(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M12 3 2 20h20L12 3Z" />
      <path d="M12 10v4" />
      <path d="M12 17.5v.01" />
    </IconBase>
  );
}

export function IconSpinnerRing(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M12 3a9 9 0 1 0 9 9" />
    </IconBase>
  );
}

export function IconSun(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </IconBase>
  );
}

export function IconMoon(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z" />
    </IconBase>
  );
}

export function IconPanelRight(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M15 4v16" />
    </IconBase>
  );
}

export function IconPanelLeft(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </IconBase>
  );
}

export function IconSplit(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M12 4v16" />
    </IconBase>
  );
}

export function IconDiff(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M12 3v6" />
      <path d="m9 6 3 3 3-3" />
      <path d="M12 21v-6" />
      <path d="m9 18 3-3 3 3" />
      <path d="M3 12h6" />
      <path d="M15 12h6" />
    </IconBase>
  );
}

export function IconHelp(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9a2.5 2.5 0 1 1 3.7 2.2c-.8.4-1.2 1-1.2 1.8" />
      <path d="M12 16.5v.01" />
    </IconBase>
  );
}

export function IconAtSign(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.92 7.94" />
    </IconBase>
  );
}

export function IconListChecks(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="m3 7 2 2 4-4" />
      <path d="m3 17 2 2 4-4" />
      <path d="M13 6h8" />
      <path d="M13 12h8" />
      <path d="M13 18h8" />
    </IconBase>
  );
}
