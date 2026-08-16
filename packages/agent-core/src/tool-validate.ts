import Ajv, { type ValidateFunction } from 'ajv';
import type { Tool } from './types.js';

/**
 * JSON-Schema validation for tool arguments on the agent hot path. Mirrors
 * the semantics of `@helion/tools` ToolRegistry (`allErrors`, non-strict so
 * extended schema keywords in tool definitions are tolerated), with compiled
 * validators cached per tool object.
 */
const ajv = new Ajv({ allErrors: true, strict: false });
const compiled = new WeakMap<Tool, ValidateFunction>();

export function validateToolArguments(tool: Tool, args: unknown): string | null {
  let validate = compiled.get(tool);
  if (!validate) {
    validate = ajv.compile(tool.parameters as object);
    compiled.set(tool, validate);
  }
  if (!validate(args)) {
    return ajv.errorsText(validate.errors);
  }
  return null;
}
