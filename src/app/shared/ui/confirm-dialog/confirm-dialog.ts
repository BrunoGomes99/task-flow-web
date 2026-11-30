import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject, Injectable } from '@angular/core';
import { LucideCircleExclamationPoint } from '@lucide/angular';
import { map, type Observable } from 'rxjs';

import { Button } from '../button/button';
import { appDialogConfig, DialogActions, DialogFrame } from '../dialog/dialog';

export interface ConfirmDialogRequest {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly tone: 'default' | 'danger';
}

interface ConfirmDialogPanelData extends ConfirmDialogRequest {
  readonly descriptionId: string;
}

let nextConfirmMessageId = 0;

@Injectable({ providedIn: 'root' })
export class ConfirmDialog {
  private readonly dialog = inject(Dialog);

  open(request: ConfirmDialogRequest): Observable<boolean> {
    const descriptionId = `app-confirm-message-${nextConfirmMessageId++}`;
    const ref = this.dialog.open<boolean, ConfirmDialogPanelData>(
      ConfirmDialogPanel,
      appDialogConfig({
        role: 'alertdialog',
        ariaDescribedBy: descriptionId,
        maxWidth: 'min(24rem, calc(100vw - 2rem))',
        data: { ...request, descriptionId },
      }),
    );

    return ref.closed.pipe(map((result) => result === true));
  }
}

// cdkFocusInitial in the template is read by the CDK focus trap. A danger
// confirmation starts on Cancel so the first action is not the destructive one.
@Component({
  selector: 'app-confirm-dialog-panel',
  imports: [DialogFrame, DialogActions, Button, LucideCircleExclamationPoint],
  templateUrl: './confirm-dialog-panel.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class ConfirmDialogPanel {
  protected readonly data = inject<ConfirmDialogPanelData>(DIALOG_DATA);
  private readonly dialogRef = inject(DialogRef<boolean>);

  protected confirm(): void {
    this.dialogRef.close(true);
  }

  protected cancel(): void {
    this.dialogRef.close(false);
  }
}
