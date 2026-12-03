# TaskFlow Web — Architecture

This document explains the architecture of the TaskFlow SPA and how its parts fit together. It describes the **current** architecture; update it whenever the architecture changes. The reasons behind individual decisions are in [adr/](adr/).

> **Status (2026-12-02):** Phases 1 to 6 are in place. The board loads each visible column on its own, with filters in the URL. Tasks are created, edited and deleted in a dialog over the board. Status changes are optimistic, with per-task rollback, quick icons, the "Mover para..." menu and drag-and-drop. A `401` logs the user out only when the request carried the session token, and the "account created" and "session expired" notices travel in the router navigation state. Global error toasts opt out with `SKIP_ERROR_TOAST`. The CI follow-up (no frontend compose override; Firefox and WebKit only on manual dispatch) stays in [ADR 0009](adr/0009-hybrid-e2e-against-real-api.md).

---

## 1. Overview

TaskFlow Web is a client-side Angular 22 SPA. It talks only to the TaskFlow REST API, authenticates with a JWT, and keeps state in signal-based stores.

```mermaid
flowchart LR
  Browser["Browser (Angular SPA)"] -->|"HTTPS + Bearer JWT"| Api["TaskFlow API (ASP.NET Core)"]
  Api --> Mongo[(MongoDB)]
  Api --> Redis[(Redis)]
```

For a .NET developer, the layers map roughly like this:

| Frontend | Backend analogy |
|----------|-----------------|
| Page (smart) component | Controller: receives input, calls use cases, returns a view |
| Presentational component | Razor partial / view component with only a model |
| Feature store | Application service holding state, with commands and queries |
| API service + mapper | Repository / HTTP client adapter, mapping DTOs to domain models |
| Interceptor | Middleware / `DelegatingHandler` |
| Guard | Authorization filter |
| `inject()` and providers | Dependency injection container |
| Signal | Observable property with automatic dependency tracking |

---

## 2. Layers and Folders

```text
src/app/
  core/                     App-wide singletons, loaded once
    api/                    Generated OpenAPI types, ApiError, base URL
    auth/                   Session store, auth API, interceptors, guards
    layout/                 Shell: sidebar, header
    theme/                  Theme store (light/dark)
    notifications/          Toast store and outlet
    task-summary/           Summary API and store (count per status, unfiltered)
  shared/                   Reusable, app-agnostic
    ui/                     Button, form field, dialog, confirm dialog, toast,
                            tooltip, multi-select, select, avatar, badge
    utils/                  Date utilities, validators
  features/
    auth/
      pages/                Login, register
    tasks/
      data-access/          Tasks API, mappers, board store
      models/               Task, TaskStatus, BoardFilters
      pages/                Board page, task dialog route
      components/           Column, card, filters bar, task form
api-contract/
  openapi.json              Versioned snapshot of the API contract
  API_REF                   task-flow-api commit/tag the snapshot came from
e2e/
  real/                     Flows against the real API
  mocked/                   Edge cases with mocked network
```

`core/api` has the generated types, `ApiError`, the error interceptor and the error codes. `core/auth` has the session store, the auth API and mappers, the auth interceptor and the guards. `core/theme` has the theme store and toggle. `core/notifications` has the toast store, the outlet mounted in the app root, and `SKIP_ERROR_TOAST`. `core/layout` has the shell, header and sidebar. `core/task-summary` has the summary API and store. `features/auth` has the login and register pages. `shared/ui` has the button, form field, alert, toast, avatar, tooltip, badge, multi-select, select, infinite scroll, dialog, confirm dialog and menu. `shared/utils` has `applyServerErrors`, the date helpers and the due-date validator. `features/tasks` has the board, the task dialog and the status moves. `e2e/real` covers register, login, the shell, the board, the task dialog and status changes. `e2e/mocked` covers the expired session, the guards, summary failures, long columns, dialog errors, move failures and axe on the main screens in both themes.

### Dependency rules

```mermaid
flowchart TD
  Features[features] --> Core[core]
  Features --> Shared[shared]
  Core --> Shared
```

- `shared` knows nothing about TaskFlow; it could move to another app.
- Features never import each other. Anything two features need goes to `core` (app-wide state) or `shared` (generic UI/utilities).
- Inside a feature: `pages` → `components` and `data-access`; `components` are presentational and import only `models` and `shared`.

---

## 3. Components

