import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { LucideLock, LucideTrash2 } from '@lucide/angular';
import { switchMap, take } from 'rxjs';

import { ApiError } from '@core/api/api-error';
import { API_ERROR_CODES } from '@core/api/error-codes';
import { ToastStore } from '@core/notifications/toast-store';
import { SummaryStore } from '@core/task-summary/summary-store';
import { Button } from '@shared/ui/button/button';
import { ConfirmDialog } from '@shared/ui/confirm-dialog/confirm-dialog';
import { DialogActions, DialogFrame } from '@shared/ui/dialog/dialog';
import { Menu, MenuItem, MenuTrigger } from '@shared/ui/menu/menu';
import { endOfLocalDay, parseLocalDateString } from '@shared/utils/date';

import {
  TaskForm,
  TaskFormActions,
  type TaskFormValue,
} from '../../components/task-form/task-form';
import { BoardStore } from '../../data-access/board-store';
import { TaskDeletion } from '../../data-access/task-deletion';
import { TasksApi } from '../../data-access/tasks-api';
import { TASK_STATUS_LABELS, type Task, type TaskInput, type TaskStatus } from '../../models/task';
import { allowedTargets } from '../../models/task-transitions';

export interface TaskDialogData {
  readonly taskId: string | null;
}

const CREATED_TOAST = 'Tarefa criada com sucesso.';
const UPDATED_TOAST = 'Tarefa atualizada com sucesso.';
const NOT_FOUND_TOAST = 'Tarefa não encontrada.';
const LOCKED_TOAST = 'Esta tarefa foi concluída e não pode mais ser editada.';
const DUE_DATE_PAST = 'A data de vencimento não pode estar no passado.';
const NETWORK_ERROR_TOAST = 'Não foi possível conectar ao servidor.';
const UNEXPECTED_ERROR_TOAST = 'Ocorreu um erro inesperado. Tente novamente.';
const NO_FIELD_ERRORS: Readonly<Record<string, readonly string[]>> = {};

let nextMoveHintId = 0;

