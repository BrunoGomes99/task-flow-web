# TaskFlow Web — Project Specification

This document describes the approved requirements and business rules for **TaskFlow Web**, the Angular SPA that consumes the [TaskFlow API](https://github.com/BrunoGomes99/task-flow-api). Development standards live in [ENGINEERING_GUIDELINES.md](ENGINEERING_GUIDELINES.md); the architecture is explained in [ARCHITECTURE.md](ARCHITECTURE.md); individual decisions are recorded in [adr/](adr/).

The project has two goals: deliver a working frontend, and serve as a study of Angular and frontend architecture for a developer coming from C#/.NET. Decisions should be explained, not only applied.

---

## 1. Product

TaskFlow is a task manager inspired by Trello. Each user registers, logs in, and manages **only their own tasks** on a Kanban board with three columns: Pending, In Progress and Completed.

The UI language is **Brazilian Portuguese** only (no i18n).

---

## 2. Terminology

| Term | Meaning | UI label (pt-BR) |
|------|---------|------------------|
| Task | A unit of work owned by one user | Tarefa |
| Title | The task's required name. The API field is `title`; never call it `name` in code | Título |
| Description | Optional free text of a task | Descrição |
| Due date | Optional calendar date by which the task should be done | Data de vencimento |
| Status | `pending`, `inProgress` or `completed` | Pendente, Em Andamento, Concluída |
| Board | The Kanban view with one column per status | Quadro de Tarefas |
| Column | The list of tasks of one status on the board | — |
| Locked task | A task in `completed`; it can no longer change | Concluída (Travada) |
| Overdue task | A non-completed task whose due date is before today (local date) | Atrasada |
| Summary | Count of all the user's tasks per status, ignoring filters | Resumo Geral |
| Password recovery | Setting a new password from an e-mail link, without knowing the current one. Avoid calling this "trocar senha" | Esqueci minha senha |
| Profile | The signed-in user's name, e-mail and optional photo | Perfil |
| Profile photo | The image shown in the round avatar. No photo means the initials | Foto de perfil |

---

## 3. Business Rules

### 3.1 Task fields

- **Title:** required, 3 to 200 characters.
- **Description:** optional, at most 2000 characters.
- **Due date:** optional, **date only** (no time). It can be edited and cleared.
- **Status:** always `pending` on creation; the create form has no status field.

### 3.2 Status transitions

| From | Allowed targets |
|------|-----------------|
| Pending | In Progress, Completed |
| In Progress | Pending, Completed |
| Completed | none |

- Completed is final. The frontend must prevent any change to a completed task; the backend is the final guarantee and answers `409 task.status_transition_invalid`.
- Moving a task to Completed always asks for confirmation, because it cannot be undone.
- A completed task is **read-only**: it cannot be dragged, moved, or edited. It **can be deleted**.

### 3.3 Due date semantics

- The user picks a local calendar date. The frontend sends it as **23:59:59 local time, converted to UTC** (see [ADR 0005](adr/0005-due-date-as-local-end-of-day.md)).
- A due date before today (local) is rejected, **only when the due date is created or changed**. Today is valid. An already overdue task stays editable as long as its due date is not changed.
- A task is overdue from the day after its due date, unless it is completed.
- Tasks without a due date are shown as "Sem prazo" and are always placed at the end of a column, in both sort orders.

---

## 4. Functional Requirements

### 4.1 Authentication

1. **Register** (`/register`): full name, e-mail, password (minimum 8 characters, as the API). On success, navigate to `/login` with a success message. Registration does not log in.
2. **Login** (`/login`): e-mail and password. On success, load the profile, open the board, and show the toast "Bem-vindo(a) de volta, {nome}!". Wrong credentials show a form-level message, not a toast.
3. Login and register share the same card with two tabs ("Entrar" / "Criar Conta"), but each tab is its own route. The card header shows the full logo (symbol and name) above the subtitle "Gerenciador de Tarefas no estilo Kanban".
4. **Session:** the access token is stored in `localStorage` and survives closing the tab. There is no refresh token.
5. **Expiry:** the app logs out proactively when `expiresIn` elapses, and on any `401` response. In both cases it returns to `/login` with the notice that the session expired.
6. **Logout:** client-side only (the API has no logout endpoint). The logout button lives only in the sidebar.
7. Authenticated routes redirect guests to `/login`; guest routes redirect logged users to the board. The reset-password route in item 9 is not a guest route.
8. **Forgot password** (`/esqueci-senha`): a link "Esqueci minha senha" sits under the password field on the login page, above the submit button. The page reuses the auth card **without** the Entrar / Criar Conta nav, so it is not a third tab. It asks for the e-mail only. On `200`, whether or not that e-mail has an account, the form is replaced by "Se esse e-mail tiver uma conta, enviamos um link para redefinir a senha." A `429` keeps the form and shows "Espere um pouco antes de pedir outro link." The API sends the e-mail; the link targets this SPA.
9. **Reset password** (`/redefinir-senha?token=`): opened from that e-mail, including when a session is already active. The same card, again without the tab nav, asks for the new password twice (8 to 255 characters, the same rules as register) and does not ask for the current password. Success ends the local session and opens `/login` with "Senha redefinida. Entre com a nova senha." An invalid or expired token keeps any existing session and shows "Este link é inválido ou expirou."
10. Password recovery is not available as a tab, and it is not a way to change the password of the current session from inside the dashboard.

### 4.2 Board

1. Three columns: Pendente, Em Andamento, Concluída (Travada). The Completed column header has a tooltip explaining that completed tasks are locked.
2. Each column loads its tasks independently with its own pagination (API `PageSize` max 20) and **infinite scroll inside the column** (see [ADR 0003](adr/0003-board-loads-each-column-independently.md)).
3. Each column header shows its count, taken from the API `totalCount` and adjusted locally after changes.
4. Empty column state: "Nenhuma tarefa nesta coluna".

### 4.3 Filters and sorting

1. Two separate text filters: title contains, description contains. Both are combined with AND, as the API does.
2. Status filter is a **multi-select** that shows or hides columns. All three are selected by default; the last selected status cannot be unselected.
3. Sorting by due date: "Crescente" (default) or "Decrescente". There is no "no sorting" option.
4. Filters and sorting live in the URL query string, so they survive reloads and can be shared (see [ADR 0004](adr/0004-url-is-the-source-of-truth-for-board-filters.md)). Text filters are debounced.

### 4.4 Task card

1. Shows title, description preview, due date badge ("dd/MM/yyyy", "Sem prazo", or the date with "(Atrasada)" in red).
2. Quick action icons on non-completed cards:
   - Pending: move to In Progress.
   - In Progress: move to Pending.
   - Both: complete (asks for confirmation).
   - Edit and delete.
3. Completed cards show a lock icon and only the delete action.
4. Clicking the title opens the task dialog.

### 4.5 Task dialog (create, view, edit)

1. Create opens at `/tasks/new`; an existing task opens at `/tasks/:id`. Both are dialogs over the board, which stays visible behind.
2. Fields: title (with counter `n / 200`), description (with counter `n / 2000`), due date (date picker, clearable).
3. Non-completed tasks open in edit mode; completed tasks open read-only with a locked notice.
4. The edit dialog has a "Mover para..." menu with the valid status transitions.
5. Validation errors appear inline under each field, including `400` validation errors returned by the API.

### 4.6 Status change

1. By drag-and-drop between columns (mouse and touch), by the card quick icons, or by the "Mover para..." menu.
2. Updates are **optimistic**: the card moves immediately; if the API fails, it returns to its original column and position, and an error toast is shown (see [ADR 0008](adr/0008-optimistic-moves-and-card-placement.md)).
3. Card placement until the next reload:
   - A **created** card appears at the top of the Pending column.
   - A **dragged** card stays exactly where it was dropped.
   - A card moved by **icon or menu** (no drop position) appears at the top of the target column.
   - Column counters update immediately in all cases.
4. Dropping on Completed asks for confirmation. Cancelling returns the card to its origin.
5. A drop in the same column reorders that column only. It does not call the API and does not change the counter. The due-date sort applies again when the order filter changes, or on the next reload.

### 4.7 Delete

Always asks for confirmation: "Você tem certeza que deseja excluir "{título}"? Esta ação não pode ser desfeita."

### 4.8 Sidebar

1. The TaskFlow wordmark (name-only logo) at the top, with the "WORKSPACE" badge below it.
2. User card: avatar (initials, or the profile photo when there is one), name, e-mail, total "Suas Tarefas", and an "Editar perfil" link to the profile screen (section 4.11).
3. "Resumo Geral": count per status, from the API summary endpoint, **ignoring filters**.
4. Logout button ("Sair da Conta").
5. On small screens the sidebar collapses and opens from a menu button.

### 4.9 Theme

1. Light and dark themes. The default follows the operating system (`prefers-color-scheme`); the user's choice is saved in `localStorage`.
2. The toggle is available on the auth screens and in the board header. Toggling shows no toast.

### 4.10 Feedback

- **Success toasts:** welcome after login, task created, task updated, task deleted, task completed, profile updated ("Perfil atualizado.").
- **Login notices** (info alert on `/login`, not a toast): account registered, session expired, password redefined.
- **Error toasts:** unexpected errors (network, `5xx`, failed optimistic updates, task not found).
- **Inline errors:** field validation, wrong credentials, e-mail already in use, password-recovery failures (`429`, invalid or expired link, mismatched confirmation), profile validation.

### 4.11 Profile

1. **Edit profile** (`/perfil`) opens inside the authenticated shell, from "Editar perfil" on the user card. The sidebar stays visible. "Voltar ao quadro" goes to `/tasks` with the default filters.
2. The e-mail is shown and cannot be edited. The name is required, at most 255 characters, and trimmed on save — the same rules as register.
3. **Photo.** "Escolher foto" accepts a JPEG, PNG or WebP of at most 5 MB (5 × 1024 × 1024 bytes). The file opens a crop dialog with a circular guide and zoom. Confirming produces the image that will be saved; cancelling changes nothing. "Remover foto" returns the avatar to initials. The sidebar keeps the previous name and photo until the save succeeds.
4. **Salvar** is disabled when nothing changed. It sends the name and, when needed, the new photo or the removal, in one request. Success shows the toast "Perfil atualizado." and stays on the page.

---

## 5. Non-Functional Requirements

- **Devices:** desktop first, usable on tablet and phone (collapsible sidebar, touch drag-and-drop).
- **Browsers:** evergreen browsers (latest Chrome, Edge, Firefox, Safari), per Angular defaults.
- **Accessibility:** keyboard navigation, visible focus, labels and ARIA, WCAG AA contrast in both themes. Drag-and-drop always has a keyboard alternative (quick icons and "Mover para...").
- **Security:** no secrets in the frontend; the token is only sent to the TaskFlow API.
- **Rendering:** client-side SPA only, no SSR.

---

## 6. Visual Identity

The Figma Make prototype in [design/](design/) (screenshots and `taskflow_dashboard.tsx`) is a **visual reference only**. When it diverges from this document, **this document wins**. Divergences not covered here must be discussed before implementation.

- **Light palette:** `#efeaf4` (page, sidebar, columns, filters and fields), `#cfc2e5` (header, task cards, dialogs and the auth card), `#d9d1e2` (board gutter and the WORKSPACE chip), `#e2c2c6` (general borders), `#a42cf6` (sidebar edge, sidebar card borders, the profile divider, the filter bar edge, filter fields, the theme toggle, the due-date chip, the task-card outline and divider, the lock icon, the completed-column tooltip, the header edge, dialog borders except the delete button, and the login and register cards and their fields), `#2f242c` (text), `#502274` (secondary text), `#a42cd6` (primary buttons). Accent text, icons and the focus ring use `#5e1884`, because `#a42cd6` is 3.20:1 on `#cfc2e5`. Danger text is `#7c1010` (6.45:1 on `#cfc2e5`).
- **Dark palette** (from [dashboard-dark-v2.png](design/dashboard-dark-v2.png) and [login-dark-v2.png](design/login-dark-v2.png)): `#191d34` (page, sidebar, auth card, fields), `#22224a` (auth tab track), `#000000` (board column area and the WORKSPACE badge), `#38216a` (header, task cards, dialogs), `#8550d0` (borders), `#f7f4fc` (text), `#a596ba` (secondary text), `#9b23e7` (primary buttons and accent fills), `#c4aedb` (accent text and icons), `#d68396` (danger), `#520509` (overdue badge).
- **Contrast rule:** in the dark theme, accent **text and icons** use `#c4aedb`, because `#9b23e7` is 2.99:1 on the page. `#9b23e7` stays on buttons with white text (5.54:1). The reference border `#7c43cc` is 2.79:1 on the page, so borders use `#8550d0` (3.20:1). The reference overdue rose `#ca6079` is 3.63:1 on the surface, so danger text uses `#d68396` (4.73:1 on the surface, 5.96:1 on the page). Secondary text `#a596ba` clears 4.5:1 on both. The overdue badge is the same in both themes: `#520509` fill, `#d68396` text and border (5.45:1).
- **Status colors** are the same in both themes. Pending `#c179b9`, in progress `#f5a623` and completed `#3dd68c` color the column border, the column title, the column dot and the sidebar dot. The column count uses that color as its fill. The requested badge text (`#5b2a55`, `#704810`, `#14613c`) is 3.51:1, 3.95:1 and 3.99:1 on those fills, so the text is `#421e3d` (4.51:1), `#64400e` (4.54:1) and `#125837` (4.52:1). On the light page `#efeaf4` the title colors are 2.64:1, 1.71:1 and 1.58:1; they stay, so a status does not change color with the theme. The accessibility check ignores those three titles.
- **Red** is reserved for danger and errors: delete actions and dialog, error messages and toasts, overdue tasks, and the logout button. It is always paired with an icon and explicit text.
- **Logout** is a filled button, as in [dashboard-dark-v2.png](design/dashboard-dark-v2.png): `#721731` fill, `#bd374f` border (lighter red, 3.02:1 on the dark sidebar), white label (11.16:1 on the fill). Hover moves the fill to `#a32c44`. It still only ends the session on the client.
- **Toasts** use the same colors in both themes. Error toasts use the logout fill `#721731`, the border `#bd374f` and white text. Success and welcome toasts use white text. The requested success fill `#3dd68c` is 1.88:1 with white, so the fill is `#268557` (4.59:1) and `#3dd68c` is the lighter border.
- **Logo:** the originals, with transparent backgrounds, are in [design/](design/):
  - `logo-taskflow.png` is the full logo (symbol and name), used on the auth card.
  - `logo-taskflow-titulo.png` is the wordmark (name only), used at the top of the sidebar.
  - The symbol alone (infinity and check mark) is cropped from the full logo and used as the favicon and in the mobile header.
  - The logo colors, including the pink check mark, are a brand asset and do not follow the palette rule.
  - If the wordmark is not legible on the dark sidebar (`#191d34`), the fix (a light variant or a different background) must be discussed before being applied.
- Icons: Lucide, as in the prototype.
- Color changes beyond the prototype must be discussed before being applied.
- The prototype's "Preencher dados de teste (demo@taskflow.com)" button is not part of the product.

---

## 7. Backend Dependencies

These API changes are specified and implemented **in the task-flow-api repository, before frontend development starts**:

1. Endpoint returning the count of the user's tasks per status, ignoring filters.
2. `PUT /api/tasks/{id}` accepts `dueDate`, allowing it to be changed and cleared.
3. `POST /api/tasks` no longer accepts `status`; tasks are always created as Pending.
4. Tasks without a due date are sorted last, in both orders.
5. A due date in the past is rejected when it is created or changed.
6. The due reminder e-mail shows the due date in the `America/Sao_Paulo` time zone instead of UTC.
7. The OpenAPI document represents enums as camelCase strings, matching the JSON the API returns.

### 7.1 Phases 7 and 8

These are **not** implemented yet. The list is the scope TaskFlow Web depends on. The API specification and the implementation stay in task-flow-api. Frontend steps mock this contract until `api-contract/openapi.json` includes it. The real E2E step of each phase waits for that.

1. `POST /api/users/forgot-password` with `{ email }` answers `200` with an empty body when the address is valid, whether or not an account exists. `400` is validation. `429` means the client must wait. The API sends the e-mail. The link points at `{frontend origin}/redefinir-senha?token=` and is built by the API. The request does not carry a return URL.
2. `POST /api/users/reset-password` with `{ token, password }` answers `204` on success. An unknown, used or expired token is `400` with `extensions.code = auth.reset_token_invalid`. Password validation is a `400` with field errors. How long the token lives, and whether other sessions die, is decided in the API repo.
3. `GET /api/users/me` gains `avatarUrl: string | null`. `null` means no photo. A non-null URL must load in an `<img>` without the `Authorization` header, and must change when the photo changes.
4. `PATCH /api/users/me` accepts `multipart/form-data` with `name` (required), an optional JPEG file part `avatar`, and an optional `removeAvatar=true`. The two optional parts are never sent together; a body that has both is `400`. Success is `200` with the updated profile, including `avatarUrl`. The file the client sends is already a 512×512 JPEG.

---

## 8. Phases

Each phase from 1 to 8 has an implementation spec in [specs/](specs/README.md), split into steps that are implemented, explained, committed and reviewed one at a time.

| Phase | Scope |
|-------|-------|
| 0 — Backend prerequisites | Section 7, items 1–7, in task-flow-api (done). Section 7.1 is still open |
| 1 — Setup | Angular workspace, tooling, theme tokens, CI, OpenAPI types, docs |
| 2 — Authentication | Login, register, session, guards, interceptors |
| 3 — Shell | Layout, sidebar, header, theme toggle, toasts |
| 4 — Board | Columns, pagination, filters, sorting, summary |
| 5 — Task dialog | Create, view, edit, delete |
| 6 — Status changes | Drag-and-drop, quick icons, "Mover para...", optimistic updates |
| 7 — Password recovery | "Esqueci minha senha" on the login screen, e-mail link, set a new password |
| 8 — Profile | Edit name and photo inside the dashboard, with a circular crop |
| Future — Deployment | Hosting on Cloudflare Pages and production CORS in the API |

---

## 9. Out of Scope

- Refresh tokens and server-side logout.
- Changing the password while logged in. Recovery does not ask for the current password.
- Changing the e-mail.
- Cropping a saved profile photo again without choosing a new file.
- Saving a custom card order on the server (the API has no position field). A same-column drop lasts only until the next reload or filter change.
- Real-time updates between tabs or devices.
- SSR, i18n, offline support.
- Deployment (future phase).

---

## 10. Document History

- **2026-12-03:** Password recovery (section 4.1) and profile editing (section 4.11). The API scope for both is section 7.1; the API specs stay in task-flow-api.
- **2026-12-01:** A same-column drop reorders locally and is not saved. The order filter and a reload restore the server order.
- **2026-11-16:** Phase 0 marked as done; phase specs linked in section 8.
- **2026-11-13:** Added the TaskFlow logo: full logo on the auth card, wordmark in the sidebar, symbol as favicon and mobile header icon.
- **2026-11-12:** Initial specification, consolidated from the requirements discussion, the prototype review, and the architecture decisions.
