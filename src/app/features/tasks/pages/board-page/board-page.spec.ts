import { Dialog } from '@angular/cdk/dialog';
import { CdkDropList } from '@angular/cdk/drag-drop';
import { OverlayContainer } from '@angular/cdk/overlay';
import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { ApplicationRef, type DebugElement } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { screen, within } from '@testing-library/angular';
import userEvent, { PointerEventsCheckLevel } from '@testing-library/user-event';
import type { Observable } from 'rxjs';
import { Subject } from 'rxjs';

import { ToastStore } from '@core/notifications/toast-store';
import { SummaryStore } from '@core/task-summary/summary-store';

import { BoardStore } from '../../data-access/board-store';
import { TaskDeletion } from '../../data-access/task-deletion';
import { TasksApi, type TaskListQuery, type TaskPage } from '../../data-access/tasks-api';
import type { Task, TaskStatus } from '../../models/task';
import { BoardPage } from './board-page';

interface PendingList {
  readonly query: TaskListQuery;
  readonly response: Subject<TaskPage>;
}

interface PendingDelete {
  readonly id: string;
  readonly response: Subject<void>;
}

interface PendingStatus {
  readonly id: string;
  readonly status: TaskStatus;
  readonly response: Subject<void>;
}

class FakeTasksApi {
  readonly calls: PendingList[] = [];
  readonly deletes: PendingDelete[] = [];
  readonly statusUpdates: PendingStatus[] = [];

  list(query: TaskListQuery): Observable<TaskPage> {
    const response = new Subject<TaskPage>();
    this.calls.push({ query, response });
    return response.asObservable();
  }

  delete(id: string): Observable<void> {
    const response = new Subject<void>();
    this.deletes.push({ id, response });
    return response.asObservable();
  }

  updateStatus(id: string, status: TaskStatus): Observable<void> {
    const response = new Subject<void>();
    this.statusUpdates.push({ id, status, response });
    return response.asObservable();
  }
}

