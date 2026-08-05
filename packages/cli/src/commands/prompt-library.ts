export type PromptTemplate = {
  id: string;
  name: string;
  description: string;
  category: 'review' | 'refactor' | 'debug' | 'explain' | 'test' | 'custom';
  template: string;
  builtIn: boolean;
};

const BUILT_IN_PROMPTS: PromptTemplate[] = [
  {
    id: 'code-review',
    name: 'Code Review',
    description: 'Review code for bugs, style, and security',
    category: 'review',
    template:
      'Review the following code for:\n- Bugs and logic errors\n- Security vulnerabilities\n- Performance issues\n- Style and readability\n\nProvide specific, actionable feedback with line references.',
    builtIn: true,
  },
  {
    id: 'bug-report',
    name: 'Bug Report',
    description: 'Investigate and fix a bug',
    category: 'debug',
    template:
      'I have a bug:\n\n**Description:** {{description}}\n**Expected:** {{expected}}\n**Actual:** {{actual}}\n\nPlease:\n1. Reproduce the issue\n2. Find the root cause\n3. Implement a fix\n4. Add a regression test',
    builtIn: true,
  },
  {
    id: 'refactor-plan',
    name: 'Refactor Plan',
    description: 'Plan a refactoring approach',
    category: 'refactor',
    template:
      'Analyze {{target}} and create a refactoring plan:\n1. Current issues (complexity, duplication, naming)\n2. Proposed changes with rationale\n3. Risk assessment\n4. Step-by-step implementation order\n5. Testing strategy',
    builtIn: true,
  },
  {
    id: 'explain-code',
    name: 'Explain Code',
    description: 'Explain how code works',
    category: 'explain',
    template:
      'Explain {{target}} in detail:\n- What it does and why\n- Key data structures and algorithms\n- How it connects to other parts of the system\n- Edge cases and error handling\n- Performance characteristics',
    builtIn: true,
  },
  {
    id: 'test-gen',
    name: 'Generate Tests',
    description: 'Generate comprehensive tests',
    category: 'test',
    template:
      'Write tests for {{target}}:\n- Happy path tests\n- Edge cases\n- Error conditions\n- Boundary values\n\nUse the existing test framework and conventions in this project.',
    builtIn: true,
  },
  {
    id: 'security-audit',
    name: 'Security Audit',
    description: 'Audit code for security issues',
    category: 'review',
    template:
      'Perform a security audit on {{target}}:\n- Input validation\n- Authentication/authorization\n- Data exposure risks\n- Injection vulnerabilities\n- Dependency vulnerabilities\n\nReport findings with severity (critical/high/medium/low).',
    builtIn: true,
  },
];

export function listPrompts(): PromptTemplate[] {
  return [...BUILT_IN_PROMPTS];
}

export function getPrompt(id: string): PromptTemplate | undefined {
  return BUILT_IN_PROMPTS.find((p) => p.id === id);
}

export function searchPrompts(query: string): PromptTemplate[] {
  const q = query.toLowerCase();
  return BUILT_IN_PROMPTS.filter(
    (p) =>
      p.name.toLowerCase().includes(q) ||
      p.description.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q),
  );
}
