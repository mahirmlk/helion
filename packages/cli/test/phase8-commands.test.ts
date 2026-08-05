import { describe, expect, it } from 'vitest';
import { COMMANDS, findCommand, helpText } from '../src/commands/slash.js';

describe('expanded slash commands', () => {
  it('has 40+ commands', () => {
    expect(COMMANDS.length).toBeGreaterThanOrEqual(40);
  });

  it('has all 12 categories', () => {
    const categories = new Set(COMMANDS.map((c) => c.category));
    expect(categories.size).toBeGreaterThanOrEqual(12);
    expect(categories.has('session')).toBe(true);
    expect(categories.has('model')).toBe(true);
    expect(categories.has('agent')).toBe(true);
    expect(categories.has('context')).toBe(true);
    expect(categories.has('edit')).toBe(true);
    expect(categories.has('git')).toBe(true);
    expect(categories.has('mcp')).toBe(true);
    expect(categories.has('info')).toBe(true);
    expect(categories.has('workspace')).toBe(true);
    expect(categories.has('workflow')).toBe(true);
    expect(categories.has('theme')).toBe(true);
    expect(categories.has('system')).toBe(true);
  });

  it('finds new commands', () => {
    expect(findCommand('context-add')).toBeDefined();
    expect(findCommand('git-status')).toBeDefined();
    expect(findCommand('workflow')).toBeDefined();
    expect(findCommand('plan')).toBeDefined();
    expect(findCommand('review')).toBeDefined();
    expect(findCommand('new')).toBeDefined();
    expect(findCommand('models')).toBeDefined();
    expect(findCommand('stop')).toBeDefined();
    expect(findCommand('workspace-save')).toBeDefined();
  });

  it('helpText includes all categories', () => {
    const text = helpText();
    expect(text).toContain('[Sessions]');
    expect(text).toContain('[Models]');
    expect(text).toContain('[Agents]');
    expect(text).toContain('[Context]');
    expect(text).toContain('[Editing]');
    expect(text).toContain('[Git]');
    expect(text).toContain('[MCP]');
    expect(text).toContain('[Info]');
    expect(text).toContain('[Workspace]');
    expect(text).toContain('[AI Workflow]');
    expect(text).toContain('[Theme]');
    expect(text).toContain('[System]');
  });
});

describe('workflow', () => {
  it('has built-in workflows', async () => {
    const { BUILT_IN_WORKFLOWS } = await import('../src/commands/workflow.js');
    expect(BUILT_IN_WORKFLOWS.length).toBeGreaterThanOrEqual(3);
    expect(BUILT_IN_WORKFLOWS.find((w) => w.name === 'review-pr')).toBeDefined();
    expect(BUILT_IN_WORKFLOWS.find((w) => w.name === 'ship-feature')).toBeDefined();
    expect(BUILT_IN_WORKFLOWS.find((w) => w.name === 'bugfix')).toBeDefined();
  });

  it('resolves template placeholders', async () => {
    const { resolveWorkflowTemplate } = await import('../src/commands/workflow.js');
    expect(resolveWorkflowTemplate('Review {{target}}', 'src/foo.ts')).toBe('Review src/foo.ts');
    expect(resolveWorkflowTemplate('No target here')).toBe('No target here');
  });
});

describe('prompt library', () => {
  it('has built-in prompts', async () => {
    const { listPrompts } = await import('../src/commands/prompt-library.js');
    const prompts = listPrompts();
    expect(prompts.length).toBeGreaterThanOrEqual(6);
    expect(prompts.find((p) => p.id === 'code-review')).toBeDefined();
    expect(prompts.find((p) => p.id === 'bug-report')).toBeDefined();
  });

  it('searches prompts', async () => {
    const { searchPrompts } = await import('../src/commands/prompt-library.js');
    const results = searchPrompts('review');
    expect(results.length).toBeGreaterThanOrEqual(2);
  });

  it('gets prompt by id', async () => {
    const { getPrompt } = await import('../src/commands/prompt-library.js');
    const p = getPrompt('code-review');
    expect(p).toBeDefined();
    expect(p!.name).toBe('Code Review');
  });
});
