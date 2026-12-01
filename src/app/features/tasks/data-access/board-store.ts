import {
  DestroyRef,
  Injectable,
  Injector,
  computed,
  inject,
  signal,
  type Signal,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import {
  EMPTY,
  Subject,
  catchError,
  debounceTime,
  distinctUntilChanged,
  finalize,
  map,
  of,
  switchMap,
} from 'rxjs';
import type { Observable } from 'rxjs';

import { ApiError } from '@core/api/api-error';
import { API_ERROR_CODES } from '@core/api/error-codes';
import { ToastStore } from '@core/notifications/toast-store';
import { SummaryStore } from '@core/task-summary/summary-store';

import { DEFAULT_BOARD_FILTERS, type BoardFilters } from '../models/board-filters';
import { TASK_STATUSES, type Task, type TaskStatus } from '../models/task';
import { canMove } from '../models/task-transitions';
import { TasksApi, type TaskPage } from './tasks-api';

const COMPLETED_TOAST = 'Tarefa concluída.';
const TRANSITION_TOAST = 'Esta mudança de status não é permitida.';
const NOT_FOUND_TOAST = 'Tarefa não encontrada.';
const MOVE_FAILED_TOAST = 'Não foi possível mover a tarefa. Tente novamente.';

const FILTER_DEBOUNCE_MS = 300;

export interface BoardColumn {
  readonly status: TaskStatus;
  readonly items: readonly Task[];
  readonly totalCount: number;
  readonly loadedPages: number;
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly error: boolean;
  readonly hasMore: boolean;
}

interface ColumnState {
  readonly items: readonly Task[];
  readonly totalCount: number;
  readonly loadedPages: number;
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly error: boolean;
}

interface ColumnLoad {
  readonly status: TaskStatus;
  readonly page: number;
  readonly filters: BoardFilters;
  readonly mode: 'replace' | 'append' | 'cancel';
}

interface ColumnSuccess {
  readonly load: ColumnLoad;
  readonly failed: false;
  readonly page: TaskPage;
}

interface ColumnFailure {
  readonly load: ColumnLoad;
  readonly failed: true;
}

type ColumnResult = ColumnSuccess | ColumnFailure;

@Injectable()
export class BoardStore {
  private readonly tasksApi = inject(TasksApi);
  private readonly summary = inject(SummaryStore);
  private readonly toasts = inject(ToastStore);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);

  private readonly state = signal<Record<TaskStatus, ColumnState>>(initialColumns());
  private readonly pendingIds = signal<ReadonlySet<string>>(new Set());
  private readonly filtersSource = signal<Signal<BoardFilters> | null>(null);
  private readonly requests = new Map<TaskStatus, Subject<ColumnLoad>>();

  readonly pendingTaskIds = computed(() => this.pendingIds());

  readonly filters = computed(() => this.filtersSource()?.() ?? DEFAULT_BOARD_FILTERS);

  readonly columns = computed<readonly BoardColumn[]>(() => {
    const visible = new Set(this.filters().statuses);
    const columns = this.state();
    return TASK_STATUSES.filter((status) => visible.has(status)).map((status) =>
      toColumn(status, columns[status]),
    );
  });

  constructor() {
    for (const status of TASK_STATUSES) {
      const requests = new Subject<ColumnLoad>();
      this.requests.set(status, requests);
      requests
        .pipe(
          switchMap((load) => this.fetch(load)),
          takeUntilDestroyed(),
        )
        .subscribe((result) => {
          this.apply(result);
        });
    }
  }

  connect(filters: Signal<BoardFilters>): void {
    this.filtersSource.set(filters);
    toObservable(filters, { injector: this.injector })
      .pipe(
        debounceTime(FILTER_DEBOUNCE_MS),
        distinctUntilChanged(sameFilters),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((current) => {
        this.reload(current);
      });
  }

  loadNextPage(status: TaskStatus): void {
    if (!this.isVisible(status)) {
      return;
    }

    const column = this.state()[status];
    if (column.loading || column.loadingMore || column.items.length >= column.totalCount) {
      return;
    }

    this.state.update((current) =>
      withColumn(current, status, { ...current[status], loadingMore: true, error: false }),
    );
    this.request({
      status,
      page: column.loadedPages + 1,
      filters: this.filters(),
      mode: 'append',
    });
  }

  retry(status: TaskStatus): void {
    if (!this.isVisible(status)) {
      return;
    }

    this.resetColumn(status);
    this.request({ status, page: 1, filters: this.filters(), mode: 'replace' });
  }

  // Keeps the card in its current column and index. An edit does not re-sort
  // or follow a status change until the next reload (ADR 0008).
  replaceTask(task: Task): void {
    this.state.update((current) => {
      for (const status of TASK_STATUSES) {
        const column = current[status];
        const index = column.items.findIndex((item) => item.id === task.id);
        if (index < 0) {
          continue;
        }

        const items = column.items.slice();
        items[index] = task;
        return withColumn(current, status, { ...column, items });
      }

      return current;
    });
  }

  reorderTask(taskId: string, index: number): void {
    if (this.pendingIds().has(taskId)) {
      return;
    }

    this.state.update((current) => reorderCard(current, taskId, index));
  }

  moveTask(taskId: string, target: TaskStatus, index?: number): void {
    if (this.pendingIds().has(taskId)) {
      return;
    }

    const origin = findTask(this.state(), taskId);
    if (origin === undefined || !canMove(origin.task.status, target)) {
      return;
    }

    const targetVisible = this.isVisible(target);
    this.state.update((current) => moveCard(current, origin, target, index, targetVisible));
    this.pendingIds.update((current) => includeId(current, taskId));

    this.tasksApi
      .updateStatus(taskId, target, { skipErrorToast: true })
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.pendingIds.update((current) => excludeId(current, taskId));
        }),
      )
      .subscribe({
        next: () => {
          this.summary.refresh();
          if (target === 'completed') {
            this.toasts.success(COMPLETED_TOAST);
          }
        },
        error: (error: unknown) => {
          this.rollbackMove(origin, error);
        },
      });
  }

  removeTask(id: string): void {
    this.state.update((current) => {
      let next = current;
      for (const status of TASK_STATUSES) {
        const column = next[status];
        if (!column.items.some((item) => item.id === id)) {
          continue;
        }

        next = withColumn(next, status, {
          ...column,
          items: column.items.filter((item) => item.id !== id),
          totalCount: Math.max(0, column.totalCount - 1),
        });
      }

      return next;
    });
  }

  // A created card stays at the top until the next reload, even when the column
  // is sorted descending (ADR 0008). A hidden Pending column, or a task outside
  // the current text filters, is left out; the caller still confirms creation.
  addCreatedTask(task: Task): void {
    if (task.status !== 'pending' || !this.isVisible('pending')) {
      return;
    }

    const currentFilters = this.filters();
    if (
      !containsText(task.title, currentFilters.title) ||
      !containsText(task.description, currentFilters.description)
    ) {
      return;
    }

    this.state.update((current) => {
      const column = current.pending;
      const alreadyListed = column.items.some((item) => item.id === task.id);
      return withColumn(current, 'pending', {
        ...column,
        items: [task, ...column.items.filter((item) => item.id !== task.id)],
        totalCount: column.totalCount + (alreadyListed ? 0 : 1),
      });
    });
  }

  private reload(filters: BoardFilters): void {
    const visible = new Set(filters.statuses);
    for (const status of TASK_STATUSES) {
      if (!visible.has(status)) {
        this.request({ status, page: 0, filters, mode: 'cancel' });
        continue;
      }

      this.resetColumn(status);
      this.request({ status, page: 1, filters, mode: 'replace' });
    }
  }

  private request(load: ColumnLoad): void {
    this.requests.get(load.status)?.next(load);
  }

  private fetch(load: ColumnLoad): Observable<ColumnResult> {
    if (load.mode === 'cancel') {
      return EMPTY;
    }

    return this.tasksApi
      .list({
        status: load.status,
        page: load.page,
        title: load.filters.title,
        description: load.filters.description,
        order: load.filters.order,
      })
      .pipe(
        map((page) => ({ load, failed: false as const, page })),
        catchError(() => of({ load, failed: true as const })),
      );
  }

  private apply(result: ColumnResult): void {
    const status = result.load.status;
    if (result.failed) {
      this.state.update((current) =>
        withColumn(current, status, {
          ...current[status],
          loading: false,
          loadingMore: false,
          error: true,
        }),
      );
      return;
    }

    const column =
      result.load.mode === 'append'
        ? {
            items: appendUnique(this.state()[status].items, result.page.items),
            totalCount: result.page.totalCount,
            loadedPages: result.page.pageNumber,
            loading: false,
            loadingMore: false,
            error: false,
          }
        : {
            items: result.page.items,
            totalCount: result.page.totalCount,
            loadedPages: result.page.pageNumber,
            loading: false,
            loadingMore: false,
            error: false,
          };

    this.state.update((current) => withColumn(current, status, column));
  }

  private resetColumn(status: TaskStatus): void {
    this.state.update((current) =>
      withColumn(current, status, {
        items: [],
        totalCount: 0,
        loadedPages: 0,
        loading: true,
        loadingMore: false,
        error: false,
      }),
    );
  }

  private isVisible(status: TaskStatus): boolean {
    return this.filters().statuses.includes(status);
  }

  // Restores only this card. A snapshot of the whole board would also undo
  // another card whose move already succeeded.
  private rollbackMove(origin: TaskOrigin, error: unknown): void {
    if (error instanceof ApiError && error.status === 404) {
      this.state.update((current) => excludeTask(current, origin.task.id));
      this.toasts.error(NOT_FOUND_TOAST);
      return;
    }

    this.state.update((current) => restoreTask(current, origin));
    this.toasts.error(moveErrorMessage(error));
  }
}

