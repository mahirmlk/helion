import type { Tool } from '@helion/agent-core';
import { createWebReadTool } from './web-read.js';

export type ReachDeps = {
  cwd?: string;
};

export function createReachTools(_deps?: ReachDeps): Tool[] {
  return [createWebReadTool()];
}

export { createWebReadTool, buildWebReadArgs, WebReadParameters } from './web-read.js';
