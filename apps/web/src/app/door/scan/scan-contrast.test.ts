import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

it('keeps "Not valid" text at 4.5:1 or better (SEC-31)', () => {
  const src = join(process.cwd(), 'src/app');
  const rule = /\.invalid\s*\{([^}]*)\}/.exec(
    readFileSync(join(src, 'door/scan/scan.module.css'), 'utf8'),
  )![1]!;
  expect(rule).toContain('background: var(--error)');
  const text = /(?:^|\s)color:\s*(#[0-9a-f]{6})/i.exec(rule)![1]!;
  const error = /--error:\s*(#[0-9a-f]{6})/i.exec(
    readFileSync(join(src, 'globals.css'), 'utf8'),
  )![1]!;
  const [light, dark] = [luminance(text), luminance(error)].sort((a, b) => b - a) as [
    number,
    number,
  ];
  expect((light + 0.05) / (dark + 0.05)).toBeGreaterThanOrEqual(4.5);
});
