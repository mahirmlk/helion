export type CliArgs = {
  values: Record<string, string | boolean | string[]>;
  positionals: string[];
};

export function parseArgs(argv: string[] = process.argv.slice(2)): CliArgs {
  const values: Record<string, string | boolean | string[]> = {};
  const positionals: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) continue;
    if (token === '-h') {
      values.help = true;
      continue;
    }
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }
    const eq = token.indexOf('=');
    if (eq > 2) {
      assign(values, token.slice(2, eq), token.slice(eq + 1));
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      assign(values, key, next);
      i += 1;
    } else {
      assign(values, key, true);
    }
  }
  return { values, positionals };
}

function assign(
  values: Record<string, string | boolean | string[]>,
  key: string,
  value: string | boolean,
): void {
  const existing = values[key];
  if (existing === undefined) {
    values[key] = value;
  } else if (Array.isArray(existing)) {
    existing.push(String(value));
  } else {
    values[key] = [String(existing), String(value)];
  }
}

export function stringArg(args: CliArgs, key: string): string | undefined {
  const value = args.values[key];
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value[value.length - 1];
  return undefined;
}

export function numberArg(args: CliArgs, key: string): number | undefined {
  const value = stringArg(args, key);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function booleanArg(args: CliArgs, key: string): boolean {
  const value = args.values[key];
  return value === true || value === 'true' || value === '1';
}

export function stringListArg(args: CliArgs, key: string): string[] {
  const value = args.values[key];
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [String(value)];
}

export function hasArg(args: CliArgs, key: string): boolean {
  return Object.hasOwn(args.values, key);
}
