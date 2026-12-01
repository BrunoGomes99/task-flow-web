import { TASK_STATUSES, type TaskStatus } from './task';
import { allowedTargets, canMove, isLocked } from './task-transitions';

const matrix: readonly (readonly [TaskStatus, TaskStatus, boolean])[] = [
  ['pending', 'pending', false],
  ['pending', 'inProgress', true],
  ['pending', 'completed', true],
  ['inProgress', 'pending', true],
  ['inProgress', 'inProgress', false],
  ['inProgress', 'completed', true],
  ['completed', 'pending', false],
  ['completed', 'inProgress', false],
  ['completed', 'completed', false],
];

describe('allowedTargets', () => {
  it('lets Pending reach In Progress and Completed', () => {
    expect(allowedTargets('pending')).toEqual(['inProgress', 'completed']);
  });

  it('lets In Progress reach Pending and Completed', () => {
    expect(allowedTargets('inProgress')).toEqual(['pending', 'completed']);
  });

  it('gives Completed no targets', () => {
    expect(allowedTargets('completed')).toEqual([]);
  });
});

describe('canMove', () => {
  it('accepts only the transitions in the status matrix', () => {
    expect(matrix).toHaveLength(TASK_STATUSES.length * TASK_STATUSES.length);

    for (const [from, to, allowed] of matrix) {
      expect(canMove(from, to), `${from} -> ${to}`).toBe(allowed);
    }
  });
});

describe('isLocked', () => {
  it('locks only Completed', () => {
    expect(isLocked('pending')).toBe(false);
    expect(isLocked('inProgress')).toBe(false);
    expect(isLocked('completed')).toBe(true);
  });
});
