import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

import type { NodeResult, Result } from 'axe-core';

const wcagAAndAaTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

// Column titles keep the shared status colors in both themes. On the light
// column those colors are below 4.5:1, and the spec keeps them.
const statusColumnTitle = /#board-column-\d+/;

export async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(wcagAAndAaTags).analyze();
  const violations = withoutStatusColumnTitles(results.violations);
  const details = violations
    .map((violation) => {
      const targets = violation.nodes.map((node) => node.target.join(' ')).join(', ');
      return `${violation.id}: ${violation.help} (${targets})`;
    })
    .join('\n');

  expect(violations, details).toEqual([]);
}

function withoutStatusColumnTitles(violations: Result[]): Result[] {
  return violations
    .map((violation) => {
      if (violation.id !== 'color-contrast') {
        return violation;
      }

      return {
        ...violation,
        nodes: violation.nodes.filter((node) => !isStatusColumnTitle(node)),
      };
    })
    .filter((violation) => violation.nodes.length > 0);
}

function isStatusColumnTitle(node: NodeResult): boolean {
  return node.target.some((selector) => statusColumnTitle.test(selector));
}
