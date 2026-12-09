'use client';

import React, { forwardRef } from 'react';
import { ProductionActiveBomPanel } from '@/components/features/production/ProductionActiveBomPanel';
import type {
  ProductionActiveBomPrintHandle,
  ProductionBomRailProps,
} from '@/components/features/production/productionDashboardTypes';
import { cn } from '@/lib/utils/cn';

export type ProductionBomSectionProps = ProductionBomRailProps & {
  className?: string;
};

export const ProductionBomSection = forwardRef<
  ProductionActiveBomPrintHandle,
  ProductionBomSectionProps
>(function ProductionBomSection({ className, ...bomProps }, ref) {
  return (
    <section
      className={cn('relative z-0 min-w-0 overflow-hidden', className)}
      aria-label="Active BOM and grab-and-go labels"
    >
      <ProductionActiveBomPanel ref={ref} {...bomProps} layout="wide" />
    </section>
  );
});
