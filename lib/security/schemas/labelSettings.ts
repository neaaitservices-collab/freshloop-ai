import { z } from 'zod';
import {
  LABEL_FONT_SCALES,
  LABEL_LOGO_POSITIONS,
  LABEL_SIZE_PRESETS,
  LABEL_TEXT_ALIGNS,
} from '@/lib/domains/labels/labelSettingsTypes';

const positiveMm = z
  .number({ message: 'Millimetres must be a number.' })
  .finite()
  .positive()
  .max(500);

export const labelSettingsPatchBodySchema = z
  .object({
    sizePreset: z.enum(LABEL_SIZE_PRESETS),
    customWidthMm: positiveMm.nullable().optional(),
    customHeightMm: positiveMm.nullable().optional(),
    showName: z.boolean(),
    showPrice: z.boolean(),
    showUnitPrice: z.boolean(),
    showIngredients: z.boolean(),
    showAllergens: z.boolean(),
    showMadeOn: z.boolean(),
    showBestBefore: z.boolean(),
    showBatch: z.boolean(),
    showBarcode: z.boolean(),
    logoPosition: z.enum(LABEL_LOGO_POSITIONS),
    fontScale: z.enum(LABEL_FONT_SCALES),
    textAlign: z.enum(LABEL_TEXT_ALIGNS),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.sizePreset === 'custom') {
      if (value.customWidthMm == null || value.customHeightMm == null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Custom label size needs width and height in millimetres.',
          path: ['customWidthMm'],
        });
      }
    }
  });