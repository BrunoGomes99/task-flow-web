import { type WritableSignal, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Observable, Subject } from 'rxjs';

import { ApiError } from '@core/api/api-error';
import { API_ERROR_CODES } from '@core/api/error-codes';
import { ToastStore } from '@core/notifications/toast-store';
import { SummaryStore } from '@core/task-summary/summary-store';

import { DEFAULT_BOARD_FILTERS, type BoardFilters } from '../models/board-filters';
import { TASK_STATUSES, type Task, type TaskStatus } from '../models/task';
import { tasksRoutes } from '../tasks.routes';
import { BoardStore } from './board-store';
import { TasksApi, type TaskListQuery, type TaskPage, type TaskRequestOptions } from './tasks-api';

interface PendingList {
  readonly query: TaskListQuery;
  readonly response: Subject<TaskPage>;
}

interface PendingStatus {
  readonly id: string;
  readonly status: TaskStatus;
  readonly skipErrorToast: boolean;
  readonly response: Subject<void>;
}

class FakeTasksApi {
  readonly calls: PendingList[] = [];
  readonly statusUpdates: PendingStatus[] = [];

  list(query: TaskListQuery): Observable<TaskPage> {
    const response = new Subject<TaskPage>();
    this.calls.push({ query, response });
    return response.asObservable();
  }

  updateStatus(id: string, status: TaskStatus, options?: TaskRequestOptions): Observable<void> {
    const response = new Subject<void>();
    this.statusUpdates.push({
      id,
      status,
      skipErrorToast: options?.skipErrorToast === true,
      response,
    });
    return response.asObservable();
  }
}

function filters(overrides: Partial<BoardFilters> = {}): BoardFilters {
  return { ...DEFAULT_BOARD_FILTERS, ...overrides };
}

function task(
  id: string,
  status: TaskStatus,
  overrides: Partial<Omit<Task, 'id' | 'status'>> = {},
): Task {
  return {
    id,
    title: id,
    description: '',
    status,
    dueAt: null,
    createdAt: new Date('2026-11-20T15:00:00.000Z'),
    updatedAt: new Date('2026-11-20T15:00:00.000Z'),
    ...overrides,
  };
}

