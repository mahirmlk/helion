export type ThemeColorName =
  | 'black'
  | 'red'
  | 'green'
  | 'yellow'
  | 'blue'
  | 'magenta'
  | 'cyan'
  | 'white'
  | 'gray';

export interface HelionTheme {
  id: string;
  name: string;
  colors: {
    brand: ThemeColorName;
    user: ThemeColorName;
    assistant: ThemeColorName;
    tool: ThemeColorName;
    read: ThemeColorName;
    write: ThemeColorName;
    shell: ThemeColorName;
    network: ThemeColorName;
    error: ThemeColorName;
    success: ThemeColorName;
    warn: ThemeColorName;
    dim: ThemeColorName;
    accent: ThemeColorName;
    accentSecondary: ThemeColorName;
    border: ThemeColorName;
    panelBg: ThemeColorName;
    panelBorder: ThemeColorName;
    panelHighlight: ThemeColorName;
    footerBg: ThemeColorName;
    footerFg: ThemeColorName;
    footerAccent: ThemeColorName;
    textPrimary: ThemeColorName;
    textSecondary: ThemeColorName;
    textMuted: ThemeColorName;
  };
  tags: {
    userTag: string;
    assistantTag: string;
    toolTag: string;
    modelTag: string;
  };
  spinners: readonly string[];
}

export interface ThemeStorage {
  load(): Promise<{ currentThemeId: string } | null>;
  save(state: { currentThemeId: string }): Promise<void>;
}

export interface ThemeRegistry {
  register(theme: HelionTheme): void;
  list(): readonly HelionTheme[];
  get(id: string): HelionTheme | undefined;
  current(): HelionTheme;
  set(id: string): void;
  currentId(): string;
  save(): Promise<void>;
  load(): Promise<void>;
}

export type ThemeRegistryOptions = {
  themes?: HelionTheme[];
  defaultThemeId?: string;
  storage?: ThemeStorage;
};
