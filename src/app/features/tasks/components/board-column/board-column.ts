import { CdkDrag, CdkDropList, type CdkDragDrop } from '@angular/cdk/drag-drop';
import {
  ChangeDetectionStrategy,
  Component,
  booleanAttribute,
  computed,
  input,
  output,
} from '@angular/core';
import { LucideInfo } from '@lucide/angular';

import { Alert } from '../../../../shared/ui/alert/alert';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Button } from '../../../../shared/ui/button/button';
import { InfiniteScroll } from '../../../../shared/ui/infinite-scroll/infinite-scroll';
import { Tooltip } from '../../../../shared/ui/tooltip/tooltip';
import { TASK_STATUS_LABELS, type Task, type TaskStatus } from '../../models/task';
import { canMove, isLocked } from '../../models/task-transitions';
import { TaskCard } from '../task-card/task-card';

export interface TaskDrop {
  readonly task: Task;
  readonly from: TaskStatus;
  readonly to: TaskStatus;
  readonly index: number;
}

const COLUMN_ACCENT: Record<TaskStatus, string> = {
  pending: 'var(--color-status-pending)',
  inProgress: 'var(--color-status-in-progress)',
  completed: 'var(--color-status-completed)',
};

const COLUMN_INK: Record<TaskStatus, string> = {
  pending: 'var(--color-status-pending-ink)',
  inProgress: 'var(--color-status-in-progress-ink)',
  completed: 'var(--color-status-completed-ink)',
};

let nextColumnId = 0;

@Component({
  selector: 'app-board-column',
  imports: [
    Alert,
    Badge,
    Button,
    CdkDrag,
    CdkDropList,
    InfiniteScroll,
    LucideInfo,
    TaskCard,
    Tooltip,
  ],
  templateUrl: './board-column.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  /*
   * The host already carries `border-border`, and the count badge paints its own
   * fill. These rules sit outside Tailwind's layer, so the status color wins
   * in both themes.
   */
  styles: `
    :host {
      border-color: var(--column-accent);
    }

    :host h2 {
      color: var(--column-accent);
    }

    :host app-badge {
      background-color: var(--column-accent);
      border-color: var(--column-accent);
      color: var(--column-ink);
    }
  `,
  host: {
    class:
      'flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-background',
    '[style.--column-accent]': 'columnAccent()',
    '[style.--column-ink]': 'columnInk()',
  },
})
export class BoardColumn {
  readonly status = input.required<TaskStatus>();
  readonly tasks = input.required<readonly Task[]>();
  readonly count = input.required<number>();
  readonly now = input.required<Date>();
  readonly loading = input(false, { transform: booleanAttribute });
  readonly loadingMore = input(false, { transform: booleanAttribute });
  readonly error = input(false, { transform: booleanAttribute });
  readonly hasMore = input(false, { transform: booleanAttribute });
  readonly pendingTaskIds = input<ReadonlySet<string>>(new Set());
  readonly retry = output<void>();
  readonly loadMore = output<void>();
  readonly deleteTask = output<Task>();
  readonly moveTask = output<{ readonly task: Task; readonly target: TaskStatus }>();
  readonly taskDropped = output<TaskDrop>();

  protected readonly headingId = `board-column-${nextColumnId++}`;
  protected readonly label = computed(() => TASK_STATUS_LABELS[this.status()]);
  protected readonly columnAccent = computed(() => COLUMN_ACCENT[this.status()]);
  protected readonly columnInk = computed(() => COLUMN_INK[this.status()]);
  protected readonly skeletonRows = [0, 1, 2];
  protected readonly lockedHint =
    'Tarefas concluídas ficam travadas e não podem ser editadas nem movidas.';
  protected readonly infiniteScrollDisabled = computed(
    () => this.loading() || this.loadingMore() || this.error() || !this.hasMore(),
  );
  protected readonly showList = computed(
    () => !this.loading() && !this.error() && this.tasks().length > 0,
  );
  // A touch has to hold still before the drag starts, so the column can still scroll.
  protected readonly dragStartDelay = { touch: 200, mouse: 0 };
  protected readonly canEnter = (drag: CdkDrag<Task>, drop: CdkDropList<TaskStatus>): boolean => {
    const moving = drag.data;
    if (typeof moving !== 'object' || moving === null || !('status' in moving)) {
      return false;
    }

    return canMove(moving.status, drop.data);
  };

  protected retryLoad(): void {
    this.retry.emit();
  }

  protected requestNextPage(): void {
    this.loadMore.emit();
  }

  protected requestDelete(task: Task): void {
    this.deleteTask.emit(task);
  }

  protected requestMove(task: Task, target: TaskStatus): void {
    this.moveTask.emit({ task, target });
  }

  protected isDragDisabled(task: Task): boolean {
    return isLocked(task.status) || this.pendingTaskIds().has(task.id);
  }

  protected onDropped(event: CdkDragDrop<TaskStatus, TaskStatus, Task>): void {
    this.taskDropped.emit({
      task: event.item.data,
      from: event.previousContainer.data,
      to: event.container.data,
      index: event.currentIndex,
    });
  }
}