function initialColumns(): Record<TaskStatus, ColumnState> {
  return {
    pending: emptyColumn(),
    inProgress: emptyColumn(),
    completed: emptyColumn(),
  };
}

function emptyColumn(): ColumnState {
  return {
    items: [],
    totalCount: 0,
    loadedPages: 0,
    loading: false,
    loadingMore: false,
    error: false,
  };
}

function toColumn(status: TaskStatus, column: ColumnState): BoardColumn {
  return {
    status,
    items: column.items,
    totalCount: column.totalCount,
    loadedPages: column.loadedPages,
    loading: column.loading,
    loadingMore: column.loadingMore,
    error: column.error,
    hasMore: column.items.length < column.totalCount,
  };
}

interface TaskOrigin {
  readonly task: Task;
  readonly column: TaskStatus;
  readonly index: number;
}

function findTask(state: Record<TaskStatus, ColumnState>, id: string): TaskOrigin | undefined {
  for (const column of TASK_STATUSES) {
    const index = state[column].items.findIndex((item) => item.id === id);
    if (index < 0) {
      continue;
    }

    const task = state[column].items[index];
    if (task === undefined) {
      return undefined;
    }

    return { task, column, index };
  }

  return undefined;
}

function reorderCard(
  state: Record<TaskStatus, ColumnState>,
  taskId: string,
  index: number,
): Record<TaskStatus, ColumnState> {
  const origin = findTask(state, taskId);
  if (origin === undefined) {
    return state;
  }

  const column = state[origin.column];
  const at = Math.min(Math.max(index, 0), column.items.length - 1);
  if (at === origin.index) {
    return state;
  }

  const items = column.items.slice();
  const [task] = items.splice(origin.index, 1);
  if (task === undefined) {
    return state;
  }

  items.splice(at, 0, task);
  return withColumn(state, origin.column, { ...column, items });
}

