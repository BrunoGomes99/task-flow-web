import { expect, type Locator, type Page, type Route, test } from '@playwright/test';

import type {
  PagedTaskDto,
  ProblemDetails,
  TaskDto,
  TaskStatus,
  TaskSummaryDto,
  UpdateTaskRequest,
  UserDto,
  ValidationProblemDetails,
} from '../../src/app/core/api/api-models';
import { installBoardSession } from '../support/api';
import { expectNoAxeViolations } from '../support/axe';
import { shellTitle } from '../support/shell';
import { setTheme, type Theme } from '../support/theme';

const profile = {
  id: '6f1b1c3a-6a1e-4c2a-9c1a-3b7e8d2f4a10',
  name: 'Maria Silva',
  email: 'maria@taskflow.test',
  createdAt: '2026-01-15T12:00:00.000Z',
} satisfies UserDto;

const notFound = {
  type: 'about:blank',
  title: 'Not Found',
  status: 404,
  detail: 'Task was not found.',
  code: 'task.not_found',
} satisfies ProblemDetails;

const locked = {
  type: 'about:blank',
  title: 'Conflict',
  status: 409,
  detail: 'Task is locked.',
  code: 'task.locked',
} satisfies ProblemDetails;

const validationError = {
  type: 'about:blank',
  title: 'One or more validation errors occurred.',
  status: 400,
  errors: {
    Title: ['O título informado não é válido.'],
    Description: ['A descrição excede o limite.'],
  },
} satisfies ValidationProblemDetails;

const themes: readonly Theme[] = ['light', 'dark'];
const pageSize = 20;
const missingTaskId = '00000000-0000-4000-8000-000000000404';
const lockedNotice = 'Esta tarefa está concluída e travada. Ela não pode ser editada nem movida.';

interface MockTask {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly status: TaskStatus;
  readonly dueDate: string | null;
}

type UpdateBehavior = 'ok' | 'lock' | 'validation';

