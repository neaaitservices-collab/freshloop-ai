import { z } from 'zod';
import { isValidYmd, torontoToday } from '@/lib/domains/stats/storeTime';

import { countDepartmentCodeSchema } from '@/lib/security/schemas/departmentCode';

const assignedStaffIdSchema = z.string().trim().min(1).max(128);

export const countRequestCreateSchema = z
  .object({
    dueDate: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'dueDate must be YYYY-MM-DD.')
      .refine((value) => isValidYmd(value), 'dueDate is not a valid calendar day.')
      .refine((value) => value >= torontoToday(), 'dueDate cannot be before today in Toronto.'),
    scope: z.enum(['STORE', 'DEPARTMENTS']),
    departments: z.array(countDepartmentCodeSchema).optional(),
    assignedStaffIds: z.array(assignedStaffIdSchema).max(50).optional(),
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

export const countRequestStartSchema = z
  .object({
    scopeDepartment: countDepartmentCodeSchema.optional(),
  })
  .strict();