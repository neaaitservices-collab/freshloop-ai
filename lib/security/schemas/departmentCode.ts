import { z } from 'zod';
import { normalizeDepartmentCodeInput } from '@/lib/domains/catalog/departmentCode';

export const departmentCodeSchema = z.string().transform((value, ctx) => {
  const code = normalizeDepartmentCodeInput(value);
  if (!code) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid department code' });
    return z.NEVER;
  }
  return code;
});

export const countDepartmentCodeSchema = departmentCodeSchema;