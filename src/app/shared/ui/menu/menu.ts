import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import { DestroyRef, Directive, ElementRef, inject } from '@angular/core';

@Directive({
  selector: 'button[appMenuTrigger]',
  hostDirectives: [
    {
      directive: CdkMenuTrigger,
      inputs: ['cdkMenuTriggerFor: appMenuTriggerFor'],
    },
  ],
  host: {
    class:
      'inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors border border-accent-border bg-surface text-text hover:bg-background disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-surface',
  },
})
export class MenuTrigger {}

@Directive({
  selector: '[appMenu]',
  hostDirectives: [CdkMenu],
  host: {
    class: 'min-w-56 rounded-xl border border-accent-border bg-surface p-1 shadow-md',
  },
})
export class Menu {
  private readonly elementRef = inject(ElementRef<HTMLElement>);
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    const element = this.elementRef.nativeElement;
    // CDK Menu closes itself on Escape and lets the event keep bubbling. The dialog
    // behind this menu listens for that key on body, so it would close too.
    const stopEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' || event.keyCode === 27) {
        event.stopPropagation();
      }
    };
    element.addEventListener('keydown', stopEscape);
    this.destroyRef.onDestroy(() => element.removeEventListener('keydown', stopEscape));
  }
}

@Directive({
  selector: 'button[appMenuItem]',
  hostDirectives: [
    {
      directive: CdkMenuItem,
      outputs: ['cdkMenuItemTriggered: menuItemTriggered'],
    },
  ],
  host: {
    class:
      'flex w-full items-center rounded-lg px-3 py-2 text-left text-sm text-text hover:bg-background focus-visible:bg-background',
  },
})
export class MenuItem {}