test('shows the not-found toast when opening a missing task', async ({ page }) => {
  const tasks = [task(1, 'Planejar sprint', 'pending', null)];
  await mockTaskApi(page, tasks);
  await openTasks(page, `/tasks/${missingTaskId}`);

  await expect(page.getByText('Tarefa não encontrada.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(shellTitle(page)).toBeVisible();
  await expect(
    column(page, 'Pendente').getByRole('heading', { level: 3, name: 'Planejar sprint' }),
  ).toBeVisible();
});

test('reloads a task as read-only when saving returns 409 task.locked', async ({ page }) => {
  const current = task(1, 'Planejar sprint', 'pending', null);
  await mockTaskApi(page, [current], 'lock');
  await openTasks(page, `/tasks/${current.id}`);

  const dialog = page.getByRole('dialog', { name: 'Tarefa', exact: true });
  await expect(dialog.getByLabel('Título')).toHaveValue(current.title);
  await dialog.getByLabel('Título').fill('Título que não grava');
  await dialog.getByRole('button', { name: 'Salvar' }).click();

  await expect(
    page.getByText('Esta tarefa foi concluída e não pode mais ser editada.'),
  ).toBeVisible();
  await expect(dialog.getByText(lockedNotice)).toBeVisible();
  await expect(dialog.getByLabel('Título')).toHaveValue(current.title);
  await expect(dialog.getByLabel('Título')).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Salvar' })).toBeDisabled();
  await expect(page).toHaveURL(new RegExp(`/tasks/${current.id}$`));
});

test('shows API validation errors inline', async ({ page }) => {
  const current = task(1, 'Planejar sprint', 'pending', null);
  await mockTaskApi(page, [current], 'validation');
  await openTasks(page, `/tasks/${current.id}`);

  const dialog = page.getByRole('dialog', { name: 'Tarefa', exact: true });
  await expect(dialog.getByLabel('Título')).toHaveValue(current.title);
  await dialog.getByLabel('Título').fill('Título reescrito');
  await dialog.getByRole('button', { name: 'Salvar' }).click();

  await expect(dialog.getByLabel('Título')).toHaveValue('Título reescrito');
  await expect(dialog.getByLabel('Título')).toHaveAccessibleDescription(
    /O título informado não é válido\./,
  );
  await expect(dialog.getByLabel('Descrição')).toHaveAccessibleDescription(
    /A descrição excede o limite\./,
  );
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/tasks/${current.id}$`));
});

test('saves an overdue task when the due date was not changed', async ({ page }) => {
  const dueAt = new Date(2020, 0, 15, 23, 59, 59, 0);
  const dueDate = dueAt.toISOString();
  const dueLabel = new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(dueAt);
  const current = task(1, 'Pagar fornecedor', 'pending', dueDate, 'Nota vencida');
  const updates = await mockTaskApi(page, [current], 'ok');
  await openTasks(page, `/tasks/${current.id}`);
  // The first column load is debounced. Saving before it lands lets that response
  // replace the edited card with the list payload.
  await expectBoardSettled(page);

  const dialog = page.getByRole('dialog', { name: 'Tarefa', exact: true });
  await expect(dialog.getByLabel('Data de vencimento')).toHaveValue('2020-01-15');
  await dialog.getByLabel('Título').fill('Pagar fornecedor hoje');
  await dialog.getByRole('button', { name: 'Salvar' }).click();

  await expect(page.getByText('Tarefa atualizada com sucesso.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(updates).toEqual([
    {
      title: 'Pagar fornecedor hoje',
      description: 'Nota vencida',
      dueDate,
    },
  ]);
  const pending = column(page, 'Pendente');
  await expect(
    pending.getByRole('heading', { level: 3, name: 'Pagar fornecedor hoje' }),
  ).toBeVisible();
  await expect(pending.getByText(`${dueLabel} (Atrasada)`)).toBeVisible();
  await expect(pending.getByText('Nota vencida')).toBeVisible();
});

const axeTasks: readonly MockTask[] = [
  task(1, 'Planejar sprint', 'pending', new Date(2020, 0, 15, 23, 59, 59, 0).toISOString()),
  task(2, 'Publicar versão', 'completed', null),
];

const axeScenarios: readonly { name: string; open: (page: Page) => Promise<void> }[] = [
  {
    name: 'create dialog',
    open: async (page) => {
      await mockTaskApi(page, axeTasks);
      await openTasks(page, '/tasks/new');
      await expect(page.getByRole('dialog', { name: 'Nova Tarefa', exact: true })).toBeVisible();
      await expectBoardSettled(page);
    },
  },
  {
    name: 'edit dialog',
    open: async (page) => {
      await mockTaskApi(page, axeTasks);
      const current = axeTasks[0];
      if (current === undefined) {
        throw new Error('Axe tasks are missing the editable task.');
      }
      await openTasks(page, `/tasks/${current.id}`);
      const dialog = page.getByRole('dialog', { name: 'Tarefa', exact: true });
      await expect(dialog.getByLabel('Título')).toHaveValue(current.title);
      await expectBoardSettled(page);
    },
  },
  {
    name: 'read-only dialog',
    open: async (page) => {
      await mockTaskApi(page, axeTasks);
      const current = axeTasks[1];
      if (current === undefined) {
        throw new Error('Axe tasks are missing the completed task.');
      }
      await openTasks(page, `/tasks/${current.id}`);
      const dialog = page.getByRole('dialog', { name: 'Tarefa', exact: true });
      await expect(dialog.getByText(lockedNotice)).toBeVisible();
      await expectBoardSettled(page);
    },
  },
  {
    name: 'confirm dialog',
    open: async (page) => {
      await mockTaskApi(page, axeTasks);
      await openTasks(page, '/tasks');
      await expect(shellTitle(page)).toBeVisible();
      await expectBoardSettled(page);
      await column(page, 'Pendente').getByRole('button', { name: 'Excluir tarefa' }).click();
      await expect(
        page.getByRole('alertdialog', { name: 'Excluir tarefa', exact: true }),
      ).toBeVisible();
    },
  },
];

for (const theme of themes) {
  for (const scenario of axeScenarios) {
    test(`${scenario.name} has no WCAG A/AA violations in the ${theme} theme`, async ({ page }) => {
      await setTheme(page, theme);
      await scenario.open(page);

      const root = page.locator('html');
      if (theme === 'dark') {
        await expect(root).toHaveClass(/\bdark\b/);
      } else {
        await expect(root).not.toHaveClass(/\bdark\b/);
      }

      await expectNoAxeViolations(page);
    });
  }
}

async function openTasks(page: Page, path: string): Promise<void> {
  await installBoardSession(page, {
    accessToken: 'e2e-valid-token',
    expiresAt: Date.now() + 60 * 60 * 1000,
  });
  await page.goto(path);
}

async function expectBoardSettled(page: Page): Promise<void> {
  await expect(page.locator('app-board-column')).toHaveCount(3);
  await expect(page.locator('[aria-label="Carregando tarefas"]')).toHaveCount(0);
}

async function mockTaskApi(
  page: Page,
  tasks: readonly MockTask[],
  onUpdate: UpdateBehavior = 'ok',
): Promise<UpdateTaskRequest[]> {
  const updates: UpdateTaskRequest[] = [];
  const stored = tasks.map((item) => ({ ...item }));
  let lockedTask = false;

  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();

    if (url.pathname === '/api/users/me' && method === 'GET') {
      await fulfillJson(route, 200, profile);
      return;
    }

    if (url.pathname === '/api/tasks/summary' && method === 'GET') {
      await fulfillJson(route, 200, summaryOf(stored));
      return;
    }

    if (url.pathname === '/api/tasks' && method === 'GET') {
      await fulfillJson(route, 200, pageOf(stored, url));
      return;
    }

    const taskMatch = /^\/api\/tasks\/([^/]+)$/.exec(url.pathname);
    if (taskMatch !== null && method === 'GET') {
      const id = taskMatch[1];
      const current = stored.find((item) => item.id === id);
      if (current === undefined) {
        await fulfillJson(route, 404, notFound);
        return;
      }

      await fulfillJson(
        route,
        200,
        toDto(lockedTask ? { ...current, status: 'completed' } : current),
      );
      return;
    }

    if (taskMatch !== null && method === 'PUT') {
      const body = readUpdate(requestBody(route));
      updates.push(body);
      if (onUpdate === 'lock') {
        lockedTask = true;
        await fulfillJson(route, 409, locked);
        return;
      }

      if (onUpdate === 'validation') {
        await fulfillJson(route, 400, validationError);
        return;
      }

      const id = taskMatch[1];
      const index = stored.findIndex((item) => item.id === id);
      const current = stored[index];
      if (
        current !== undefined &&
        typeof body.title === 'string' &&
        typeof body.description === 'string'
      ) {
        stored[index] = {
          ...current,
          title: body.title,
          description: body.description,
          dueDate: body.dueDate === undefined ? current.dueDate : body.dueDate,
        };
      }

      await route.fulfill({ status: 204 });
      return;
    }

    throw new Error(`Unexpected API call: ${method} ${url.pathname}`);
  });

  return updates;
}

function task(
  index: number,
  title: string,
  status: TaskStatus,
  dueDate: string | null,
  description = 'Detalhe da tarefa',
): MockTask {
  return {
    id: `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`,
    title,
    description,
    status,
    dueDate,
  };
}

function toDto(item: MockTask): TaskDto {
  return {
    id: item.id,
    title: item.title,
    description: item.description,
    status: item.status,
    dueDate: item.dueDate,
    createdAt: '2026-01-15T12:00:00.000Z',
    updatedAt: '2026-01-15T12:00:00.000Z',
  };
}

function summaryOf(tasks: readonly MockTask[]): TaskSummaryDto {
  const pending = tasks.filter((item) => item.status === 'pending').length;
  const inProgress = tasks.filter((item) => item.status === 'inProgress').length;
  const completed = tasks.filter((item) => item.status === 'completed').length;
  return { pending, inProgress, completed, total: tasks.length };
}

function pageOf(tasks: readonly MockTask[], url: URL): PagedTaskDto {
  const status = readStatus(url);
  const pageNumber = readPage(url, 'pageNumber');
  const size = readPage(url, 'pageSize');
  if (size > pageSize) {
    throw new Error(`pageSize ${size} is above ${pageSize}.`);
  }

  const matching = tasks.filter((item) => item.status === status);
  const start = (pageNumber - 1) * size;
  return {
    items: matching.slice(start, start + size).map(toDto),
    pageNumber,
    pageSize: size,
    totalCount: matching.length,
  };
}

function readStatus(url: URL): TaskStatus {
  const status = url.searchParams.get('status');
  if (status === 'pending' || status === 'inProgress' || status === 'completed') {
    return status;
  }

  throw new Error(`Unexpected status: ${status}`);
}

function readPage(url: URL, name: string): number {
  const raw = url.searchParams.get(name);
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`Unexpected ${name}: ${raw}`);
  }

  return value;
}

function requestBody(route: Route): unknown {
  const body: unknown = route.request().postDataJSON();
  return body;
}

function readUpdate(body: unknown): UpdateTaskRequest {
  if (!isRecord(body)) {
    throw new Error('PUT body is not an object.');
  }

  const title = body['title'];
  const description = body['description'];
  const dueDate = body['dueDate'];
  if (typeof title !== 'string' || typeof description !== 'string') {
    throw new Error('PUT body is missing title or description.');
  }

  if (dueDate !== null && typeof dueDate !== 'string') {
    throw new Error('PUT body is missing dueDate.');
  }

  return { title, description, dueDate };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function column(page: Page, name: string): Locator {
  return page.getByRole('region', { name, exact: true });
}

async function fulfillJson(route: Route, status: number, body: unknown): Promise<void> {
  await route.fulfill({
    status,
    contentType: status >= 400 ? 'application/problem+json' : 'application/json',
    body: JSON.stringify(body),
  });
}