```mermaid
flowchart TD
  Shell[ShellComponent] --> Sidebar[Sidebar]
  Shell --> Header[Header]
  Shell --> BoardPage["BoardPage (smart)"]
  BoardPage --> FiltersBar["FiltersBar (presentational)"]
  BoardPage --> Column["BoardColumn x3 (presentational)"]
  Column --> Card["TaskCard (presentational)"]
  BoardPage --> TaskDialog["TaskDialog route (smart)"]
  TaskDialog --> TaskForm["TaskForm (presentational)"]
  BoardPage -.-> BoardStore[BoardStore]
  Sidebar -.-> SummaryStore[SummaryStore]
  Sidebar -.-> SessionStore[SessionStore]
```

Solid arrows are template composition; dotted arrows are injection. Only smart components (and the shell) inject stores. Presentational components receive data through `input()` and report intent through `output()`; this keeps them trivially testable.

---

## 4. State

Each store is an injectable service with private writable signals, public read-only signals, and command methods. There is no state library ([ADR 0001](adr/0001-signal-stores-without-state-library.md)).

| Store | Scope | Holds |
|-------|-------|-------|
| `SessionStore` | root | Token, expiry, profile, logout timer |
| `ThemeStore` | root | Current theme, persistence |
| `ToastStore` | root | Visible toasts |
| `BoardStore` | board route | Per-column items, page, total, loading, `hasMore`, pending moves |
| `SummaryStore` | root (`core/task-summary/`) | Count per status (unfiltered) |

`SummaryStore` lives in `core`, not in the tasks feature: the sidebar (`core/layout/`) reads it and the board refreshes it, and `core` must not import `features`. The shell calls `load()` when it is created, so a new visit never shows the previous user's counts. `refresh()` reloads without clearing the current numbers.

### Board data flow

The URL is the source of truth for filters ([ADR 0004](adr/0004-url-is-the-source-of-truth-for-board-filters.md)). The board page reads the query string, normalizes invalid values with `replaceUrl: true`, and calls `BoardStore.connect(filters)` once. The store debounces that signal by 300 ms, compares it by value, and reloads page 1 of every visible column, cancelling outdated requests with `switchMap`. Text filter changes also navigate with `replaceUrl: true`. Default values are omitted from the URL. Each visible column queries the API with its own status and page ([ADR 0003](adr/0003-board-loads-each-column-independently.md)).

```mermaid
flowchart LR
  User -->|"types / selects"| FiltersBar
  FiltersBar -->|"filtersChange"| BoardPage
  BoardPage -->|"router.navigate"| Url[URL]
  Url -->|"query params"| BoardPage
  BoardPage -->|"connect(filters)"| BoardStore
  BoardStore -->|"debounce + switchMap"| TasksApi[TasksApi]
  TasksApi -->|"GET /api/tasks?status=..."| Api[TaskFlow API]
  TasksApi -->|"DTO to Task"| BoardStore
  BoardStore -->|"computed signals"| Columns[BoardColumn x3]
```

Query parameters: `title`, `description`, `status` (comma-separated visible statuses), `order` (`asc` | `desc`).

### Task dialog

`/tasks/new` and `/tasks/:id` are child routes of the board, so the board stays mounted and shares the route-scoped `BoardStore`. `TaskDialogPage` opens a CDK dialog on init and, on close, returns to `/tasks` keeping the query string.

Creating a task calls `POST /api/tasks`, then `GET /api/tasks/{id}`, then `addCreatedTask`. The card is inserted at the top of Pending and that counter increases by one, even when the column is sorted descending ([ADR 0008](adr/0008-optimistic-moves-and-card-placement.md)). If Pending is hidden, or the task does not match the current title and description filters, the card is not inserted; the success toast still shows. Editing calls `replaceTask`, which updates the card in place and keeps its position.

### Optimistic status change

```mermaid
sequenceDiagram
  participant U as User
  participant B as BoardPage
  participant S as BoardStore
  participant A as TasksApi
  U->>B: drop card on another column
  B->>S: moveTask(id, target, index)
  S->>S: remember this card, move it, adjust counters
  S->>S: add id to pendingTaskIds
  S->>A: PATCH /api/tasks/{id}/status
  alt success
    A-->>S: 204
    S->>S: clear pending, refresh summary, success toast if completed
  else failure
    A-->>S: ApiError
    S->>S: restore that card only, or remove it on 404
    S->>S: clear pending, error toast
  end
```

