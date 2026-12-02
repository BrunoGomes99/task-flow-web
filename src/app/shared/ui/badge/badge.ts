import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type BadgeVariant = 'neutral' | 'status' | 'danger';

@Component({
  selector: 'app-badge',
  templateUrl: './badge.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold',
    '[class.border-accent-border]': 'variant() !== "danger"',
    '[class.bg-background]': 'variant() === "neutral"',
    '[class.text-secondary-text]': 'variant() === "neutral"',
    '[class.bg-surface]': 'variant() === "status"',
    '[class.bg-overdue]': 'variant() === "danger"',
    '[class.text-text]': 'variant() === "status"',
    '[class.border-overdue-ink]': 'variant() === "danger"',
    '[class.text-overdue-ink]': 'variant() === "danger"',
  },
})
export class Badge {
  readonly variant = input<BadgeVariant>('neutral');
}
