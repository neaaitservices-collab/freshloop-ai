import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  manufacturingBatchPostActionSchema,
  manufacturingPostBodySchema,
} from '@/lib/security/schemas/manufacturing';
import {
  inventoryLevelsPatchSchema,
  inventoryMoveBodySchema,
  volumetricScrapBodySchema,
} from '@/lib/security/schemas/inventory';
import { buyForecastQuerySchema } from '@/lib/security/schemas/buyForecast';
import { supplierAnalyticsQuerySchema } from '@/lib/security/schemas/supplierAnalytics';
import { createStaffBodySchema } from '@/lib/security/schemas/staff';
import { recipeCreateBodySchema } from '@/lib/security/schemas/recipes';
import { signupBodySchema } from '@/lib/security/schemas/auth';
import { invoiceOcrCommitBodySchema } from '@/lib/security/schemas/invoiceOcr';
import { posWebhookBodySchema } from '@/lib/security/schemas/posWebhook';
import {
  manualActivityBodySchema,
  parseManualActivity,
  parseVoidReason,
  receiveCreditSchema,
  voidActivitySchema,
} from '@/lib/security/schemas/supplierActivity';
import {
  MAX_VOICE_CONFIRMED_ITEMS,
  voiceLoggerBodySchema,
} from '@/lib/security/schemas/voiceLogger';
import { receivingDispositionBodySchema } from '@/lib/security/schemas/receivingDisposition';
import { adminSettingsPatchBodySchema } from '@/lib/security/schemas/settings';

function schemaMessages(error: { issues: readonly { message: string }[] }): string[] {
  const messages: string[] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (!node || typeof node !== 'object') return;
    if ('message' in node && typeof node.message === 'string') messages.push(node.message);
    if ('errors' in node) visit(node.errors);
  };
  visit(error.issues);
  return messages;
}

