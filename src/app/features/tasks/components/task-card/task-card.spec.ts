import { provideLocationMocks } from '@angular/common/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import type { Task, TaskStatus } from '../../models/task';
import { TaskCard } from './task-card';

@Component({ template: '' })
class TaskRouteStub {}

const NOW = new Date(2026, 10, 25, 15, 0, 0);

function hasIcon(button: HTMLElement, attribute: string): boolean {
  const svg = button.querySelector('svg');
  if (svg === null) {
    return false;
  }

  return svg.getAttributeNames().some((name) => name.toLowerCase() === attribute.toLowerCase());
}

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    title: 'Estudar Angular',
    description: 'Ler a documentação do componente.',
    status: 'pending',
    dueAt: null,
    createdAt: new Date(2026, 10, 1, 12, 0, 0),
    updatedAt: new Date(2026, 10, 1, 12, 0, 0),
    ...overrides,
  };
}

async function renderCard(
  value: Task,
  options: { pending?: boolean; onMove?: (target: TaskStatus) => void } = {},
) {
  const view = await render(TaskCard, {
    inputs: { task: value, now: NOW, pending: options.pending ?? false },
    on: options.onMove === undefined ? {} : { move: options.onMove },
    providers: [
      provideLocationMocks(),
      provideRouter([{ path: 'tasks', children: [{ path: ':id', component: TaskRouteStub }] }]),
    ],
  });
  await TestBed.inject(Router).navigateByUrl('/tasks?order=desc');
  view.fixture.detectChanges();
}

describe('TaskCard', () => {
  it('shows the title, a three-line description and Sem prazo when there is no due date', async () => {
    await renderCard(task());

    expect(screen.getByRole('heading', { name: 'Estudar Angular' })).toBeInTheDocument();
    expect(screen.getByText('Ler a documentação do componente.')).toHaveClass('line-clamp-3');
    expect(screen.getByText('Sem prazo')).toBeInTheDocument();
    expect(screen.queryByText(/atrasada/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Concluída (Travada)' })).not.toBeInTheDocument();
  });

  it('shows the due date when it is still today', async () => {
    await renderCard(task({ dueAt: new Date(2026, 10, 25, 23, 59, 59) }));

    expect(screen.getByText('25/11/2026')).toBeInTheDocument();
    expect(screen.queryByText(/atrasada/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Sem prazo')).not.toBeInTheDocument();
  });

  it('shows the due date as overdue with an icon when it is before today', async () => {
    await renderCard(task({ dueAt: new Date(2026, 10, 24, 23, 59, 59) }));

    const badge = screen.getByText('24/11/2026 (Atrasada)');
    expect(badge.querySelector('svg')).not.toBeNull();
  });

  it('shows the lock text and a delete action on a completed card', async () => {
    await renderCard(task({ status: 'completed', description: '' }));

    const locked = screen.getByRole('img', { name: 'Concluída (Travada)' });
    expect(locked).toBeInTheDocument();
    expect(locked.closest('article')).toHaveClass('cursor-not-allowed');
    expect(screen.getByRole('button', { name: 'Excluir tarefa' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Editar tarefa' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Mover para Em Andamento' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mover para Pendente' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Concluir tarefa' })).not.toBeInTheDocument();
  });

  it('offers move to In Progress and complete on a pending card', async () => {
    const user = userEvent.setup();
    const move = vi.fn();
    await renderCard(task(), { onMove: move });

    const forward = screen.getByRole('button', { name: 'Mover para Em Andamento' });
    const complete = screen.getByRole('button', { name: 'Concluir tarefa' });
    expect(hasIcon(forward, 'lucideArrowRight')).toBe(true);
    expect(hasIcon(complete, 'lucideCircleCheck')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Mover para Pendente' })).not.toBeInTheDocument();

    forward.focus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Mover para Em Andamento');
    expect(forward).toHaveAccessibleDescription('Mover para Em Andamento');

    await user.keyboard('{Enter}');
    expect(move).toHaveBeenCalledExactlyOnceWith('inProgress');
  });

  it('offers move to Pending and complete on an in-progress card', async () => {
    const user = userEvent.setup();
    const move = vi.fn();
    await renderCard(task({ status: 'inProgress' }), { onMove: move });

    const back = screen.getByRole('button', { name: 'Mover para Pendente' });
    const complete = screen.getByRole('button', { name: 'Concluir tarefa' });
    expect(hasIcon(back, 'lucideArrowLeft')).toBe(true);
    expect(hasIcon(complete, 'lucideCircleCheck')).toBe(true);
    expect(
      screen.queryByRole('button', { name: 'Mover para Em Andamento' }),
    ).not.toBeInTheDocument();

    back.focus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Mover para Pendente');

    await user.keyboard(' ');
    expect(move).toHaveBeenCalledExactlyOnceWith('pending');
  });

  it('disables move, edit and delete while a move is in flight', async () => {
    await renderCard(task(), { pending: true });

    expect(screen.getByRole('button', { name: 'Mover para Em Andamento' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Concluir tarefa' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Excluir tarefa' })).toBeDisabled();
    const edit = screen.getByRole('link', { name: 'Editar tarefa' });
    expect(edit).toHaveAttribute('aria-disabled', 'true');
    expect(edit).toHaveAttribute('tabindex', '-1');
  });

  it('links the title and the edit action to the task, keeping the board query', async () => {
    await renderCard(task());

    const href = '/tasks/task-1?order=desc';
    expect(screen.getByRole('link', { name: 'Estudar Angular' })).toHaveAttribute('href', href);
    expect(screen.getByRole('link', { name: 'Editar tarefa' })).toHaveAttribute('href', href);
    expect(screen.getByRole('button', { name: 'Excluir tarefa' })).toBeInTheDocument();
  });

  it('hides the edit action on a completed card and still links the title', async () => {
    await renderCard(task({ status: 'completed', description: '' }));

    expect(screen.getByRole('link', { name: 'Estudar Angular' })).toHaveAttribute(
      'href',
      '/tasks/task-1?order=desc',
    );
    expect(screen.queryByRole('link', { name: 'Editar tarefa' })).not.toBeInTheDocument();
  });

  it('ignores overdue on a completed card', async () => {
    await renderCard(
      task({
        status: 'completed',
        dueAt: new Date(2026, 10, 24, 23, 59, 59),
        description: '',
      }),
    );

    expect(screen.getByText('24/11/2026')).toBeInTheDocument();
    expect(screen.queryByText(/atrasada/i)).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Concluída (Travada)' })).toBeInTheDocument();
  });
});
