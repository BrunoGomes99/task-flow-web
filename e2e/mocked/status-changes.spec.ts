import {
  expect,
  type CDPSession,
  type Locator,
  type Page,
  type Route,
  test,
} from '@playwright/test';

import type {
  PagedTaskDto,
  ProblemDetails,
  TaskDto,
  TaskStatus,
  TaskSummaryDto,
  UserDto,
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

const invalidTransition = {
  type: 'about:blank',
  title: 'Conflict',
  status: 409,
  detail: 'Status transition is invalid.',
  code: 'task.status_transition_invalid',
} satisfies ProblemDetails;

const serverError = {
  type: 'about:blank',
  title: 'Internal Server Error',
  status: 500,
  detail: 'Unexpected failure.',
} satisfies ProblemDetails;

const themes: readonly Theme[] = ['light', 'dark'];
const pageSize = 20;
const transitionToast = 'Esta mudança de status não é permitida.';
const failedToast = 'Não foi possível mover a tarefa. Tente novamente.';

interface MockTask {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly status: TaskStatus;
  readonly dueDate: string | null;
}

interface StatusUpdate {
  readonly id: string;
  readonly status: TaskStatus;
}

type PatchOutcome = 'ok' | 'transition' | 'server';

interface PatchScript {
  readonly hold: Promise<void>;
  readonly outcome: PatchOutcome;
}

interface RecordedMoves {
  readonly updates: StatusUpdate[];
  arrived: boolean;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

test('rolls a forbidden move back to its original position', async ({ page }) => {
  const tasks = [
    task(1, 'Primeira', 'pending'),
    task(2, 'Meio', 'pending'),
    task(3, 'Última', 'pending'),
  ];
  const gate = deferred();
  const moves = await mockTaskApi(page, tasks, { hold: gate.promise, outcome: 'transition' });

  try {
    await openBoard(page);
    await expect(headings(page, 'Pendente')).toHaveText(['Primeira', 'Meio', 'Última']);
    await card(page, 'Pendente', 'Meio')
      .getByRole('button', { name: 'Mover para Em Andamento' })
      .click();

    await expect(headings(page, 'Em Andamento')).toHaveText(['Meio']);
    await expect(headings(page, 'Pendente')).toHaveText(['Primeira', 'Última']);
    await expectCounter(page, 'Pendente', 2);
    await expectCounter(page, 'Em Andamento', 1);
  } finally {
    gate.resolve();
  }

  await expect(page.getByRole('alert')).toContainText(transitionToast);
  await expect(headings(page, 'Pendente')).toHaveText(['Primeira', 'Meio', 'Última']);
  await expect(headings(page, 'Em Andamento')).toHaveCount(0);
  await expectCounter(page, 'Pendente', 3);
  await expectCounter(page, 'Em Andamento', 0);
  expect(moves.updates).toEqual([recordedMove(tasks, 1, 'inProgress')]);
});

test('rolls a failed move back to its original position', async ({ page }) => {
  const tasks = [
    task(1, 'Primeira', 'pending'),
    task(2, 'Meio', 'pending'),
    task(3, 'Última', 'pending'),
  ];
  const gate = deferred();
  const moves = await mockTaskApi(page, tasks, { hold: gate.promise, outcome: 'server' });

  try {
    await openBoard(page);
    await expect(headings(page, 'Pendente')).toHaveText(['Primeira', 'Meio', 'Última']);
    await card(page, 'Pendente', 'Meio')
      .getByRole('button', { name: 'Mover para Em Andamento' })
      .click();

    await expect(headings(page, 'Em Andamento')).toHaveText(['Meio']);
    await expect(headings(page, 'Pendente')).toHaveText(['Primeira', 'Última']);
  } finally {
    gate.resolve();
  }

  await expect(page.getByRole('alert')).toContainText(failedToast);
  await expect(headings(page, 'Pendente')).toHaveText(['Primeira', 'Meio', 'Última']);
  await expect(headings(page, 'Em Andamento')).toHaveCount(0);
  await expectCounter(page, 'Pendente', 3);
  await expectCounter(page, 'Em Andamento', 0);
  expect(moves.updates).toEqual([recordedMove(tasks, 1, 'inProgress')]);
});

test('shows the card in the target column while the status update is still pending', async ({
  page,
}) => {
  const tasks = [task(1, 'Primeira', 'pending'), task(2, 'Meio', 'pending')];
  const gate = deferred();
  const moves = await mockTaskApi(page, tasks, { hold: gate.promise, outcome: 'ok' });

  try {
    await openBoard(page);
    await expect(headings(page, 'Pendente')).toHaveText(['Primeira', 'Meio']);
    await card(page, 'Pendente', 'Meio')
      .getByRole('button', { name: 'Mover para Em Andamento' })
      .click();

    await expect(headings(page, 'Em Andamento')).toHaveText(['Meio']);
    await expect(headings(page, 'Pendente')).toHaveText(['Primeira']);
    await expectCounter(page, 'Pendente', 1);
    await expectCounter(page, 'Em Andamento', 1);
    await expect.poll(() => moves.arrived).toBe(true);
    await expect(
      card(page, 'Em Andamento', 'Meio').getByRole('button', { name: 'Mover para Pendente' }),
    ).toBeDisabled();
  } finally {
    gate.resolve();
  }

  await expect(
    card(page, 'Em Andamento', 'Meio').getByRole('button', { name: 'Mover para Pendente' }),
  ).toBeEnabled();
  await expect(headings(page, 'Em Andamento')).toHaveText(['Meio']);
  await expect(headings(page, 'Pendente')).toHaveText(['Primeira']);
  expect(moves.updates).toEqual([recordedMove(tasks, 1, 'inProgress')]);
});

test('moves a card by touch into Em Andamento', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-mobile', 'Touch drag runs on the mobile project.');

  const tasks = [task(1, 'No dedo', 'pending'), task(2, 'Já em curso', 'inProgress')];
  const moves = await mockTaskApi(page, tasks, { hold: Promise.resolve(), outcome: 'ok' });
  await openBoard(page);
  await expect(headings(page, 'Pendente')).toHaveText(['No dedo']);
  await expect(headings(page, 'Em Andamento')).toHaveText(['Já em curso']);

  await touchDragToColumn(page, 'No dedo', 'Em Andamento');

  await expect(headings(page, 'Pendente')).toHaveCount(0);
  await expect(
    column(page, 'Em Andamento').getByRole('heading', { level: 3, name: 'No dedo' }),
  ).toBeVisible();
  await expectCounter(page, 'Pendente', 0);
  await expectCounter(page, 'Em Andamento', 2);
  await expect.poll(() => moves.updates).toEqual([recordedMove(tasks, 0, 'inProgress')]);
});

const axeTasks: readonly MockTask[] = [
  task(1, 'Planejar sprint', 'pending'),
  task(2, 'Implementar API', 'inProgress'),
  task(3, 'Publicar versão', 'completed'),
];

const axeScenarios: readonly { name: string; open: (page: Page) => Promise<void> }[] = [
  {
    name: 'board with move icons',
    open: async (page) => {
      await mockTaskApi(page, axeTasks, { hold: Promise.resolve(), outcome: 'ok' });
      await openBoard(page);
      await expect(
        column(page, 'Pendente').getByRole('button', { name: 'Mover para Em Andamento' }),
      ).toBeVisible();
      await expect(
        column(page, 'Em Andamento').getByRole('button', { name: 'Mover para Pendente' }),
      ).toBeVisible();
      await expect(
        column(page, 'Pendente').getByRole('button', { name: 'Concluir tarefa' }),
      ).toBeVisible();
    },
  },
  {
    name: 'move menu',
    open: async (page) => {
      await mockTaskApi(page, axeTasks, { hold: Promise.resolve(), outcome: 'ok' });
      await openBoard(page);
      await column(page, 'Pendente').getByRole('link', { name: 'Editar tarefa' }).click();
      const dialog = page.getByRole('dialog', { name: 'Tarefa', exact: true });
      await expect(dialog.getByLabel('Título')).toHaveValue('Planejar sprint');
      await dialog.getByRole('button', { name: 'Mover para...' }).click();
      await expect(page.getByRole('menu')).toBeVisible();
    },
  },
  {
    name: 'completion confirmation',
    open: async (page) => {
      await mockTaskApi(page, axeTasks, { hold: Promise.resolve(), outcome: 'ok' });
      await openBoard(page);
      await column(page, 'Pendente').getByRole('button', { name: 'Concluir tarefa' }).click();
      await expect(
        page.getByRole('alertdialog', { name: 'Concluir tarefa', exact: true }),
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

async function openBoard(page: Page): Promise<void> {
  await installBoardSession(page, {
    accessToken: 'e2e-valid-token',
    expiresAt: Date.now() + 60 * 60 * 1000,
  });
  await page.goto('/tasks');
  await expect(shellTitle(page)).toBeVisible();
}

async function mockTaskApi(
  page: Page,
  tasks: readonly MockTask[],
  patch: PatchScript,
): Promise<RecordedMoves> {
  const moves: RecordedMoves = { updates: [], arrived: false };
  const stored = tasks.map((item) => ({ ...item }));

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
      const current = stored.find((item) => item.id === taskMatch[1]);
      if (current === undefined) {
        throw new Error(`Unexpected task id: ${taskMatch[1]}`);
      }

      await fulfillJson(route, 200, toDto(current));
      return;
    }

    const statusMatch = /^\/api\/tasks\/([^/]+)\/status$/.exec(url.pathname);
    if (statusMatch !== null && method === 'PATCH') {
      const id = statusMatch[1] ?? '';
      const status = readStatusUpdate(requestBody(route));
      moves.updates.push({ id, status });
      moves.arrived = true;
      await patch.hold;

      if (patch.outcome === 'transition') {
        await fulfillJson(route, 409, invalidTransition);
        return;
      }

      if (patch.outcome === 'server') {
        await fulfillJson(route, 500, serverError);
        return;
      }

      const index = stored.findIndex((item) => item.id === id);
      const current = stored[index];
      if (current !== undefined) {
        stored[index] = { ...current, status };
      }

      await route.fulfill({ status: 204 });
      return;
    }

    throw new Error(`Unexpected API call: ${method} ${url.pathname}`);
  });

  return moves;
}

function recordedMove(tasks: readonly MockTask[], index: number, status: TaskStatus): StatusUpdate {
  const current = tasks[index];
  if (current === undefined) {
    throw new Error(`Missing mocked task at index ${index}.`);
  }

  return { id: current.id, status };
}

function task(index: number, title: string, status: TaskStatus): MockTask {
  return {
    id: `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`,
    title,
    description: 'Detalhe da tarefa',
    status,
    dueDate: null,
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

function readStatusUpdate(body: unknown): TaskStatus {
  if (!isRecord(body)) {
    throw new Error('PATCH body is not an object.');
  }

  const status = body['status'];
  if (status === 'pending' || status === 'inProgress' || status === 'completed') {
    return status;
  }

  throw new Error('PATCH body is missing status.');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolvePromise: (() => void) | undefined;
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve;
  });

  return {
    promise,
    resolve: () => {
      resolvePromise?.();
    },
  };
}

function headings(page: Page, name: string): Locator {
  return column(page, name).getByRole('heading', { level: 3 });
}

function card(page: Page, columnName: string, title: string): Locator {
  return column(page, columnName)
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { level: 3, name: title, exact: true }) });
}

