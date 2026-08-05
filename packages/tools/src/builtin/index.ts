import type { Tool } from '@helion/agent-core';
import type { FileStore } from '@helion/fs';
import { type BashToolOptions, createBashTool } from './bash.js';
import { createEditTool } from './edit.js';
import { createGlobTool } from './glob.js';
import { createGrepTool } from './grep.js';
import { createReadTool } from './read.js';
import { createWriteTool } from './write.js';

export type BuiltinToolDeps = {
  fs: FileStore;
  bash?: BashToolOptions;
};

export function createBuiltinTools(deps: BuiltinToolDeps): Tool[] {
  return [
    createReadTool(deps.fs),
    createWriteTool(deps.fs),
    createEditTool(deps.fs),
    createGlobTool(deps.fs),
    createGrepTool(deps.fs),
    createBashTool(deps.bash ?? {}),
  ];
}

export { createBashTool, BashToolParameters, type BashToolOptions } from './bash.js';
export { createEditTool, EditToolParameters } from './edit.js';
export { createGlobTool, GlobToolParameters } from './glob.js';
export { createGrepTool, GrepToolParameters } from './grep.js';
export { createReadTool, ReadToolParameters } from './read.js';
export { createWriteTool, WriteToolParameters } from './write.js';
