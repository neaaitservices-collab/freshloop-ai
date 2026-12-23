import { prisma, prismaErrorCode } from '@/lib/db/prisma';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { getOperationalStoreSettings } from '@/lib/domains/stores/storeSettingsForStore';
import { normalizeCountReportEmailInput } from '@/lib/domains/stats/countReportEmailInput';

export function isMissingCountReportEmailColumn(error: unknown): boolean {
  const message = error instanceof Error ? error.message : '';
  if (!/count_report_email|countReportEmail/.test(message)) return false;
  if (prismaErrorCode(error) === 'P2022') return true;
  return /does not exist|not available/i.test(message);
}

type CountReportEmailRow = { countReportEmail?: string | null } | null;

async function readStoredCountReportEmail(): Promise<CountReportEmailRow> {
  return prisma.storeSetting.findFirst({
    orderBy: { updatedAt: 'desc' },
    select: { countReportEmail: true },
  });
}

export async function getCountReportEmail(
  read: () => Promise<CountReportEmailRow> = readStoredCountReportEmail,
  operationalScope?: OperationalStoreScope
): Promise<string | null> {
  const readFn =
    operationalScope?.multiStore === true
      ? async (): Promise<CountReportEmailRow> => {
          const row = await getOperationalStoreSettings(operationalScope);
          return row ? { countReportEmail: row.countReportEmail } : null;
        }
      : read;
  try {
    const row = await readFn();
    const stored = row?.countReportEmail ?? null;
    const normalized = normalizeCountReportEmailInput(stored);
    return normalized.ok ? normalized.value : null;
  } catch (error) {
    if (isMissingCountReportEmailColumn(error)) return null;
    throw error;
  }
}

type CountReportEmailWrite = (args: {
  where: { id: string };
  data: { countReportEmail: string | null };
  select: { id: true };
}) => Promise<{ id: string }>;

export async function saveCountReportEmail(
  storeSettingId: string,
  value: string | null,
  write: CountReportEmailWrite = (args) => prisma.storeSetting.update(args)
): Promise<void> {
  try {
    await write({
      where: { id: storeSettingId },
      data: { countReportEmail: value },
      select: { id: true },
    });
  } catch (error) {
    if (isMissingCountReportEmailColumn(error)) {
      if (value == null) return;
      throw new Error('The report email needs the latest database update. Ask your admin to apply it.');
    }
    throw error;
  }
}