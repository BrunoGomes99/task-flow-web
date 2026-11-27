import { Dialog } from '@angular/cdk/dialog';
import { OverlayContainer } from '@angular/cdk/overlay';
import {
  ApplicationRef,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

import { ConfirmDialog, type ConfirmDialogRequest } from './confirm-dialog';

const MESSAGE =
  'Você tem certeza que deseja excluir "Pagar conta"? Esta ação não pode ser desfeita.';

@Component({
  selector: 'app-confirm-harness',
  template: `
    <button type="button" (click)="ask()">Pedir confirmação</button>
    <p role="status">{{ status() }}</p>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class ConfirmHarness {
  readonly tone = input<ConfirmDialogRequest['tone']>('default');

  private readonly confirmDialog = inject(ConfirmDialog);
  private readonly result = signal<boolean | null>(null);

  protected readonly status = computed(() => {
    const value = this.result();
    if (value === null) {
      return 'aguardando';
    }

    return value ? 'confirmado' : 'cancelado';
  });

  protected ask(): void {
    this.confirmDialog
      .open({
        title: 'Excluir tarefa',
        message: MESSAGE,
        confirmLabel: 'Excluir',
        cancelLabel: 'Cancelar',
        tone: this.tone(),
      })
      .subscribe((confirmed) => this.result.set(confirmed));
  }
}

describe('ConfirmDialog', () => {
  beforeEach(() => {
    // jsdom reports no geometry, so the CDK focus trap treats every control as hidden.
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(120);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(24);
  });

  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
    TestBed.inject(OverlayContainer).ngOnDestroy();
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  it('resolves true when the action is confirmed', async () => {
    const user = userEvent.setup();
    await render(ConfirmHarness, { providers: [Dialog] });

    await user.click(screen.getByRole('button', { name: 'Pedir confirmação' }));
    await settle();

    const dialog = screen.getByRole('alertdialog', { name: 'Excluir tarefa' });
    expect(dialog).toHaveAccessibleDescription(MESSAGE);
    expect(screen.getByRole('button', { name: 'Fechar' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Excluir' }));
    await settle();

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('confirmado');
  });

  it('resolves false when cancel is used', async () => {
    const user = userEvent.setup();
    await render(ConfirmHarness, { providers: [Dialog] });

    await user.click(screen.getByRole('button', { name: 'Pedir confirmação' }));
    await settle();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    await settle();

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('cancelado');
  });

  it('resolves false when Escape is pressed', async () => {
    const user = userEvent.setup();
    await render(ConfirmHarness, { providers: [Dialog] });

    await user.click(screen.getByRole('button', { name: 'Pedir confirmação' }));
    await settle();
    pressEscape();
    await settle();

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('cancelado');
  });

  it('focuses the cancel button when the tone is danger', async () => {
    const user = userEvent.setup();
    await render(ConfirmHarness, {
      providers: [Dialog],
      inputs: { tone: 'danger' },
    });

    await user.click(screen.getByRole('button', { name: 'Pedir confirmação' }));
    await settle();

    expect(screen.getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Excluir' })).toBeInTheDocument();
  });
});

function pressEscape(): void {
  // CDK dialog still reads keyCode. user-event leaves it at 0 in jsdom.
  const event = new KeyboardEvent('keydown', {
    key: 'Escape',
    code: 'Escape',
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(event, 'keyCode', { get: () => 27 });
  document.body.dispatchEvent(event);
}

async function settle(): Promise<void> {
  TestBed.tick();
  await TestBed.inject(ApplicationRef).whenStable();
}
