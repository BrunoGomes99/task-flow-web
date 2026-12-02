import { CdkDrag, CdkDropList } from '@angular/cdk/drag-drop';
import { type ComponentRef, Component } from '@angular/core';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

import type { Task, TaskStatus } from '../../models/task';
import { BoardColumn } from './board-column';

@Component({ template: '' })
class TaskRouteStub {}

const columnProviders = [
  provideRouter([{ path: 'tasks', children: [{ path: ':id', component: TaskRouteStub }] }]),
];

const NOW = new Date(2026, 10, 25, 15, 0, 0);
const LOCKED_HINT = 'Tarefas concluídas ficam travadas e não podem ser editadas nem movidas.';

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    title: 'Estudar Angular',
    description: 'Ler a documentação.',
    status: 'pending',
    dueAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

async function renderColumn(
  overrides: {
    status?: TaskStatus;
    tasks?: readonly Task[];
    count?: number;
    loading?: boolean;
    error?: boolean;
  } = {},
  onRetry?: (value: void) => void,
) {
  await render(BoardColumn, {
    providers: columnProviders,
    inputs: {
      status: overrides.status ?? 'pending',
      tasks: overrides.tasks ?? [],
      count: overrides.count ?? 0,
      now: NOW,
      loading: overrides.loading ?? false,
      error: overrides.error ?? false,
    },
    on: onRetry ? { retry: onRetry } : {},
  });
}

describe('BoardColumn', () => {
  it('shows the status label, the total count and the tasks', async () => {
    await renderColumn({ tasks: [task()], count: 8 });

    expect(screen.getByRole('heading', { name: 'Pendente' })).toBeInTheDocument();
    expect(screen.getByText('8')).toBeInTheDocument();
    expect(screen.getByRole('list')).toBeInTheDocument();
    expect(screen.getByText('Estudar Angular')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Informações sobre tarefas concluídas' }),
    ).not.toBeInTheDocument();
  });

  it('shows the empty state when the column has no tasks', async () => {
    await renderColumn();

    expect(screen.getByText('Nenhuma tarefa nesta coluna')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('shows an error state and emits retry', async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    await renderColumn({ status: 'inProgress', error: true }, retry);

    expect(screen.queryByText('Nenhuma tarefa nesta coluna')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('shows a loading skeleton instead of the empty state', async () => {
    await renderColumn({ loading: true });

    expect(screen.getByRole('status', { name: 'Carregando tarefas' })).toBeInTheDocument();
    expect(screen.queryByText('Nenhuma tarefa nesta coluna')).not.toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('accepts only a valid transition and disables dragging while locked or moving', async () => {
    const free = task({ id: 'free', title: 'Livre' });
    const moving = task({ id: 'moving', title: 'Em voo' });
    const locked = task({ id: 'locked', status: 'completed', title: 'Travada' });
    const view = await render(BoardColumn, {
      providers: columnProviders,
      inputs: {
        status: 'pending',
        tasks: [free, moving, locked],
        count: 3,
        now: NOW,
        pendingTaskIds: new Set([moving.id]),
      },
    });

    const dropList = view.fixture.debugElement
      .query(By.directive(CdkDropList))
      .injector.get(CdkDropList);
    expect(
      dropList.enterPredicate(
        { data: free } as CdkDrag<Task>,
        { data: 'inProgress' } as CdkDropList<TaskStatus>,
      ),
    ).toBe(true);
    expect(
      dropList.enterPredicate(
        { data: locked } as CdkDrag<Task>,
        { data: 'pending' } as CdkDropList<TaskStatus>,
      ),
    ).toBe(false);

    const drags = view.fixture.debugElement
      .queryAll(By.directive(CdkDrag))
      .map((element) => element.injector.get(CdkDrag));
    expect(drags.map((drag) => drag.disabled)).toEqual([false, true, true, true]);
    expect(drags[0]?.dragStartDelay).toEqual({ touch: 200, mouse: 0 });
    const tail = drags[3];
    expect(tail?.data).toBeUndefined();
    expect(tail?.element.nativeElement).toHaveAttribute('aria-hidden', 'true');
    expect(tail?.element.nativeElement).toHaveClass('flex-1');
  });

  it('explains that completed tasks stay locked', async () => {
    const user = userEvent.setup();
    await renderColumn({ status: 'completed', count: 1, tasks: [task({ status: 'completed' })] });

    const info = screen.getByRole('button', { name: 'Informações sobre tarefas concluídas' });
    await user.click(info);

    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent(LOCKED_HINT);
    expect(tooltip.querySelector('p')).toHaveClass('border-accent-border');
    expect(info).toHaveAccessibleDescription(LOCKED_HINT);
  });

  it('loads the next page when the bottom sentinel intersects and shows a loading indicator', async () => {
    FakeIntersectionObserver.instances = [];
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);

    try {
      const loadMore = vi.fn();
      const view = await render(BoardColumn, {
        providers: columnProviders,
        inputs: {
          status: 'pending',
          tasks: [task()],
          count: 45,
          now: NOW,
          hasMore: true,
        },
        on: { loadMore },
      });

      activeObservers()[0]?.intersect(true);
      expect(loadMore).toHaveBeenCalledOnce();
      expect(screen.getByText('Estudar Angular')).toBeInTheDocument();

      setInput(view.fixture.componentRef, 'loadingMore', true);
      view.fixture.detectChanges();
      await view.fixture.whenStable();

      expect(screen.getByRole('status')).toHaveTextContent('Carregando mais...');
      expect(screen.getByText('Estudar Angular')).toBeInTheDocument();
      expect(activeObservers()).toHaveLength(0);

      setInput(view.fixture.componentRef, 'loadingMore', false);
      setInput(view.fixture.componentRef, 'hasMore', false);
      view.fixture.detectChanges();
      await view.fixture.whenStable();

      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(activeObservers()).toHaveLength(0);
      expect(loadMore).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('projects the bottom sentinel', async () => {
    await render(
      `
        <app-board-column [status]="status" [tasks]="tasks" [count]="count" [now]="now">
          <div data-testid="sentinel"></div>
        </app-board-column>
      `,
      {
        imports: [BoardColumn],
        providers: columnProviders,
        componentProperties: {
          status: 'pending' as const,
          tasks: [] as Task[],
          count: 0,
          now: NOW,
        },
      },
    );

    expect(screen.getByTestId('sentinel')).toBeInTheDocument();
  });
});

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];

  disconnected = false;
  readonly observed: Element[] = [];

  private readonly callback: IntersectionObserverCallback;

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    FakeIntersectionObserver.instances.push(this);
  }

  observe(target: Element): void {
    this.observed.push(target);
  }

  unobserve(target: Element): void {
    const index = this.observed.indexOf(target);
    if (index >= 0) {
      this.observed.splice(index, 1);
    }
  }

  disconnect(): void {
    this.disconnected = true;
    this.observed.length = 0;
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  intersect(isIntersecting: boolean): void {
    const entries = this.observed.map((target) => ({
      time: 0,
      target,
      isIntersecting,
      intersectionRatio: isIntersecting ? 1 : 0,
      boundingClientRect: target.getBoundingClientRect(),
      intersectionRect: target.getBoundingClientRect(),
      rootBounds: null,
    }));
    this.callback(entries, this as unknown as IntersectionObserver);
  }
}

function activeObservers(): FakeIntersectionObserver[] {
  return FakeIntersectionObserver.instances.filter((observer) => !observer.disconnected);
}

function setInput(componentRef: ComponentRef<BoardColumn>, name: string, value: boolean): void {
  componentRef.setInput(name, value);
}
