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
    if (parsedQty == null) {
      if (textPart.toLowerCase().includes('case')) hasUnparsed = true;
      continue;
    }
    if (productNames) {
      const matches: Array<{ id: string; name: string }> = [];
      const lowered = textPart.toLowerCase();
      for (const [id, name] of productNames) {
        if (!idSet.has(id)) continue;
        const normalized = name.trim().toLowerCase();
        if (!normalized) continue;
        if (lowered.includes(normalized)) matches.push({ id, name: normalized });
      }
      const maximal = matches.filter(
        (candidate, _, all) =>
          !all.some(
            (other) =>
              other.name.length > candidate.name.length &&
              other.name.includes(candidate.name) &&
              lowered.includes(other.name)
          )
      );
      if (maximal.length === 1) {
        const matchedId = maximal[0]!.id;
        quantities[matchedId] = (quantities[matchedId] ?? 0) + parsedQty;
      } else if (maximal.length > 1) {
        hasUnparsed = true;
      } else {
        hasUnparsed = true;
      }
    } else if (parsedQty != null) {
      hasUnparsed = true;
    }
  }

  return { quantities, hasUnparsed };
}

function readLineQuantity(
  productId: string,
  lineQuantities: unknown,
  body: string,
  productIds: readonly string[],
  productNames?: ReadonlyMap<string, string>
): { cases: number; unparsed: boolean } {
  if (lineQuantities && typeof lineQuantities === 'object' && !Array.isArray(lineQuantities)) {
    const record = lineQuantities as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(record, productId)) {
      const raw = record[productId];
      const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
      if (Number.isFinite(value) && value >= 0) {
        return { cases: value > 0 ? value : 0, unparsed: false };
      }
    }
  }
  const parsed = parseLegacyPoBodyQuantities(body, productIds, productNames);
  const fromLegacy = parsed.quantities[productId];
  if (fromLegacy != null && fromLegacy > 0) {
    return { cases: fromLegacy, unparsed: false };
  }
  return { cases: 0, unparsed: true };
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
  const productNames = new Map<string, string>();
  if (productIdsForReceipts.length > 0) {
    const products = await prisma.product.findMany({
      where: { id: { in: productIdsForReceipts } },
      select: { id: true, name: true },
    });
    for (const product of products) {
      productNames.set(product.id, product.name);
    }
  }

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
        row.productIds,
        productNames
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