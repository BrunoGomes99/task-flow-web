import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

import { Select, type SelectOption } from './select';

const OPTIONS: readonly SelectOption[] = [
  { value: 'asc', label: 'Vencimento: Crescente' },
  { value: 'desc', label: 'Vencimento: Decrescente' },
];

const ARROW_DOWN = 40;
const SPACE = 32;

function pressKey(key: string, keyCode: number): void {
  const target = document.activeElement;
  if (!(target instanceof HTMLElement)) {
    throw new Error('expected a focused element');
  }

  // CDK listbox still reads keyCode. user-event leaves it at 0 in jsdom.
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  Object.defineProperty(event, 'keyCode', { get: () => keyCode });
  target.dispatchEvent(event);
}

async function renderSelect(value: string, onValue?: (value: string) => void) {
  const view = await render(Select, {
    inputs: {
      label: 'Ordenar por vencimento',
      options: OPTIONS,
      value,
    },
    on: onValue ? { valueChange: onValue } : {},
  });

  return {
    view,
    button: screen.getByRole('button', { name: /Ordenar por vencimento/ }),
  };
}

describe('Select', () => {
  it('opens rounded options in the same panel as the column filter and emits the chosen value', async () => {
    const user = userEvent.setup();
    const valueChange = vi.fn();
    const { button } = await renderSelect('asc', valueChange);

    expect(button).toHaveAccessibleName('Ordenar por vencimento, Vencimento: Crescente');
    await user.click(button);

    const listbox = await screen.findByRole('listbox', { name: /Ordenar por vencimento/ });
    expect(listbox.parentElement).toHaveClass('rounded-xl', 'border-accent-border', 'bg-surface');

    const selected = screen.getByRole('option', { name: 'Vencimento: Crescente' });
    const next = screen.getByRole('option', { name: 'Vencimento: Decrescente' });
    expect(selected).toHaveClass('rounded-lg');
    expect(next).toHaveClass('rounded-lg');
    expect(selected.querySelector('.border-accent-border')).not.toBeNull();
    expect(selected.querySelector('.bg-accent')).not.toBeNull();
    expect(next.querySelector('.border-accent-border')).not.toBeNull();
    expect(next.querySelector('.bg-accent')).toBeNull();

    await user.click(next);

    expect(valueChange).toHaveBeenCalledOnce();
    expect(valueChange).toHaveBeenCalledWith('desc');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('moves to the next option with the keyboard and selects it', async () => {
    const user = userEvent.setup();
    const valueChange = vi.fn();
    const { view, button } = await renderSelect('asc', valueChange);

    await user.click(button);
    pressKey('ArrowDown', ARROW_DOWN);
    expect(screen.getByRole('option', { name: 'Vencimento: Decrescente' })).toHaveFocus();

    pressKey(' ', SPACE);
    view.fixture.detectChanges();
    await view.fixture.whenStable();

    expect(valueChange).toHaveBeenCalledOnce();
    expect(valueChange).toHaveBeenCalledWith('desc');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
