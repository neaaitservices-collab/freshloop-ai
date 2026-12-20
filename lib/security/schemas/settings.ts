import { z } from 'zod';
import { numericInput } from '@/lib/security/numericInput';
import type { PlatformSettings } from '@/lib/domains/stats/platformSettingsDefaults';
import { normalizeCountReportEmailInput } from '@/lib/domains/stats/countReportEmailInput';

export const adminSettingsPatchBodySchema = z
  .object({
    storeName: z
      .string({ message: 'Store name is required.' })
      .trim()
      .min(1, 'Store name is required.')
      .max(120, 'Store name must be 120 characters or fewer.'),
    targetWastePct: numericInput(
      z
        .number({ message: 'Waste target must be a number.' })
        .finite('Waste target must be a number.')
        .min(0, 'Waste target must be between 0 and 100.')
        .max(100, 'Waste target must be between 0 and 100.')
    ),
    scrapBucketVolumeL: numericInput(
      z
        .number({ message: 'Scrap bucket size must be a number.' })
        .finite('Scrap bucket size must be a number.')
        .positive('Scrap bucket size must be greater than 0.')
        .max(10_000, 'Scrap bucket size is too large.')
    ),
    estimatedWeightPerLiterKg: numericInput(
      z
        .number({ message: 'Trim density must be a number.' })
        .finite('Trim density must be a number.')
        .positive('Trim density must be greater than 0.')
        .max(100, 'Trim density is too large.')
    ),
    defaultScrapCostPerKg: numericInput(
      z
        .number({ message: 'Scrap cost must be a number.' })
        .finite('Scrap cost must be a number.')
        .min(0, 'Scrap cost cannot be negative.')
        .max(10_000, 'Scrap cost is too large.')
    ),
    defaultLaborRatePerHour: numericInput(
      z
        .number({ message: 'Labor rate must be a number.' })
        .finite('Labor rate must be a number.')
        .positive('Labor rate must be greater than 0.')
        .max(1_000, 'Labor rate is too large.')
    ),
    pullSensitivityDays: z.union([z.literal(2), z.literal(3), z.literal(4)], {
      message: 'Pull window must be 2, 3, or 4 days.',
    }),
    costGuardrailVariancePct: numericInput(
      z
        .number({ message: 'Invoice alert must be a number.' })
        .finite('Invoice alert must be a number.')
        .min(0, 'Invoice alert must be between 0 and 100.')
        .max(100, 'Invoice alert must be between 0 and 100.')
    ),
    priceChangeThresholdPct: numericInput(
      z
        .number({ message: 'Price change alert must be a number.' })
        .finite('Price change alert must be a number.')
        .min(0, 'Price change alert must be between 0 and 100.')
        .max(100, 'Price change alert must be between 0 and 100.')
    ),
    defaultParCases: numericInput(
      z
        .number({ message: 'Minimum stock must be a number.' })
        .finite('Minimum stock must be a number.')
        .min(0, 'Minimum stock must be between 0 and 999 cases.')
        .max(999, 'Minimum stock must be between 0 and 999 cases.')
    ).transform((value) => Math.round(value)),
    countReportEmail: z
      .union([z.string(), z.null()])
      .optional()
      .transform((value, ctx) => {
        if (value === undefined) return undefined;
        const normalized = normalizeCountReportEmailInput(value);
        if (!normalized.ok) {
          ctx.addIssue({ code: 'custom', message: normalized.error });
          return z.NEVER;
        }
        return normalized.value;
      }),
    fefoExpiryGraceDays: numericInput(
      z
        .number({ message: 'FEFO grace window must be a number.' })
        .int('FEFO grace window must be a whole number of days.')
        .min(0, 'FEFO grace window must be between 0 and 30 days.')
        .max(30, 'FEFO grace window must be between 0 and 30 days.')
    ).optional(),
  })
  .strict() satisfies z.ZodType<PlatformSettings, unknown>;
