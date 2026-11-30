import { Dialog } from '@angular/cdk/dialog';
import { OverlayContainer } from '@angular/cdk/overlay';
import { provideLocationMocks } from '@angular/common/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { screen, within } from '@testing-library/angular';
import userEvent, { PointerEventsCheckLevel } from '@testing-library/user-event';
import { type Observable, Subject } from 'rxjs';

import { ApiError } from '@core/api/api-error';
import { ToastStore } from '@core/notifications/toast-store';
import { SummaryStore } from '@core/task-summary/summary-store';
import { endOfLocalDay, parseLocalDateString, toLocalDateString } from '@shared/utils/date';

import { BoardStore } from '../../data-access/board-store';
import { TasksApi, type TaskListQuery, type TaskPage } from '../../data-access/tasks-api';
import type { Task, TaskInput } from '../../models/task';
import { tasksRoutes } from '../../tasks.routes';
import { BoardPage } from '../board-page/board-page';
import { TaskDialogPage } from './task-dialog-page';

interface PendingList {
  readonly query: TaskListQuery;
  readonly response: Subject<TaskPage>;
}

interface PendingCreate {
  readonly input: TaskInput;
  readonly response: Subject<string>;
}

interface PendingRead {
  readonly id: string;
  readonly response: Subject<Task>;
}

class FakeTasksApi {
  readonly lists: PendingList[] = [];
  readonly creates: PendingCreate[] = [];
  readonly reads: PendingRead[] = [];

  list(query: TaskListQuery): Observable<TaskPage> {
    const response = new Subject<TaskPage>();
    this.lists.push({ query, response });
    return response.asObservable();
  }

  create(input: TaskInput): Observable<string> {
    const response = new Subject<string>();
    this.creates.push({ input, response });
    return response.asObservable();
  }

  getById(id: string): Observable<Task> {
    const response = new Subject<Task>();
    this.reads.push({ id, response });
    return response.asObservable();
  }
}

describe('TaskDialogPage', () => {
  let api: FakeTasksApi;
  let summaryRefresh: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(120);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(24);

    api = new FakeTasksApi();
    summaryRefresh = vi.fn();
    TestBed.configureTestingModule({
      teardown: { destroyAfterEach: true },
      providers: [
        provideRouter(
          [
            {
              path: 'tasks',
              component: BoardPage,
              providers: [BoardStore],
              children: [
                { path: 'new', component: TaskDialogPage },
                { path: ':id', component: TaskDialogPage },
              ],
            },
          ],
          withComponentInputBinding(),
        ),
        provideLocationMocks(),
        Dialog,
        { provide: TasksApi, useValue: api },
        { provide: SummaryStore, useValue: { refresh: summaryRefresh } },
      ],
    });
  });

  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
    TestBed.inject(OverlayContainer).ngOnDestroy();
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  it('registers the dialog routes on the board', () => {
    const board = tasksRoutes.find((route) => route.path === '');
    expect(board?.children?.map((route) => route.path)).toEqual(['new', ':id']);
  });

  it('creates a task from the dialog and places the card first in Pending', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await open('/tasks?order=desc');
    await vi.waitFor(() => {
      expect(api.lists).toHaveLength(3);
    });
    flushLists([
      task('older', {
        title: 'Antiga',
        dueAt: endOfLocalDay(parseLocalDateString('2026-12-31')),
      }),
    ]);
    await settle(harness);

    expect(screen.getByRole('link', { name: 'Nova Tarefa' })).toHaveAttribute(
      'href',
      '/tasks/new?order=desc',
    );
    screen.getByRole('link', { name: 'Nova Tarefa' }).click();
    await vi.waitFor(() => {
      expect(pathOf(routerUrl())).toBe('/tasks/new');
    });
    await settle(harness);

    const tomorrow = day(1);
    const dialog = screen.getByRole('dialog', { name: 'Nova Tarefa' });
    expect(screen.getByRole('heading', { name: 'Pendente', hidden: true })).toBeInTheDocument();
    expect(queryOf(routerUrl())).toEqual({ order: 'desc' });

    await user.type(within(dialog).getByLabelText('Título'), 'Pagar boleto');
    await user.type(within(dialog).getByLabelText('Descrição'), 'Conta de luz');
    setInputValue(within(dialog).getByLabelText('Data de vencimento'), tomorrow);
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    await settle(harness);

    expect(api.creates.map((call) => call.input)).toEqual([
      {
        title: 'Pagar boleto',
        description: 'Conta de luz',
        dueAt: endOfLocalDay(parseLocalDateString(tomorrow)),
      },
    ]);
    expect(screen.getByRole('dialog', { name: 'Nova Tarefa' })).toBeInTheDocument();

    api.creates[0]?.response.next('task-new');
    expect(api.reads.map((call) => call.id)).toEqual(['task-new']);

    api.reads[0]?.response.next(
      task('task-new', {
        title: 'Pagar boleto',
        description: 'Conta de luz',
        dueAt: endOfLocalDay(parseLocalDateString(tomorrow)),
      }),
    );
    await vi.waitFor(() => {
      expect(pathOf(routerUrl())).toBe('/tasks');
    });
    TestBed.tick();
    harness.detectChanges();

    expect(queryOf(routerUrl())).toEqual({ order: 'desc' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(cardTitles('Pendente')).toEqual(['Pagar boleto', 'Antiga']);
    expect(columnCount('Pendente')).toBe('2');
    expect(summaryRefresh).toHaveBeenCalledTimes(1);
    expect(toastMessages()).toEqual(['Tarefa criada com sucesso.']);
  });

  it('shows API field errors and keeps the dialog open', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await open('/tasks/new?order=desc');
    await vi.waitFor(() => {
      expect(api.lists).toHaveLength(3);
    });
    flushLists();
    await settle(harness);

    const dialog = screen.getByRole('dialog', { name: 'Nova Tarefa' });
    await user.type(within(dialog).getByLabelText('Título'), 'Entregar relatório');
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    await settle(harness);

    api.creates[0]?.response.error(
      new ApiError({
        status: 400,
        code: 'request.validation_failed',
        message: 'validation',
        fieldErrors: { title: ['Informe um título válido.'] },
      }),
    );
    await settle(harness);

    expect(pathOf(routerUrl())).toBe('/tasks/new');
    expect(queryOf(routerUrl())).toEqual({ order: 'desc' });
    expect(screen.getByRole('dialog', { name: 'Nova Tarefa' })).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Título')).toHaveAccessibleDescription(
      /Informe um título válido\./,
    );
    expect(within(dialog).getByRole('button', { name: 'Salvar' })).toBeEnabled();
    expect(api.reads).toHaveLength(0);
    expect(
      screen.queryByRole('heading', { name: 'Entregar relatório', hidden: true }),
    ).not.toBeInTheDocument();
    expect(columnCount('Pendente')).toBe('0');
    expect(summaryRefresh).not.toHaveBeenCalled();
    expect(toastMessages()).toEqual([]);
  });

  it('returns to the board and keeps the query when the dialog closes', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await open('/tasks/new?title=boleto&order=desc');
    await settle(harness);

    expect(screen.getByRole('dialog', { name: 'Nova Tarefa' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pendente', hidden: true })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Fechar' }));
    await vi.waitFor(() => {
      expect(pathOf(routerUrl())).toBe('/tasks');
    });
    await settle(harness);

    expect(queryOf(routerUrl())).toEqual({ title: 'boleto', order: 'desc' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pendente' })).toBeInTheDocument();
  });
});

