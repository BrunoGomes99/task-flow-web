import { FormControl } from '@angular/forms';

import { toLocalDateString } from './date';
import { dueDateNotInPast } from './validators';

function day(offset: number): string {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return toLocalDateString(date);
}

function errorsFor(value: string, initialDate: string | null) {
  return new FormControl(value, {
    nonNullable: true,
    validators: [dueDateNotInPast(initialDate)],
  }).errors;
}

describe('dueDateNotInPast', () => {
  const today = day(0);
  const yesterday = day(-1);
  const tomorrow = day(1);
  const older = day(-10);

  it('accepts an empty value, today and a future date', () => {
    expect(errorsFor('', null)).toBeNull();
    expect(errorsFor(today, null)).toBeNull();
    expect(errorsFor(tomorrow, yesterday)).toBeNull();
  });

  it('rejects a past date that differs from the initial date', () => {
    expect(errorsFor(yesterday, null)).toEqual({ dueDateInPast: true });
    expect(errorsFor(older, yesterday)).toEqual({ dueDateInPast: true });
    expect(errorsFor(yesterday, today)).toEqual({ dueDateInPast: true });
  });

  it('accepts a past date that is still the initial date', () => {
    expect(errorsFor(yesterday, yesterday)).toBeNull();
    expect(errorsFor(older, older)).toBeNull();
  });
});
