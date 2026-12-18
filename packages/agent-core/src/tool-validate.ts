import type { ValidateFunction } from 'ajv';
import Ajv2020 from 'ajv/dist/2020.js';
import type { Tool } from './types.js';

/**
 * JSON-Schema validation for tool arguments on the agent hot path.
 *
 * The validators are compiled per tool object and cached, so a tool's
 * schema is only compiled once. `allErrors` reports every problem rather
 * than the first, and `strict: false` tolerates the extended schema
 * keywords tool definitions use.
 */
const ajv = new Ajv2020({ allErrors: true, strict: false });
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
