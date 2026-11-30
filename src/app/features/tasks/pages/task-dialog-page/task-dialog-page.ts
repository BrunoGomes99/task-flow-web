import { Dialog } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  Injector,
  input,
  type OnInit,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { take } from 'rxjs';

import { appDialogConfig } from '@shared/ui/dialog/dialog';

import { TaskDialog, type TaskDialogData } from './task-dialog';

@Component({
  selector: 'app-task-dialog-page',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'hidden',
  },
})
export class TaskDialogPage implements OnInit {
  private readonly dialog = inject(Dialog);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);

  readonly id = input<string>();

  ngOnInit(): void {
    const ref = this.dialog.open(
      TaskDialog,
      appDialogConfig<TaskDialogData, void>({
        // CDK Dialog is a root service. The overlay has to be created from this
        // route injector, or it cannot see the board route's BoardStore.
        injector: this.injector,
        data: { taskId: this.taskId() },
      }),
    );

    ref.closed.pipe(take(1), takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      void this.router.navigate(['/tasks'], { queryParamsHandling: 'preserve' });
    });

    this.destroyRef.onDestroy(() => {
      ref.close();
    });
  }

  private taskId(): string | null {
    if (this.route.snapshot.routeConfig?.path === 'new') {
      return null;
    }

    return this.id() ?? null;
  }
}
