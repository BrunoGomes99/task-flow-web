import { render, screen } from '@testing-library/angular';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { vi } from 'vitest';

import { endOfLocalDay, parseLocalDateString, toLocalDateString } from '@shared/utils/date';

import type { Task } from '../../models/task';
import { TaskForm, type TaskFormValue } from './task-form';

const TITLE_REQUIRED = 'O título é obrigatório.';
const TITLE_MIN = 'O título deve ter no mínimo 3 caracteres.';
const TITLE_MAX = 'O título deve ter no máximo 200 caracteres.';
const DESCRIPTION_MAX = 'A descrição deve ter no máximo 2000 caracteres.';
const DUE_DATE_PAST = 'A data de vencimento não pode estar no passado.';

function day(offset: number): string {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return toLocalDateString(date);
}

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    title: 'Pagar boleto',
    description: 'Conta de luz',
    status: 'pending',
    dueAt: null,
    createdAt: new Date(2026, 10, 1, 12, 0, 0),
    updatedAt: new Date(2026, 10, 1, 12, 0, 0),
    ...overrides,
  };
}

function dueAt(localDate: string): Date {
  return endOfLocalDay(parseLocalDateString(localDate));
}

async function renderForm(
  inputs: {
    task?: Task | null;
    readOnly?: boolean;
    fieldErrors?: Readonly<Record<string, readonly string[]>>;
    saving?: boolean;
  } = {},
) {
  const save = vi.fn<(value: TaskFormValue) => void>();
  await render(TaskForm, { inputs, on: { save } });
  return { save };
}

async function replaceValue(user: UserEvent, label: string, value: string): Promise<void> {
  const element = screen.getByLabelText(label);
  await user.click(element);
  await user.clear(element);
  await user.paste(value);
  await user.tab();
}