function column(page: Page, name: string): Locator {
  return page.getByRole('region', { name, exact: true });
}

function dropList(page: Page, name: string): Locator {
  return column(page, name).locator('[cdkDropList]');
}

async function expectCounter(page: Page, name: string, count: number): Promise<void> {
  await expect(
    column(page, name).locator('header').getByText(String(count), { exact: true }),
  ).toBeVisible();
}

async function touchDragToColumn(page: Page, title: string, targetName: string): Promise<void> {
  const viewport = page.viewportSize();
  if (viewport === null) {
    throw new Error('The mobile project has no viewport.');
  }

  // Phone columns use mandatory snap, so a halfway scroll jumps back to one
  // column. The drag still starts on the card and ends on the next column;
  // snap is paused only so both stay under the finger.
  await page.locator('[cdkDropListGroup]').evaluate((element) => {
    if (!(element instanceof HTMLElement)) {
      return;
    }

    element.style.scrollSnapType = 'none';
    const next = element.children[1];
    if (!(next instanceof HTMLElement)) {
      return;
    }

    const reveal = 96;
    element.scrollLeft = Math.max(0, next.offsetLeft - (element.clientWidth - reveal));
  });

  const from = await pressPoint(card(page, 'Pendente', title), viewport);
  const to = await pressPoint(dropList(page, targetName), viewport);
  const client = await page.context().newCDPSession(page);
  try {
    await dispatchTouch(client, 'touchStart', from);
    // cdkDragStartDelay waits 200ms on touch before the drag starts.
    await page.waitForTimeout(300);
    await slideTouch(page, client, from, to);
    await dispatchTouch(client, 'touchEnd');
  } finally {
    await client.detach();
  }
}

