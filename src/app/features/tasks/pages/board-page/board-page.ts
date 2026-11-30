import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, RouterOutlet } from '@angular/router';
import { LucidePlus } from '@lucide/angular';
import { take } from 'rxjs';

import { ConfirmDialog } from '@shared/ui/confirm-dialog/confirm-dialog';

import { BoardColumn } from '../../components/board-column/board-column';
import { FiltersBar } from '../../components/filters-bar/filters-bar';
import { parseBoardFilters, toBoardQueryParams } from '../../data-access/board-query-params';
import { BoardStore } from '../../data-access/board-store';
import { TaskDeletion } from '../../data-access/task-deletion';
import type { BoardFilters } from '../../models/board-filters';
import type { Task, TaskStatus } from '../../models/task';

@Component({
  selector: 'app-board-page',
  imports: [BoardColumn, FiltersBar, LucidePlus, RouterLink, RouterOutlet],
  templateUrl: './board-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-h-0 flex-1 flex-col overflow-hidden',
  },
})
export class BoardPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly store = inject(BoardStore);
  private readonly deletion = inject(TaskDeletion);
  private readonly confirm = inject(ConfirmDialog);
  private readonly destroyRef = inject(DestroyRef);

  private readonly queryParamMap = toSignal(this.route.queryParamMap, { requireSync: true });

  protected readonly filters = computed(() => parseBoardFilters(this.queryParamMap()).filters);
  protected readonly columns = this.store.columns;
  protected readonly pendingTaskIds = this.store.pendingTaskIds;
  protected readonly now = new Date();

  constructor() {
    this.store.connect(this.filters);

    effect(() => {
      const parsed = parseBoardFilters(this.queryParamMap());
      if (!parsed.needsNormalization) {
        return;
      }

      const queryParams = toBoardQueryParams(parsed.filters);
      untracked(() => {
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams,
          replaceUrl: true,
        });
      });
    });
  }

  protected onFiltersChange(next: BoardFilters): void {
    const current = this.filters();
    const textChanged = next.title !== current.title || next.description !== current.description;

    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: toBoardQueryParams(next),
      replaceUrl: textChanged,
    });
  }

  protected loadMore(status: TaskStatus): void {
    this.store.loadNextPage(status);
  }

  protected retry(status: TaskStatus): void {
    this.store.retry(status);
  }

  protected confirmDelete(task: Task): void {
    this.deletion.confirmAndDelete(task).pipe(takeUntilDestroyed(this.destroyRef)).subscribe();
  }

  protected requestMove(request: { readonly task: Task; readonly target: TaskStatus }): void {
    if (request.target !== 'completed') {
      this.store.moveTask(request.task.id, request.target);
      return;
    }

    this.confirm
      .open({
        title: 'Concluir tarefa',
        message: `Concluir "${request.task.title}"? Tarefas concluídas ficam travadas e não podem mais ser editadas nem movidas.`,
        confirmLabel: 'Concluir',
        cancelLabel: 'Cancelar',
        tone: 'default',
      })
      .pipe(take(1), takeUntilDestroyed(this.destroyRef))
      .subscribe((confirmed) => {
        if (confirmed) {
          this.store.moveTask(request.task.id, request.target);
        }
      });
  }
}