describe('TaskForm', () => {
  it('shows counters that follow the typed text and describes the fields with them', async () => {
    const user = userEvent.setup();
    await renderForm();

    expect(screen.getByText('0 / 200')).toBeInTheDocument();
    expect(screen.getByText('0 / 2000')).toBeInTheDocument();
    expect(screen.getByLabelText('Título')).toHaveAccessibleDescription('0 / 200');
    expect(screen.getByLabelText('Descrição')).toHaveAccessibleDescription('0 / 2000');

    await user.type(screen.getByLabelText('Título'), 'Pagar');
    await user.type(screen.getByLabelText('Descrição'), 'Nota');

    expect(screen.getByText('5 / 200')).toBeInTheDocument();
    expect(screen.getByText('4 / 2000')).toBeInTheDocument();
    expect(screen.getByLabelText('Título')).toHaveAccessibleDescription('5 / 200');
    expect(screen.getByLabelText('Descrição')).toHaveAccessibleDescription('4 / 2000');
  });

  it('shows a required message when the title is blank after trimming', async () => {
    const user = userEvent.setup();
    const { save } = await renderForm();

    expect(screen.queryByText(TITLE_REQUIRED)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Título'), '   ');
    await user.tab();

    expect(screen.getByLabelText('Título')).toHaveAccessibleDescription(new RegExp(TITLE_REQUIRED));
    expect(screen.queryByText(TITLE_MIN)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(save).not.toHaveBeenCalled();
  });

  it('shows the minimum length message for a title shorter than 3 characters', async () => {
    const user = userEvent.setup();
    await renderForm();

    await user.type(screen.getByLabelText('Título'), '  ab  ');
    await user.tab();

    expect(screen.getByLabelText('Título')).toHaveAccessibleDescription(new RegExp(TITLE_MIN));
  });

  it('shows the maximum length message for a title longer than 200 characters', async () => {
    const user = userEvent.setup();
    await renderForm();

    await replaceValue(user, 'Título', `  ${'a'.repeat(201)}  `);

    expect(screen.getByLabelText('Título')).toHaveAccessibleDescription(new RegExp(TITLE_MAX));
  });

  it('shows the maximum length message for a description longer than 2000 characters', async () => {
    const user = userEvent.setup();
    await renderForm();

    await replaceValue(user, 'Descrição', 'a'.repeat(2001));

    expect(screen.getByLabelText('Descrição')).toHaveAccessibleDescription(
      new RegExp(DESCRIPTION_MAX),
    );
  });

  it('shows an inline error when the picked date is yesterday and accepts today', async () => {
    const user = userEvent.setup();
    const { save } = await renderForm();
    const title = screen.getByLabelText('Título');

    await user.type(title, 'Pagar boleto');
    await replaceValue(user, 'Data de vencimento', day(-1));

    expect(screen.getByLabelText('Data de vencimento')).toHaveAccessibleDescription(
      new RegExp(DUE_DATE_PAST),
    );

    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(save).not.toHaveBeenCalled();

    await replaceValue(user, 'Data de vencimento', day(0));

    expect(screen.queryByText(DUE_DATE_PAST)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(save).toHaveBeenCalledWith({
      title: 'Pagar boleto',
      description: '',
      dueDate: day(0),
      dueDateChanged: true,
    });
  });

  it('saves an overdue task when only the title changes', async () => {
    const user = userEvent.setup();
    const yesterday = day(-1);
    const { save } = await renderForm({
      task: task({ title: 'Pagar boleto', dueAt: dueAt(yesterday) }),
    });

    const title = screen.getByLabelText('Título');
    await user.clear(title);
    await user.type(title, 'Pagar boleto hoje');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(screen.queryByText(DUE_DATE_PAST)).not.toBeInTheDocument();
    expect(save).toHaveBeenCalledWith({
      title: 'Pagar boleto hoje',
      description: 'Conta de luz',
      dueDate: yesterday,
      dueDateChanged: false,
    });
  });

  it('emits a cleared due date and a trimmed title', async () => {
    const user = userEvent.setup();
    const tomorrow = day(1);
    const { save } = await renderForm({
      task: task({ title: 'Pagar boleto', description: 'Conta de luz', dueAt: dueAt(tomorrow) }),
    });

    expect(screen.getByRole('button', { name: 'Remover data' })).toBeEnabled();

    const title = screen.getByLabelText('Título');
    await user.clear(title);
    await user.type(title, '  Nova tarefa  ');
    await user.click(screen.getByRole('button', { name: 'Remover data' }));
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(save).toHaveBeenCalledWith({
      title: 'Nova tarefa',
      description: 'Conta de luz',
      dueDate: null,
      dueDateChanged: true,
    });
  });

  it('disables every control when the task is read-only', async () => {
    await renderForm({
      task: task({ dueAt: dueAt(day(1)) }),
      readOnly: true,
    });

    expect(screen.getByLabelText('Título')).toBeDisabled();
    expect(screen.getByLabelText('Descrição')).toBeDisabled();
    expect(screen.getByLabelText('Data de vencimento')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remover data' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled();
    expect(screen.queryByLabelText(/status/i)).not.toBeInTheDocument();
  });

  it('shows server errors inline on the matching fields', async () => {
    await renderForm({
      fieldErrors: {
        title: ['Informe um título válido.'],
        dueDate: [DUE_DATE_PAST],
      },
    });

    expect(screen.getByLabelText('Título')).toHaveAccessibleDescription(
      /Informe um título válido\./,
    );
    expect(screen.getByLabelText('Título')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Data de vencimento')).toHaveAccessibleDescription(
      new RegExp(DUE_DATE_PAST),
    );
    expect(screen.getByLabelText('Descrição')).not.toHaveAttribute('aria-invalid');
  });

  it('disables saving while the request is in flight', async () => {
    await renderForm({ saving: true });

    expect(screen.getByRole('button', { name: /salvar/i })).toBeDisabled();
    expect(screen.getByRole('status', { name: 'Carregando' })).toBeInTheDocument();
    expect(screen.getByLabelText('Título')).toBeEnabled();
  });
});
