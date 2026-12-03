import { DialogRef, type DialogConfig } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  contentChildren,
  DestroyRef,
  Directive,
  inject,
  input,
  ViewEncapsulation,
} from '@angular/core';
import { LucideX } from '@lucide/angular';

let nextDialogTitleId = 0;

@Directive({
  selector: '[appDialogActions]',
})
export class DialogActions {}

interface DialogTitleContainer {
  _addAriaLabelledBy(id: string): void;
  _removeAriaLabelledBy(id: string): void;
}

@Component({
  selector: 'app-dialog',
  imports: [LucideX],
  templateUrl: './dialog.html',
  styleUrl: './dialog.css',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'flex h-full max-h-full min-h-0 flex-col bg-surface text-text shadow-lg max-sm:rounded-none sm:rounded-2xl sm:border sm:border-accent-border',
  },
})
export class DialogFrame {
  readonly title = input.required<string>();
  readonly actionsAlign = input<'end' | 'row-end'>('end');

  private readonly dialogRef = inject(DialogRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly actions = contentChildren(DialogActions);

  readonly titleId = `app-dialog-title-${nextDialogTitleId++}`;
  protected readonly hasActions = computed(() => this.actions().length > 0);
  protected readonly footerClass = computed(() => {
    if (!this.hasActions()) {
      return 'hidden';
    }

    const layout =
      this.actionsAlign() === 'row-end'
        ? 'flex-row items-center justify-end'
        : 'flex-col sm:flex-row sm:justify-end';

    return `flex shrink-0 gap-3 border-t border-accent-border px-6 pt-4 pb-6 ${layout}`;
  });

  constructor() {
    // The dialog role lives on the CDK container, outside this view. The container
    // exposes this hook so the title inside the content can label that role.
    linkDialogTitle(this.dialogRef.containerInstance, this.titleId, this.destroyRef);
  }

  protected closeDialog(): void {
    this.dialogRef.close();
  }
}

export function appDialogConfig<D, R>(
  overrides: DialogConfig<D, DialogRef<R>> = {},
): DialogConfig<D, DialogRef<R>> {
  return {
    width: '100%',
    maxWidth: 'min(32rem, calc(100vw - 2rem))',
    maxHeight: 'calc(100dvh - 2rem)',
    backdropClass: 'bg-text/40',
    autoFocus: 'first-tabbable',
    restoreFocus: true,
    ...overrides,
    panelClass: ['app-dialog-panel', ...toClassList(overrides.panelClass)],
  };
}

function linkDialogTitle(container: object, titleId: string, destroyRef: DestroyRef): void {
  if (!isDialogTitleContainer(container)) {
    return;
  }

  container._addAriaLabelledBy(titleId);
  destroyRef.onDestroy(() => container._removeAriaLabelledBy(titleId));
}

function isDialogTitleContainer(container: object): container is DialogTitleContainer {
  const record = container as { _addAriaLabelledBy?: unknown; _removeAriaLabelledBy?: unknown };

  return (
    typeof record._addAriaLabelledBy === 'function' &&
    typeof record._removeAriaLabelledBy === 'function'
  );
}

function toClassList(value: string | readonly string[] | undefined): readonly string[] {
  if (value === undefined || value === '') {
    return [];
  }

  return typeof value === 'string' ? [value] : value;
}
