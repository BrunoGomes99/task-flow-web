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
import { API_ERROR_CODES } from '@core/api/error-codes';
import { ToastStore } from '@core/notifications/toast-store';
import { SummaryStore } from '@core/task-summary/summary-store';
import { endOfLocalDay, parseLocalDateString, toLocalDateString } from '@shared/utils/date';

import { BoardStore } from '../../data-access/board-store';
import { TaskDeletion } from '../../data-access/task-deletion';
import {
  TasksApi,
  type TaskListQuery,
  type TaskPage,
  type TaskRequestOptions,
} from '../../data-access/tasks-api';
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
  readonly skipErrorToast: boolean;
  readonly response: Subject<Task>;
}

interface PendingUpdate {
  readonly id: string;
  readonly input: TaskInput;
  readonly skipErrorToast: boolean;
  readonly response: Subject<void>;
}

interface PendingDelete {
  readonly id: string;
  readonly response: Subject<void>;
}

interface PendingStatus {
  readonly id: string;
  readonly status: Task['status'];
  readonly response: Subject<void>;
}

class FakeTasksApi {
  readonly lists: PendingList[] = [];
  readonly creates: PendingCreate[] = [];
  readonly reads: PendingRead[] = [];
  readonly updates: PendingUpdate[] = [];
  readonly deletes: PendingDelete[] = [];
  readonly statusUpdates: PendingStatus[] = [];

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

  getById(id: string, options?: TaskRequestOptions): Observable<Task> {
    const response = new Subject<Task>();
    this.reads.push({ id, skipErrorToast: options?.skipErrorToast === true, response });
    return response.asObservable();
  }

  update(id: string, input: TaskInput, options?: TaskRequestOptions): Observable<void> {
    const response = new Subject<void>();
    this.updates.push({
      id,
      input,
      skipErrorToast: options?.skipErrorToast === true,
      response,
    });
    return response.asObservable();
  }

  delete(id: string): Observable<void> {
    const response = new Subject<void>();
    this.deletes.push({ id, response });
    return response.asObservable();
  }