Rollback restores only the moved card: its original column, original index and the counters of the columns involved. Restoring a snapshot of the whole board would also undo another card whose move succeeded in the meantime. While the id is in `pendingTaskIds`, that card's actions and drag are disabled, so a card has only one move in flight. `PATCH` is sent with `SKIP_ERROR_TOAST`. A move that `canMove` forbids never calls the API. Success refreshes the summary and toasts "Tarefa concluída." when the target is Completed. A `409` with `task.status_transition_invalid` toasts "Esta mudança de status não é permitida." A `404` removes the card and toasts "Tarefa não encontrada." Any other failure toasts "Não foi possível mover a tarefa. Tente novamente."

Moving a card changes the server-side offsets of the columns involved. The next page of one of those columns may skip or repeat a task until the next reload or filter change. Repeats are removed by the de-duplication already applied when a page is appended. Skips stay until that reload. When the target status is hidden by the filter, the card leaves its column and the hidden column is left untouched; it reloads when shown again.

Moving to Completed opens a confirm dialog before `moveTask` runs ([ADR 0008](adr/0008-optimistic-moves-and-card-placement.md)).

A drop in the same column calls `reorderTask(id, index)`. The store moves the card inside that column's items and does not call the API or change the counter. Changing filters, including the due-date order, reloads the column and replaces that local order.

---

## 5. HTTP and Authentication

```mermaid
flowchart LR
  Service[API service] --> AuthInt[authInterceptor]
  AuthInt -->|"adds Bearer token"| ErrInt[errorInterceptor]
  ErrInt --> Backend[TaskFlow API]
  ErrInt -->|"ProblemDetails to ApiError"| Service
  ErrInt -->|"401 with Authorization"| Session["SessionStore.logout('expired')"]
  ErrInt -->|"status 0 or 5xx"| Toasts[ToastStore]
```

- Types are generated from `api-contract/openapi.json` ([ADR 0006](adr/0006-api-types-from-versioned-openapi-snapshot.md)); API services map DTOs to models.
- The session is kept in `localStorage` under `taskflow.session` as `{ accessToken, expiresAt }` ([ADR 0007](adr/0007-jwt-in-local-storage-without-refresh.md)): on login the store saves the token and `expiresAt = now + expiresIn`, schedules a logout at `expiresAt`, and loads the profile. The profile is not stored; startup reloads it with `GET /api/users/me`.
- On startup, a stored, non-expired session is restored. A session whose `expiresAt` is already past is discarded, with no notice. A `401` on an authenticated request, including a rejected token while restoring the profile, calls `logout('expired')`.
- A `401` logs the user out only when that request carried the session token. `POST /api/users/login` answers `401` for wrong credentials, and that response stays a form error.
- Unexpected failures become error toasts. Status `0` shows "Não foi possível conectar ao servidor." Status `5xx` shows "Ocorreu um erro inesperado. Tente novamente." A request opts out with the `SKIP_ERROR_TOAST` `HttpContextToken` when its caller shows a more specific message. `4xx` responses are not toasted; the caller handles them.
- `logout('expired')` opens `/login` with navigation state `{ authNotice: 'sessionExpired' }`. Successful registration opens `/login` with `{ authNotice: 'registered' }` and does not log in. The login page shows the notice once and removes it from history, so a reload or a shared link does not show it again.
- Guards: `authGuard` protects the board; `guestGuard` keeps logged users away from `/login` and `/register`.
- In development, the Angular dev server proxies `/api` to the local API, so CORS is not involved.

---

## 6. Routing

| Route | Component | Guard |
|-------|-----------|-------|
| `/login` | Login page | guest |
| `/register` | Register page | guest |
| `/tasks` | Shell + board | auth |
| `/tasks/new` | Task dialog (create), child of `/tasks` | auth |
| `/tasks/:id` | Task dialog (view/edit), child of `/tasks` | auth |
| `/` (empty path) | redirect to `/tasks` | — |

Feature routes are lazy-loaded. The task dialog is a child route, so the board stays rendered behind it and the dialog can be opened by URL.

---

## 7. Theming

Design tokens (palette and semantic colors such as `--color-accent-text` or `--color-danger`) are CSS custom properties defined per theme. Tailwind utilities reference the tokens, so components never contain raw colors. A small inline script in `index.html` sets the `dark` class on `<html>` before Angular boots, using the saved choice or `prefers-color-scheme`.

