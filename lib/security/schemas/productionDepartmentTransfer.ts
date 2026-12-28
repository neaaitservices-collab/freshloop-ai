import { z } from 'zod';
import { Department } from '@prisma/client';
import { productIdSchema } from '@/lib/security/schemas/common';
import { numericInput } from '@/lib/security/numericInput';

const foodDepartmentSchema = z.nativeEnum(Department).refine(
  (value) =>
  value !== Department.BEER_ALCOHOL && value !== Department.UNCATEGORIZED,
  { message: 'Destination must be a food department.' }
);

const clientMutationIdSchema = z.string().trim().min(8).max(128).optional();

export const sendProductionDepartmentTransferSchema = z
  .object({
    productId: productIdSchema,
    destinationDepartment: foodDepartmentSchema,
    quantity: numericInput(z.number().finite().positive().max(1_000_000)),
    note: z.string().trim().max(500).optional(),
    clientMutationId: clientMutationIdSchema,
  })
  .strip();

export const confirmProductionDepartmentTransferSchema = z
  .object({
    action: z.literal('confirm'),
    quantityReceived: numericInput(z.number().finite().min(0).max(1_000_000)),
    confirmMutationId: clientMutationIdSchema,
  })
  .strip();

export const cancelProductionDepartmentTransferSchema = z
  .object({
    action: z.literal('cancel'),
  })
  .strip();

export const productionDepartmentTransferActionSchema = z.discriminatedUnion('action', [
  confirmProductionDepartmentTransferSchema,
  cancelProductionDepartmentTransferSchema,
]);