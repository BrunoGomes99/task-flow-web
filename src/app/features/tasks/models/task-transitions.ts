import type { TaskStatus } from './task';

const TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  pending: ['inProgress', 'completed'],
  inProgress: ['pending', 'completed'],
  completed: [],
};

export function allowedTargets(status: TaskStatus): readonly TaskStatus[] {
  return TRANSITIONS[status];
}

export function canMove(from: TaskStatus, to: TaskStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function isLocked(status: TaskStatus): boolean {
  return TRANSITIONS[status].length === 0;
}
