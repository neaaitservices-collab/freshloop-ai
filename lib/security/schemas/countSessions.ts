import { z } from 'zod';
import { numericInput } from '@/lib/security/numericInput';

const inventoryLocationSchema = z.enum([
  'Main_Storage',
  'Retail_Floor',
  'Kitchen_Prep',
  'Deli_Grab_N_Go',
]);

const departmentSchema = z.enum([
  'PRODUCE',
  'DAIRY',
  'BAKERY',
  'PANTRY',
  'DELI_KITCHEN',
  'GROCERY',
  'BEER_ALCOHOL',
]);

const assignedStaffIdSchema = z.string().trim().min(1).max(128);

export const countAssignStaffSchema = z
  .object({
    action: z.literal('assign'),
    assignedStaffIds: z.array(assignedStaffIdSchema).max(50),
  })
  .strict();

export const countSessionCreateSchema = z
  .object({
    scopeLocation: inventoryLocationSchema.nullable().optional(),
    scopeDepartment: departmentSchema.nullable().optional(),
    assignedStaffIds: z.array(assignedStaffIdSchema).max(50).optional(),
  })
  .strict()
  .refine((body) => body.scopeLocation || body.scopeDepartment, {
    message: 'Choose a location and/or department.',
  });

export const countLineUpsertSchema = z
  .object({
    productId: z.string().trim().min(1).max(128),
    location: inventoryLocationSchema,
    quantity: numericInput(
      z
        .number({ message: 'quantity must be a number.' })
        .finite()
        .min(0)
        .max(1_000_000)
    ),
    unit: z.string().trim().min(1).max(32),
    pendingVendorCredit: z.boolean().optional(),
    barcode: z.string().trim().max(64).nullable().optional(),
  })
  .strict();

export const countSessionIdSchema = z.string().trim().min(1).max(128);

export const countLineReviewSchema = z
  .object({
    reasonCode: z
      .enum(['DAMAGE', 'MISRECEIVE', 'THEFT_SUSPECTED', 'UNLOGGED_WASTE', 'OTHER'])
      .nullable()
      .optional(),
    reasonNote: z.union([z.string().trim().max(500), z.null()]).optional(),
    recountRequested: z.boolean().optional(),
  })
  .strict();

export const countApproveSchema = z.object({ action: z.literal('approve') }).strict();