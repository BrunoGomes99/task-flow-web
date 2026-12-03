import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  Directive,
  effect,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  type AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  type ValidationErrors,
} from '@angular/forms';

import { Button } from '@shared/ui/button/button';
import { FormField, FormFieldControl, FormFieldCounter } from '@shared/ui/form-field/form-field';
import { applyServerErrors } from '@shared/utils/apply-server-errors';
import { toLocalDateString } from '@shared/utils/date';
import { dueDateNotInPast } from '@shared/utils/validators';

import type { Task } from '../../models/task';

const TITLE_MIN = 3;
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 2000;

const TITLE_REQUIRED = 'O título é obrigatório.';
const TITLE_TOO_SHORT = 'O título deve ter no mínimo 3 caracteres.';
const TITLE_TOO_LONG = 'O título deve ter no máximo 200 caracteres.';
const DESCRIPTION_TOO_LONG = 'A descrição deve ter no máximo 2000 caracteres.';
const DUE_DATE_PAST = 'A data de vencimento não pode estar no passado.';

const NO_ERRORS: readonly string[] = [];
const NO_FIELD_ERRORS: Readonly<Record<string, readonly string[]>> = {};
const EMPTY_DRAFT: TaskDraft = { title: '', description: '', dueDate: null };

@Directive({
  selector: '[appTaskFormActions]',
})
export class TaskFormActions {}

type TaskField = 'title' | 'description' | 'dueDate';

interface TaskFormModel {
  title: FormControl<string>;
  description: FormControl<string>;
  dueDate: FormControl<string>;
}

export interface TaskFormValue {
  readonly title: string;
  readonly description: string;
  readonly dueDate: string | null;
  readonly dueDateChanged: boolean;
}

interface TaskDraft {
  readonly title: string;
  readonly description: string;
  readonly dueDate: string | null;
}

@Component({
  selector: 'app-task-form',
  imports: [ReactiveFormsModule, FormField, FormFieldControl, FormFieldCounter, Button],
  templateUrl: './task-form.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block',
  },
})
export class TaskForm {
  readonly task = input<Task | null>(null);
  readonly readOnly = input(false, { transform: booleanAttribute });
  readonly fieldErrors = input(NO_FIELD_ERRORS);
  readonly saving = input(false, { transform: booleanAttribute });
  readonly showSaveButton = input(true, { transform: booleanAttribute });
  readonly save = output<TaskFormValue>();
  readonly unsavedChange = output<boolean>();

  private readonly submitted = signal(false);
  private readonly baseline = signal<TaskDraft | null>(null);
  private readonly draft = signal<TaskDraft>(EMPTY_DRAFT);
  private initialDueDate: string | null = null;

  protected readonly form = new FormGroup<TaskFormModel>({
    title: new FormControl('', { nonNullable: true, validators: [titleValidator] }),
    description: new FormControl('', { nonNullable: true, validators: [descriptionValidator] }),
    dueDate: new FormControl('', { nonNullable: true, validators: [dueDateNotInPast(null)] }),
  });

  private readonly titleValue = toSignal(this.form.controls.title.valueChanges, {
    initialValue: this.form.controls.title.value,
  });
  private readonly descriptionValue = toSignal(this.form.controls.description.valueChanges, {
    initialValue: this.form.controls.description.value,
  });
  private readonly dueDateValue = toSignal(this.form.controls.dueDate.valueChanges, {
    initialValue: this.form.controls.dueDate.value,
  });

  protected readonly titleCount = computed(() => this.titleValue().length);
  protected readonly descriptionCount = computed(() => this.descriptionValue().length);
  protected readonly canClearDueDate = computed(
    () => !this.readOnly() && this.dueDateValue().length > 0,
  );
  private readonly unsaved = computed(() => {
    const baseline = this.baseline();
    if (baseline === null) {
      return false;
    }

    return !sameDraft(baseline, this.draft());
  });

  constructor() {
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => {
      this.draft.set(toDraft(this.form.getRawValue()));
    });
    effect(() => {
      const current = this.task();
      const readOnly = this.readOnly();
      const initialDueDate = current?.dueAt == null ? null : toLocalDateString(current.dueAt);

      this.initialDueDate = initialDueDate;
      this.submitted.set(false);
      this.form.controls.dueDate.setValidators(dueDateNotInPast(initialDueDate));
      this.form.reset({
        title: current?.title ?? '',
        description: current?.description ?? '',
        dueDate: initialDueDate ?? '',
      });

      if (readOnly) {
        this.form.disable({ emitEvent: false });
      } else {
        this.form.enable({ emitEvent: false });
      }

      this.applyFieldErrors(untracked(() => this.fieldErrors()));
      const next = toDraft(this.form.getRawValue());
      this.baseline.set(next);
      this.draft.set(next);
    });

