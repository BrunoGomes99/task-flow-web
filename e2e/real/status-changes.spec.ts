import { expect, type Locator, type Page, test } from '@playwright/test';

import { createBoardTask, openBoard, registerBoardUser, type BoardUser } from '../support/api';
import {
  closeDrawerIfOpen,
  expectSummaryCounts,
  openSidebarWhenCollapsed,
  shellTitle,
} from '../support/shell';

const lockedNotice = 'Esta tarefa está concluída e travada. Ela não pode ser editada nem movida.';
const completionQuestion = (title: string): string =>
  `Concluir "${title}"? Tarefas concluídas ficam travadas e não podem mais ser editadas nem movidas.`;

test('moves a task both ways with the quick icons and updates the counters', async ({
  page,
  request,
}) => {
  const user = await registerBoardUser(request);
  await createBoardTask(request, user, {
    title: 'Fica pendente',
    description: 'Não sai da coluna',
    dueDate: endOfLocalDay(2030, 1, 10),
  });
  await createBoardTask(request, user, {
    title: 'Ida e volta',
    description: 'Muda de coluna duas vezes',
    dueDate: endOfLocalDay(2030, 2, 10),
  });
  await createBoardTask(request, user, {
    title: 'Já em curso',
    description: 'Recebe a outra no topo',
    status: 'inProgress',
    dueDate: endOfLocalDay(2030, 3, 10),
  });

  await showBoard(page, user);
  await expect(headings(page, 'Pendente')).toHaveText(['Fica pendente', 'Ida e volta']);
  await expect(headings(page, 'Em Andamento')).toHaveText(['Já em curso']);

  await card(page, 'Pendente', 'Ida e volta')
    .getByRole('button', { name: 'Mover para Em Andamento' })
    .click();

  await expect(headings(page, 'Pendente')).toHaveText(['Fica pendente']);
  await expect(headings(page, 'Em Andamento')).toHaveText(['Ida e volta', 'Já em curso']);
  await expectBoardCounts(page, { pending: 1, inProgress: 2, completed: 0, total: 3 });

  await card(page, 'Em Andamento', 'Ida e volta')
    .getByRole('button', { name: 'Mover para Pendente' })
    .click();

  await expect(headings(page, 'Pendente')).toHaveText(['Ida e volta', 'Fica pendente']);
  await expect(headings(page, 'Em Andamento')).toHaveText(['Já em curso']);
  await expectBoardCounts(page, { pending: 2, inProgress: 1, completed: 0, total: 3 });
});