describe('BoardPage', () => {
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
        provideRouter([
          {
            path: 'tasks',
            component: BoardPage,
            providers: [BoardStore, TaskDeletion],
          },
        ]),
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

  it('restores filters and columns from the URL', async () => {
    const harness = await open('/tasks?title=abc&status=pending,inProgress&order=desc');

    expect(queryOf(routerUrl())).toEqual({
      title: 'abc',
      status: 'pending,inProgress',
      order: 'desc',
    });
    expect(titleInput()).toHaveValue('abc');
    expectOrder('desc');
    expect(screen.queryByRole('heading', { name: 'Concluída' })).not.toBeInTheDocument();

    await vi.waitFor(() => {
      expect(api.calls.map((call) => call.query)).toEqual([
        { status: 'pending', page: 1, title: 'abc', description: '', order: 'desc' },
        { status: 'inProgress', page: 1, title: 'abc', description: '', order: 'desc' },
      ]);
    });

    for (const call of api.calls) {
      call.response.next(pageOf(call.query.status));
      call.response.complete();
    }
    await settle(harness);

    expect(within(column('Pendente')).getByText('Tarefa pending')).toBeInTheDocument();
    expect(within(column('Em Andamento')).getByText('Tarefa inProgress')).toBeInTheDocument();
  });

  it('replaces an invalid query with the canonical filters', async () => {
    const harness = await open('/tasks?status=completed,foo&order=sideways');

    await vi.waitFor(() => {
      expect(queryOf(routerUrl())).toEqual({ status: 'completed' });
    });
    await settle(harness);

    expect(screen.getByRole('heading', { name: 'Concluída' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Pendente' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Em Andamento' })).not.toBeInTheDocument();
    expectOrder('asc');
  });

  it('keeps status and order changes in history for back and forward', async () => {
    const user = userEvent.setup();
    const harness = await open('/tasks');

    await chooseOrder(user, 'desc');
    await settle(harness);
    expect(queryOf(routerUrl())).toEqual({ order: 'desc' });

    await user.click(screen.getByRole('button', { name: 'Colunas visíveis' }));
    await user.click(await screen.findByRole('option', { name: 'Concluída' }));
    await settle(harness);
    expect(queryOf(routerUrl())).toEqual({ status: 'pending,inProgress', order: 'desc' });
    expect(screen.queryByRole('heading', { name: 'Concluída' })).not.toBeInTheDocument();

    await goBack(harness);
    expect(queryOf(routerUrl())).toEqual({ order: 'desc' });
    expect(screen.getByRole('heading', { name: 'Concluída' })).toBeInTheDocument();
    expectOrder('desc');

    await goBack(harness);
    expect(queryOf(routerUrl())).toEqual({});
    expectOrder('asc');

    await goForward(harness);
    expect(queryOf(routerUrl())).toEqual({ order: 'desc' });
    expect(screen.getByRole('heading', { name: 'Pendente' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Em Andamento' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Concluída' })).toBeInTheDocument();
  });

  it('replaces the current history entry while typing a text filter', async () => {
    const user = userEvent.setup();
    const harness = await open('/tasks');

    await chooseOrder(user, 'desc');
    await settle(harness);

    await user.type(titleInput(), 'a');
    await settle(harness);
    expect(queryOf(routerUrl())).toEqual({ title: 'a', order: 'desc' });

    await user.type(titleInput(), 'b');
    await settle(harness);
    expect(queryOf(routerUrl())).toEqual({ title: 'ab', order: 'desc' });

    await goBack(harness);
    expect(queryOf(routerUrl())).toEqual({});
    expect(titleInput()).toHaveValue('');
  });

  it('leaves the task on the board when deletion is cancelled', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openWithPendingTask();

    await user.click(within(column('Pendente')).getByRole('button', { name: 'Excluir tarefa' }));
    await settle(harness);

    const confirm = screen.getByRole('alertdialog', { name: 'Excluir tarefa' });
    expect(confirm).toHaveAccessibleDescription(
      'Você tem certeza que deseja excluir "Tarefa pending"? Esta ação não pode ser desfeita.',
    );
    await user.click(within(confirm).getByRole('button', { name: 'Cancelar' }));
    await settle(harness);

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.deletes).toHaveLength(0);
    expect(within(column('Pendente')).getByText('Tarefa pending')).toBeInTheDocument();
    expect(columnCount('Pendente')).toBe('1');
    expect(summaryRefresh).not.toHaveBeenCalled();
    expect(toastMessages()).toEqual([]);
  });

  it('deletes a task from its card after confirmation', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openWithPendingTask();

    await user.click(within(column('Pendente')).getByRole('button', { name: 'Excluir tarefa' }));
    await settle(harness);
    await user.click(
      within(screen.getByRole('alertdialog', { name: 'Excluir tarefa' })).getByRole('button', {
        name: 'Excluir',
      }),
    );
    await settle(harness);

    expect(api.deletes.map((call) => call.id)).toEqual(['task-pending']);
    expect(within(column('Pendente')).getByText('Tarefa pending')).toBeInTheDocument();

    api.deletes[0]?.response.next();
    api.deletes[0]?.response.complete();
    await settle(harness);

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.queryByText('Tarefa pending')).not.toBeInTheDocument();
    expect(columnCount('Pendente')).toBe('0');
    expect(summaryRefresh).toHaveBeenCalledTimes(1);
    expect(toastMessages()).toEqual(['Tarefa excluída com sucesso.']);
  });

  it('moves a pending task to In Progress from the keyboard without asking', async () => {
    const user = userEvent.setup();
    const harness = await openWithPendingTask();

    const move = within(column('Pendente')).getByRole('button', {
      name: 'Mover para Em Andamento',
    });
    move.focus();
    await user.keyboard('{Enter}');
    await settle(harness);

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.statusUpdates.map((call) => ({ id: call.id, status: call.status }))).toEqual([
      { id: 'task-pending', status: 'inProgress' },
    ]);
    expect(within(column('Em Andamento')).getByText('Tarefa pending')).toBeInTheDocument();
    expect(within(column('Pendente')).queryByText('Tarefa pending')).not.toBeInTheDocument();
    expect(columnCount('Pendente')).toBe('0');
    expect(columnCount('Em Andamento')).toBe('1');
    expect(
      within(column('Em Andamento')).getByRole('button', { name: 'Mover para Pendente' }),
    ).toBeDisabled();

    api.statusUpdates[0]?.response.next();
    api.statusUpdates[0]?.response.complete();
    await settle(harness);

    expect(
      within(column('Em Andamento')).getByRole('button', { name: 'Mover para Pendente' }),
    ).toBeEnabled();
  });

  it('asks before completing a task and moves it when confirmed', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openWithPendingTask();

    await user.click(within(column('Pendente')).getByRole('button', { name: 'Concluir tarefa' }));
    await settle(harness);

    const confirm = screen.getByRole('alertdialog', { name: 'Concluir tarefa' });
    expect(confirm).toHaveAccessibleDescription(
      'Concluir "Tarefa pending"? Tarefas concluídas ficam travadas e não podem mais ser editadas nem movidas.',
    );
    const confirmButton = within(confirm).getByRole('button', { name: 'Concluir' });
    expect(confirmButton).toHaveClass('bg-accent');
    expect(api.statusUpdates).toHaveLength(0);

    await user.click(confirmButton);
    await settle(harness);

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.statusUpdates.map((call) => ({ id: call.id, status: call.status }))).toEqual([
      { id: 'task-pending', status: 'completed' },
    ]);
    expect(within(column('Concluída')).getByText('Tarefa pending')).toBeInTheDocument();
    expect(within(column('Pendente')).queryByText('Tarefa pending')).not.toBeInTheDocument();
    expect(columnCount('Pendente')).toBe('0');
    expect(columnCount('Concluída')).toBe('1');
    expect(
      within(column('Concluída')).queryByRole('button', { name: 'Concluir tarefa' }),
    ).not.toBeInTheDocument();
  });

  it('leaves the task in place when completion is cancelled', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openWithPendingTask();

    await user.click(within(column('Pendente')).getByRole('button', { name: 'Concluir tarefa' }));
    await settle(harness);

    const confirm = screen.getByRole('alertdialog', { name: 'Concluir tarefa' });
    await user.click(within(confirm).getByRole('button', { name: 'Cancelar' }));
    await settle(harness);

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.statusUpdates).toHaveLength(0);
    expect(within(column('Pendente')).getByText('Tarefa pending')).toBeInTheDocument();
    expect(columnCount('Pendente')).toBe('1');
    expect(columnCount('Concluída')).toBe('0');
    expect(summaryRefresh).not.toHaveBeenCalled();
    expect(toastMessages()).toEqual([]);
  });

  it('drops a card into another column at the given index and updates both counters', async () => {
    const harness = await openWithColumns({
      pending: [taskWith('prepare', 'Preparar quadro', 'pending')],
      inProgress: [
        taskWith('review', 'Revisar spec', 'inProgress'),
        taskWith('write', 'Escrever teste', 'inProgress'),
      ],
    });

    dropTask(
      harness,
      taskWith('prepare', 'Preparar quadro', 'pending'),
      'pending',
      'inProgress',
      1,
    );
    await settle(harness);

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.statusUpdates.map((call) => ({ id: call.id, status: call.status }))).toEqual([
      { id: 'prepare', status: 'inProgress' },
    ]);
    expect(cardTitles('Em Andamento')).toEqual([
      'Revisar spec',
      'Preparar quadro',
      'Escrever teste',
    ]);
    expect(cardTitles('Pendente')).toEqual([]);
    expect(columnCount('Pendente')).toBe('0');
    expect(columnCount('Em Andamento')).toBe('3');
  });

  it('reorders a card inside its column without calling the API', async () => {
    const harness = await openWithColumns({
      pending: [taskWith('first', 'Primeira', 'pending'), taskWith('second', 'Segunda', 'pending')],
    });

    dropTask(harness, taskWith('first', 'Primeira', 'pending'), 'pending', 'pending', 1);
    await settle(harness);

    expect(api.statusUpdates).toHaveLength(0);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(cardTitles('Pendente')).toEqual(['Segunda', 'Primeira']);
    expect(columnCount('Pendente')).toBe('2');
  });

  it('asks before a drop on Completed and keeps the card when cancelled', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openWithColumns({
      pending: [taskWith('prepare', 'Preparar quadro', 'pending')],
      completed: [taskWith('archive', 'Arquivar notas', 'completed')],
    });

    dropTask(harness, taskWith('prepare', 'Preparar quadro', 'pending'), 'pending', 'completed', 1);
    await settle(harness);

    const confirm = screen.getByRole('alertdialog', { name: 'Concluir tarefa' });
    expect(confirm).toHaveAccessibleDescription(
      'Concluir "Preparar quadro"? Tarefas concluídas ficam travadas e não podem mais ser editadas nem movidas.',
    );
    expect(api.statusUpdates).toHaveLength(0);
    expect(cardTitles('Pendente', true)).toEqual(['Preparar quadro']);
    expect(cardTitles('Concluída', true)).toEqual(['Arquivar notas']);

    await user.click(within(confirm).getByRole('button', { name: 'Cancelar' }));
    await settle(harness);

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.statusUpdates).toHaveLength(0);
    expect(cardTitles('Pendente')).toEqual(['Preparar quadro']);
    expect(cardTitles('Concluída')).toEqual(['Arquivar notas']);
    expect(columnCount('Pendente')).toBe('1');
    expect(columnCount('Concluída')).toBe('1');
  });

  it('places a dropped card at the chosen index when completion is confirmed', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openWithColumns({
      pending: [taskWith('prepare', 'Preparar quadro', 'pending')],
      completed: [taskWith('archive', 'Arquivar notas', 'completed')],
    });

    dropTask(harness, taskWith('prepare', 'Preparar quadro', 'pending'), 'pending', 'completed', 1);
    await settle(harness);
    await user.click(
      within(screen.getByRole('alertdialog', { name: 'Concluir tarefa' })).getByRole('button', {
        name: 'Concluir',
      }),
    );
    await settle(harness);

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.statusUpdates.map((call) => ({ id: call.id, status: call.status }))).toEqual([
      { id: 'prepare', status: 'completed' },
    ]);
    expect(cardTitles('Concluída')).toEqual(['Arquivar notas', 'Preparar quadro']);
    expect(cardTitles('Pendente')).toEqual([]);
    expect(columnCount('Pendente')).toBe('0');
    expect(columnCount('Concluída')).toBe('2');
  });
});

