import { z } from 'zod';
import { numericInput } from '@/lib/security/numericInput';
import { productIdSchema } from '@/lib/security/schemas/common';

const bundleComponentSchema = z
  .object({
    productId: productIdSchema,
    quantity: numericInput(z.number().finite().positive()),
  })
  .strict();

const bundleSkuSchema = z
  .string()
  .trim()
  .max(64)
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    return value.length > 0 ? value : undefined;
  });

function rejectDuplicateProducts(
  components: Array<{ productId: string }>,
  ctx: z.RefinementCtx
) {
  const seen = new Set<string>();
  for (const [index, component] of components.entries()) {
    if (seen.has(component.productId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['components', index, 'productId'],
        message: 'Each product can appear only once.',
      });
    }
    seen.add(component.productId);
  }
}

/** FreshLoop Square bundle recipe. Unknown keys are rejected. */
export const bundleRecipeBodySchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    bundleSku: bundleSkuSchema,
    bundlePrice: numericInput(z.number().finite().min(0)),
    isActive: z.boolean().optional(),
    components: z.array(bundleComponentSchema).min(1).max(50),
  })
  .strict()
  .superRefine((body, ctx) => {
    rejectDuplicateProducts(body.components, ctx);
  });

export const bundleRecipeUpdateBodySchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    bundleSku: bundleSkuSchema,
    bundlePrice: numericInput(z.number().finite().min(0)),
    isActive: z.boolean(),
    components: z.array(bundleComponentSchema).min(1).max(50),
  })
  .strict()
  .superRefine((body, ctx) => {
    rejectDuplicateProducts(body.components, ctx);
  });

export const bundleRecipeIdSchema = z.string().trim().min(1).max(128);

export type BundleRecipeBody = z.output<typeof bundleRecipeBodySchema>;
export type BundleRecipeUpdateBody = z.output<typeof bundleRecipeUpdateBodySchema>;
