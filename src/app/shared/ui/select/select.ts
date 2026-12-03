import { CdkTrapFocus } from '@angular/cdk/a11y';
import { CdkListbox, CdkOption, type ListboxValueChangeEvent } from '@angular/cdk/listbox';
import { Overlay, type ConnectedPosition, type OverlayRef } from '@angular/cdk/overlay';
import { TemplatePortal } from '@angular/cdk/portal';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  TemplateRef,
  ViewContainerRef,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { LucideCheck, LucideChevronDown } from '@lucide/angular';
import { Subscription } from 'rxjs';

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

const PANEL_POSITIONS: ConnectedPosition[] = [
  { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
  { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
  { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -4 },
  { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -4 },
];

let nextSelectId = 0;

@Component({
  selector: 'app-select',
  imports: [CdkListbox, CdkOption, CdkTrapFocus, LucideCheck, LucideChevronDown],
  templateUrl: './select.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block w-full md:w-auto',
  },
})
export class Select {
  readonly label = input.required<string>();
  readonly options = input.required<readonly SelectOption[]>();
  readonly value = input.required<string>();
  readonly valueChange = output<string>();

  private readonly overlay = inject(Overlay);
  private readonly viewContainerRef = inject(ViewContainerRef);
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');
  private readonly panel = viewChild.required('panel', { read: TemplateRef });

  private overlayRef: OverlayRef | null = null;
  private overlaySubscriptions = new Subscription();

  protected readonly open = signal(false);
  protected readonly listboxId: string;
  protected readonly buttonId: string;
  protected readonly selectedLabel = computed(() => {
    const value = this.value();
    return this.options().find((option) => option.value === value)?.label ?? value;
  });
  protected readonly buttonName = computed(() => `${this.label()}, ${this.selectedLabel()}`);
  protected readonly selection = computed(() => [this.value()]);

  constructor() {
    const id = nextSelectId++;
    this.listboxId = `app-select-${id}-listbox`;
    this.buttonId = `app-select-${id}-button`;
    inject(DestroyRef).onDestroy(() => this.destroyOverlay());
  }

  protected isSelected(value: string): boolean {
    return this.value() === value;
  }

  protected toggle(): void {
    if (this.overlayRef) {
      this.close();
      return;
    }

    this.openPanel();
  }

  protected closeFromKeyboard(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.close();
  }

  protected onSelectionChange(event: ListboxValueChangeEvent<string>): void {
    const next = event.value[0];
    if (next === undefined) {
      event.listbox.value = [this.value()];
      this.close();
      return;
    }

    if (next !== this.value()) {
      this.valueChange.emit(next);
    }

    this.close();
  }

  private openPanel(): void {
    const origin = this.trigger().nativeElement;
    const positionStrategy = this.overlay
      .position()
      .flexibleConnectedTo(origin)
      .withPositions(PANEL_POSITIONS)
      .withPush(true);

    const overlay = this.overlay.create({
      positionStrategy,
      scrollStrategy: this.overlay.scrollStrategies.reposition(),
      hasBackdrop: true,
      backdropClass: 'cdk-overlay-transparent-backdrop',
      minWidth: origin.offsetWidth,
      usePopover: false,
    });

    this.overlaySubscriptions.add(overlay.backdropClick().subscribe(() => this.close()));
    this.overlaySubscriptions.add(
      overlay.keydownEvents().subscribe((event) => {
        if (event.key === 'Escape') {
          this.closeFromKeyboard(event);
        }
      }),
    );

    this.overlayRef = overlay;
    this.open.set(true);
    overlay.attach(new TemplatePortal(this.panel(), this.viewContainerRef));
    overlay.overlayElement.querySelector<HTMLElement>('[role="listbox"]')?.focus();
  }

  private close(): void {
    const trigger = this.overlayRef ? this.trigger().nativeElement : null;
    this.destroyOverlay();
    trigger?.focus();
  }

  private destroyOverlay(): void {
    this.overlaySubscriptions.unsubscribe();
    this.overlaySubscriptions = new Subscription();
    this.overlayRef?.dispose();
    this.overlayRef = null;
    this.open.set(false);
  }
}
