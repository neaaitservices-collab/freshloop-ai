/**
 * Guarded pilot reset: clears operational data; preserves staff, departments, store config.
 * Run via: npm run db:reset:pilot (requires env guards — see docs/DEPLOYMENT.md).
 */

import type { Prisma, PrismaClient } from '@prisma/client';

export {
  parseDatabaseUrl,
  PilotResetGuardError,
  validatePilotResetEnv,
} from './pilotResetGuard';

import { validatePilotResetEnv } from './pilotResetGuard';

type Tx = Prisma.TransactionClient;

type DeleteStep = {
  table: string;
  run: (tx: Tx) => Promise<{ count: number }>;
};

/** Child-to-parent order for every operational model in prisma/schema.prisma. */
const PILOT_RESET_DELETE_STEPS: DeleteStep[] = [
  {
    table: 'supplier_invoice_line_aliases',
    run: (tx) => tx.supplierInvoiceLineAlias.deleteMany(),
  },
  {
    table: 'supplier_invoice_key_aliases',
    run: (tx) => tx.supplierInvoiceKeyAlias.deleteMany(),
  },
  {
    table: 'supplier_invoice_date_links',
    run: (tx) => tx.supplierInvoiceDateLink.deleteMany(),
  },
  {
    table: 'supplier_invoice_events',
    run: (tx) => tx.supplierInvoiceEvent.deleteMany(),
  },
  {
    table: 'supplier_invoice_lines',
    run: (tx) => tx.supplierInvoiceLine.deleteMany(),
  },
  {
    table: 'supplier_invoice_documents',
    run: (tx) => tx.supplierInvoiceDocument.deleteMany(),
  },
  {
    table: 'supplier_quality_events',
    run: (tx) => tx.supplierQualityEvent.deleteMany(),
  },
  {
    table: 'receiving_dispositions',
    run: (tx) => tx.receivingDisposition.deleteMany(),
  },
  {
    table: 'invoice_line_items',
    run: (tx) => tx.invoiceLineItem.deleteMany(),
  },
  {
    table: 'price_variance_logs',
    run: (tx) => tx.priceVarianceLog.deleteMany(),
  },
  {
    table: 'supplier_activities',
    run: (tx) => tx.supplierActivity.deleteMany(),
  },
  {
    table: 'purchase_order_emails',
    run: (tx) => tx.purchaseOrderEmail.deleteMany(),
  },
  {
    table: 'supplier_product_matches',
    run: (tx) => tx.supplierProductMatch.deleteMany(),
  },
  {
    table: 'vendor_invoices',
    run: (tx) => tx.vendorInvoice.deleteMany(),
  },
  {
    table: 'invoice_ocr_drafts',
    run: (tx) => tx.invoiceOcrDraft.deleteMany(),
  },
  {
    table: 'receiving_deliveries',
    run: (tx) => tx.receivingDelivery.deleteMany(),
  },
  {
    table: 'ledger_idempotency_keys',
    run: (tx) => tx.ledgerIdempotencyKey.deleteMany(),
  },
  {
    table: 'manufacturing_operations',
    run: (tx) => tx.manufacturingOperation.deleteMany(),
  },
  {
    table: 'inventory_lots',
    run: (tx) => tx.inventoryLot.deleteMany(),
  },
  {
    table: 'markdown_events',
    run: (tx) => tx.markdownEvent.deleteMany(),
  },
  {
    table: 'floor_bundle_promos',
    run: (tx) => tx.floorBundlePromo.deleteMany(),
  },
  {
    table: 'Inventory_Transactions',
    run: (tx) => tx.inventoryTransaction.deleteMany(),
  },
  {
    table: 'recipe_boms',
    run: (tx) => tx.recipeBOM.deleteMany(),
  },
  {
    table: 'recipes',
    run: (tx) => tx.recipe.deleteMany(),
  },
  {
    table: 'bundle_items',
    run: (tx) => tx.bundleItem.deleteMany(),
  },
  {
    table: 'pos_mappings',
    run: (tx) => tx.pOSMapping.deleteMany(),
  },
  {
    table: 'bundles',
    run: (tx) => tx.bundle.deleteMany(),
  },
  {
    table: 'inventory_items',
    run: (tx) => tx.inventoryItem.deleteMany(),
  },
  {
    table: 'voice_logs',
    run: (tx) => tx.voiceLog.deleteMany(),
  },
  {
    table: 'store_labor_weeks',
    run: (tx) => tx.storeLaborWeek.deleteMany(),
  },
  {
    table: 'products',
    run: (tx) => tx.product.deleteMany(),
  },
  {
    table: 'suppliers',
    run: (tx) => tx.supplier.deleteMany(),
  },
];

export async function runPilotDataReset(
  prisma: PrismaClient,
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};

  await prisma.$transaction(
    async (tx) => {
      for (const step of PILOT_RESET_DELETE_STEPS) {
        const result = await step.run(tx);
        counts[step.table] = result.count;
      }
    },
    { timeout: 120_000 },
  );

  return counts;
}

function printSummary(counts: Record<string, number>): void {
  console.log('\n=== Pilot reset complete ===\n');
  let total = 0;
  for (const step of PILOT_RESET_DELETE_STEPS) {
    const n = counts[step.table] ?? 0;
    total += n;
    console.log(`  ${step.table}: ${n} row(s) deleted`);
  }
  console.log(`\n  Total rows deleted: ${total}`);
  console.log(
    '\nPreserved: staff_users, auth_accounts, auth_sessions, auth_verification_tokens, department_refs, store_settings, stores\n',
  );
}

async function main(): Promise<void> {
  validatePilotResetEnv();
  const { prisma } = await import('@/lib/db/prisma');
  try {
    const counts = await runPilotDataReset(prisma);
    printSummary(counts);
  } finally {
    await prisma.$disconnect();
  }
}

const invokedAsMain = process.argv[1]?.includes('reset-for-pilot') ?? false;
if (invokedAsMain) {
  void main().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(message);
    process.exit(1);
  });
}