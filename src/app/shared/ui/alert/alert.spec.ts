import { render, screen } from '@testing-library/angular';

import { Alert } from './alert';

describe('Alert', () => {
  it('announces an info notice as status', async () => {
    await render('<app-alert variant="info">Conta criada com sucesso.</app-alert>', {
      imports: [Alert],
    });

    expect(screen.getByRole('status')).toHaveTextContent('Conta criada com sucesso.');
  });

  it('paints an error notice with the error-toast red and keeps it a status', async () => {
    await render(
      '<app-alert variant="error">Sua sessão expirou. Faça login novamente.</app-alert>',
      {
        imports: [Alert],
      },
    );

    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('Sua sessão expirou. Faça login novamente.');
    expect(notice).toHaveClass('bg-logout', 'border-logout-border', 'text-white');
  });

  it('announces a danger message as an alert', async () => {
    await render('<app-alert variant="danger">E-mail ou senha inválidos.</app-alert>', {
      imports: [Alert],
    });

    expect(screen.getByRole('alert')).toHaveTextContent('E-mail ou senha inválidos.');
  });
});