Dark values follow `docs/design/dashboard-dark-v2.png` and `login-dark-v2.png`. The page, the sidebar and the auth card use `#191d34`. The header, task cards and dialogs use `#38216a`. In the light theme the page, the sidebar, the columns and the filters use `#efeaf4`. The header, the task cards, the dialogs and the auth card use `#cfc2e5`. The board gutter uses `#d9d1e2`. The sidebar edge, sidebar card borders, the profile divider, the filter bar edge, filter fields, the theme toggle, the due-date chip, the task-card outline and divider, the lock icon, the completed-column tooltip, the header edge, dialog borders except the delete button, and the login and register cards and their fields use `#a42cf6`. Light accent text and the focus ring use `#5e1884`, and light danger text uses `#7c1010`, so both clear 4.5:1 on `#cfc2e5`.

In the dark theme, secondary text is `#a596ba` (4.81:1 on `#38216a`, 6.06:1 on `#191d34`). Accent `#9b23e7` is 2.99:1 as text on the page, so accent text and icons use `#c4aedb`. Buttons keep `#9b23e7` with white text (5.54:1). Borders use `#8550d0` and danger uses `#d68396`, lifted from the reference so they clear WCAG AA. Status chrome is the same in both themes: pending `#c179b9`, in progress `#f5a623`, completed `#3dd68c` on the column border, the title and the dots. Count text is `#421e3d`, `#64400e` and `#125837`. Error toasts and the expired-session notice use the logout red (`#721731`, border `#bd374f`, white text). Success toasts use `#268557` with a `#3dd68c` border and white text, because white on `#3dd68c` is 1.88:1.

---

## 8. Development and CI Topology

```mermaid
flowchart LR
  subgraph local [Local development]
    DevServer["ng serve :4200"] -->|"proxy /api"| LocalApi["task-flow-api :8080 (docker compose)"]
  end
  subgraph ci [GitHub Actions]
    Build[lint, unit, build] --> E2E[Playwright]
    E2E --> CiApi["task-flow-api at API_REF (API, MongoDB, Redis)"]
  end
```

See [ADR 0009](adr/0009-hybrid-e2e-against-real-api.md) for the E2E strategy. The pull-request workflow runs Chromium desktop and mobile against task-flow-api at `API_REF`, using that repo's `docker-compose.yml` (port `8080`, Development by default). Firefox and WebKit run only from the manual cross-browser workflow.

---

## Document History

- **2026-12-02:** Light header, task cards and dialogs use `#cfc2e5`.
- **2026-12-02:** Light header, task cards and dialogs use `#d8bcec`.
- **2026-12-02:** Light sidebar matches the columns at `#efeaf4`. Header and task cards use `#bd9bee`. Sidebar cards, the task divider and the lock icon use `#a42cf6`.
- **2026-12-02:** Light surfaces split into `#efeaf4` (page, columns, filters), `#c9a6e8` (sidebar, header, cards, dialogs) and `#d9d1e2` (board gutter). Overdue chips use `#520509` and `#d68396` in both themes.
- **2026-12-02:** Error toasts use the logout red. Success toasts use a darkened green so white text clears 4.5:1, with `#3dd68c` as the lighter border.
- **2026-12-02:** Status chrome is lilac, amber and green in both themes. Count text is lifted to clear 4.5:1 on the fill.
- **2026-12-02:** Dark palette follows `dashboard-dark-v2` and `login-dark-v2`. Light palette is unchanged. Section 7 records the navy field, the purple surface, and the contrast adjustments for border and danger.
- **2026-12-02:** Phases 4 to 6 are in place. The board page normalizes the URL and calls `connect(filters)`; the store debounces. The task dialog is a child route, and a created card is inserted at the top of Pending.
- **2026-12-01:** Status moves roll back per task. `pendingTaskIds` blocks a second move of the same card. Pagination can skip or repeat a task until the next reload.
- **2026-12-01:** A same-column drop reorders locally through `reorderTask`. Filter changes, including due-date order, reload the column.
- **2026-11-24:** Phase 3 shell. The status records the shell, toasts and summary. The shell calls `SummaryStore.load()` on creation.
- **2026-11-23:** Phase 2 authentication. Section 5 records the authenticated-only `401` logout and the navigation-state notices. Dark secondary text uses `#e2c2c6` (section 7).
- **2026-11-17:** Phase 1 workspace exists. No deviation from the target architecture. CI notes are in section 8.
- **2026-11-16:** `SummaryStore` moved from the tasks feature to `core/task-summary/` to respect the dependency rules. Implementation order lives in [specs/](specs/README.md).
- **2026-11-12:** Initial target architecture.