    effect(() => {
      const unsaved = this.unsaved();
      untracked(() => {
        this.unsavedChange.emit(unsaved);
      });
    });

    // Server errors arrive after the user has typed. Applying them must not
    // reset the fields back to the task input.
    effect(() => {
      const errors = this.fieldErrors();
      untracked(() => {
        this.applyFieldErrors(errors);
      });
    });
  }

  protected visibleErrors(field: TaskField): readonly string[] {
    const control = this.form.controls[field];
    const client =
      this.submitted() || control.touched ? clientMessages(field, control.errors) : NO_ERRORS;
    const server = this.fieldErrors()[field] ?? NO_ERRORS;

    if (client.length === 0) {
      return server;
    }

    if (server.length === 0) {
      return client;
    }

    return [...client, ...server];
  }

  protected clearDueDate(): void {
    if (this.readOnly()) {
      return;
    }

    this.form.controls.dueDate.setValue('');
    this.form.controls.dueDate.markAsTouched();
  }

  submit(): void {
    if (this.saving() || this.readOnly()) {
      return;
    }

    this.submitted.set(true);
    this.form.markAllAsTouched();

    if (this.form.invalid) {
      return;
    }

    const value = this.form.getRawValue();
    const dueDate = value.dueDate.length === 0 ? null : value.dueDate;
    this.save.emit({
      title: value.title.trim(),
      description: value.description,
      dueDate,
      dueDateChanged: dueDate !== this.initialDueDate,
    });
  }

  private applyFieldErrors(fieldErrors: Readonly<Record<string, readonly string[]>>): void {
    for (const control of Object.values(this.form.controls)) {
      clearServerError(control);
    }

    applyServerErrors(this.form, copyFieldErrors(fieldErrors));
  }
}

function toDraft(value: { title: string; description: string; dueDate: string }): TaskDraft {
  return {
    title: value.title.trim(),
    description: value.description,
    dueDate: value.dueDate.length === 0 ? null : value.dueDate,
  };
}

function sameDraft(left: TaskDraft, right: TaskDraft): boolean {
  return (
    left.title === right.title &&
    left.description === right.description &&
    left.dueDate === right.dueDate
  );
}

function titleValidator(control: AbstractControl): ValidationErrors | null {
  const value = textValue(control).trim();
  if (value.length === 0) {
    return { required: true };
  }

  if (value.length < TITLE_MIN) {
    return { minlength: { requiredLength: TITLE_MIN, actualLength: value.length } };
  }

  if (value.length > TITLE_MAX) {
    return { maxlength: { requiredLength: TITLE_MAX, actualLength: value.length } };
  }

  return null;
}

function descriptionValidator(control: AbstractControl): ValidationErrors | null {
  const value = textValue(control);
  if (value.length > DESCRIPTION_MAX) {
    return { maxlength: { requiredLength: DESCRIPTION_MAX, actualLength: value.length } };
  }

  return null;
}

function clientMessages(field: TaskField, errors: ValidationErrors | null): readonly string[] {
  if (errors === null) {
    return NO_ERRORS;
  }

  if (field === 'title' && errors['required'] === true) {
    return [TITLE_REQUIRED];
  }

  if (field === 'title' && errors['minlength'] !== undefined) {
    return [TITLE_TOO_SHORT];
  }

  if (field === 'title' && errors['maxlength'] !== undefined) {
    return [TITLE_TOO_LONG];
  }

  if (field === 'description' && errors['maxlength'] !== undefined) {
    return [DESCRIPTION_TOO_LONG];
  }

  if (field === 'dueDate' && errors['dueDateInPast'] === true) {
    return [DUE_DATE_PAST];
  }

  return NO_ERRORS;
}

function textValue(control: AbstractControl): string {
  const value: unknown = control.value;
  return typeof value === 'string' ? value : '';
}

function clearServerError(control: FormControl<string>): void {
  if (!control.hasError('server') || control.errors === null) {
    return;
  }

  const rest: ValidationErrors = {};
  for (const [key, value] of Object.entries(control.errors)) {
    if (key !== 'server') {
      rest[key] = value;
    }
  }

  control.setErrors(Object.keys(rest).length === 0 ? null : rest);
}

function copyFieldErrors(
  fieldErrors: Readonly<Record<string, readonly string[]>>,
): Record<string, string[]> {
  const copy: Record<string, string[]> = {};
  for (const [key, messages] of Object.entries(fieldErrors)) {
    copy[key] = [...messages];
  }
  return copy;
}