function moveCard(
  state: Record<TaskStatus, ColumnState>,
  origin: TaskOrigin,
  target: TaskStatus,
  index: number | undefined,
  targetVisible: boolean,
): Record<TaskStatus, ColumnState> {
  const removed = excludeIndex(state, origin.column, origin.index);
  if (!targetVisible) {
    return removed;
  }

  return insertTask(removed, target, { ...origin.task, status: target }, index ?? 0);
}

function restoreTask(
  state: Record<TaskStatus, ColumnState>,
  origin: TaskOrigin,
): Record<TaskStatus, ColumnState> {
  return insertTask(excludeTask(state, origin.task.id), origin.column, origin.task, origin.index);
}

function excludeIndex(
  state: Record<TaskStatus, ColumnState>,
  status: TaskStatus,
  index: number,
): Record<TaskStatus, ColumnState> {
  const column = state[status];
  return withColumn(state, status, {
    ...column,
    items: column.items.filter((_, itemIndex) => itemIndex !== index),
    totalCount: Math.max(0, column.totalCount - 1),
  });
}

function excludeTask(
  state: Record<TaskStatus, ColumnState>,
  id: string,
): Record<TaskStatus, ColumnState> {
  let next = state;
  for (const status of TASK_STATUSES) {
    const index = next[status].items.findIndex((item) => item.id === id);
    if (index < 0) {
      continue;
    }

    next = excludeIndex(next, status, index);
  }

  return next;
}

function insertTask(
  state: Record<TaskStatus, ColumnState>,
  status: TaskStatus,
  task: Task,
  index: number,
): Record<TaskStatus, ColumnState> {
  const column = state[status];
  const items = column.items.slice();
  const at = Math.min(Math.max(index, 0), items.length);
  items.splice(at, 0, task);
  return withColumn(state, status, {
    ...column,
    items,
    totalCount: column.totalCount + 1,
  });
}

function includeId(ids: ReadonlySet<string>, id: string): ReadonlySet<string> {
  if (ids.has(id)) {
    return ids;
  }

  const next = new Set(ids);
  next.add(id);
  return next;
}

function excludeId(ids: ReadonlySet<string>, id: string): ReadonlySet<string> {
  if (!ids.has(id)) {
    return ids;
  }

  const next = new Set(ids);
  next.delete(id);
  return next;
}

function moveErrorMessage(error: unknown): string {
  if (
    error instanceof ApiError &&
    error.status === 409 &&
    error.code === API_ERROR_CODES.taskStatusTransitionInvalid
  ) {
    return TRANSITION_TOAST;
  }

  return MOVE_FAILED_TOAST;
}

function withColumn(
  state: Record<TaskStatus, ColumnState>,
  status: TaskStatus,
  column: ColumnState,
): Record<TaskStatus, ColumnState> {
  return { ...state, [status]: column };
}

function appendUnique(current: readonly Task[], incoming: readonly Task[]): readonly Task[] {
  const seen = new Set(current.map((item) => item.id));
  const items = [...current];
  for (const item of incoming) {
    if (seen.has(item.id)) {
      continue;
    }

    seen.add(item.id);
    items.push(item);
  }

  return items;
}

function containsText(value: string, filter: string): boolean {
  return filter.length === 0 || value.toLowerCase().includes(filter.toLowerCase());
}

function sameFilters(previous: BoardFilters, next: BoardFilters): boolean {
  return (
    previous.title === next.title &&
    previous.description === next.description &&
    previous.order === next.order &&
    previous.statuses.length === next.statuses.length &&
    previous.statuses.every((status, index) => status === next.statuses[index])
  );
}
