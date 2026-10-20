import type { StaticRuleConfig } from '@helion/permissions';
import type { AutonomyLevel } from '../state/store.js';

const READ_TOOLS = ['read', 'glob', 'grep'];
const EDIT_TOOLS = ['write', 'edit'];

/**
 * Maps the TUI autonomy level to StaticPermissionEngine rules.
 *
 * - off: read-only tools allowed, everything else asks (engine default).
 * - low: file edits no longer prompt; commands and network still ask.
 * - medium: shell commands no longer prompt; network and subagents still ask.
 * - high: handled by the caller with an auto-approve engine (this function
 *   returns a config that allows the known tools, but unknown `other`-kind
 *   tools would still ask under a static engine).
 *
 * These are *allow* rules only. The rules loaded from `permissions.json`
 * are combined with them; a deny rule from any source still wins.
 */
export function autonomyRulesConfig(level: AutonomyLevel): StaticRuleConfig {
  switch (level) {
    case 'off':
      return { allow: [...READ_TOOLS] };
    case 'low':
      return { allow: [...READ_TOOLS, ...EDIT_TOOLS] };
    case 'medium':
      return { allow: [...READ_TOOLS, ...EDIT_TOOLS, 'bash'] };
    case 'high':
      return { allow: [...READ_TOOLS, ...EDIT_TOOLS, 'bash', 'network', 'subagent'] };
  }
}