async function pressPoint(
  target: Locator,
  viewport: { width: number; height: number },
): Promise<Point> {
  const box = await target.boundingBox();
  const point = box === null ? null : visiblePoint(box, viewport);
  if (point === null) {
    throw new Error('The drag target is outside the viewport.');
  }

  return point;
}

function visiblePoint(box: Box, viewport: { width: number; height: number }): Point | null {
  const left = Math.max(box.x, 1);
  const right = Math.min(box.x + box.width, viewport.width - 1);
  const top = Math.max(box.y, 1);
  const bottom = Math.min(box.y + box.height, viewport.height - 1);
  if (right - left < 8 || bottom - top < 8) {
    return null;
  }

  return {
    x: left + Math.min(24, (right - left) / 2),
    y: top + Math.min(28, (bottom - top) / 2),
  };
}

async function slideTouch(page: Page, client: CDPSession, from: Point, to: Point): Promise<void> {
  const steps = 12;
  for (let step = 1; step <= steps; step += 1) {
    await dispatchTouch(client, 'touchMove', {
      x: from.x + ((to.x - from.x) * step) / steps,
      y: from.y + ((to.y - from.y) * step) / steps,
    });
    await page.waitForTimeout(20);
  }
}

async function dispatchTouch(
  client: CDPSession,
  type: 'touchStart' | 'touchMove' | 'touchEnd',
  point?: Point,
): Promise<void> {
  await client.send('Input.dispatchTouchEvent', {
    type,
    touchPoints:
      point === undefined
        ? []
        : [{ x: point.x, y: point.y, radiusX: 1, radiusY: 1, force: 1, id: 0 }],
  });
}

async function fulfillJson(route: Route, status: number, body: unknown): Promise<void> {
  await route.fulfill({
    status,
    contentType: status >= 400 ? 'application/problem+json' : 'application/json',
    body: JSON.stringify(body),
  });
}