async function open(url: string): Promise<RouterTestingHarness> {
  const harness = await RouterTestingHarness.create(url);
  TestBed.inject(Router).initialNavigation();
  return harness;
}

async function settle(harness: RouterTestingHarness): Promise<void> {
  TestBed.tick();
  harness.detectChanges();
  await TestBed.inject(ApplicationRef).whenStable();
}

function flushLists(pending: readonly Task[] = []): void {
  const api = TestBed.inject(TasksApi) as unknown as FakeTasksApi;
  for (const call of api.lists) {
    const items = call.query.status === 'pending' ? pending : [];
    call.response.next({
      items,
      totalCount: items.length,
      pageNumber: 1,
    });
  }
}

function routerUrl(): string {
  return TestBed.inject(Router).url;
}

function pathOf(url: string): string {
  return url.split('?')[0] ?? url;
}

function queryOf(url: string): Record<string, string> {
  const query = url.split('?')[1] ?? '';
  return Object.fromEntries(new URLSearchParams(query));
}

function day(offset: number): string {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return toLocalDateString(date);
}

function task(id: string, overrides: Partial<Omit<Task, 'id' | 'status'>> = {}): Task {
  return {
    id,
    title: id,
    description: '',
    status: 'pending',
    dueAt: null,
    createdAt: new Date('2026-11-20T15:00:00.000Z'),
    updatedAt: new Date('2026-11-20T15:00:00.000Z'),
    ...overrides,
  };
}

function setInputValue(element: HTMLElement, value: string): void {
  if (!(element instanceof HTMLInputElement)) {
    throw new Error('Expected an input.');
  }

  element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

function cardTitles(columnName: string): string[] {
  return within(column(columnName))
    .getAllByRole('heading', { level: 3 })
    .map((heading) => heading.textContent ?? '');
}

function columnCount(columnName: string): string {
  const header = column(columnName).querySelector('header');
  if (header === null) {
    throw new Error(`Column ${columnName} has no header.`);
  }

  return (header.querySelector('app-badge')?.textContent ?? '').trim();
}

function column(name: string): HTMLElement {
  return screen.getByRole('region', { name, hidden: true });
}

function toastMessages(): string[] {
  return TestBed.inject(ToastStore)
    .toasts()
    .map((toast) => toast.message);
}