@Component({
  selector: 'app-task-dialog',
  imports: [
    Button,
    DialogActions,
    DialogFrame,
    LucideLock,
    LucideTrash2,
    Menu,
    MenuItem,
    MenuTrigger,
    TaskForm,
    TaskFormActions,
  ],
  templateUrl: './task-dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TaskDialog {
  private readonly data = inject<TaskDialogData>(DIALOG_DATA);
  private readonly dialogRef = inject(DialogRef<void>);
  private readonly tasksApi = inject(TasksApi);
  private readonly board = inject(BoardStore);
  private readonly deletion = inject(TaskDeletion);
  private readonly confirm = inject(ConfirmDialog);
  private readonly summary = inject(SummaryStore);
  private readonly toasts = inject(ToastStore);
  private readonly destroyRef = inject(DestroyRef);
  private readonly taskForm = viewChild(TaskForm);

  protected readonly loadingLabel = 'Carregando tarefa';
  protected readonly creating = this.data.taskId === null;
  protected readonly title = this.creating ? 'Nova Tarefa' : 'Tarefa';
  protected readonly saving = signal(false);
  protected readonly loading = signal(!this.creating);
  protected readonly locked = signal(false);
  protected readonly loaded = signal<Task | null>(null);
  protected readonly fieldErrors = signal(NO_FIELD_ERRORS);
  protected readonly unsaved = signal(false);
  protected readonly moveHintId = `app-task-dialog-move-hint-${nextMoveHintId++}`;
  protected readonly statusLabels = TASK_STATUS_LABELS;
  protected readonly readOnly = computed(
    () => this.locked() || this.loaded()?.status === 'completed',
  );
  protected readonly moveTargets = computed(() => {
    const status = this.loaded()?.status;
    return status === undefined ? [] : allowedTargets(status);
  });

  constructor() {
    const taskId = this.data.taskId;
    if (taskId !== null) {
      this.load(taskId);
    }
  }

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

  protected onUnsavedChange(unsaved: boolean): void {
    this.unsaved.set(unsaved);
  }

  protected submitForm(): void {
    this.taskForm()?.submit();
  }

  protected moveTo(target: TaskStatus): void {
    const current = this.loaded();
    const taskId = this.data.taskId;
    if (current === null || taskId === null || this.readOnly() || this.unsaved()) {
      return;
    }

    const title = current.title;
    // The menu item closes the menu and restores focus before this handler
    // returns. Opening the confirmation in that same turn would lose focus to
    // the trigger, so the move waits until the menu has finished closing.
    queueMicrotask(() => {
      if (target === 'completed') {
        this.confirmCompletion(taskId, title);
        return;
      }

      this.board.moveTask(taskId, target);
      this.dialogRef.close();
    });
  }

  protected confirmDelete(): void {
    const current = this.loaded();
    if (current === null || this.saving()) {
      return;
    }

    this.deletion
      .confirmAndDelete(current)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((removed) => {
        if (removed) {
          this.dialogRef.close();
        }
      });
  }

  protected save(value: TaskFormValue): void {
    const current = this.loaded();
    const taskId = this.data.taskId;
    if (current === null || taskId === null || this.readOnly() || this.saving()) {
      return;
    }

    const edited = editedTask(current, value);
    this.saving.set(true);
    this.fieldErrors.set(NO_FIELD_ERRORS);

    this.tasksApi
      .update(taskId, toUpdateInput(current, value), { skipErrorToast: true })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.board.replaceTask(edited);
          this.toasts.success(UPDATED_TOAST);
          this.dialogRef.close();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.handleUpdateError(taskId, error);
        },
      });
  }

  private confirmCompletion(taskId: string, title: string): void {
    this.confirm
      .open({
        title: 'Concluir tarefa',
        message: `Concluir "${title}"? Tarefas concluídas ficam travadas e não podem mais ser editadas nem movidas.`,
        confirmLabel: 'Concluir',
        cancelLabel: 'Cancelar',
        tone: 'default',
      })
      .pipe(take(1), takeUntilDestroyed(this.destroyRef))
      .subscribe((confirmed) => {
        if (!confirmed) {
          return;
        }

        this.board.moveTask(taskId, 'completed');
        this.dialogRef.close();
      });
  }

  private load(taskId: string): void {
    this.loading.set(true);
    this.tasksApi
      .getById(taskId, { skipErrorToast: true })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (task) => {
          this.loaded.set(task);
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.loading.set(false);
          if (this.isNotFound(error)) {
            this.reportNotFound(taskId);
            return;
          }

          this.reportUnexpected(error);
        },
      });
  }

  private handleUpdateError(taskId: string, error: unknown): void {
    if (this.isNotFound(error)) {
      this.reportNotFound(taskId);
      return;
    }

    if (error instanceof ApiError && error.code === API_ERROR_CODES.taskLocked) {
      this.locked.set(true);
      this.toasts.error(LOCKED_TOAST);
      this.load(taskId);
      return;
    }

    if (error instanceof ApiError && error.status === 400) {
      this.fieldErrors.set(fieldErrorsFor(error));
      return;
    }

    this.reportUnexpected(error);
  }

  private reportNotFound(taskId: string): void {
    this.board.removeTask(taskId);
    this.toasts.error(NOT_FOUND_TOAST);
    this.dialogRef.close();
  }

  private reportUnexpected(error: unknown): void {
    const status = error instanceof ApiError ? error.status : 500;
    this.toasts.error(status === 0 ? NETWORK_ERROR_TOAST : UNEXPECTED_ERROR_TOAST);
  }

  private isNotFound(error: unknown): boolean {
    return error instanceof ApiError && error.code === API_ERROR_CODES.taskNotFound;
  }
}

function toTaskInput(value: TaskFormValue): TaskInput {
  return {
    title: value.title,
    description: value.description,
    dueAt: value.dueDate === null ? null : endOfLocalDay(parseLocalDateString(value.dueDate)),
  };
}

function toUpdateInput(task: Task, value: TaskFormValue): TaskInput {
  return {
    title: value.title,
    description: value.description,
    dueAt: dueAtForUpdate(task, value),
  };
}

function dueAtForUpdate(task: Task, value: TaskFormValue): Date | null {
  if (!value.dueDateChanged) {
    return task.dueAt;
  }

  if (value.dueDate === null) {
    return null;
  }

  return endOfLocalDay(parseLocalDateString(value.dueDate));
}

function editedTask(task: Task, value: TaskFormValue): Task {
  return {
    ...task,
    title: value.title,
    description: value.description,
    dueAt: dueAtForUpdate(task, value),
  };
}

function fieldErrorsFor(error: ApiError): Readonly<Record<string, readonly string[]>> {
  if (error.code !== API_ERROR_CODES.taskDueDateInPast) {
    return error.fieldErrors;
  }

  const dueDate = error.fieldErrors['dueDate'];
  return {
    ...error.fieldErrors,
    dueDate: dueDate !== undefined && dueDate.length > 0 ? dueDate : [DUE_DATE_PAST],
  };
}
