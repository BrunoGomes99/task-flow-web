import { expect, type APIRequestContext, type Locator, type Page, test } from '@playwright/test';

import { createBoardTask, openBoard, registerBoardUser, type BoardUser } from '../support/api';
import { expectSummaryCounts, openSidebarWhenCollapsed, shellTitle } from '../support/shell';

const seededTitle = 'Tarefa antiga';
const pastDueMessage = 'A data de vencimento não pode estar no passado.';
const lockedNotice = 'Esta tarefa está concluída e travada. Ela não pode ser editada nem movida.';

test('creates a task with a due date at the top of Pending', async ({ page, request }) => {
  await expectCreatedTask(page, request, {
    title: 'Entrega com prazo',
    dueDate: '2030-06-15',
    badge: formatBr(2030, 6, 15),
  });
});

test('creates a task without a due date at the top of Pending', async ({ page, request }) => {
  await expectCreatedTask(page, request, {
    title: 'Entrega sem prazo',
    dueDate: null,
    badge: 'Sem prazo',
  });
});

test('rejects a due date of yesterday inline', async ({ page, request }) => {
  const user = await registerBoardUser(request);
  const title = 'Tarefa de ontem';

  await showBoard(page, user);
  const dialog = await openCreateDialog(page);
  await dialog.getByLabel('Título').fill(title);
  await dialog.getByLabel('Data de vencimento').fill(yesterdayInput());
  await dialog.getByRole('button', { name: 'Salvar' }).click();

  await expect(dialog.getByLabel('Data de vencimento')).toHaveAccessibleDescription(pastDueMessage);
  await expect(page.getByText('Tarefa criada com sucesso.')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Fechar' }).click();

  await expect(page).toHaveURL(/\/tasks$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const pending = column(page, 'Pendente');
  await expect(pending.getByText('Nenhuma tarefa nesta coluna')).toBeVisible();
  await expect(pending.getByRole('heading', { level: 3, name: title })).toHaveCount(0);
  await expectCounter(page, 'Pendente', 0);
});

test('edits the title and due date without moving the card', async ({ page, request }) => {
  const user = await registerBoardUser(request);
  await createBoardTask(request, user, {
    title: 'Mais cedo',
    dueDate: endOfLocalDay(2030, 3, 10),
  });
  await createBoardTask(request, user, {
    title: 'Mais tarde',
    dueDate: endOfLocalDay(2030, 11, 20),
  });

  await showBoard(page, user);
  const pending = column(page, 'Pendente');
  await expect(pending.getByRole('heading', { level: 3 })).toHaveText(['Mais cedo', 'Mais tarde']);

  const dialog = await openEditDialog(page, 'Mais cedo');
  await dialog.getByLabel('Título').fill('Mais cedo editada');
  await dialog.getByLabel('Data de vencimento').fill('2030-12-01');
  await dialog.getByRole('button', { name: 'Salvar' }).click();

  await expect(page.getByText('Tarefa atualizada com sucesso.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(pending.getByRole('heading', { level: 3 })).toHaveText([
    'Mais cedo editada',
    'Mais tarde',
  ]);
  await expect(pending.getByRole('listitem').first()).toContainText(formatBr(2030, 12, 1));
  await expect(pending.getByRole('listitem').nth(1)).toContainText(formatBr(2030, 11, 20));
});

test('clears the due date and shows Sem prazo', async ({ page, request }) => {
  const user = await registerBoardUser(request);
  await createBoardTask(request, user, {
    title: 'Com prazo',
    dueDate: endOfLocalDay(2030, 6, 15),
  });

  await showBoard(page, user);
  const dialog = await openEditDialog(page, 'Com prazo');
  await expect(dialog.getByLabel('Data de vencimento')).toHaveValue('2030-06-15');
  await dialog.getByRole('button', { name: 'Remover data' }).click();
  await expect(dialog.getByLabel('Data de vencimento')).toHaveValue('');
  await dialog.getByRole('button', { name: 'Salvar' }).click();

  await expect(page.getByText('Tarefa atualizada com sucesso.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const pending = column(page, 'Pendente');
  await expect(pending.getByRole('heading', { level: 3, name: 'Com prazo' })).toBeVisible();
  await expect(pending.getByText('Sem prazo')).toBeVisible();
  await expect(pending.getByText(formatBr(2030, 6, 15))).toHaveCount(0);
});

test('deletes a task from the card after confirmation', async ({ page, request }) => {
  const title = 'Tarefa descartável';
  const user = await registerBoardUser(request);
  await createBoardTask(request, user, { title });

  await showBoard(page, user);
  await card(page, 'Pendente', title).getByRole('button', { name: 'Excluir tarefa' }).click();
  await confirmDeletion(page, title);

  await expect(page.getByText('Tarefa excluída com sucesso.')).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  const pending = column(page, 'Pendente');
  await expect(pending.getByRole('heading', { level: 3, name: title })).toHaveCount(0);
  await expect(pending.getByText('Nenhuma tarefa nesta coluna')).toBeVisible();
  await expectCounter(page, 'Pendente', 0);
  await expectSummary(page, { pending: 0, inProgress: 0, completed: 0, total: 0 });
});

test('deletes a task from the dialog after confirmation', async ({ page, request }) => {
  const title = 'Tarefa do diálogo';
  const user = await registerBoardUser(request);
  await createBoardTask(request, user, { title });

  await showBoard(page, user);
  const dialog = await openEditDialog(page, title);
  await dialog.getByRole('button', { name: 'Excluir', exact: true }).click();
  await confirmDeletion(page, title);

  await expect(page.getByText('Tarefa excluída com sucesso.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/tasks$/);
  const pending = column(page, 'Pendente');
  await expect(pending.getByRole('heading', { level: 3, name: title })).toHaveCount(0);
  await expectCounter(page, 'Pendente', 0);
  await expectSummary(page, { pending: 0, inProgress: 0, completed: 0, total: 0 });
});

test('reloads /tasks/:id with the dialog open', async ({ page, request }) => {
  const title = 'Tarefa reaberta';
  const user = await registerBoardUser(request);
  const id = await createBoardTask(request, user, { title, description: 'Continua aqui' });

  await openBoard(page, user, `/tasks/${id}`);
  const dialog = page.getByRole('dialog', { name: 'Tarefa', exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Título')).toHaveValue(title);
  await expect(dialog.getByLabel('Descrição')).toHaveValue('Continua aqui');

  await page.reload();

  await expect(page).toHaveURL(new RegExp(`/tasks/${id}$`));
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Título')).toHaveValue(title);
  await expect(dialog.getByLabel('Descrição')).toHaveValue('Continua aqui');
  await expect(page.locator('app-board-column')).toHaveCount(3);
});

test('opens a completed task as read-only', async ({ page, request }) => {
  const title = 'Tarefa concluída';
  const user = await registerBoardUser(request);
  const id = await createBoardTask(request, user, { title, status: 'completed' });

  await openBoard(page, user, `/tasks/${id}`);
  const dialog = page.getByRole('dialog', { name: 'Tarefa', exact: true });
  await expect(dialog.getByText(lockedNotice)).toBeVisible();
  await expect(dialog.getByLabel('Título')).toBeDisabled();
  await expect(dialog.getByLabel('Descrição')).toBeDisabled();
  await expect(dialog.getByLabel('Data de vencimento')).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Remover data' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Salvar' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Excluir', exact: true })).toBeEnabled();

  await dialog.getByRole('button', { name: 'Fechar' }).click();

  await expect(page.getByRole('dialog')).toHaveCount(0);
  const completed = column(page, 'Concluída');
  await expect(completed.getByRole('heading', { level: 3, name: title })).toBeVisible();
  await expect(completed.getByRole('img', { name: 'Concluída (Travada)' })).toBeVisible();
  await expect(completed.getByRole('link', { name: 'Editar tarefa' })).toHaveCount(0);
  await expect(completed.getByRole('button', { name: 'Excluir tarefa' })).toBeVisible();
});

async function expectCreatedTask(
  page: Page,
  request: APIRequestContext,
  task: { title: string; dueDate: string | null; badge: string },
): Promise<void> {
  const user = await registerBoardUser(request);
  await createBoardTask(request, user, {
    title: seededTitle,
    dueDate: endOfLocalDay(2030, 1, 10),
  });

  await showBoard(page, user);
  const pending = column(page, 'Pendente');
  await expect(pending.getByRole('heading', { level: 3, name: seededTitle })).toBeVisible();
  await expectCounter(page, 'Pendente', 1);

  const dialog = await openCreateDialog(page);
  await dialog.getByLabel('Título').fill(task.title);
  if (task.dueDate !== null) {
    await dialog.getByLabel('Data de vencimento').fill(task.dueDate);
  }
  await dialog.getByRole('button', { name: 'Salvar' }).click();

  await expect(page.getByText('Tarefa criada com sucesso.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(pending.getByRole('heading', { level: 3 })).toHaveText([task.title, seededTitle]);
  await expect(pending.getByRole('listitem').first()).toContainText(task.badge);
  await expectCounter(page, 'Pendente', 2);
  await expectSummary(page, { pending: 2, inProgress: 0, completed: 0, total: 2 });
}

async function showBoard(page: Page, user: BoardUser): Promise<void> {
  await openBoard(page, user);
  await expect(shellTitle(page)).toBeVisible();
}

async function openCreateDialog(page: Page): Promise<Locator> {
  await page.getByRole('link', { name: 'Nova Tarefa', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Nova Tarefa', exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openEditDialog(page: Page, title: string): Promise<Locator> {
  await card(page, 'Pendente', title).getByRole('link', { name: 'Editar tarefa' }).click();
  const dialog = page.getByRole('dialog', { name: 'Tarefa', exact: true });
  await expect(dialog.getByLabel('Título')).toHaveValue(title);
  return dialog;
}

async function confirmDeletion(page: Page, title: string): Promise<void> {
  const confirm = page.getByRole('alertdialog', { name: 'Excluir tarefa', exact: true });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText(
    `Você tem certeza que deseja excluir "${title}"? Esta ação não pode ser desfeita.`,
  );
  await confirm.getByRole('button', { name: 'Excluir', exact: true }).click();
}

async function expectSummary(
  page: Page,
  counts: { pending: number; inProgress: number; completed: number; total: number },
): Promise<void> {
  await openSidebarWhenCollapsed(page);
  await expectSummaryCounts(page, counts);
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

function formatBr(year: number, month: number, day: number): string {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(year, month - 1, day));
}

function yesterdayInput(): string {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() - 1);
  const year = date.getFullYear().toString().padStart(4, '0');
  const month = (date.getMonth() + 1).toString().padStart(2, '0');
  const day = date.getDate().toString().padStart(2, '0');
  return `${year}-${month}-${day}`;
}
