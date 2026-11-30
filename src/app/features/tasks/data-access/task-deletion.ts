import { Injectable, inject } from '@angular/core';
import { EMPTY, catchError, finalize, map, of, switchMap, take, tap, type Observable } from 'rxjs';

import { ApiError } from '@core/api/api-error';
import { API_ERROR_CODES } from '@core/api/error-codes';
import { ToastStore } from '@core/notifications/toast-store';
import { SummaryStore } from '@core/task-summary/summary-store';
import { ConfirmDialog, type ConfirmDialogRequest } from '@shared/ui/confirm-dialog/confirm-dialog';

import { BoardStore } from './board-store';
import { TasksApi } from './tasks-api';

const DELETED_TOAST = 'Tarefa excluída com sucesso.';
const NOT_FOUND_TOAST = 'Tarefa não encontrada.';

// Route-scoped because it updates the board route's BoardStore. The card and the
// dialog are two entry points for the same command.
@Injectable()
export class TaskDeletion {
  private readonly confirm = inject(ConfirmDialog);
  private readonly tasksApi = inject(TasksApi);
  private readonly board = inject(BoardStore);
  private readonly summary = inject(SummaryStore);
  private readonly toasts = inject(ToastStore);
  private readonly pending = new Set<string>();

  // Emits true when the task is gone, so a dialog that is open can close.
  confirmAndDelete(task: { readonly id: string; readonly title: string }): Observable<boolean> {
    if (this.pending.has(task.id)) {
      return EMPTY;
    }

    this.pending.add(task.id);
    return this.confirm.open(deleteConfirmation(task.title)).pipe(
      take(1),
      switchMap((confirmed) => (confirmed ? this.remove(task.id) : of(false))),
      finalize(() => {
        this.pending.delete(task.id);
      }),
    );
  }

  private remove(id: string): Observable<boolean> {
    return this.tasksApi.delete(id).pipe(
      tap(() => {
        this.board.removeTask(id);
        this.summary.refresh();
        this.toasts.success(DELETED_TOAST);
      }),
      map(() => true),
      catchError((error: unknown) => {
        if (error instanceof ApiError && error.code === API_ERROR_CODES.taskNotFound) {
          this.board.removeTask(id);
          this.toasts.error(NOT_FOUND_TOAST);
          return of(true);
        }

        return of(false);
      }),
    );
  }
}

function deleteConfirmation(title: string): ConfirmDialogRequest {
  return {
    title: 'Excluir tarefa',
    message: `Você tem certeza que deseja excluir "${title}"? Esta ação não pode ser desfeita.`,
    confirmLabel: 'Excluir',
    cancelLabel: 'Cancelar',
    tone: 'danger',
  };
}
