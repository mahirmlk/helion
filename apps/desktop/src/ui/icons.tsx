const helionBrand = new URL('../../../../Implementations/Helion-brand.png', import.meta.url).href;

export type IconProps = {
  size?: 16 | 18 | 20 | 24 | 32 | 48 | 80;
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
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

export function IconLogoMark(props: IconProps): React.ReactElement {
  const size = props.size ?? 16;
  return <img className="helion-brand" alt="" width={size} height={size} src={helionBrand} />;
}

export function IconHome(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M3 10 11 3.5Q12 2.7 13 3.5L21 10M5 9v10q0 1.5 1.5 1.5H10V14h4v6.5h3.5Q19 20.5 19 19V9" />
    </IconBase>
  );
}

export function IconChat(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path
        d="M3 21V7q0-4 4-4h10q4 0 4 4v7q0 4-4 4H9Z M8 9h8m-8 4h5"
        fill="currentColor"
        fillOpacity=".13"
      />
    </IconBase>
  );
}

export function IconFolder(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M3 18V6a2 2 0 0 1 2-2h5l2.5 3H18a2 2 0 0 1 2 2v1" />
      <path d="M3 18l2-8h17l-2 8q-.4 2-2.5 2H5q-2 0-2-2Z" fill="currentColor" fillOpacity=".15" />
    </IconBase>
  );
}

export function IconFiles(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M4 7v12a2 2 0 0 0 2 2h10" />
      <path
        d="M8 5a2 2 0 0 1 2-2h6l4 4v9q0 1.5-2 1.5h-8q-2 0-2-2Z"
        fill="currentColor"
        fillOpacity=".13"
      />
      <path d="M15 3v5h5M11.5 12h5" />
    </IconBase>
  );
}

export function IconActivity(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="M3 12a9 9 0 1 1 3 6.7M3 5v7h6" />
      <path d="M12 7v5l4 2" strokeWidth="2" />
    </IconBase>
  );
}

export function IconArtifact(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <path d="m12 3 10 5-10 5L2 8Z" fill="currentColor" fillOpacity=".2" />
      <path d="m2 12 10 5 10-5M2 16l10 5 10-5" />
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
      <path d="M4 7h3m5 0h8M4 17h8m5 0h3" />
      <circle cx="9.5" cy="7" r="2.8" fill="currentColor" fillOpacity=".2" />
      <circle cx="14.5" cy="17" r="2.8" fill="currentColor" fillOpacity=".2" />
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
      <circle cx="10.5" cy="10.5" r="7" fill="currentColor" fillOpacity=".1" />
      <path d="m16 16 5 5" strokeWidth="2.2" />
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
      <path d="M12 4H6Q3 4 3 7v11q0 3 3 3h11q3 0 3-3v-6" />
      <path d="m9 15 1-4 8-8q1-1 2 0l1 1q1 1 0 2l-8 8Z" fill="currentColor" fillOpacity=".24" />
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
      <rect x="2" y="4" width="20" height="16" rx="3" />
      <path d="M15 4v16" />
      <path strokeWidth="3" opacity=".45" d="M18.5 8v8" />
    </IconBase>
  );
}

export function IconPanelLeft(props: IconProps): React.ReactElement {
  return (
    <IconBase {...props}>
      <rect x="2" y="4" width="20" height="16" rx="3" />
      <path d="M9 4v16" />
      <path strokeWidth="3" opacity=".45" d="M5.5 8v8" />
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
      <rect x="3" y="3" width="18" height="18" rx="5" fill="currentColor" fillOpacity=".12" />
      <path d="m7.5 12 3 3 6-6" strokeWidth="2" />
    </IconBase>
  );
}