async function open(url: string): Promise<RouterTestingHarness> {
  const harness = await RouterTestingHarness.create(url);
  // TestBed does not bootstrap the app, so the router never subscribes to popstate.
  TestBed.inject(Router).initialNavigation();
  return harness;
}

async function settle(harness: RouterTestingHarness): Promise<void> {
  TestBed.tick();
  harness.detectChanges();
  await TestBed.inject(ApplicationRef).whenStable();
}

async function goBack(harness: RouterTestingHarness): Promise<void> {
  const current = routerUrl();
  TestBed.inject(Location).back();
  await vi.waitFor(() => {
    expect(routerUrl()).not.toBe(current);
  });
  await settle(harness);
}

async function goForward(harness: RouterTestingHarness): Promise<void> {
  const current = routerUrl();
  TestBed.inject(Location).forward();
  await vi.waitFor(() => {
    expect(routerUrl()).not.toBe(current);
  });
  await settle(harness);
}

function routerUrl(): string {
  return TestBed.inject(Router).url;
}

function queryOf(url: string): Record<string, string> {
  const query = url.split('?')[1] ?? '';
  return Object.fromEntries(new URLSearchParams(query));
}

function titleInput(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Filtrar por título' });
}

function orderSelect(): HTMLElement {
  return screen.getByRole('button', { name: /Ordenar por vencimento/ });
}