describe('security schemas', () => {
  it('rejects unknown keys on manufacturing body', () => {
    assert.throws(() =>
      manufacturingPostBodySchema.parse({
        operation_id: '6f1c1b5a-1d4e-4a1e-9c1a-6b2d3e4f5a6b',
        recipe_id: 'abc',
        batch_output: 10,
        staff_id: 'evil',
      })
    );
  });

  it('requires a manufacturing operation id', () => {
    assert.throws(() =>
      manufacturingPostBodySchema.parse({
        recipe_id: 'recipe-1',
        batch_output: 12,
      })
    );
  });

  it('accepts valid manufacturing payload', () => {
    const parsed = manufacturingPostBodySchema.parse({
      operation_id: '6f1c1b5a-1d4e-4a1e-9c1a-6b2d3e4f5a6b',
      recipe_id: 'recipe-1',
      batch_output: 12,
      enforce_stock_check: true,
    });
    assert.equal(parsed.batch_output, 12);
    assert.equal(parsed.operation_id, '6f1c1b5a-1d4e-4a1e-9c1a-6b2d3e4f5a6b');
  });

  it('accepts a batch post that only names the operation', () => {
    const parsed = manufacturingBatchPostActionSchema.parse({
      action: 'post',
      operation_id: '6f1c1b5a-1d4e-4a1e-9c1a-6b2d3e4f5a6b',
    });
    assert.equal(parsed.action, 'post');
    assert.equal(parsed.recipe_id, undefined);
    assert.equal(parsed.batch_output, undefined);
  });

  it('rejects unknown keys on an operation-id batch post', () => {
    assert.throws(() =>
      manufacturingBatchPostActionSchema.parse({
        action: 'post',
        operation_id: '6f1c1b5a-1d4e-4a1e-9c1a-6b2d3e4f5a6b',
        staff_id: 'evil',
      })
    );
  });

  it('validates inventory move actions', () => {
    const parsed = inventoryMoveBodySchema.parse({
      productId: 'prod_1',
      action: 'rescue',
      quantity: 2,
    });
    assert.equal(parsed.action, 'rescue');
  });

  it('accepts offline clientMutationId on inventory mutations', () => {
    const move = inventoryMoveBodySchema.parse({
      productId: 'prod_1',
      action: 'waste',
      quantity: 1,
      clientMutationId: 'offline-mut-001',
    });
    assert.equal(move.clientMutationId, 'offline-mut-001');
    const patch = inventoryLevelsPatchSchema.parse({
      productId: 'prod_1',
      casesOnHand: 4,
      clientMutationId: 'offline-mut-002',
    });
    assert.equal(patch.casesOnHand, 4);
  });

  it('validates supplier analytics query', () => {
    const parsed = supplierAnalyticsQuerySchema.parse({ lookbackDays: '30' });
    assert.equal(parsed.lookbackDays, 30);
  });

  it('validates buy list forecast query', () => {
    const parsed = buyForecastQuerySchema.parse({
      lookbackDays: 7,
      leadTimeDays: 2,
      seasonalFactor: 1.2,
    });
    assert.equal(parsed.seasonalFactor, 1.2);
  });

  it('bounds volumetric scrap buckets', () => {
    assert.throws(() => volumetricScrapBodySchema.parse({ buckets: 0 }));
    assert.throws(() => volumetricScrapBodySchema.parse({ buckets: 9999 }));
  });

  it('rejects POS webhook lines without identifiers', () => {
    assert.throws(() =>
      posWebhookBodySchema.parse({
        externalRef: 'batch-1',
        lines: [{ quantity: 2 }],
      })
    );
  });

  it('rejects negative POS webhook quantities', () => {
    assert.throws(() =>
      posWebhookBodySchema.parse({
        externalRef: 'batch-2',
        lines: [{ productId: 'prod-1', quantity: -1 }],
      })
    );
  });

  it('accepts valid POS webhook batch', () => {
    const parsed = posWebhookBodySchema.parse({
      externalRef: 'POS-9001',
      lines: [{ productId: 'prod-1', quantity: 2, location: 'floor' }],
    });
    assert.equal(parsed.externalRef, 'POS-9001');
    assert.equal(parsed.lines[0]?.quantity, 2);
  });

  it('rejects blank inventory move quantities and accepts numeric strings', () => {
    const base = { productId: 'prod_1', action: 'rescue' as const };
    for (const quantity of ['', ' ', 'abc', Number.NaN, Number.POSITIVE_INFINITY, -1, 1e7]) {
      assert.equal(
        inventoryMoveBodySchema.safeParse({ ...base, quantity }).success,
        false,
        `quantity ${String(quantity)}`
      );
    }
    const whole = inventoryMoveBodySchema.parse({ ...base, quantity: '12' });
    const fractional = inventoryMoveBodySchema.parse({ ...base, quantity: '12.5' });
    assert.equal(whole.action, 'rescue');
    assert.equal(fractional.action, 'rescue');
    if (whole.action !== 'rescue' || fractional.action !== 'rescue') return;
    assert.equal(whole.quantity, 12);
    assert.equal(fractional.quantity, 12.5);
  });

  it('rejects bad yield factors and cross-type units on inventory levels', () => {
    const base = { productId: 'prod_1', packSize: 15, splitFactor: 1 };
    for (const yieldMultiplier of [0, -2, Number.NaN, Number.POSITIVE_INFINITY]) {
      const parsed = inventoryLevelsPatchSchema.safeParse({ ...base, yieldMultiplier });
      assert.equal(parsed.success, false, String(yieldMultiplier));
      if (!parsed.success) {
        assert.ok(
          schemaMessages(parsed.error).some((message) =>
            message.includes('Multiplier must be a finite number greater than 0.')
          )
        );
      }
    }
    const cross = inventoryLevelsPatchSchema.safeParse({
      ...base,
      yieldMultiplier: 1,
      packMeasureUnit: 'kg',
      yieldMeasureUnit: 'ml',
    });
    assert.equal(cross.success, false);
    if (!cross.success) {
      assert.ok(schemaMessages(cross.error).some((message) => message.includes('Cannot convert kg to ml')));
    }
    const ok = inventoryLevelsPatchSchema.parse({
      ...base,
      yieldMultiplier: 1000,
      packMeasureUnit: 'kg',
      yieldMeasureUnit: 'g',
    });
    assert.equal(ok.yieldMultiplier, 1000);
    assert.equal(ok.packMeasureUnit, 'kg');
    const catalogPair = inventoryLevelsPatchSchema.parse({
      ...base,
      yieldMultiplier: 1,
      packMeasureUnit: 'case',
      yieldMeasureUnit: 'pc',
    });
    assert.equal(catalogPair.packMeasureUnit, 'case');
    assert.equal(catalogPair.yieldMeasureUnit, 'pc');
  });

  it('rejects a blank casesOnHand on inventory levels', () => {
    assert.equal(
      inventoryLevelsPatchSchema.safeParse({ productId: 'prod_1', casesOnHand: '' }).success,
      false
    );
    assert.equal(
      inventoryLevelsPatchSchema.safeParse({ productId: 'prod_1', parCases: ' ' }).success,
      false
    );
    assert.equal(
      inventoryLevelsPatchSchema.parse({ productId: 'prod_1', casesOnHand: '4' }).casesOnHand,
      4
    );
  });

  it('rejects a blank leadTimeDays on the buy forecast query', () => {
    assert.equal(buyForecastQuerySchema.safeParse({ leadTimeDays: '' }).success, false);
    assert.equal(buyForecastQuerySchema.safeParse({ safetyDays: '' }).success, false);
    assert.equal(buyForecastQuerySchema.safeParse({ leadTimeDays: ' ' }).success, false);
    const defaults = buyForecastQuerySchema.parse({});
    assert.equal(defaults.leadTimeDays, 2);
    assert.equal(defaults.safetyDays, 1);
    assert.equal(buyForecastQuerySchema.parse({ leadTimeDays: '0', safetyDays: '3' }).leadTimeDays, 0);
    assert.equal(buyForecastQuerySchema.parse({ safetyDays: '0' }).safetyDays, 0);
  });

  it('rejects a blank price alert threshold and accepts a numeric string', () => {
    assert.equal(
      supplierAnalyticsQuerySchema.safeParse({ priceAlertThresholdPct: '' }).success,
      false
    );
    assert.equal(
      supplierAnalyticsQuerySchema.parse({ priceAlertThresholdPct: '12.5' }).priceAlertThresholdPct,
      12.5
    );
  });

  it('rejects a blank hourly rate and accepts a numeric string', () => {
    const base = {
      name: 'Ada Lovelace',
      email: 'ada@freshloop.test',
      position: 'Receiver',
    };
    assert.equal(createStaffBodySchema.safeParse({ ...base, hourlyRate: '' }).success, false);
    assert.equal(createStaffBodySchema.parse({ ...base, hourlyRate: '12.5' }).hourlyRate, 12.5);
  });

  it('rejects blank recipe labor, packaging, and shelf price strings', () => {
    const base = {
      name: 'Banana bread',
      yieldPortions: 10,
      ingredients: [{ productId: 'flour', quantity: 1 }],
    };
    for (const field of ['laborHours', 'laborRate', 'packagingCostPerUnit', 'targetRetailPrice'] as const) {
      assert.equal(recipeCreateBodySchema.safeParse({ ...base, [field]: '' }).success, false, field);
      assert.equal(recipeCreateBodySchema.safeParse({ ...base, [field]: ' ' }).success, false, field);
    }
    const parsed = recipeCreateBodySchema.parse({
      ...base,
      laborHours: '0.5',
      laborRate: '17.6',
      packagingCostPerUnit: '1',
      targetRetailPrice: '7.99',
    });
    assert.equal(parsed.laborHours, 0.5);
    assert.equal(parsed.laborRate, 17.6);
    assert.equal(parsed.packagingCostPerUnit, 1);
    assert.equal(parsed.targetRetailPrice, 7.99);
    assert.equal(recipeCreateBodySchema.parse(base).laborHours, undefined);
  });

  it('sanitizes signup name control chars and drops a client role', () => {
    const parsed = signupBodySchema.parse({
      name: 'Chef\x00One',
      email: 'chef@freshloop.test',
      password: 'freshloop1',
      role: 'Owner',
    });
    assert.equal(parsed.name, 'ChefOne');
    assert.equal('role' in parsed, false);
  });

  it('keeps required messages when supplier activity keys are missing', () => {
    const missingNote = manualActivityBodySchema.safeParse({ type: 'NOTE' });
    assert.equal(missingNote.success, false);
    if (!missingNote.success) {
      assert.ok(schemaMessages(missingNote.error).includes('Note is required.'));
    }
    assert.deepEqual(parseManualActivity({ type: 'NOTE' }), { ok: false, error: 'Note is required.' });

    const missingAmount = manualActivityBodySchema.safeParse({
      type: 'CREDIT',
      invoiceRef: 'INV-1',
      reason: 'SHORT',
    });
    assert.equal(missingAmount.success, false);
    if (!missingAmount.success) {
      assert.ok(schemaMessages(missingAmount.error).includes('Amount is required.'));
    }
    assert.deepEqual(
      parseManualActivity({ type: 'CREDIT', invoiceRef: 'INV-1', reason: 'SHORT' }),
      { ok: false, error: 'Amount is required.' }
    );

    const missingInvoice = manualActivityBodySchema.safeParse({
      type: 'CREDIT',
      amount: 12,
      reason: 'DAMAGED',
    });
    assert.equal(missingInvoice.success, false);
    if (!missingInvoice.success) {
      assert.ok(schemaMessages(missingInvoice.error).includes('Invoice reference is required.'));
    }
    assert.deepEqual(
      parseManualActivity({ type: 'CREDIT', amount: 12, reason: 'DAMAGED' }),
      { ok: false, error: 'Invoice reference is required.' }
    );

    const missingReason = manualActivityBodySchema.safeParse({
      type: 'CREDIT',
      amount: 12,
      invoiceRef: 'INV-1',
    });
    assert.equal(missingReason.success, false);
    if (!missingReason.success) {
      assert.ok(schemaMessages(missingReason.error).includes('Credit reason is required.'));
    }
    assert.deepEqual(
      parseManualActivity({ type: 'CREDIT', amount: 12, invoiceRef: 'INV-1' }),
      { ok: false, error: 'Credit reason is required.' }
    );

    const missingStatus = receiveCreditSchema.safeParse({});
    assert.equal(missingStatus.success, false);
    if (!missingStatus.success) {
      assert.equal(missingStatus.error.issues[0]?.message, 'Credit status must be RECEIVED.');
    }

    const missingVoid = voidActivitySchema.safeParse({});
    assert.equal(missingVoid.success, false);
    if (!missingVoid.success) {
      assert.equal(missingVoid.error.issues[0]?.message, 'A void reason is required.');
    }
    assert.deepEqual(parseVoidReason({}), { ok: false, error: 'A void reason is required.' });
  });

  it('uses the invalid message when a credit reason has the wrong type', () => {
    const viaUnion = manualActivityBodySchema.safeParse({
      type: 'CREDIT',
      amount: 12,
      invoiceRef: 'INV-1',
      reason: 4,
    });
    assert.equal(viaUnion.success, false);
    if (!viaUnion.success) {
      assert.ok(schemaMessages(viaUnion.error).includes('Credit reason is invalid.'));
    }
    assert.deepEqual(
      parseManualActivity({ type: 'CREDIT', amount: 12, invoiceRef: 'INV-1', reason: 4 }),
      { ok: false, error: 'Credit reason is invalid.' }
    );
  });

  it('requires an audit note only when the commit sends a price override', () => {
    const base = { confirmCommit: true as const, draftId: 'draft-1', supplierId: 'sup-1' };
    assert.equal(invoiceOcrCommitBodySchema.safeParse(base).success, true);
    const missing = invoiceOcrCommitBodySchema.safeParse({ ...base, manualReviewOverride: true });
    assert.equal(missing.success, false);
    if (!missing.success) {
      assert.equal(
        missing.error.issues.some((issue) => issue.message === 'A price override requires an audit note.'),
        true
      );
    }
    const noted = invoiceOcrCommitBodySchema.safeParse({
      ...base,
      manualReviewOverride: true,
      priceOverrideAuditNote: '  Manager confirmed the scanned case cost.  ',
    });
    assert.equal(noted.success, true);
    if (noted.success) {
      assert.equal(noted.data.priceOverrideAuditNote, 'Manager confirmed the scanned case cost.');
    }
  });

  it('validates voice logger commit payloads and caps confirmedItems length', () => {
    const valid = voiceLoggerBodySchema.safeParse({
      confirmCommit: true,
      staffId: 'ignored-client-id',
      transcript: '2 lbs bruised bananas',
      clientMutationId: 'mut-voice-1',
      confirmedItems: [
        { product_id: 'prod-1', quantity: 2, target_action: 'PULL_RESCUE', condition: 'Bruised' },
      ],
    });
    assert.equal(valid.success, true);

    assert.equal(
      voiceLoggerBodySchema.safeParse({ confirmCommit: true, confirmedItems: [] }).success,
      false
    );

    const tooMany = Array.from({ length: MAX_VOICE_CONFIRMED_ITEMS + 1 }, (_, i) => ({
      product_id: `prod-${i}`,
      quantity: 1,
      target_action: 'DISCARD' as const,
    }));
    assert.equal(
      voiceLoggerBodySchema.safeParse({ confirmCommit: true, confirmedItems: tooMany }).success,
      false
    );

    assert.equal(
      voiceLoggerBodySchema.safeParse({
        confirmCommit: true,
        confirmedItems: [{ product_id: 'prod-1', quantity: -1, target_action: 'DISCARD' }],
      }).success,
      false
    );
  });

  it('validates receiving disposition payloads and rejects negative or unknown fields', () => {
    const ok = receivingDispositionBodySchema.parse({
      externalLogId: 'log-123',
      itemName: 'Organic Apples',
      casesReceived: 2,
      caseCost: 24.5,
      reason: 'NOT_RECEIVED',
    });
    assert.equal(ok.casesReceived, 2);
    assert.equal(ok.caseCost, 24.5);

    assert.equal(
      receivingDispositionBodySchema.safeParse({
        externalLogId: 'log-123',
        itemName: 'Organic Apples',
        casesReceived: -1,
        caseCost: 10,
        reason: 'REMOVED',
      }).success,
      false
    );

    assert.equal(
      receivingDispositionBodySchema.safeParse({
        externalLogId: 'log-123',
        itemName: 'Organic Apples',
        casesReceived: 1,
        caseCost: 10,
        reason: 'REMOVED',
        extraKey: true,
      }).success,
      false
    );
  });

  it('validates admin settings PATCH body including numeric strings and rejects unknown keys', () => {
    const ok = adminSettingsPatchBodySchema.parse({
      storeName: 'FreshLoop Market',
      targetWastePct: 2.5,
      scrapBucketVolumeL: '20',
      estimatedWeightPerLiterKg: '0.65',
      defaultScrapCostPerKg: '3.5',
      defaultLaborRatePerHour: 17.6,
      pullSensitivityDays: 3,
      costGuardrailVariancePct: 20,
      priceChangeThresholdPct: 8,
      defaultParCases: 2.4,
    });
    assert.equal(ok.scrapBucketVolumeL, 20);
    assert.equal(ok.defaultParCases, 2);

    assert.equal(
      adminSettingsPatchBodySchema.safeParse({
        storeName: 'FreshLoop Market',
        targetWastePct: 2.5,
        scrapBucketVolumeL: 20,
        estimatedWeightPerLiterKg: 0.65,
        defaultScrapCostPerKg: 3.5,
        defaultLaborRatePerHour: 17.6,
        pullSensitivityDays: 3,
        costGuardrailVariancePct: 20,
        priceChangeThresholdPct: 8,
        defaultParCases: 2,
        unexpected: 'evil',
      }).success,
      false
    );
  });
});
