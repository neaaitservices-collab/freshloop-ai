import { test, expect } from '@playwright/test';
import { assertConfirmCommitE2eOnly } from '@/lib/domains/testing/e2eGuard';
import { readE2eState } from './e2e-state';
import {
  countLedgerRowsForStaffSince,
  countProductsNamed,
} from './db';

test.describe('OCR confirm (#184) human-in-the-loop', () => {
  test('unmatched scan posts nothing until clerk confirms create-new', async ({ page }) => {
    assertConfirmCommitE2eOnly('browser');
    const state = readE2eState();
    const startedAt = new Date();

    await page.goto('/receive');

    await expect(page.getByText(state.lineName)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: /confirm invoice/i })).toBeVisible();

    expect(await countProductsNamed(state.lineName)).toBe(0);
    expect(await countLedgerRowsForStaffSince(state.staffId, startedAt)).toBe(0);

    await page.getByRole('button', { name: /confirm invoice/i }).click();
    await expect(page.getByText(/not matched to the catalog/i)).toBeVisible();

    expect(await countProductsNamed(state.lineName)).toBe(0);
    expect(await countLedgerRowsForStaffSince(state.staffId, startedAt)).toBe(0);

    await page.getByRole('button', { name: /match product/i }).click();
    await page.getByRole('button', { name: /create new item/i }).click();

    const supplierField = page.getByLabel(/^supplier$/i);
    if (await supplierField.isVisible()) {
      await supplierField.selectOption(state.supplierId);
    }

    assertConfirmCommitE2eOnly('browser');
    await page.getByRole('button', { name: /confirm invoice/i }).click();
    await expect(page.getByText(/received/i)).toBeVisible({ timeout: 90_000 });

    expect(await countProductsNamed(state.lineName)).toBe(1);
    expect(await countLedgerRowsForStaffSince(state.staffId, startedAt)).toBeGreaterThan(0);
  });
});