async function chooseOrder(
  user: ReturnType<typeof userEvent.setup>,
  order: 'asc' | 'desc',
): Promise<void> {
  await user.click(orderSelect());
  const label = order === 'desc' ? 'Vencimento: Decrescente' : 'Vencimento: Crescente';
  await user.click(await screen.findByRole('option', { name: label }));
}

function expectOrder(order: 'asc' | 'desc'): void {
  const label = order === 'desc' ? 'Vencimento: Decrescente' : 'Vencimento: Crescente';
  expect(orderSelect()).toHaveAccessibleName(`Ordenar por vencimento, ${label}`);
}

async function openWithColumns(
  pages: Partial<Record<TaskStatus, readonly Task[]>>,
): Promise<RouterTestingHarness> {
  const harness = await open('/tasks');
  const tasksApi = TestBed.inject(TasksApi) as unknown as FakeTasksApi;
  await vi.waitFor(() => {
    expect(tasksApi.calls).toHaveLength(3);
  });

  for (const call of tasksApi.calls) {
    const items = pages[call.query.status] ?? [];
    call.response.next({ items: [...items], totalCount: items.length, pageNumber: 1 });
    call.response.complete();
  }

  await settle(harness);
  return harness;
}

function taskWith(id: string, title: string, status: TaskStatus): Task {
  return { ...task(status), id, title };
}

