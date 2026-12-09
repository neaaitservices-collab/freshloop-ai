import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { formatCad, formatCadCompact, formatCadDigits, markdownRevenueImpact, multiplyMoney, toCents } from '@/lib/utils/money';

test('toCents rounds half-up', () => {
  assert.equal(toCents(3.455), 346);
});

test('multiplyMoney avoids float drift', () => {
  assert.equal(multiplyMoney(2.99, 3), 8.97);
});

test('markdownRevenueImpact uses regular minus markdown', () => {
  assert.equal(markdownRevenueImpact(10, 4.99, 3.49), 15);
});

function sourceFiles(root: string): string[] {
  const full = path.join(process.cwd(), root);
  if (statSync(full).isFile()) return [full];
  const out: string[] = [];
  for (const entry of readdirSync(full)) {
    const next = path.join(full, entry);
    if (statSync(next).isDirectory()) out.push(...sourceFiles(path.relative(process.cwd(), next)));
    else if (next.endsWith('.ts') || next.endsWith('.tsx')) out.push(next);
  }
  return out;
}

test('receive, admin, ROI, and stats do not format USD or a CAD placeholder', () => {
  const roots = [
    'components/features/receive',
    'components/features/admin',
    'components/features/executive',
    'lib/domains/receiving/yieldPricing.ts',
    'lib/domains/executive/freshLoopMoney.ts',
    'lib/domains/stats',
    'lib/utils/money.ts',
  ];
  for (const file of roots.flatMap(sourceFiles)) {
    const text = readFileSync(file, 'utf8');
    assert.equal(text.includes("currency: 'USD'"), false, file);
    assert.equal(text.includes('CAD placeholder'), false, file);
    assert.equal(text.includes('$$'), false, file);
  }
});

test('formatCad uses en-CA CAD and a dash for missing money', () => {
  assert.equal(formatCad(180), '$180.00');
  assert.equal(formatCad(12.5), '$12.50');
  assert.equal(formatCad(-12.5), '-$12.50');
  assert.equal(formatCad(null), '—');
  assert.equal(formatCad(Number.NaN), '—');
  assert.equal(formatCadDigits(12, 0), '$12');
  assert.equal(formatCadDigits(1.9283, 4), '$1.9283');
  assert.equal(formatCadDigits(1.92835, 4), '$1.9284');
  assert.equal(formatCadDigits(-1.92835, 4), '-$1.9284');
  assert.equal(formatCadDigits(-1.5, 4), '-$1.5000');
  assert.equal(formatCadDigits(-0.483, 4), '-$0.4830');
  assert.equal(formatCad(-1.9283), '-$1.93');
  assert.equal(formatCadDigits(0.483, 4), '$0.4830');
  assert.equal(formatCadDigits(8.8, 4), '$8.8000');
  assert.equal(formatCadDigits(10, 4), '$10.0000');
  assert.equal(formatCadCompact(1200), '$1.2K');
  assert.equal(new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(180), formatCad(180));
});