test('locks a task after the completion confirmation', async ({ page, request }) => {
  const title = 'Para concluir';
  const user = await registerBoardUser(request);
  await createBoardTask(request, user, { title, description: 'Vai travar' });

  await showBoard(page, user);
  await card(page, 'Pendente', title).getByRole('button', { name: 'Concluir tarefa' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Concluir tarefa', exact: true });
  await expect(confirm).toContainText(completionQuestion(title));
  await confirm.getByRole('button', { name: 'Concluir', exact: true }).click();

  await expect(page.getByText('Tarefa concluída.')).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  const completed = column(page, 'Concluída');
  await expect(completed.getByRole('heading', { level: 3, name: title })).toBeVisible();
  await expect(headings(page, 'Pendente')).toHaveCount(0);
  await expect(completed.getByRole('img', { name: 'Concluída (Travada)' })).toBeVisible();
  await expect(completed.getByRole('button', { name: 'Mover para Em Andamento' })).toHaveCount(0);
  await expect(completed.getByRole('button', { name: 'Mover para Pendente' })).toHaveCount(0);
  await expect(completed.getByRole('button', { name: 'Concluir tarefa' })).toHaveCount(0);
  await expect(completed.getByRole('link', { name: 'Editar tarefa' })).toHaveCount(0);
  await expectBoardCounts(page, { pending: 0, inProgress: 0, completed: 1, total: 1 });

  await completed.getByRole('link', { name: title, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Tarefa', exact: true });
  await expect(dialog.getByText(lockedNotice)).toBeVisible();
  await expect(dialog.getByLabel('Título')).toBeDisabled();
  await expect(dialog.getByLabel('Descrição')).toBeDisabled();
  await expect(dialog.getByLabel('Data de vencimento')).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Remover data' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Salvar' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Mover para...' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Excluir', exact: true })).toBeEnabled();
});

test('keeps the task in place when completion is cancelled', async ({ page, request }) => {
  const title = 'Ainda pendente';
  const user = await registerBoardUser(request);
  await createBoardTask(request, user, { title, description: 'Não conclui' });

  await showBoard(page, user);
  await card(page, 'Pendente', title).getByRole('button', { name: 'Concluir tarefa' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Concluir tarefa', exact: true });
  await expect(confirm).toContainText(completionQuestion(title));
  await confirm.getByRole('button', { name: 'Cancelar', exact: true }).click();

  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page.getByText('Tarefa concluída.')).toHaveCount(0);
  await expect(headings(page, 'Pendente')).toHaveText([title]);
  await expect(headings(page, 'Concluída')).toHaveCount(0);
  await expect(
    card(page, 'Pendente', title).getByRole('button', { name: 'Concluir tarefa' }),
  ).toBeEnabled();
  await expectBoardCounts(page, { pending: 1, inProgress: 0, completed: 0, total: 1 });
});

test('drags a pending card between two in-progress cards', async ({ page, request }, testInfo) => {
  test.skip(
    testInfo.project.name !== 'chromium-desktop',
    'Pointer drag between columns runs on Chromium desktop.',
  );

  const user = await registerBoardUser(request);
  await createBoardTask(request, user, {
    title: 'Arrastada',
    description: 'Sai de Pendente e entra no meio',
    dueDate: endOfLocalDay(2030, 2, 1),
  });
  await createBoardTask(request, user, {
    title: 'Antes',
    description: 'Fica na frente',
    status: 'inProgress',
    dueDate: endOfLocalDay(2030, 1, 10),
  });
  await createBoardTask(request, user, {
    title: 'Depois',
    description: 'Fica atrás',
    status: 'inProgress',
    dueDate: endOfLocalDay(2030, 6, 10),
  });

  await showBoard(page, user);
  await expect(headings(page, 'Em Andamento')).toHaveText(['Antes', 'Depois']);

  await card(page, 'Pendente', 'Arrastada').dragTo(card(page, 'Em Andamento', 'Depois'), {
    sourcePosition: { x: 32, y: 36 },
    targetPosition: { x: 32, y: 36 },
    steps: 20,
  });

  await expect(headings(page, 'Pendente')).toHaveCount(0);
  await expect(headings(page, 'Em Andamento')).toHaveText(['Antes', 'Arrastada', 'Depois']);
  await expectBoardCounts(page, { pending: 0, inProgress: 3, completed: 0, total: 3 });
});

test('moves a task from the dialog menu to the top of the target column', async ({
  page,
  request,
}) => {
  const user = await registerBoardUser(request);
  await createBoardTask(request, user, {
    title: 'Pelo diálogo',
    description: 'Sai pelo menu',
    dueDate: endOfLocalDay(2030, 4, 1),
  });
  await createBoardTask(request, user, {
    title: 'Já listada',
    description: 'Já estava em curso',
    status: 'inProgress',
    dueDate: endOfLocalDay(2030, 5, 1),
  });

  await showBoard(page, user);
  await card(page, 'Pendente', 'Pelo diálogo').getByRole('link', { name: 'Editar tarefa' }).click();
  const dialog = page.getByRole('dialog', { name: 'Tarefa', exact: true });
  await expect(dialog.getByLabel('Título')).toHaveValue('Pelo diálogo');
  await dialog.getByRole('button', { name: 'Mover para...' }).click();

  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveText(['Em Andamento', 'Concluída']);
  await menu.getByRole('menuitem', { name: 'Em Andamento', exact: true }).click();

  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(headings(page, 'Pendente')).toHaveCount(0);
  await expect(headings(page, 'Em Andamento')).toHaveText(['Pelo diálogo', 'Já listada']);
  await expectBoardCounts(page, { pending: 0, inProgress: 2, completed: 0, total: 2 });
});

async function showBoard(page: Page, user: BoardUser): Promise<void> {
  await openBoard(page, user);
  await expect(shellTitle(page)).toBeVisible();
  await expect(page.locator('[aria-label="Carregando tarefas"]')).toHaveCount(0);
}

async function expectBoardCounts(
  page: Page,
  counts: { pending: number; inProgress: number; completed: number; total: number },
): Promise<void> {
  await expectCounter(page, 'Pendente', counts.pending);
  await expectCounter(page, 'Em Andamento', counts.inProgress);
  await expectCounter(page, 'Concluída', counts.completed);
  await openSidebarWhenCollapsed(page);
  await expectSummaryCounts(page, counts);
  await closeDrawerIfOpen(page);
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

async function expectCounter(page: Page, name: string, count: number): Promise<void> {
  await expect(
    column(page, name).locator('header').getByText(String(count), { exact: true }),
  ).toBeVisible();
}

function endOfLocalDay(year: number, month: number, day: number): string {
  return new Date(year, month - 1, day, 23, 59, 59, 0).toISOString();
}