async function openWithPendingTask(): Promise<RouterTestingHarness> {
  const harness = await open('/tasks');
  const tasksApi = TestBed.inject(TasksApi) as unknown as FakeTasksApi;
  await vi.waitFor(() => {
    expect(tasksApi.calls).toHaveLength(3);
  });

  for (const call of tasksApi.calls) {
    const page =
      call.query.status === 'pending'
        ? pageOf('pending')
        : { items: [], totalCount: 0, pageNumber: 1 };
    call.response.next(page);
    call.response.complete();
  }

  await settle(harness);
  return harness;
}

function column(name: string, hidden = false): HTMLElement {
  return screen.getByRole('region', { name, hidden });
}

function cardTitles(name: string, hidden = false): string[] {
  return within(column(name, hidden))
    .queryAllByRole('listitem', { hidden })
    .map((item) => within(item).getByRole('heading', { hidden }).textContent?.trim() ?? '');
}

function dropTask(
  harness: RouterTestingHarness,
  dropped: Task,
  from: TaskStatus,
  to: TaskStatus,
  index: number,
): void {
  const lists = harness.fixture.debugElement.queryAll(By.directive(CdkDropList));
  const source = listWithStatus(lists, from);
  const target = listWithStatus(lists, to);
  target.triggerEventHandler('cdkDropListDropped', {
    previousIndex: 0,
    currentIndex: index,
    item: { data: dropped },
    container: target.injector.get(CdkDropList),
    previousContainer: source.injector.get(CdkDropList),
    isPointerOverContainer: true,
    distance: { x: 0, y: 0 },
    dropPoint: { x: 0, y: 0 },
    event: new MouseEvent('mouseup'),
  });
}

function listWithStatus(lists: readonly DebugElement[], status: TaskStatus): DebugElement {
  const list = lists.find((element) => element.injector.get(CdkDropList).data === status);
  if (list === undefined) {
    throw new Error(`Missing drop list for ${status}.`);
  }

  return list;
}

function columnCount(name: string): string {
  const header = column(name).querySelector('header');
  if (header === null) {
    throw new Error(`Column ${name} has no header.`);
  }

  return (header.querySelector('app-badge')?.textContent ?? '').trim();
}

function toastMessages(): string[] {
  return TestBed.inject(ToastStore)
    .toasts()
    .map((toast) => toast.message);
}

function pageOf(status: TaskStatus): TaskPage {
  return {
    items: [task(status)],
    totalCount: 1,
    pageNumber: 1,
  };
}

function task(status: TaskStatus): Task {
  return {
    id: `task-${status}`,
    title: `Tarefa ${status}`,
    description: '',
    status,
    dueAt: null,
    createdAt: new Date('2026-11-20T15:00:00.000Z'),
    updatedAt: new Date('2026-11-20T15:00:00.000Z'),
  };
}
