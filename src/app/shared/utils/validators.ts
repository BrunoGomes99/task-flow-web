import type { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';

import { isBeforeToday, parseLocalDateString } from './date';

// A past due date is kept when the user did not change it, so an overdue task
// stays editable. `initialDate` is the `yyyy-MM-dd` currently stored, or null.
export function dueDateNotInPast(initialDate: string | null): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const value: unknown = control.value;
    if (typeof value !== 'string' || value.length === 0 || value === initialDate) {
      return null;
    }

    let date: Date;
    try {
      date = parseLocalDateString(value);
    } catch {
      return { dueDateInPast: true };
    }

    return isBeforeToday(date, new Date()) ? { dueDateInPast: true } : null;
  };
}