describe('BoardStore', () => {
  let api: FakeTasksApi;
  let store: BoardStore;
  let summaryRefresh: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    api = new FakeTasksApi();
    summaryRefresh = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        BoardStore,
        { provide: TasksApi, useValue: api },
        { provide: SummaryStore, useValue: { refresh: summaryRefresh } },
      ],
    });
    store = TestBed.inject(BoardStore);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  function connect(initial: BoardFilters = DEFAULT_BOARD_FILTERS): WritableSignal<BoardFilters> {
    const current = signal(initial);
    store.connect(current);
    return current;
  }

  function settle(): void {
    TestBed.tick();
    vi.advanceTimersByTime(300);
  }

  function column(status: TaskStatus) {
    const found = store.columns().find((item) => item.status === status);
    if (found === undefined) {
      throw new Error(`Column ${status} is hidden.`);
    }
    return found;
  }

  function lastCall(status: TaskStatus): PendingList {
    const found = api.calls.filter((call) => call.query.status === status).at(-1);
    if (found === undefined) {
      throw new Error(`No request for ${status}.`);
    }
    return found;
  }

  it('is provided on the board route', () => {
    expect(tasksRoutes.find((route) => route.path === '')?.providers ?? []).toContain(BoardStore);
  });

  it('reads the filters signal without waiting for the reload', () => {
    const current = connect(filters({ title: 'boleto' }));

    expect(store.filters()).toEqual(filters({ title: 'boleto' }));
    expect(api.calls).toHaveLength(0);

    current.set(filters({ description: 'luz' }));
    TestBed.tick();

    expect(store.filters()).toEqual(filters({ description: 'luz' }));
    expect(current().description).toBe('luz');
  });

  it('loads page 1 of each visible column after 300 ms, in board order', () => {
    connect(filters({ title: 'boleto', description: 'luz', order: 'desc' }));
    settle();

    expect(api.calls.map((call) => call.query)).toEqual([
      { status: 'pending', page: 1, title: 'boleto', description: 'luz', order: 'desc' },
      { status: 'inProgress', page: 1, title: 'boleto', description: 'luz', order: 'desc' },
      { status: 'completed', page: 1, title: 'boleto', description: 'luz', order: 'desc' },
    ]);
    expect(store.columns().map((item) => item.status)).toEqual([
      'pending',
      'inProgress',
      'completed',
    ]);
    expect(column('pending')).toMatchObject({
      loading: true,
      loadingMore: false,
      items: [],
      error: false,
      hasMore: false,
    });

    lastCall('pending').response.next({
      items: [task('a', 'pending')],
      totalCount: 2,
      pageNumber: 1,
    });
    lastCall('inProgress').response.next({
      items: [task('b', 'inProgress')],
      totalCount: 1,
      pageNumber: 1,
    });
    lastCall('completed').response.next({ items: [], totalCount: 0, pageNumber: 1 });

    expect(column('pending')).toMatchObject({
      loading: false,
      loadedPages: 1,
      totalCount: 2,
      hasMore: true,
      error: false,
    });
    expect(column('pending').items.map((item) => item.id)).toEqual(['a']);
    expect(column('inProgress')).toMatchObject({ hasMore: false, totalCount: 1 });
    expect(column('completed')).toMatchObject({ items: [], totalCount: 0, hasMore: false });
  });

  it('waits 300 ms and loads only the latest filters in that window', () => {
    const current = connect(filters({ title: 'a' }));
    TestBed.tick();
    vi.advanceTimersByTime(299);
    expect(api.calls).toHaveLength(0);

    current.set(filters({ title: 'ab' }));
    TestBed.tick();
    vi.advanceTimersByTime(299);
    expect(api.calls).toHaveLength(0);

    vi.advanceTimersByTime(1);

    expect(api.calls.map((call) => call.query.title)).toEqual(['ab', 'ab', 'ab']);
    expect(api.calls.map((call) => call.query.status)).toEqual([
      'pending',
      'inProgress',
      'completed',
    ]);
  });

  it('does not reload when the filter value is unchanged', () => {
    const current = connect();
    settle();
    expect(api.calls).toHaveLength(3);

    current.set(filters());
    settle();

    expect(api.calls).toHaveLength(3);
  });

  it('stops loading a hidden column and keeps the others in board order', () => {
    const current = connect();
    settle();

    current.set(filters({ statuses: ['completed', 'inProgress'] }));
    settle();

    expect(store.columns().map((item) => item.status)).toEqual(['inProgress', 'completed']);
    expect(api.calls.slice(3).map((call) => call.query)).toEqual([
      { status: 'inProgress', page: 1, title: '', description: '', order: 'asc' },
      { status: 'completed', page: 1, title: '', description: '', order: 'asc' },
    ]);
  });

  it('loads page 1 when a hidden column is shown again and ignores its stale response', () => {
    const current = connect();
    settle();
    const stale = lastCall('completed');

    current.set(filters({ statuses: ['pending'] }));
    settle();
    current.set(DEFAULT_BOARD_FILTERS);
    settle();

    stale.response.next({
      items: [task('stale', 'completed')],
      totalCount: 1,
      pageNumber: 1,
    });

    expect(
      api.calls.filter((call) => call.query.status === 'completed').map((call) => call.query.page),
    ).toEqual([1, 1]);
    expect(column('completed')).toMatchObject({ loading: true, items: [] });
  });

  it('drops a slow response that belongs to filters that are no longer current', () => {
    const current = connect(filters({ title: 'antiga' }));
    settle();
    const stale = [...api.calls];

    current.set(filters({ title: 'nova' }));
    settle();

    for (const call of api.calls.slice(stale.length)) {
      call.response.next({
        items: [task(call.query.status, call.query.status)],
        totalCount: 1,
        pageNumber: 1,
      });
    }

    for (const call of stale) {
      call.response.next({
        items: [task('stale', call.query.status)],
        totalCount: 1,
        pageNumber: 1,
      });
    }

    expect(column('pending').items.map((item) => item.id)).toEqual(['pending']);
    expect(column('inProgress').items.map((item) => item.id)).toEqual(['inProgress']);
    expect(column('completed').items.map((item) => item.id)).toEqual(['completed']);
  });

  it('appends the next page and ignores a call while loading or when nothing remains', () => {
    connect();
    settle();

    store.loadNextPage('pending');
    expect(api.calls.filter((call) => call.query.page === 2)).toHaveLength(0);

    lastCall('pending').response.next({
      items: [task('a', 'pending'), task('b', 'pending')],
      totalCount: 3,
      pageNumber: 1,
    });

    store.loadNextPage('pending');
    const pageTwo = lastCall('pending');
    expect(pageTwo.query).toEqual({
      status: 'pending',
      page: 2,
      title: '',
      description: '',
      order: 'asc',
    });
    expect(column('pending')).toMatchObject({ loading: false, loadingMore: true });

    store.loadNextPage('pending');
    expect(
      api.calls.filter((call) => call.query.status === 'pending' && call.query.page === 2),
    ).toHaveLength(1);

    pageTwo.response.next({
      items: [task('c', 'pending')],
      totalCount: 3,
      pageNumber: 2,
    });

    expect(column('pending').items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(column('pending')).toMatchObject({
      loadedPages: 2,
      loadingMore: false,
      hasMore: false,
    });

    store.loadNextPage('pending');
    expect(api.calls.filter((call) => call.query.status === 'pending')).toHaveLength(2);
  });

  it('drops a duplicated id when appending the next page', () => {
    connect();
    settle();
    lastCall('pending').response.next({
      items: [task('a', 'pending'), task('b', 'pending')],
      totalCount: 3,
      pageNumber: 1,
    });

    store.loadNextPage('pending');
    lastCall('pending').response.next({
      items: [task('b', 'pending'), task('c', 'pending')],
      totalCount: 3,
      pageNumber: 2,
    });

    expect(column('pending').items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
  });

  it('records an error on the failed column and retries that column from page 1', () => {
    connect();
    settle();

    lastCall('pending').response.error(new Error('falhou'));
    lastCall('inProgress').response.next({
      items: [task('b', 'inProgress')],
      totalCount: 1,
      pageNumber: 1,
    });

    expect(column('pending')).toMatchObject({ error: true, loading: false, items: [] });
    expect(column('inProgress').items.map((item) => item.id)).toEqual(['b']);

    store.retry('pending');

    expect(column('pending')).toMatchObject({ error: false, loading: true, items: [] });
    const retried = lastCall('pending');
    expect(retried.query.page).toBe(1);

    retried.response.next({
      items: [task('a', 'pending')],
      totalCount: 1,
      pageNumber: 1,
    });

    expect(column('pending').items.map((item) => item.id)).toEqual(['a']);
    expect(column('pending')).toMatchObject({ error: false, loading: false, hasMore: false });
  });

  it('inserts a matching created task at the top of Pending even when sorted descending', () => {
    connect(filters({ title: 'boleto', description: 'luz', order: 'desc' }));
    settle();
    lastCall('pending').response.next({
      items: [task('older', 'pending', { title: 'Boleto da luz', description: 'Conta de luz' })],
      totalCount: 4,
      pageNumber: 1,
    });

    store.addCreatedTask(
      task('newer', 'pending', {
        title: 'BOLETO atrasado',
        description: 'Luz de novembro',
      }),
    );

    expect(column('pending').items.map((item) => item.id)).toEqual(['newer', 'older']);
    expect(column('pending').totalCount).toBe(5);
  });

  it('leaves Pending unchanged when the created task misses a text filter', () => {
    connect(filters({ title: 'boleto', description: 'luz' }));
    settle();
    lastCall('pending').response.next({
      items: [task('older', 'pending', { title: 'Boleto da luz', description: 'Conta de luz' })],
      totalCount: 1,
      pageNumber: 1,
    });

    store.addCreatedTask(
      task('other-title', 'pending', { title: 'Aluguel', description: 'Conta de luz' }),
    );
    store.addCreatedTask(
      task('other-description', 'pending', { title: 'Boleto', description: 'Água' }),
    );

    expect(column('pending').items.map((item) => item.id)).toEqual(['older']);
    expect(column('pending').totalCount).toBe(1);
  });

  it('does not insert a created task while Pending is hidden', () => {
    const current = connect(filters({ statuses: ['inProgress', 'completed'] }));
    settle();
    const callsBefore = api.calls.length;

    store.addCreatedTask(task('created', 'pending', { title: 'Nova' }));

    current.set(DEFAULT_BOARD_FILTERS);
    TestBed.tick();

    expect(api.calls).toHaveLength(callsBefore);
    expect(column('pending')).toMatchObject({ items: [], totalCount: 0 });
  });

  it('replaces a task in place without moving it or changing the counter', () => {
    connect();
    settle();
    lastCall('inProgress').response.next({
      items: [
        task('a', 'inProgress'),
        task('b', 'inProgress', { title: 'Antiga' }),
        task('c', 'inProgress'),
      ],
      totalCount: 3,
      pageNumber: 1,
    });

    store.replaceTask(
      task('b', 'completed', { title: 'Revisada', description: 'Nota', dueAt: null }),
    );

    expect(column('inProgress').items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(column('inProgress').items[1]).toMatchObject({
      title: 'Revisada',
      description: 'Nota',
      status: 'completed',
      dueAt: null,
    });
    expect(column('inProgress').totalCount).toBe(3);
    expect(column('completed').items).toEqual([]);
    expect(column('pending').items).toEqual([]);
  });

  it('leaves the board unchanged when replacing a task that is not loaded', () => {
    connect();
    settle();
    lastCall('pending').response.next({
      items: [task('a', 'pending', { title: 'Antiga' })],
      totalCount: 1,
      pageNumber: 1,
    });

    store.replaceTask(task('missing', 'pending', { title: 'Nova' }));

    expect(column('pending').items.map((item) => item.id)).toEqual(['a']);
    expect(column('pending').items[0]?.title).toBe('Antiga');
    expect(column('pending').totalCount).toBe(1);
  });

  it('removes a loaded task and decrements its column counter', () => {
    connect();
    settle();
    lastCall('pending').response.next({
      items: [task('a', 'pending'), task('b', 'pending')],
      totalCount: 4,
      pageNumber: 1,
    });

    store.removeTask('a');

    expect(column('pending').items.map((item) => item.id)).toEqual(['b']);
    expect(column('pending').totalCount).toBe(3);
  });

  it('leaves the board unchanged when removing a task that is not loaded', () => {
    connect();
    settle();
    lastCall('pending').response.next({
      items: [task('a', 'pending')],
      totalCount: 1,
      pageNumber: 1,
    });

    store.removeTask('missing');

    expect(column('pending').items.map((item) => item.id)).toEqual(['a']);
    expect(column('pending').totalCount).toBe(1);
  });

  function loadColumns(
    pages: Partial<
      Record<TaskStatus, { readonly items: readonly Task[]; readonly totalCount: number }>
    >,
  ): void {
    connect();
    settle();
    for (const status of TASK_STATUSES) {
      const page = pages[status];
      lastCall(status).response.next({
        items: page?.items ?? [],
        totalCount: page?.totalCount ?? 0,
        pageNumber: 1,
      });
    }
  }

  function expectToast(kind: 'success' | 'error', message: string): void {
    expect(TestBed.inject(ToastStore).toasts()).toEqual([
      expect.objectContaining({ kind, message }),
    ]);
  }

  describe('reorderTask', () => {
    function loadedPending(): void {
      loadColumns({
        pending: {
          items: [task('a', 'pending'), task('b', 'pending'), task('c', 'pending')],
          totalCount: 5,
        },
      });
    }

    it('moves the card inside its column and does not call the API', () => {
      loadedPending();

      store.reorderTask('a', 2);

      expect(column('pending').items.map((item) => item.id)).toEqual(['b', 'c', 'a']);
      expect(column('pending').totalCount).toBe(5);
      expect(api.statusUpdates).toHaveLength(0);
      expect(api.calls.filter((call) => call.query.page === 1)).toHaveLength(3);
      expect(summaryRefresh).not.toHaveBeenCalled();
    });

    it('leaves the column unchanged when the card is dropped on its current index', () => {
      loadedPending();
      const items = column('pending').items;

      store.reorderTask('b', 1);

      expect(column('pending').items).toBe(items);
      expect(api.statusUpdates).toHaveLength(0);
    });

    it('does not reorder a card while its status move is in flight', () => {
      loadColumns({
        pending: {
          items: [task('a', 'pending'), task('b', 'pending')],
          totalCount: 2,
        },
        inProgress: {
          items: [task('x', 'inProgress')],
          totalCount: 1,
        },
      });

      store.moveTask('b', 'inProgress', 0);
      store.reorderTask('b', 1);

      expect(column('inProgress').items.map((item) => item.id)).toEqual(['b', 'x']);
      expect(api.statusUpdates).toHaveLength(1);
    });

    it('replaces a local reorder when the sort filter is applied', () => {
      const current = connect();
      settle();
      lastCall('pending').response.next({
        items: [task('a', 'pending'), task('b', 'pending'), task('c', 'pending')],
        totalCount: 3,
        pageNumber: 1,
      });
      lastCall('inProgress').response.next({ items: [], totalCount: 0, pageNumber: 1 });
      lastCall('completed').response.next({ items: [], totalCount: 0, pageNumber: 1 });

      store.reorderTask('a', 2);
      expect(column('pending').items.map((item) => item.id)).toEqual(['b', 'c', 'a']);

      current.set(filters({ order: 'desc' }));
      settle();

      const reloaded = lastCall('pending');
      expect(reloaded.query.order).toBe('desc');
      reloaded.response.next({
        items: [task('c', 'pending'), task('b', 'pending'), task('a', 'pending')],
        totalCount: 3,
        pageNumber: 1,
      });

      expect(column('pending').items.map((item) => item.id)).toEqual(['c', 'b', 'a']);
    });
  });

  describe('moveTask', () => {
    function loadedBoard(): void {
      loadColumns({
        pending: {
          items: [task('a', 'pending'), task('b', 'pending'), task('c', 'pending')],
          totalCount: 5,
        },
        inProgress: {
          items: [task('x', 'inProgress'), task('y', 'inProgress')],
          totalCount: 2,
        },
      });
    }

    it('moves a card to the given index and adjusts both counters', () => {
      loadedBoard();

      store.moveTask('b', 'inProgress', 1);

      expect(column('pending').items.map((item) => item.id)).toEqual(['a', 'c']);
      expect(column('pending').totalCount).toBe(4);
      expect(column('inProgress').items.map((item) => item.id)).toEqual(['x', 'b', 'y']);
      expect(column('inProgress').items[1]).toMatchObject({ id: 'b', status: 'inProgress' });
      expect(column('inProgress').totalCount).toBe(3);
      expect(column('completed').items).toEqual([]);
      expect(store.pendingTaskIds().has('b')).toBe(true);
      expect(statusCalls()).toEqual([{ id: 'b', status: 'inProgress', skipErrorToast: true }]);
      expect(summaryRefresh).not.toHaveBeenCalled();
    });

    it('places the card at the top of the target column when no index is given', () => {
      loadedBoard();

      store.moveTask('b', 'inProgress');

      expect(column('pending').items.map((item) => item.id)).toEqual(['a', 'c']);
      expect(column('inProgress').items.map((item) => item.id)).toEqual(['b', 'x', 'y']);
      expect(column('inProgress').items[0]).toMatchObject({ status: 'inProgress' });
      expect(column('pending').totalCount).toBe(4);
      expect(column('inProgress').totalCount).toBe(3);
    });

    it('refreshes the summary when the move succeeds and keeps the card where it was placed', () => {
      loadedBoard();
      store.moveTask('b', 'inProgress', 1);

      succeed(api.statusUpdates[0]);

      expect(summaryRefresh).toHaveBeenCalledTimes(1);
      expect(TestBed.inject(ToastStore).toasts()).toEqual([]);
      expect(store.pendingTaskIds().has('b')).toBe(false);
      expect(column('inProgress').items.map((item) => item.id)).toEqual(['x', 'b', 'y']);
      expect(column('pending').totalCount).toBe(4);
      expect(column('inProgress').totalCount).toBe(3);
    });

    it('toasts when the move to Completed succeeds', () => {
      loadedBoard();
      store.moveTask('b', 'completed');

      succeed(api.statusUpdates[0]);

      expect(summaryRefresh).toHaveBeenCalledTimes(1);
      expectToast('success', 'Tarefa concluída.');
      expect(column('completed').items.map((item) => item.id)).toEqual(['b']);
      expect(store.pendingTaskIds().has('b')).toBe(false);
    });

    it('removes the card when the target column is hidden and leaves that column unloaded', () => {
      const current = connect();
      settle();
      lastCall('pending').response.next({
        items: [task('a', 'pending'), task('b', 'pending')],
        totalCount: 2,
        pageNumber: 1,
      });
      lastCall('inProgress').response.next({
        items: [task('x', 'inProgress')],
        totalCount: 1,
        pageNumber: 1,
      });
      lastCall('completed').response.next({
        items: [task('done', 'completed')],
        totalCount: 4,
        pageNumber: 1,
      });

      current.set(filters({ statuses: ['pending', 'inProgress'] }));
      settle();
      lastCall('pending').response.next({
        items: [task('a', 'pending'), task('b', 'pending')],
        totalCount: 2,
        pageNumber: 1,
      });
      lastCall('inProgress').response.next({
        items: [task('x', 'inProgress')],
        totalCount: 1,
        pageNumber: 1,
      });
      const lists = api.calls.length;

      store.moveTask('b', 'completed');

      expect(column('pending').items.map((item) => item.id)).toEqual(['a']);
      expect(column('pending').totalCount).toBe(1);
      expect(column('inProgress').items.map((item) => item.id)).toEqual(['x']);
      expect(column('inProgress').totalCount).toBe(1);
      expect(store.columns().map((item) => item.status)).toEqual(['pending', 'inProgress']);
      expect(api.calls).toHaveLength(lists);
      expect(statusCalls()).toEqual([{ id: 'b', status: 'completed', skipErrorToast: true }]);

      succeed(api.statusUpdates[0]);

      expect(summaryRefresh).toHaveBeenCalledTimes(1);
      expectToast('success', 'Tarefa concluída.');
      expect(store.pendingTaskIds().has('b')).toBe(false);

      current.set(DEFAULT_BOARD_FILTERS);
      settle();

      expect(column('completed')).toMatchObject({ loading: true, items: [], totalCount: 0 });
    });

    it('restores the original index and both counters when the transition is rejected', () => {
      loadedBoard();
      store.moveTask('b', 'inProgress', 1);

      fail(api.statusUpdates[0], apiError(409, API_ERROR_CODES.taskStatusTransitionInvalid));

      expect(column('pending').items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
      expect(column('pending').items[1]).toMatchObject({ status: 'pending' });
      expect(column('pending').totalCount).toBe(5);
      expect(column('inProgress').items.map((item) => item.id)).toEqual(['x', 'y']);
      expect(column('inProgress').totalCount).toBe(2);
      expectToast('error', 'Esta mudança de status não é permitida.');
      expect(summaryRefresh).not.toHaveBeenCalled();
      expect(store.pendingTaskIds().has('b')).toBe(false);
    });

    it('removes the card when the task no longer exists', () => {
      loadedBoard();
      store.moveTask('b', 'inProgress', 0);

      fail(api.statusUpdates[0], apiError(404, API_ERROR_CODES.taskNotFound));

      expect(column('pending').items.map((item) => item.id)).toEqual(['a', 'c']);
      expect(column('pending').totalCount).toBe(4);
      expect(column('inProgress').items.map((item) => item.id)).toEqual(['x', 'y']);
      expect(column('inProgress').totalCount).toBe(2);
      expectToast('error', 'Tarefa não encontrada.');
      expect(summaryRefresh).not.toHaveBeenCalled();
      expect(store.pendingTaskIds().has('b')).toBe(false);
    });

    it('restores the card when the move fails for any other reason', () => {
      loadedBoard();
      store.moveTask('c', 'completed', 0);

      fail(api.statusUpdates[0], apiError(500, API_ERROR_CODES.serverUnexpectedError));

      expect(column('pending').items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
      expect(column('pending').totalCount).toBe(5);
      expect(column('completed').items).toEqual([]);
      expect(column('completed').totalCount).toBe(0);
      expectToast('error', 'Não foi possível mover a tarefa. Tente novamente.');
      expect(summaryRefresh).not.toHaveBeenCalled();
      expect(store.pendingTaskIds().has('c')).toBe(false);
    });

    it('does not undo another card whose move already succeeded', () => {
      loadColumns({
        pending: { items: [task('a', 'pending'), task('b', 'pending')], totalCount: 2 },
        inProgress: { items: [task('c', 'inProgress')], totalCount: 1 },
      });

      store.moveTask('a', 'inProgress', 0);
      store.moveTask('c', 'completed');
      const moveA = api.statusUpdates[0];
      const moveC = api.statusUpdates[1];

      succeed(moveC);
      fail(moveA, apiError(500, API_ERROR_CODES.serverUnexpectedError));

      expect(column('pending').items.map((item) => item.id)).toEqual(['a', 'b']);
      expect(column('pending').totalCount).toBe(2);
      expect(column('inProgress').items).toEqual([]);
      expect(column('inProgress').totalCount).toBe(0);
      expect(column('completed').items.map((item) => item.id)).toEqual(['c']);
      expect(column('completed').items[0]).toMatchObject({ status: 'completed' });
      expect(column('completed').totalCount).toBe(1);
      expect(summaryRefresh).toHaveBeenCalledTimes(1);
    });

    it('sends no request when the transition is forbidden', () => {
      loadColumns({
        pending: { items: [task('a', 'pending')], totalCount: 1 },
        completed: { items: [task('done', 'completed')], totalCount: 1 },
      });

      store.moveTask('done', 'pending');
      store.moveTask('a', 'pending');
      store.moveTask('missing', 'inProgress');

      expect(api.statusUpdates).toEqual([]);
      expect(column('pending').items.map((item) => item.id)).toEqual(['a']);
      expect(column('completed').items.map((item) => item.id)).toEqual(['done']);
      expect(store.pendingTaskIds().size).toBe(0);
      expect(summaryRefresh).not.toHaveBeenCalled();
    });

    it('ignores a second move of a card while its request is in flight', () => {
      loadedBoard();

      store.moveTask('b', 'inProgress', 1);
      store.moveTask('b', 'completed');

      expect(statusCalls()).toEqual([{ id: 'b', status: 'inProgress', skipErrorToast: true }]);
      expect(column('inProgress').items.map((item) => item.id)).toEqual(['x', 'b', 'y']);
      expect(column('completed').items).toEqual([]);
      expect(column('pending').totalCount).toBe(4);
      expect(column('inProgress').totalCount).toBe(3);
    });
  });

  function statusCalls(): { id: string; status: TaskStatus; skipErrorToast: boolean }[] {
    return api.statusUpdates.map((call) => ({
      id: call.id,
      status: call.status,
      skipErrorToast: call.skipErrorToast,
    }));
  }
});

function succeed(update: PendingStatus | undefined): void {
  if (update === undefined) {
    throw new Error('Missing status request.');
  }

  update.response.next();
  update.response.complete();
}

function fail(update: PendingStatus | undefined, error: ApiError): void {
  if (update === undefined) {
    throw new Error('Missing status request.');
  }

  update.response.error(error);
}

function apiError(status: number, code: string): ApiError {
  return new ApiError({ status, code, message: '' });
}