  updateStatus(id: string, status: Task['status']): Observable<void> {
    const response = new Subject<void>();
    this.statusUpdates.push({ id, status, response });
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
              providers: [BoardStore, TaskDeletion],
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
    expect(within(dialog).queryByRole('button', { name: 'Mover para...' })).not.toBeInTheDocument();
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

  it('updates a task in place and sends the original due instant when the date did not change', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const originalDue = new Date('2020-05-01T10:00:00.000Z');
    const harness = await open('/tasks/antiga?order=desc');
    await vi.waitFor(() => {
      expect(api.reads.map((call) => call.id)).toEqual(['antiga']);
    });
    await settle(harness);

    expect(screen.getByRole('status', { name: 'Carregando tarefa' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Título')).not.toBeInTheDocument();
    expect(api.reads[0]?.skipErrorToast).toBe(true);

    await vi.waitFor(() => {
      expect(api.lists).toHaveLength(3);
    });
    flushLists([
      task('nova', { title: 'Nova' }),
      task('antiga', { title: 'Antiga', description: 'Conta', dueAt: originalDue }),
    ]);
    api.reads[0]?.response.next(
      task('antiga', { title: 'Antiga', description: 'Conta', dueAt: originalDue }),
    );
    await settle(harness);

    const dialog = screen.getByRole('dialog', { name: 'Tarefa' });
    expect(screen.queryByText(/concluída e travada/i)).not.toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText('Título'));
    await user.type(within(dialog).getByLabelText('Título'), 'Antiga revisada');
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    await settle(harness);

    expect(api.updates).toEqual([
      expect.objectContaining({
        id: 'antiga',
        skipErrorToast: true,
        input: {
          title: 'Antiga revisada',
          description: 'Conta',
          dueAt: originalDue,
        },
      }),
    ]);
    expect(screen.getByRole('dialog', { name: 'Tarefa' })).toBeInTheDocument();

    api.updates[0]?.response.next();
    await vi.waitFor(() => {
      expect(pathOf(routerUrl())).toBe('/tasks');
    });
    await settle(harness);

    expect(queryOf(routerUrl())).toEqual({ order: 'desc' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(cardTitles('Pendente')).toEqual(['Nova', 'Antiga revisada']);
    expect(columnCount('Pendente')).toBe('2');
    expect(summaryRefresh).not.toHaveBeenCalled();
    expect(toastMessages()).toEqual(['Tarefa atualizada com sucesso.']);
  });

  it('sends the end of the local day when the due date changes', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openLoaded(
      task('antiga', { title: 'Antiga', description: 'Conta', dueAt: null }),
    );

    const tomorrow = day(1);
    const dialog = screen.getByRole('dialog', { name: 'Tarefa' });
    setInputValue(within(dialog).getByLabelText('Data de vencimento'), tomorrow);
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    await settle(harness);

    expect(api.updates.map((call) => call.input.dueAt)).toEqual([
      endOfLocalDay(parseLocalDateString(tomorrow)),
    ]);
  });

  it('sends null when the due date is cleared', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openLoaded(
      task('antiga', {
        title: 'Antiga',
        description: 'Conta',
        dueAt: endOfLocalDay(parseLocalDateString(day(2))),
      }),
    );

    const dialog = screen.getByRole('dialog', { name: 'Tarefa' });
    await user.click(within(dialog).getByRole('button', { name: 'Remover data' }));
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    await settle(harness);

    expect(api.updates.map((call) => call.input)).toEqual([
      { title: 'Antiga', description: 'Conta', dueAt: null },
    ]);
  });

  it('shows a completed task as read-only with the locked notice', async () => {
    await openLoaded(
      task('feita', {
        title: 'Publicar versão',
        description: 'Notas',
        status: 'completed',
        dueAt: endOfLocalDay(parseLocalDateString(day(1))),
      }),
    );

    const dialog = screen.getByRole('dialog', { name: 'Tarefa' });
    const notice = within(dialog).getByText(
      'Esta tarefa está concluída e travada. Ela não pode ser editada nem movida.',
    );
    expect(notice.parentElement?.querySelector('svg')).not.toBeNull();
    expect(within(dialog).getByLabelText('Título')).toBeDisabled();
    expect(within(dialog).getByLabelText('Descrição')).toBeDisabled();
    expect(within(dialog).getByLabelText('Data de vencimento')).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Remover data' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Salvar' })).toBeDisabled();
    expect(within(dialog).queryByRole('button', { name: 'Mover para...' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Excluir' })).toBeEnabled();
    expect(api.updates).toHaveLength(0);
  });

  it('closes with a not-found toast and removes the card when the task does not exist', async () => {
    const harness = await open('/tasks/sumiu?order=desc');
    await vi.waitFor(() => {
      expect(api.lists).toHaveLength(3);
      expect(api.reads.map((call) => call.id)).toEqual(['sumiu']);
    });
    flushLists([task('sumiu', { title: 'Sumiu' })]);
    await settle(harness);
    expect(cardTitles('Pendente')).toEqual(['Sumiu']);

    api.reads[0]?.response.error(apiError(404, API_ERROR_CODES.taskNotFound));
    await vi.waitFor(() => {
      expect(pathOf(routerUrl())).toBe('/tasks');
    });
    await settle(harness);

    expect(queryOf(routerUrl())).toEqual({ order: 'desc' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sumiu', hidden: true })).not.toBeInTheDocument();
    expect(columnCount('Pendente')).toBe('0');
    expect(toastMessages()).toEqual(['Tarefa não encontrada.']);
    expect(summaryRefresh).not.toHaveBeenCalled();
  });

  it('reloads a task as read-only when saving answers that it is locked', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openLoaded(task('antiga', { title: 'Antiga', description: 'Conta' }), [
      task('antiga', { title: 'Antiga', description: 'Conta' }),
    ]);

    const dialog = screen.getByRole('dialog', { name: 'Tarefa' });
    await user.clear(within(dialog).getByLabelText('Título'));
    await user.type(within(dialog).getByLabelText('Título'), 'Antiga revisada');
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    await settle(harness);

    api.updates[0]?.response.error(apiError(409, API_ERROR_CODES.taskLocked));
    await settle(harness);

    expect(toastMessages()).toEqual(['Esta tarefa foi concluída e não pode mais ser editada.']);
    expect(pathOf(routerUrl())).toBe('/tasks/antiga');
    expect(api.reads.map((call) => call.skipErrorToast)).toEqual([true, true]);
    expect(cardTitles('Pendente')).toEqual(['Antiga']);

    api.reads[1]?.response.next(
      task('antiga', { title: 'Antiga', description: 'Conta', status: 'completed' }),
    );
    await settle(harness);

    expect(screen.getByRole('dialog', { name: 'Tarefa' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Esta tarefa está concluída e travada. Ela não pode ser editada nem movida.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Título')).toBeDisabled();
    expect(cardTitles('Pendente')).toEqual(['Antiga']);
    expect(summaryRefresh).not.toHaveBeenCalled();
  });

  it('shows a past due date from the API under the due date field', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openLoaded(task('antiga', { title: 'Antiga', description: 'Conta' }));

    const dialog = screen.getByRole('dialog', { name: 'Tarefa' });
    await user.clear(within(dialog).getByLabelText('Título'));
    await user.type(within(dialog).getByLabelText('Título'), 'Antiga revisada');
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    await settle(harness);

    api.updates[0]?.response.error(apiError(400, API_ERROR_CODES.taskDueDateInPast));
    await settle(harness);

    expect(pathOf(routerUrl())).toBe('/tasks/antiga');
    expect(within(dialog).getByLabelText('Data de vencimento')).toHaveAccessibleDescription(
      /A data de vencimento não pode estar no passado\./,
    );
    expect(within(dialog).getByRole('button', { name: 'Salvar' })).toBeEnabled();
    expect(toastMessages()).toEqual([]);
  });

  it('shows API validation errors inline and keeps the dialog open', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openLoaded(task('antiga', { title: 'Antiga', description: 'Conta' }));

    const dialog = screen.getByRole('dialog', { name: 'Tarefa' });
    await user.clear(within(dialog).getByLabelText('Título'));
    await user.type(within(dialog).getByLabelText('Título'), 'Antiga revisada');
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    await settle(harness);

    api.updates[0]?.response.error(
      apiError(400, API_ERROR_CODES.requestValidationFailed, {
        title: ['Informe um título válido.'],
      }),
    );
    await settle(harness);

    expect(pathOf(routerUrl())).toBe('/tasks/antiga');
    expect(within(dialog).getByLabelText('Título')).toHaveAccessibleDescription(
      /Informe um título válido\./,
    );
    expect(within(dialog).getByRole('button', { name: 'Salvar' })).toBeEnabled();
    expect(toastMessages()).toEqual([]);
  });

  it('deletes a task from the dialog after confirmation', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openLoaded(task('antiga', { title: 'Antiga', description: 'Conta' }), [
      task('antiga', { title: 'Antiga', description: 'Conta' }),
    ]);

    const dialog = screen.getByRole('dialog', { name: 'Tarefa' });
    await user.click(within(dialog).getByRole('button', { name: 'Excluir' }));
    await settle(harness);

    const confirm = screen.getByRole('alertdialog', { name: 'Excluir tarefa' });
    expect(confirm).toHaveAccessibleDescription(
      'Você tem certeza que deseja excluir "Antiga"? Esta ação não pode ser desfeita.',
    );
    expect(within(confirm).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    await user.click(within(confirm).getByRole('button', { name: 'Excluir' }));
    await settle(harness);

    expect(api.deletes.map((call) => call.id)).toEqual(['antiga']);
    expect(screen.getByRole('dialog', { name: 'Tarefa' })).toBeInTheDocument();
    expect(cardTitles('Pendente')).toEqual(['Antiga']);

    api.deletes[0]?.response.next();
    api.deletes[0]?.response.complete();
    await vi.waitFor(() => {
      expect(pathOf(routerUrl())).toBe('/tasks');
    });
    await settle(harness);

    expect(queryOf(routerUrl())).toEqual({ order: 'desc' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Antiga', hidden: true })).not.toBeInTheDocument();
    expect(columnCount('Pendente')).toBe('0');
    expect(summaryRefresh).toHaveBeenCalledTimes(1);
    expect(toastMessages()).toEqual(['Tarefa excluída com sucesso.']);
  });

  it('removes the card when deletion answers that the task is already gone', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openLoaded(task('sumiu', { title: 'Sumiu', description: 'Conta' }), [
      task('sumiu', { title: 'Sumiu', description: 'Conta' }),
    ]);

    const dialog = screen.getByRole('dialog', { name: 'Tarefa' });
    await user.click(within(dialog).getByRole('button', { name: 'Excluir' }));
    await settle(harness);
    await user.click(
      within(screen.getByRole('alertdialog', { name: 'Excluir tarefa' })).getByRole('button', {
        name: 'Excluir',
      }),
    );
    await settle(harness);

    api.deletes[0]?.response.error(apiError(404, API_ERROR_CODES.taskNotFound));
    await vi.waitFor(() => {
      expect(pathOf(routerUrl())).toBe('/tasks');
    });
    await settle(harness);

    expect(queryOf(routerUrl())).toEqual({ order: 'desc' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sumiu', hidden: true })).not.toBeInTheDocument();
    expect(columnCount('Pendente')).toBe('0');
    expect(summaryRefresh).not.toHaveBeenCalled();
    expect(toastMessages()).toEqual(['Tarefa não encontrada.']);
  });

  it('places move under the due date and save beside delete', async () => {
    await openLoaded(task('antiga', { title: 'Antiga', description: 'Conta' }));

    const dialog = screen.getByRole('dialog', { name: 'Tarefa' });
    const removeDate = within(dialog).getByRole('button', { name: 'Remover data' });
    const move = within(dialog).getByRole('button', { name: 'Mover para...' });
    const remove = within(dialog).getByRole('button', { name: 'Excluir' });
    const save = within(dialog).getByRole('button', { name: 'Salvar' });
    const following = Node.DOCUMENT_POSITION_FOLLOWING;

    expect(removeDate.compareDocumentPosition(move) & following).not.toBe(0);
    expect(move.compareDocumentPosition(remove) & following).not.toBe(0);
    expect(remove.compareDocumentPosition(save) & following).not.toBe(0);
    expect(move.parentElement).toHaveClass('self-start');
    expect(remove).toHaveClass('bg-logout', 'text-white');
    expect(remove.parentElement?.parentElement).toHaveClass('justify-end');
  });

  it('lists the allowed targets for a pending task and moves it to the top of the target column', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openLoaded(
      task('antiga', { title: 'Antiga', description: 'Conta' }),
      [task('antiga', { title: 'Antiga', description: 'Conta' })],
      [task('outra', { title: 'Outra', status: 'inProgress' })],
    );

    const dialog = screen.getByRole('dialog', { name: 'Tarefa' });
    const move = within(dialog).getByRole('button', { name: 'Mover para...' });
    expect(move).toHaveAttribute('aria-haspopup', 'menu');
    expect(move).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.queryByText('Salve as alterações antes de mover a tarefa.'),
    ).not.toBeInTheDocument();

    await user.click(move);
    await settle(harness);

    const menu = screen.getByRole('menu');
    expect(menuItemLabels(menu)).toEqual(['Em Andamento', 'Concluída']);

    await user.click(within(menu).getByRole('menuitem', { name: 'Em Andamento' }));
    await vi.waitFor(() => {
      expect(pathOf(routerUrl())).toBe('/tasks');
    });
    await settle(harness);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.statusUpdates.map((call) => ({ id: call.id, status: call.status }))).toEqual([
      { id: 'antiga', status: 'inProgress' },
    ]);
    expect(cardTitles('Em Andamento')).toEqual(['Antiga', 'Outra']);
    expect(
      within(column('Pendente')).queryAllByRole('heading', { level: 3, hidden: true }),
    ).toEqual([]);
    expect(columnCount('Pendente')).toBe('0');
    expect(columnCount('Em Andamento')).toBe('2');
    expect(queryOf(routerUrl())).toEqual({ order: 'desc' });
  });

  it('lists the allowed targets for an in-progress task', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openLoaded(
      task('andamento', { title: 'Andamento', description: 'Conta', status: 'inProgress' }),
    );

    const dialog = screen.getByRole('dialog', { name: 'Tarefa' });
    await user.click(within(dialog).getByRole('button', { name: 'Mover para...' }));
    await settle(harness);

    expect(menuItemLabels(screen.getByRole('menu'))).toEqual(['Pendente', 'Concluída']);
  });

  it('disables the move menu while the form has unsaved changes', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openLoaded(task('antiga', { title: 'Antiga', description: 'Conta' }));

    const dialog = screen.getByRole('dialog', { name: 'Tarefa' });
    const move = within(dialog).getByRole('button', { name: 'Mover para...' });
    expect(move).toBeEnabled();

    await user.type(within(dialog).getByLabelText('Título'), ' agora');
    await settle(harness);

    expect(move).toBeDisabled();
    expect(move).toHaveAccessibleDescription('Salve as alterações antes de mover a tarefa.');
    expect(screen.getByText('Salve as alterações antes de mover a tarefa.')).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText('Título'));
    await user.type(within(dialog).getByLabelText('Título'), 'Antiga');
    await settle(harness);

    expect(move).toBeEnabled();
    expect(
      screen.queryByText('Salve as alterações antes de mover a tarefa.'),
    ).not.toBeInTheDocument();
  });

  it('asks before completing a task from the menu and closes the dialog when confirmed', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openLoaded(task('antiga', { title: 'Antiga', description: 'Conta' }), [
      task('antiga', { title: 'Antiga', description: 'Conta' }),
    ]);

    const dialog = screen.getByRole('dialog', { name: 'Tarefa' });
    await user.click(within(dialog).getByRole('button', { name: 'Mover para...' }));
    await settle(harness);
    await user.click(screen.getByRole('menuitem', { name: 'Concluída' }));
    await settle(harness);

    const confirm = screen.getByRole('alertdialog', { name: 'Concluir tarefa' });
    expect(confirm).toHaveAccessibleDescription(
      'Concluir "Antiga"? Tarefas concluídas ficam travadas e não podem mais ser editadas nem movidas.',
    );
    expect(api.statusUpdates).toHaveLength(0);
    expect(screen.getByRole('dialog', { name: 'Tarefa' })).toBeInTheDocument();

    await user.click(within(confirm).getByRole('button', { name: 'Concluir' }));
    await vi.waitFor(() => {
      expect(pathOf(routerUrl())).toBe('/tasks');
    });
    await settle(harness);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.statusUpdates.map((call) => ({ id: call.id, status: call.status }))).toEqual([
      { id: 'antiga', status: 'completed' },
    ]);
    expect(cardTitles('Concluída')).toEqual(['Antiga']);
    expect(columnCount('Pendente')).toBe('0');
    expect(columnCount('Concluída')).toBe('1');
    expect(queryOf(routerUrl())).toEqual({ order: 'desc' });
  });

  it('keeps the dialog open when completion from the menu is cancelled', async () => {
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    const harness = await openLoaded(task('antiga', { title: 'Antiga', description: 'Conta' }), [
      task('antiga', { title: 'Antiga', description: 'Conta' }),
    ]);

    const dialog = screen.getByRole('dialog', { name: 'Tarefa' });
    await user.click(within(dialog).getByRole('button', { name: 'Mover para...' }));
    await settle(harness);
    await user.click(screen.getByRole('menuitem', { name: 'Concluída' }));
    await settle(harness);
    await user.click(
      within(screen.getByRole('alertdialog', { name: 'Concluir tarefa' })).getByRole('button', {
        name: 'Cancelar',
      }),
    );
    await settle(harness);

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Tarefa' })).toBeInTheDocument();
    expect(pathOf(routerUrl())).toBe('/tasks/antiga');
    expect(api.statusUpdates).toHaveLength(0);
    expect(cardTitles('Pendente')).toEqual(['Antiga']);
    expect(columnCount('Concluída')).toBe('0');
  });

  it('operates the move menu from the keyboard and returns focus to the trigger', async () => {
    const harness = await openLoaded(task('antiga', { title: 'Antiga', description: 'Conta' }));

    const trigger = within(screen.getByRole('dialog', { name: 'Tarefa' })).getByRole('button', {
      name: 'Mover para...',
    });
    trigger.focus();
    pressKey('ArrowDown', 40);
    await settle(harness);

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const menu = screen.getByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Em Andamento' })).toHaveFocus();

    pressKey('ArrowDown', 40);
    await settle(harness);
    expect(within(menu).getByRole('menuitem', { name: 'Concluída' })).toHaveFocus();

    pressKey('Escape', 27);
    await settle(harness);

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(api.statusUpdates).toHaveLength(0);
    expect(pathOf(routerUrl())).toBe('/tasks/antiga');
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

function flushLists(
  pending: readonly Task[] = [],
  inProgress: readonly Task[] = [],
  completed: readonly Task[] = [],
): void {
  const api = TestBed.inject(TasksApi) as unknown as FakeTasksApi;
  const itemsFor: Record<string, readonly Task[]> = { pending, inProgress, completed };
  for (const call of api.lists) {
    const items = itemsFor[call.query.status] ?? [];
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

async function openLoaded(
  loaded: Task,
  pending: readonly Task[] = [],
  inProgress: readonly Task[] = [],
): Promise<RouterTestingHarness> {
  const harness = await open(`/tasks/${loaded.id}?order=desc`);
  await vi.waitFor(() => {
    expect(apiReads()).toContain(loaded.id);
    expect((TestBed.inject(TasksApi) as unknown as FakeTasksApi).lists).toHaveLength(3);
  });
  flushLists(pending, inProgress);
  const read = (TestBed.inject(TasksApi) as unknown as FakeTasksApi).reads.find(
    (call) => call.id === loaded.id,
  );
  read?.response.next(loaded);
  await settle(harness);
  return harness;
}

function apiReads(): string[] {
  return (TestBed.inject(TasksApi) as unknown as FakeTasksApi).reads.map((call) => call.id);
}

function apiError(
  status: number,
  code: string,
  fieldErrors: Record<string, string[]> = {},
): ApiError {
  return new ApiError({ status, code, message: code, fieldErrors });
}

function task(id: string, overrides: Partial<Omit<Task, 'id'>> = {}): Task {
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
    .getAllByRole('heading', { level: 3, hidden: true })
    .map((heading) => (heading.textContent ?? '').trim());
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

function menuItemLabels(menu: HTMLElement): string[] {
  return within(menu)
    .getAllByRole('menuitem')
    .map((item) => (item.textContent ?? '').trim());
}

function pressKey(key: string, keyCode: number): void {
  const target = document.activeElement;
  if (!(target instanceof HTMLElement)) {
    throw new Error('expected a focused element');
  }

  // CDK menu still reads keyCode. user-event leaves it at 0 in jsdom.
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  Object.defineProperty(event, 'keyCode', { get: () => keyCode });
  target.dispatchEvent(event);
}
