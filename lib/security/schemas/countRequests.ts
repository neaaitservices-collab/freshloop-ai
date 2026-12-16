import { z } from 'zod';
import { isValidYmd, torontoToday } from '@/lib/domains/stats/storeTime';

const departmentSchema = z.enum([
  'PRODUCE',
  'DAIRY',
  'BAKERY',
  'PANTRY',
  'DELI_KITCHEN',
  'GROCERY',
  'BEER_ALCOHOL',
]);

export const countRequestCreateSchema = z
  .object({
    dueDate: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'dueDate must be YYYY-MM-DD.')
      .refine((value) => isValidYmd(value), 'dueDate is not a valid calendar day.')
      .refine((value) => value >= torontoToday(), 'dueDate cannot be before today in Toronto.'),
    scope: z.enum(['STORE', 'DEPARTMENTS']),
    departments: z.array(departmentSchema).optional(),
    note: z.union([z.string().trim().max(500), z.null()]).optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.scope === 'STORE') return;
    const departments = body.departments ?? [];
    if (departments.length < 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'departments must include at least one department.',
        path: ['departments'],
      });
      return;
    }
    const unique = new Set(departments);
    if (unique.size !== departments.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'departments must not contain duplicates.',
        path: ['departments'],
      });
    }
  });

export const countRequestIdParamSchema = z.string().trim().min(1).max(128);