import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { switchMap } from 'rxjs';

import { ApiError } from '@core/api/api-error';
import { ToastStore } from '@core/notifications/toast-store';
import { SummaryStore } from '@core/task-summary/summary-store';
import { DialogFrame } from '@shared/ui/dialog/dialog';
import { endOfLocalDay, parseLocalDateString } from '@shared/utils/date';

import { TaskForm, type TaskFormValue } from '../../components/task-form/task-form';
import { BoardStore } from '../../data-access/board-store';
import { TasksApi } from '../../data-access/tasks-api';
import type { TaskInput } from '../../models/task';

export interface TaskDialogData {
  readonly taskId: string | null;
}

const CREATED_TOAST = 'Tarefa criada com sucesso.';
const NO_FIELD_ERRORS: Readonly<Record<string, readonly string[]>> = {};

@Component({
  selector: 'app-task-dialog',
  imports: [DialogFrame, TaskForm],
  templateUrl: './task-dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TaskDialog {
  private readonly data = inject<TaskDialogData>(DIALOG_DATA);
  private readonly dialogRef = inject(DialogRef<void>);
  private readonly tasksApi = inject(TasksApi);
  private readonly board = inject(BoardStore);
  private readonly summary = inject(SummaryStore);
  private readonly toasts = inject(ToastStore);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly creating = this.data.taskId === null;
  protected readonly title = this.creating ? 'Nova Tarefa' : 'Tarefa';
  protected readonly saving = signal(false);
  protected readonly fieldErrors = signal(NO_FIELD_ERRORS);

  protected create(value: TaskFormValue): void {
    if (!this.creating || this.saving()) {
      return;
    }

    this.saving.set(true);
    this.fieldErrors.set(NO_FIELD_ERRORS);

    this.tasksApi
      .create(toTaskInput(value))
      .pipe(
        switchMap((id) => this.tasksApi.getById(id)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (task) => {
          this.board.addCreatedTask(task);
          this.summary.refresh();
          this.toasts.success(CREATED_TOAST);
          this.dialogRef.close();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          if (error instanceof ApiError && error.status === 400) {
            this.fieldErrors.set(error.fieldErrors);
          }
        },
      });
  }
}

function toTaskInput(value: TaskFormValue): TaskInput {
  return {
    title: value.title,
    description: value.description,
    dueAt: value.dueDate === null ? null : endOfLocalDay(parseLocalDateString(value.dueDate)),
  };
}
