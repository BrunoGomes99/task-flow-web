# Phase 7 — Password Recovery

> **Development happens in steps.** Implement one step at a time, following the [step protocol](README.md#step-protocol): explain the concept, implement only the step, verify, summarize what was done, commit, and stop for review before the next step.

## Goal

A person who does not know their password can request a reset link from the login screen and, from that link, set a new password. The flow never asks for the current password and never reveals whether the e-mail has an account.

## References

- [PROJECT_SPEC.md](../PROJECT_SPEC.md): sections 4.1.8–4.1.10 (password recovery), 4.10 (feedback), 7.1 (API scope).
- [ARCHITECTURE.md](../ARCHITECTURE.md): sections 5 (HTTP and authentication) and 6 (routing).
- [ENGINEERING_GUIDELINES.md](../ENGINEERING_GUIDELINES.md): API integration, forms, accessibility.
- ADR: [0007](../adr/0007-jwt-in-local-storage-without-refresh.md) (the local session is cleared on success; there is still no refresh token).
- Planned API contract: [README.md](README.md#planned-contract-phases-7-and-8).

## Out of Scope

- Changing the password while logged in, from the profile screen or anywhere else. This phase does not ask for the current password.
- Typing a code on the page. The e-mail carries a link only.
- Telling the person whether the e-mail is registered.
- Sending the e-mail, storing the token, and deciding how long it lives. That work is specified and implemented in task-flow-api.
- Invalidating sessions on other devices. This browser clears its own session. If the API rejects the old token afterwards, the existing `401` logout already covers those devices.

## Prerequisites

- Phase 6 merged into `dev`: auth card, session store, guest guard, login notice state, form field, alert and button.

**Branch:** `feat/phase-7-password-recovery`, from `dev`.

## Decisions for This Phase

- **Two routes, one card.** `/esqueci-senha` is a guest route (`guestGuard`). `/redefinir-senha` is not: a logged-in person who opens the e-mail link stays on the reset page. Both use the auth card with the Entrar / Criar Conta nav left out of the DOM, so it is not a third tab and cannot take focus.
- **The API builds the link.** The frontend posts `{ email }` only. It does not send a return URL. The link the API puts in the e-mail is `{frontend origin}/redefinir-senha?token=`. The token stays in the query string until a successful reset, so a reload of that URL still works. It is not copied into `localStorage`.
- **Neutral success.** `POST /api/users/forgot-password` answers `200` with an empty body whether or not the account exists. The page then shows the same notice either way.
- **Notices.** Success of the reset reuses the login navigation state as `authNotice: 'passwordReset'`. The session is cleared before that navigation, so the guest guard on `/login` sees an anonymous user.
- **Contract types until the snapshot exists.** The new operations are not in `api-contract/openapi.json` yet. The auth service declares the request bodies next to the call. Step 7.6 replaces those declarations with the generated types. Until then, do not edit the generated file.

---

## Steps

### 7.1 — Auth card without the tab nav

**Goal:** recovery pages can reuse the auth card without showing Entrar / Criar Conta.

**Concepts to explain:** a component `input()` with a default value (compare with an optional parameter); why removing the nav from the DOM, rather than hiding it with CSS, keeps it out of the tab order and out of the accessibility tree.

**Deliverables:**

- `AuthCard` gains `showTabs`, default `true`. When `false`, the `<nav>` is not rendered. The logo, the subtitle and the projected content stay.
- Login and register keep the default, so their tabs do not change.

**Acceptance criteria:**

- With `showTabs` false, there is no tablist and no link named "Entrar" or "Criar Conta" inside the card.
- `/login` and `/register` still show both tabs.

**Tests:** extend `auth-card.spec.ts`.

**Commit:** `feat(auth): allow the auth card to hide its tabs`

---

### 7.2 — Forgot-password and reset-password API

**Goal:** the two HTTP calls exist, mapped at the edge, with the error code the reset page will branch on.

**Concepts to explain:** declaring a request type beside the call when the generated contract does not have the operation yet (compare with a DTO that exists before the OpenAPI snapshot is refreshed); `HttpClient` observing a `204` with `{ observe: 'response' }` or `responseType` so an empty body is success.

**Deliverables:**

- `AuthApi.requestPasswordReset(email)`: `POST /api/users/forgot-password` with `{ email }`. A `200` completes. The response body is ignored.
- `AuthApi.resetPassword({ token, password })`: `POST /api/users/reset-password` with that JSON. A `204` completes.
- Add `auth.reset_token_invalid` to `src/app/core/api/error-codes.ts`.
- Request types live next to the service, not in `src/app/core/api/api-models.ts`.

**Acceptance criteria:**

- The forgot call sends only `email`. The reset call sends only `token` and `password`.
- Neither method imports a generated type that does not exist yet.

**Tests:** extend `auth-api.spec.ts` with `HttpTestingController` (URL, body, `200` / `204`).

**Commit:** `feat(auth): add password recovery API calls`

---

### 7.3 — End the session after a successful reset

**Goal:** a successful reset always leaves this browser anonymous and opens the login notice, including when a session was already open.

**Concepts to explain:** extending the `logout` reason union; why the session must be cleared before `Router.navigate`, because `/login` runs `guestGuard` and would send an authenticated user to the board.

**Deliverables:**

- `SessionStore.logout` accepts `'passwordReset'` besides `'user'` and `'expired'`.
- That reason clears storage, state and the expiry timer, then navigates to `/login` with `{ authNotice: 'passwordReset' }`.
- Calling it while already anonymous still navigates with the notice.

**Acceptance criteria:**

- After `logout('passwordReset')`, `isAuthenticated` is false and `taskflow.session` is gone before the navigation happens.
- `logout('user')` still opens `/login` with no notice. `logout('expired')` is unchanged.

**Tests:** extend `session-store.spec.ts` for the new reason, from both an authenticated state and an anonymous state.

**Commit:** `feat(auth): end the local session after a password reset`

---

### 7.4 — Request the reset link

**Goal:** from the login form, the person can ask for the e-mail link ([PROJECT_SPEC 4.1.8](../PROJECT_SPEC.md#41-authentication)).

**Concepts to explain:** a smart page that calls an API service and stores the outcome in a signal; branching on `ApiError.status` for `429` and on field errors for `400`, leaving `5xx` and network errors to the existing toast.

**Deliverables:**

- Route `/esqueci-senha` in `auth.routes.ts`, with `guestGuard`, lazy-loading `src/app/features/auth/pages/forgot-password-page/`.
- The page uses `AuthCard` with `showTabs` false. Visible heading "Esqueci minha senha". Helper text: "Informe o e-mail da conta. Se ele existir, enviamos um link."
- One e-mail field, same validation messages as login ("O e-mail é obrigatório.", "Informe um e-mail válido."). Submit button "Enviar link", disabled while the request runs.
- A link "Voltar ao login" to `/login`.
- On `200`, the form is replaced by "Se esse e-mail tiver uma conta, enviamos um link para redefinir a senha." and "Voltar ao login". Reloading `/esqueci-senha` shows the form again.
- On `429`: the form stays, with the form-level message "Espere um pouco antes de pedir outro link." The neutral notice is not shown.
- On `400`: inline field errors. Any other `4xx`: form-level "Não foi possível enviar o link."
- On the login page, under the password field and above "Acessar Dashboard", a link "Esqueci minha senha" to `/esqueci-senha`.

**Acceptance criteria:**

- A `200` for an unknown e-mail shows the same notice as a `200` for a known one.
- The recovery page has no Entrar / Criar Conta nav.
- A logged-in user who opens `/esqueci-senha` is sent to the board.

**Tests:** `forgot-password-page.spec.ts` (validation, neutral `200`, `429`, `400`, other `4xx`) with a mocked `AuthApi`. Extend `login-page.spec.ts` for the link. A routing test shows that a logged-in session opening `/esqueci-senha` is redirected to `/tasks`.

**Commit:** `feat(auth): add the forgot-password page`

---

### 7.5 — Set the new password

**Goal:** the e-mail link opens a page that sets a new password and returns the person to login ([PROJECT_SPEC 4.1.9](../PROJECT_SPEC.md#41-authentication)).

**Concepts to explain:** reading a query parameter with `input()` bound through `withComponentInputBinding` (compare with an action parameter); a cross-field validator on a typed `FormGroup`; keeping an existing session when the token is rejected.

**Deliverables:**

- Route `/redefinir-senha` in `auth.routes.ts`, **without** `guestGuard`, lazy-loading `src/app/features/auth/pages/reset-password-page/`. The `token` query parameter is bound to the page.
- The page uses `AuthCard` with `showTabs` false. Visible heading "Redefinir senha".
- When `token` is missing or blank, do not call the API. Show a danger alert "Este link é inválido." and no password fields.
- Otherwise show "Nova senha" and "Confirmar senha". Password rules match register: required, 8 to 255 characters, with the same messages ("A senha é obrigatória.", "A senha deve conter no mínimo 8 caracteres.", "A senha deve ter no máximo 255 caracteres."). When the two values differ, the confirm field shows "As senhas não coincidem." `autocomplete="new-password"` on both.
- Submit button "Redefinir senha", disabled while the request runs. It calls `AuthApi.resetPassword` with the token from the URL and the new password.
- On `204`: `SessionStore.logout('passwordReset')`. The login page shows an info alert "Senha redefinida. Entre com a nova senha." when `authNotice` is `passwordReset`, and drops that state from history the same way it drops `registered`.
- On `400` with `code === 'auth.reset_token_invalid'`: danger alert "Este link é inválido ou expirou." The form stays. The current session, if any, stays.
- On other `400`: inline field errors via `applyServerErrors` on the password field. Any other `4xx`: form-level "Não foi possível redefinir a senha."
- The page always offers "Pedir um novo link" (`/esqueci-senha`). When `SessionStore.isAuthenticated()` is true it also offers "Voltar ao quadro" (`/tasks`); otherwise "Ir para o login" (`/login`).

**Acceptance criteria:**

- Opening the link while logged in does not redirect to the board.
- A successful reset from a logged-in session lands on `/login`, logged out, with the new notice.
- An invalid token while logged in leaves the session in place.
- A reload of a valid link still shows the form, because the token is still in the query string.

**Tests:** `reset-password-page.spec.ts` (missing token, mismatch, success calls `logout('passwordReset')`, invalid token does not call logout, other `400`). Extend `login-page.spec.ts` for the `passwordReset` notice.

**Commit:** `feat(auth): add the reset-password page`

---

### 7.6 — Contract snapshot, mocked E2E, and real E2E

**Goal:** the recovery screens are covered in Playwright, and the hand-written request types disappear once the API snapshot contains the two operations.

**This step is blocked** until task-flow-api implements [the planned contract](README.md#planned-contract-phases-7-and-8) and the frontend snapshot can be refreshed from it. Steps 7.1–7.5 can be reviewed before that. Do not start 7.6 against an API that still answers `404` for these routes.

**Concepts to explain:** refreshing `api-contract/openapi.json` and regenerating types (the Phase 1 script); why a real E2E user must register with a unique e-mail, and why the test cannot assert that an unknown e-mail was rejected.

**Deliverables:**

- Refresh the OpenAPI snapshot and `api-contract/API_REF`. Point `requestPasswordReset` and `resetPassword` at the generated types and delete the local request types from step 7.2.
- `e2e/mocked/password-recovery.spec.ts`:
  - `200` on forgot shows the neutral notice;
  - `429` shows the wait message and not the neutral notice;
  - a reset `204` reaches `/login` with "Senha redefinida. Entre com a nova senha.";
  - `400` with `auth.reset_token_invalid` shows the invalid-link alert.
- `e2e/real/password-recovery.spec.ts`: register a unique user, request a reset, open the link, set a new password, log in with it, and fail to log in with the old one. The test reads the token the way the API spec names for local development (a development mailbox or a development-only response). This frontend does not grow its own mailbox. If that API spec still does not name a way to read the token, stop this deliverable and ask; do not guess a header or a log line.
- `@axe-core/playwright` on `/esqueci-senha` and `/redefinir-senha` (with a dummy token so the form is rendered) in both themes.

**Acceptance criteria:**

- `npm run lint`, `npm test`, `npm run build` and `npm run e2e` pass.
- No auth service file still declares a substitute for a generated recovery type.

**Tests:** the E2E files above. Unit tests from earlier steps keep passing against the generated types.

**Commit:** `test(e2e): cover password recovery`

---

## Definition of Done

- [ ] All steps committed and reviewed.
- [ ] Lint, unit tests, build and E2E pass locally.
- [ ] CI green on the PR to `dev`.
- [ ] `ARCHITECTURE.md` updated: the two recovery routes, the auth card `showTabs` input, and `logout('passwordReset')`.
- [ ] `ENGINEERING_GUIDELINES.md`: Phase 7 checklist added.
- [ ] No new ADR. Clearing the local session on success stays inside [ADR 0007](../adr/0007-jwt-in-local-storage-without-refresh.md).
