import type { StateCreator } from 'zustand';
import type { AppStore } from '../types.js';

export type TaskStatus = 'running' | 'queued' | 'blocked';

export type AgentTask = {
  id: string;
  title: string;
  status: TaskStatus;
  sessionId?: string | undefined;
  prompt?: string | undefined;
  currentAction?: string | undefined;
  startedAt?: number | undefined;
};

export type TasksState = {
  tasks: AgentTask[];
  upsertTask(task: AgentTask): void;
  removeTask(id: string): void;
};

export type DeriveAgentTasksInput = {
  running: boolean;
  sessionId: string | null;
  sessionTitle: string;
  prompt: string | null;
  currentAction: string | null;
  runStartedAt: number | null;
  pendingPermission: {
    requestId: string;
    tool: string;
    detail: string;
    receivedAt: number;
  } | null;
  queued?: AgentTask[] | undefined;
};

export function deriveAgentTasks(input: DeriveAgentTasksInput): AgentTask[] {
  const tasks: AgentTask[] = [];
  if (input.pendingPermission !== null) {
    tasks.push({
      id: `blocked:${input.pendingPermission.requestId}`,
      title: `Waiting for permission: ${input.pendingPermission.tool}`,
      status: 'blocked',
      sessionId: input.sessionId ?? undefined,
      prompt: input.prompt ?? undefined,
      currentAction: input.pendingPermission.detail,
      startedAt: input.pendingPermission.receivedAt,
    });
  }
  if (input.running && input.sessionId !== null) {
    tasks.push({
      id: `run:${input.sessionId}`,
      title: input.sessionTitle,
      status: 'running',
      sessionId: input.sessionId,
      prompt: input.prompt ?? undefined,
      currentAction: input.currentAction ?? undefined,
      startedAt: input.runStartedAt ?? undefined,
    });
  }
  if (input.queued !== undefined) tasks.push(...input.queued);
  return tasks;
}

export const createTasksSlice: StateCreator<AppStore, [], [], TasksState> = (set) => ({
  tasks: [],

  upsertTask(task) {
    set((s) => {
      const idx = s.tasks.findIndex((t) => t.id === task.id);
      if (idx === -1) return { tasks: [...s.tasks, task] };
      const tasks = s.tasks.slice();
      tasks[idx] = task;
      return { tasks };
    });
  },

  removeTask(id) {
    set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) }));
  },
});
