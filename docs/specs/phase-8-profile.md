# Phase 8 — Profile

> **Development happens in steps.** Implement one step at a time, following the [step protocol](README.md#step-protocol): explain the concept, implement only the step, verify, summarize what was done, commit, and stop for review before the next step.

## Goal

A logged-in person can change their name and profile photo from a screen inside the dashboard. The photo is cropped to a circle before it is saved. One **Salvar** sends one request. The sidebar updates only after that request succeeds. Removing the photo returns the avatar to initials.

## References

- [PROJECT_SPEC.md](../PROJECT_SPEC.md): sections 4.8 (sidebar), 4.11 (profile), 4.10 (feedback), 7.1 (API scope).
- [ARCHITECTURE.md](../ARCHITECTURE.md): sections 3 (components), 4 (state), 5 (HTTP), 6 (routing).
- [ENGINEERING_GUIDELINES.md](../ENGINEERING_GUIDELINES.md): API integration, forms, accessibility.
- ADRs: [0001](../adr/0001-signal-stores-without-state-library.md), [0002](../adr/0002-cdk-and-own-components-with-tailwind.md). This phase adds [0010](../adr/0010-client-side-avatar-crop.md) in step 8.5.
- Planned API contract: [README.md](README.md#planned-contract-phases-7-and-8).

## Out of Scope

- Changing the e-mail or the password on this screen.
- Cropping a photo that is already saved without choosing a new file.
- A dialog over the board. `/perfil` replaces the board in the shell outlet.
- Remembering the board's query string. **Voltar ao quadro** goes to `/tasks` with the default filters.
- The API's file storage, image processing and the public URL scheme. The frontend sends an already-cropped JPEG and renders whatever `avatarUrl` comes back.

## Prerequisites

- Phase 6 merged into `dev`. Phase 7 is independent and does not have to be merged first; avoid editing the same auth files in both branches at once.

**Branch:** `feat/phase-8-profile`, from `dev`.

## Decisions for This Phase

- **The shell is a parent route.** Today `Shell` is mounted on `path: 'tasks'`, so only the board has the sidebar. This phase mounts `Shell` on a parent with `canActivate: [authGuard]`, and puts `tasks` and `perfil` underneath it. `/tasks`, `/tasks/new` and `/tasks/:id` stay the same URLs. Guest routes (`/login`, `/register`, and `/esqueci-senha` once Phase 7 exists) stay registered **before** this parent so the empty path does not swallow them.
- **One request per save.** `SessionStore.updateProfile` calls `PATCH /api/users/me` with `multipart/form-data`. The page does not call `HttpClient`. The response `200` is the updated profile, and the store replaces its `profile` signal with that body. There is no second `GET`.
- **The browser crops.** Confirming the crop produces a 512×512 JPEG at quality `0.9`. The API stores that file and returns an `avatarUrl` the `<img>` can load **without** the `Authorization` header. The circle is CSS (`rounded-full`, `object-cover`), the same avatar as the sidebar. A new photo comes back on a different URL so the browser does not keep the previous image.
- **`avatarUrl` missing means no photo.** Until the API adds the field, `toUserProfile` maps a missing `avatarUrl` to `null`. `null` also means no photo. Step 8.8 makes the field required in the generated type; `null` remains "no photo".
- **cropperjs is a single exception to ADR 0002.** The dialog, focus trap and buttons stay ours (CDK, as the confirm dialog). cropperjs only draws the crop. Step 8.5 records that in ADR 0010.

---

## Steps

### 8.1 — Shell as the authenticated parent

**Goal:** the sidebar and header wrap more than the board, without changing any board URL.

**Concepts to explain:** a parent route that loads a layout component and a `<router-outlet>` for its children (compare with a layout in ASP.NET that renders `@RenderBody()`); why an empty-path parent matches every URL that the earlier routes did not take, and why the guest routes must stay listed first.

**Deliverables:**

- In `app.routes.ts`, `Shell` moves off `path: 'tasks'` onto a parent with `path: ''` and `canActivate: [authGuard]`.
- Children of that parent:
  - `path: ''`, `pathMatch: 'full'`, redirect to `tasks`;
  - `path: 'tasks'`, the existing `tasksRoutes`;
  - `path: '**'`, redirect to `tasks`.
- Remove the old top-level empty redirect and the old top-level wildcard if they would now be unreachable. `/login` and `/register` stay above the parent.
- Do not add `/perfil` in this step.

**Acceptance criteria:**

- `/tasks`, `/tasks/new` and `/tasks/:id` still render the board inside the shell.
- A guest who opens `/tasks` still goes to `/login`.
- An unknown URL still ends on `/tasks` for a logged-in user.

**Tests:** extend the route or shell tests that already mount the router, so a navigation to `/tasks` still lands in the shell. Run the existing board unit tests.

**Commit:** `refactor(routing): host the shell on a parent route`

---

### 8.2 — Avatar can show a photo

**Goal:** the round avatar draws an image when it has a URL, and falls back to initials when it does not or when the image fails.

**Concepts to explain:** an optional `input()` beside a required one; resetting a local `signal` when an input changes (the previous image's error must not stick to the next URL); `object-cover` inside a circle.

**Deliverables:**

- `Avatar` keeps required `initials` and gains `imageUrl = input<string | null>(null)` and `size = input<'sm' | 'lg'>('sm')`. `sm` is the current `size-10`. `lg` is `size-24`, for the profile preview.
- When `imageUrl` is a non-empty string and the image has not errored, render an `<img>` with `alt=""` (the host stays `aria-hidden`, because the name sits next to it), `object-cover` and `rounded-full`.
- On the image `error` event, show the initials instead. Changing `imageUrl` clears that error.
- `null`, `''` or a failed load shows the initials on the accent circle, as today.

**Acceptance criteria:**

- The sidebar avatar looks the same when no URL is passed.
- A broken URL shows the initials.

**Tests:** extend `avatar.spec.ts` (initials only, image, error fallback, a new URL after an error shows the image again, `lg` size).

**Commit:** `feat(ui): show a photo in the avatar`

---

### 8.3 — Profile carries `avatarUrl`

**Goal:** the session profile can tell the avatar whether a photo exists, including against the API that does not send the field yet.

**Concepts to explain:** a mapper that tolerates a field the current payload omits, and rejects a value of the wrong type (compare with a nullable column added to a response DTO).

**Deliverables:**

- `UserProfile` gains `avatarUrl: string | null`.
- `toUserProfile`: a non-empty string is kept; `null`, `undefined` or a missing field becomes `null`; any other type throws, as the other required fields already do.
- `SessionStore.initials` is unchanged.
- The sidebar passes `profile().avatarUrl` into `Avatar`. With the current API that is `null`, so the card still shows initials.

**Acceptance criteria:**

- Login and restore still work against a `GET /api/users/me` body that has no `avatarUrl`.
- A body with `avatarUrl: null` and a body with a URL both map.

**Tests:** extend `auth-mappers.spec.ts` and the session-store test that maps a profile, if it asserts the whole object. Extend `sidebar.spec.ts` so a profile with `avatarUrl` renders the image.

**Commit:** `feat(auth): add avatarUrl to the user profile`

---

### 8.4 — Save the profile in one request

**Goal:** the session store can replace the name and the photo with the body of a single `PATCH`.

**Concepts to explain:** `FormData` with `HttpClient` (do not set `Content-Type`; the browser writes the multipart boundary); a store command that writes the signal only in the success path (compare with an application service that updates its cache from the command result). The page will subscribe in a later step; this step only adds the command.

**Deliverables:**

- `UpdateProfileInput` in `auth-models.ts`: `{ name: string; avatar?: Blob; removeAvatar?: boolean }`.
- `AuthApi.updateProfile(input)`: `PATCH /api/users/me`.
  - Always appends `name`.
  - Appends `avatar` as a file named `avatar.jpg` when `avatar` is present.
  - Appends `removeAvatar` with the value `true` when `removeAvatar` is true.
  - The method is not called with both `avatar` and `removeAvatar`. If it is, it throws before the request, so the page cannot send a body the contract forbids.
- Maps the `200` body with `toUserProfile`. Until step 8.8, the response type is a local extension of the current user DTO (`avatarUrl` optional), not an edit of the generated file.
- `SessionStore.updateProfile(input): Observable<void>` calls the API only when the status is `authenticated` and, on success, replaces `profile` on that state. Called while anonymous, it throws and does not send the request. It does not navigate, toast, or touch the token. On error it leaves the profile as it was and rethrows.

**Acceptance criteria:**

- A name-only save sends `name` and no `avatar` or `removeAvatar` part.
- A photo save sends `name` and `avatar` and not `removeAvatar`.
- A removal sends `name` and `removeAvatar=true` and not `avatar`.
- A failed `PATCH` leaves the previous profile in the store.
- Calling `updateProfile` while anonymous throws and sends no request.

**Tests:** extend `auth-api.spec.ts` (the three bodies, via `HttpTestingController`'s `FormData`) and `session-store.spec.ts` (success replaces the profile, error keeps the old one, anonymous sends nothing).

**Commit:** `feat(auth): save the profile with one patch`

---

### 8.5 — Circular crop dialog

**Goal:** choosing an image ends in a 512×512 JPEG, or in no change when the person cancels.

**Concepts to explain:** opening a CDK dialog the same way `ConfirmDialog` does (`Dialog.open`, `DIALOG_DATA`, `DialogRef.close`); a presentational panel that does not inject a store or `HttpClient`; `URL.createObjectURL` / `revokeObjectURL` on destroy. Also the trade-off recorded in the ADR: we do not build a cropper, and we do not take a component library.

**Deliverables:**

- Add the `cropperjs` 1.6.x dependency (the `getCroppedCanvas` API). Do not install 2.x. Import `cropperjs/dist/cropper.css` from the crop panel only. Use the library only inside that panel.
- `src/app/shared/ui/image-crop-dialog/`: an injectable `ImageCropDialog.open(file: File): Observable<Blob | null>`. `null` means cancel (button, `Escape`, or backdrop, matching the confirm dialog's cancel). A confirmed result is a `Blob` of type `image/jpeg`, produced at 512×512 and quality `0.9`.
- The panel shows the file with a circular crop guide, a labeled zoom control ("Zoom") that works by keyboard, **Confirmar** and **Cancelar**. Focus is trapped and returns to the opener. Colors use theme tokens.
- `docs/adr/0010-client-side-avatar-crop.md`: why cropperjs is allowed for this one widget, what was rejected (a from-scratch canvas, sending the original file), and the consequence that the API receives the cropped JPEG only.

**Acceptance criteria:**

- Cancel resolves to `null` and the opener can move focus back to "Escolher foto".
- Confirm resolves to a JPEG blob. The page is not required yet; a unit test can open the dialog with a small fixture image.

**Tests:** `image-crop-dialog.spec.ts` (cancel, confirm produces a JPEG blob, zoom control has an accessible name). The test may stub cropper's canvas when the real library cannot decode the fixture; the assertion is on the blob the dialog emits, not on cropper's private API.

**Commit:** `feat(ui): add a circular image crop dialog`

---

### 8.6 — Profile page

**Goal:** `/perfil` edits the name and the photo and saves them together ([PROJECT_SPEC 4.11](../PROJECT_SPEC.md#411-profile)).

**Concepts to explain:** page-local signals for a pending crop and a pending removal, derived from the store profile (the store stays the source of truth until save); revoking the preview object URL when the blob is replaced or the page is destroyed; a smart page that injects `SessionStore` and `ImageCropDialog` and does not inject `HttpClient`.

**Deliverables:**

- Child route `perfil` on the shell parent from step 8.1, registered **before** the `**` child, lazy-loading `src/app/features/profile/pages/profile-page/`.
- Heading "Editar perfil". The e-mail is text, not an input. The name field uses the register rules and messages ("O nome é obrigatório.", "O nome deve ter no máximo 255 caracteres.") and is trimmed on submit.
- Preview: `Avatar` at size `lg`. It shows the pending crop, otherwise the saved `avatarUrl`, otherwise initials. A pending removal shows initials even when `avatarUrl` is set.
- "Escolher foto" opens a file input for `image/jpeg`, `image/png` and `image/webp`. A cancelled picker changes nothing. Another type shows "Escolha uma imagem JPEG, PNG ou WebP." A file larger than 5 MB (`5 * 1024 * 1024` bytes) shows "A imagem deve ter no máximo 5 MB." Neither case opens the dialog.
- A valid file opens `ImageCropDialog`. Confirm stores the blob, clears a pending removal, and shows that blob in the preview. Cancel leaves the preview as it was.
- "Remover foto" is available when a saved photo or a pending crop is showing. It drops the pending blob and marks removal, so the preview returns to initials. Choosing a new photo after that clears the removal and keeps only the new blob.
- "Salvar" is disabled while the trimmed name equals the saved name and there is no pending blob and no pending removal. It is also disabled while the request runs. It calls `SessionStore.updateProfile` with `name` plus either the blob, or `removeAvatar: true`, or neither.
- Success: toast "Perfil atualizado.", clear the pending blob and the removal flag, and stay on `/perfil`. The sidebar shows the new name and photo because the store replaced the profile.
- `400` field errors go under the name. Any other `4xx`: form-level "Não foi possível atualizar o perfil." The pending photo is kept so the person can submit again. Network and `5xx` stay on the existing error toast.
- "Voltar ao quadro" links to `/tasks`.

**Acceptance criteria:**

- Saving a name does not send a file.
- Saving a crop sends the JPEG blob and updates the store only on `200`.
- Removing a photo sends `removeAvatar: true` and no file.
- A failed save leaves the sidebar on the previous name and photo.
- The e-mail cannot be edited.

**Tests:** `profile-page.spec.ts` with a mocked `SessionStore` and a mocked `ImageCropDialog` (disabled save, validation, crop confirm, removal, success toast, `400`, other `4xx` keeps the pending blob).

**Commit:** `feat(profile): add the edit profile page`

---

### 8.7 — Open the profile from the sidebar

**Goal:** the user card is the way into the screen.

**Concepts to explain:** `routerLink` and `routerLinkActive` on a button-styled link inside a component that already reads the session store; the shell already closes the mobile drawer on `NavigationEnd`, so the link does not close it by hand.

**Deliverables:**

- In the user card, after the "Suas Tarefas" row, a link "Editar perfil" to `/perfil`, with `ariaCurrentWhenActive="page"`.
- Logout stays where it is.

**Acceptance criteria:**

- Activating the link navigates to `/perfil` and the link is current.
- The card still shows the name, the e-mail, the initials or the photo, and the task total.

**Tests:** extend `sidebar.spec.ts`.

**Commit:** `feat(layout): link the user card to the profile`

---

### 8.8 — Contract snapshot, mocked E2E, and real E2E

**Goal:** the profile screen is covered in Playwright, and `avatarUrl` plus the `PATCH` come from the generated contract.

**This step is blocked** until task-flow-api implements [the planned contract](README.md#planned-contract-phases-7-and-8) and the snapshot can be refreshed. Steps 8.1–8.7 can be reviewed before that. A `PATCH` against an API that does not have the route yet is expected to show "Não foi possível atualizar o perfil."

**Concepts to explain:** swapping the local response type for the generated `UserDto` once `avatarUrl` is required there; an `<img>` URL that must succeed without the bearer token, which a mocked route can prove by answering the image without an `Authorization` header.

**Deliverables:**

- Refresh the OpenAPI snapshot and `api-contract/API_REF`. `updateProfile` and `toUserProfile` use the generated user type. A missing `avatarUrl` is no longer accepted; `null` still means no photo.
- `e2e/mocked/profile.spec.ts`:
  - save a new name and see it in the sidebar;
  - save a cropped photo and see the returned `avatarUrl` in the sidebar avatar;
  - remove the photo and see the initials return;
  - a `400` on `name` stays inline;
  - a `500` keeps the previous sidebar name.
- `e2e/real/profile.spec.ts`: register a unique user, log in, change the name, upload a small fixture through the crop dialog, see the photo in the sidebar, remove it, and see the initials again.
- `@axe-core/playwright` on `/perfil` in both themes, desktop and mobile. Include the open crop dialog in one of the two themes.

**Acceptance criteria:**

- `npm run lint`, `npm test`, `npm run build` and `npm run e2e` pass.
- The image request in the mocked test carries no `Authorization` header.

**Tests:** the E2E files above.

**Commit:** `test(e2e): cover profile editing`

---

## Definition of Done

- [ ] All steps committed and reviewed.
- [ ] Lint, unit tests, build and E2E pass locally.
- [ ] CI green on the PR to `dev`.
- [ ] `ARCHITECTURE.md` updated: the shell parent route, `avatarUrl` on the profile, `SessionStore.updateProfile`, and the crop dialog.
- [ ] `ENGINEERING_GUIDELINES.md`: Phase 8 checklist added.
- [ ] ADR 0010 accepted.
