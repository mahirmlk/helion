export const cities = ['London', 'Lisbon', 'Tokyo'];
export const task = '/plan fix blank searches';
export const plan = [
  'Read the query in src/search.ts.',
  'Return [] for empty or whitespace input.',
  'Check that Lon still finds London.',
];
export const files = ['src/search.ts', 'src/search.test.ts', 'README.md'] as const;
export type FileName = (typeof files)[number];
const guard = '  if (!term) return []';
export const lines = [
  'function searchCities(cities: string[], query: string) {',
  '  const term = query.trim().toLowerCase()',
  guard,
  '  return cities.filter(city => city.toLowerCase().includes(term))',
  '}',
];
export const patch = lines.map((line) => (line === guard ? '+' : ' ') + line).join('\n');
export function source(name: FileName, applied: boolean) {
  switch (name) {
    case 'README.md':
      return '# Atlas\n\nSearch London, Lisbon and Tokyo. Blank searches should return no results.';
    case 'src/search.test.ts':
      return 'import { searchCities } from "./search"\nimport { expect, test } from "vitest"\n\ntest("blank search", () => {\n  expect(searchCities(["London"], "")).toEqual([])\n})';
    case 'src/search.ts':
      return 'export ' + lines.filter((line) => applied || line !== guard).join('\n');
  }
}

export function sampleSearch(query: string, applied: boolean) {
  const term = query.trim().toLowerCase();
  if (applied && !term) return [];
  return cities.filter((city) => city.toLowerCase().includes(term));
}

const cases = [
  { label: 'Empty', query: '', expected: [] },
  { label: 'Three spaces', query: '   ', expected: [] },
  { label: 'Lon', query: 'Lon', expected: ['London'] },
  { label: 'TOK', query: 'TOK', expected: ['Tokyo'] },
];
export function checkExamples(applied: boolean) {
  return cases.map(({ label, query, expected }) => {
    const actual = sampleSearch(query, applied);
    const passed =
      actual.length === expected.length && actual.every((city, i) => city === expected[i]);
    return { label, expected, actual, passed };
  });
}

export const commands = {
  '/plan': { label: 'Show plan', run: () => plan.map((step, i) => i + 1 + '. ' + step).join('\n') },
  '/diff': {
    label: 'Review fix',
    run: (applied: boolean, path?: string) =>
      path && path !== files[0] && path !== 'search.ts'
        ? 'Try /diff src/search.ts.'
        : (applied ? 'Applied to sample' : 'Proposed change') + ' · src/search.ts\n' + patch,
  },
  '/doctor': {
    label: 'Check environment',
    run: () =>
      'Simulated diagnostics\n✓ Git available\n✓ Workspace writable\n✓ Local model connected',
  },
  '/models': {
    label: 'View model',
    run: () =>
      'Simulated provider · Ollama (local)\nUse /models in Helion to choose a provider and model.',
  },
  clear: { label: 'Welcome', run: () => 'Welcome to Helion' },
  '/help': {
    label: 'Help',
    run: (): string =>
      Object.entries(commands)
        .map(([name, command]) => name.padEnd(10) + command.label)
        .join('\n'),
  },
};
export function response(input: string, applied = false) {
  const [cmd, path] = input.trim().split(/\s+/);
  if (!cmd || !Object.hasOwn(commands, cmd)) return 'Try /help for available Atlas commands.';
  return commands[cmd as keyof typeof commands].run(applied, path);
}
export type View = 'Chat' | 'Files' | 'Changes' | 'Tasks';
export const initialDemo = {
  applied: false,
  query: '',
  checks: null as ReturnType<typeof checkExamples> | null,
  view: 'Changes' as View,
  file: files[0] as FileName,
  sidebar: true,
  planning: false,
  draft: '',
  answer: '',
  command: task,
  history: [] as string[],
  index: 0,
  input: '',
  message: '',
};
export type Demo = typeof initialDemo;
export function toggleFix(state: Demo): Demo {
  return {
    ...state,
    applied: !state.applied,
    checks: null,
    message: state.applied ? 'Sample fix undone.' : 'Applied to sample.',
  };
}
