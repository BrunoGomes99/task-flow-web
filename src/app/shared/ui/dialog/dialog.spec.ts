import { Dialog } from '@angular/cdk/dialog';
import { OverlayContainer } from '@angular/cdk/overlay';
import { ApplicationRef, ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { render, screen, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

import { appDialogConfig, DialogActions, DialogFrame } from './dialog';

@Component({
  selector: 'app-sample-dialog',
  imports: [DialogFrame, DialogActions],
  template: `
    <app-dialog title="Editar tarefa">
      <p>Detalhes da tarefa</p>
      <button type="button" appDialogActions>Salvar</button>
    </app-dialog>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class SampleDialog {}

@Component({
  selector: 'app-dialog-spec-host',
  template: `
    <button type="button" (click)="open()">Abrir diálogo</button>
    <p role="status">{{ status() }}</p>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class DialogSpecHost {
  private readonly dialog = inject(Dialog);
  private readonly outcome = signal<'aguardando' | 'fechado'>('aguardando');

  protected readonly status = this.outcome.asReadonly();

  open(): void {
    const ref = this.dialog.open(SampleDialog, appDialogConfig());
    ref.closed.subscribe(() => this.outcome.set('fechado'));
  }
}

describe('DialogFrame', () => {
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

  it('links the title, traps focus, and returns focus to the trigger from the close button', async () => {
    const user = userEvent.setup();
    await render(DialogSpecHost, { providers: [Dialog] });
    const trigger = screen.getByRole('button', { name: 'Abrir diálogo' });

    await user.click(trigger);
    await settle();

    const dialog = screen.getByRole('dialog', { name: 'Editar tarefa' });
    const title = within(dialog).getByRole('heading', { name: 'Editar tarefa' });
    expect(dialog).toHaveAttribute('aria-labelledby', title.id);
    expect(within(dialog).getByText('Detalhes da tarefa')).toBeInTheDocument();
    expect(dialog.closest('.app-dialog-panel')).not.toBeNull();
    expect(document.querySelector('.cdk-overlay-backdrop')).toHaveClass('bg-text/40');

    const close = within(dialog).getByRole('button', { name: 'Fechar' });
    const save = within(dialog).getByRole('button', { name: 'Salvar' });
    expect(close).toHaveFocus();

    await user.tab();
    expect(save).toHaveFocus();

    await user.tab();
    expect(close).toHaveFocus();

    await user.tab({ shift: true });
    expect(save).toHaveFocus();

    await user.click(close);
    await settle();

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('fechado');
  });

  it('cancels with Escape and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    await render(DialogSpecHost, { providers: [Dialog] });
    const trigger = screen.getByRole('button', { name: 'Abrir diálogo' });

    await user.click(trigger);
    await settle();
    expect(screen.getByRole('dialog', { name: 'Editar tarefa' })).toBeInTheDocument();

    pressEscape();
    await settle();

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('fechado');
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
