import { prisma } from '@/lib/db/prisma';
import { purchaseOrderCycleIsOpen, PURCHASE_ORDER_OPEN_WINDOW_MS } from '@/components/features/orders/supplierMail';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import { prismaErrorCode } from '@/lib/db/prismaErrorCode';

const LEGACY_CASE_LINE = /^(\d+(?:\.\d+)?)\s+cases?\s*[-–]\s*/i;

export type OpenPoIncomingEntry = {
  incomingPoCases: number;
  hasUnparsedOpenPo: boolean;
};

export function parseLegacyPoCaseQuantity(line: string): number | null {
  const match = line.trim().match(LEGACY_CASE_LINE);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

export function parseLegacyPoBodyQuantities(
  body: string,
  productIds: readonly string[],
  productNames?: ReadonlyMap<string, string>
): { quantities: Record<string, number>; hasUnparsed: boolean } {
  const quantities: Record<string, number> = {};
  let hasUnparsed = false;
  const lines = body.split('\n');
  const idSet = new Set(productIds);

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const tabParts = line.split('\t');
    const textPart = tabParts[0] ?? line;
    const productId = tabParts[1]?.trim();
    const parsedQty = parseLegacyPoCaseQuantity(textPart);
    if (productId && idSet.has(productId)) {
      if (parsedQty != null) {
        quantities[productId] = (quantities[productId] ?? 0) + parsedQty;
      } else {
        hasUnparsed = true;
      }
      continue;
    }
    if (productNames && parsedQty != null) {
      for (const [id, name] of productNames) {
        if (!idSet.has(id)) continue;
        if (textPart.toLowerCase().includes(name.toLowerCase())) {
          quantities[id] = (quantities[id] ?? 0) + parsedQty;
        }
      }
    } else if (parsedQty == null && textPart.toLowerCase().includes('case')) {
      hasUnparsed = true;
    }
  }

  return { quantities, hasUnparsed };
}

function readLineQuantity(
  productId: string,
  lineQuantities: unknown,
  body: string,
  productIds: readonly string[]
): { cases: number; unparsed: boolean } {
  if (lineQuantities && typeof lineQuantities === 'object' && !Array.isArray(lineQuantities)) {
    const record = lineQuantities as Record<string, unknown>;
    const raw = record[productId];
    const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
    if (Number.isFinite(value) && value > 0) {
      return { cases: value, unparsed: false };
    }
  }
  const parsed = parseLegacyPoBodyQuantities(body, productIds).quantities[productId];
  if (parsed != null && parsed > 0) {
    return { cases: parsed, unparsed: false };
  }
  if (body.toLowerCase().includes('case') && productIds.includes(productId)) {
    return { cases: 0, unparsed: true };
  }
  return { cases: 0, unparsed: false };
}

export async function loadOpenPoIncomingByProduct(
  scope?: OperationalStoreScope
): Promise<Map<string, OpenPoIncomingEntry>> {
  const out = new Map<string, OpenPoIncomingEntry>();
  const storeFilter = operationalStoreWhere(scope);
  const now = new Date();
  const windowStart = new Date(now.getTime() - PURCHASE_ORDER_OPEN_WINDOW_MS);

  type OpenPoRow = {
    productIds: string[];
    status: string;
    updatedAt: Date;
    body: string;
    lineQuantities?: unknown;
  };
  let rows: OpenPoRow[] = [];

  try {
    rows = await prisma.purchaseOrderEmail.findMany({
      where: {
        status: { in: ['APPROVED', 'SENT'] },
        updatedAt: { gte: windowStart },
        ...(storeFilter ?? {}),
      },
      select: {
        productIds: true,
        status: true,
        updatedAt: true,
        body: true,
        lineQuantities: true,
      },
    });
  } catch (error) {
    if (prismaErrorCode(error) === 'P2022') {
      rows = await prisma.purchaseOrderEmail.findMany({
        where: {
          status: { in: ['APPROVED', 'SENT'] },
          updatedAt: { gte: windowStart },
          ...(storeFilter ?? {}),
        },
        select: {
          productIds: true,
          status: true,
          updatedAt: true,
          body: true,
        },
      });
    } else if (prismaErrorCode(error) !== 'P2021') {
      throw error;
    }
  }

  const productIdsForReceipts = [
    ...new Set(rows.flatMap((row) => row.productIds).filter(Boolean)),
  ];
  const receipts: Record<string, Date | null> = {};
  if (productIdsForReceipts.length > 0) {
    const groups = await prisma.inventoryTransaction.groupBy({
      by: ['productId'],
      where: {
        AND: [
          ...(storeFilter ? [storeFilter] : []),
          { productId: { in: productIdsForReceipts }, transactionType: 'Receive' },
        ],
      },
      _max: { timestamp: true },
    });
    for (const group of groups) receipts[group.productId] = group._max.timestamp;
  }

  for (const row of rows) {
    const open = purchaseOrderCycleIsOpen({
      updatedAt: row.updatedAt,
      productIds: row.productIds,
      now,
      lastReceiptAt: receipts,
    });
    if (!open) continue;
    for (const productId of row.productIds) {
      const { cases, unparsed } = readLineQuantity(
        productId,
        row.lineQuantities,
        row.body,
        row.productIds
      );
      const existing = out.get(productId) ?? { incomingPoCases: 0, hasUnparsedOpenPo: false };
      out.set(productId, {
        incomingPoCases: existing.incomingPoCases + cases,
        hasUnparsedOpenPo: existing.hasUnparsedOpenPo || unparsed,
      });
    }
  }

  return out;
}