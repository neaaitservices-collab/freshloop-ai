import { prisma } from '@/lib/db/prisma';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';
import type { LaborWeekEntry } from '@/lib/domains/executive/laborHours';
import { mondayWeekStart, mondaysFallingInPeriod } from '@/lib/domains/executive/laborHours';
import { lastFullTorontoDay } from '@/lib/domains/executive/roiPeriod';
import { addCalendarDays, torontoToday } from '@/lib/domains/stats/storeTime';

export { mondaysFallingInPeriod, mondayWeekStart } from '@/lib/domains/executive/laborHours';
export { lastFullTorontoDay } from '@/lib/domains/executive/roiPeriod';

function weekStartToYmd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function weekStartFromYmd(ymd: string): Date {
  return new Date(`${ymd}T00:00:00.000Z`);
}

export async function resolveStoreIdForLabor(): Promise<string> {
  const setting = await prisma.storeSetting.findFirst({
    orderBy: { updatedAt: 'desc' },
    select: { storeId: true },
  });
  if (setting?.storeId) return setting.storeId;
  const store = await prisma.store.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } });
  if (!store) throw new Error('No store is configured for labor weeks.');
  return store.id;
}

export function recentLaborWeekStarts(now = new Date(), count = 12): string[] {
  const anchor = lastFullTorontoDay(now);
  const firstMonday = mondayWeekStart(anchor);
  const weeks: string[] = [];
  let monday = firstMonday;
  for (let i = 0; i < count; i += 1) {
    weeks.push(monday);
    monday = addCalendarDays(monday, -7);
  }
  return weeks.reverse();
}

export async function loadLaborWeekEntries(
  storeId: string,
  weekStarts: readonly string[]
): Promise<Map<string, LaborWeekEntry>> {
  if (weekStarts.length === 0) return new Map();
  const min = weekStarts[0]!;
  const max = weekStarts[weekStarts.length - 1]!;
  const rows = await prisma.storeLaborWeek.findMany({
    where: {
      storeId,
      weekStart: { gte: weekStartFromYmd(min), lte: weekStartFromYmd(max) },
    },
    select: {
      weekStart: true,
      hoursSaved: true,
      hourlyRateCents: true,
    },
  });
  const map = new Map<string, LaborWeekEntry>();
  for (const row of rows) {
    const ymd = weekStartToYmd(row.weekStart);
    map.set(ymd, {
      weekStart: ymd,
      hoursSaved: Number(row.hoursSaved),
      hourlyRateCents: row.hourlyRateCents,
    });
  }
  return map;
}

export async function loadLaborWeeksForPeriod(
  storeId: string,
  from: string,
  to: string
): Promise<Map<string, LaborWeekEntry>> {
  const weeks = mondaysFallingInPeriod(from, to);
  return loadLaborWeekEntries(storeId, weeks);
}

export async function upsertStoreLaborWeek(input: {
  storeId: string;
  weekStart: string;
  hoursSaved: number;
  hourlyRateCents: number;
  createdById: string;
}): Promise<LaborWeekEntry> {
  const row = await prisma.storeLaborWeek.upsert({
    where: {
      storeId_weekStart: {
        storeId: input.storeId,
        weekStart: weekStartFromYmd(input.weekStart),
      },
    },
    create: {
      storeId: input.storeId,
      weekStart: weekStartFromYmd(input.weekStart),
      hoursSaved: input.hoursSaved,
      hourlyRateCents: input.hourlyRateCents,
      createdById: input.createdById,
    },
    update: {
      hoursSaved: input.hoursSaved,
      hourlyRateCents: input.hourlyRateCents,
      createdById: input.createdById,
    },
    select: {
      weekStart: true,
      hoursSaved: true,
      hourlyRateCents: true,
    },
  });
  return {
    weekStart: weekStartToYmd(row.weekStart),
    hoursSaved: Number(row.hoursSaved),
    hourlyRateCents: row.hourlyRateCents,
  };
}

export async function defaultLaborRateCents(): Promise<number> {
  const setting = await findLatestStoreSetting();
  const rate = setting?.defaultLaborRatePerHour ?? 17.6;
  return Math.round(rate * 100);
}

export function currentTorontoWeekStart(now = new Date()): string {
  return mondayWeekStart(torontoToday(now));
}