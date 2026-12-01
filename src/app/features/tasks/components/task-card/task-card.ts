import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideArrowLeft,
  LucideArrowRight,
  LucideCalendar,
  LucideCircleCheck,
  LucideCircleExclamationPoint,
  LucideLock,
  LucidePencil,
  LucideTrash2,
} from '@lucide/angular';

import { Badge, type BadgeVariant } from '../../../../shared/ui/badge/badge';
import { Tooltip } from '../../../../shared/ui/tooltip/tooltip';
import { formatDateBr, isOverdue } from '../../../../shared/utils/date';
import { TASK_STATUS_LABELS, type Task, type TaskStatus } from '../../models/task';
import { allowedTargets, isLocked } from '../../models/task-transitions';

@Component({
  selector: 'app-task-card',
  imports: [
    Badge,
    LucideArrowLeft,
    LucideArrowRight,
    LucideCalendar,
    LucideCircleCheck,
    LucideCircleExclamationPoint,
    LucideLock,
    LucidePencil,
    LucideTrash2,
    RouterLink,
    Tooltip,
  ],
  templateUrl: './task-card.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block',
  },
})
export class TaskCard {
  readonly task = input.required<Task>();
  readonly now = input.required<Date>();
  readonly pending = input(false, { transform: booleanAttribute });
  readonly deleteTask = output<Task>();
  readonly move = output<TaskStatus>();

  protected readonly locked = computed(() => isLocked(this.task().status));
  protected readonly moveTargets = computed(() => allowedTargets(this.task().status));
  protected readonly taskLink = computed(() => ['/tasks', this.task().id]);

  protected readonly description = computed(() => {
    const value = this.task().description;
    return value.trim().length > 0 ? value : null;
  });

  protected readonly overdue = computed(() => {
    const dueAt = this.task().dueAt;
    return !this.locked() && dueAt !== null && isOverdue(dueAt, this.now());
  });

  protected readonly dueLabel = computed(() => {
    const dueAt = this.task().dueAt;
    if (dueAt === null) {
      return 'Sem prazo';
    }

    const formatted = formatDateBr(dueAt);
    return this.overdue() ? `${formatted} (Atrasada)` : formatted;
  });

  protected readonly dueVariant = computed<BadgeVariant>(() => {
    if (this.overdue()) {
      return 'danger';
    }

    return this.task().dueAt === null ? 'neutral' : 'status';
  });

  protected moveLabel(target: TaskStatus): string {
    return target === 'completed' ? 'Concluir tarefa' : `Mover para ${TASK_STATUS_LABELS[target]}`;
  }

  protected requestMove(target: TaskStatus): void {
    if (this.pending()) {
      return;
    }

    this.move.emit(target);
  }

  protected guardEdit(event: Event): void {
    if (!this.pending()) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
  }

  protected requestDelete(): void {
    if (this.pending()) {
      return;
    }

    this.deleteTask.emit(this.task());
  }
}
