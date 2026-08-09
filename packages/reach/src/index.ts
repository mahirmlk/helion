import type { Tool } from '@helion/agent-core';
import {
  createGithubRepoTool,
  createGithubSearchTool,
  createRedditSearchTool,
  createTwitterReadTool,
  createTwitterSearchTool,
} from './social.js';
import { createWebReadTool } from './web-read.js';

export type ReachDeps = {
  cwd?: string;
};

export function createReachTools(_deps?: ReachDeps): Tool[] {
  return [
    createWebReadTool(),
    createGithubRepoTool(),
    createGithubSearchTool(),
    createTwitterReadTool(),
    createTwitterSearchTool(),
    createRedditSearchTool(),
  ];
}

export { createWebReadTool, buildWebReadArgs, WebReadParameters } from './web-read.js';
export {
  createGithubRepoTool,
  createGithubSearchTool,
  createTwitterReadTool,
  createTwitterSearchTool,
  createRedditSearchTool,
} from './social.js';
