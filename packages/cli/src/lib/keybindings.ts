export type Modifier = 'ctrl' | 'meta' | 'alt' | 'shift' | 'ctrl+shift' | 'meta+shift' | 'none';

export type KeyBinding = {
  key: string;
  modifier?: Modifier;
  action: string;
};

export type KeyBindingOverrides = Record<string, string>;

export type InkKeyLike = {
  ctrl?: boolean;
  meta?: boolean;
  shift?: boolean;
  leftArrow?: boolean;
  rightArrow?: boolean;
  upArrow?: boolean;
  downArrow?: boolean;
  tab?: boolean;
  escape?: boolean;
  pageUp?: boolean;
  pageDown?: boolean;
  home?: boolean;
  end?: boolean;
};

export type KeyBindingRegistry = {
  bindings(): readonly KeyBinding[];
  resolve(input: string, key: InkKeyLike): string | null;
  override(action: string, key: string, modifier?: Modifier): void;
  reset(): void;
  export(): KeyBindingOverrides;
};
