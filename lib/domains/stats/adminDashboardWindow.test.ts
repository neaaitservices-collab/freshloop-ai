import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  scorecardWastePct,
  StatsScorecardRows,
  wastePctPendingForRange,
} from '@/components/features/admin/AdminStats';
import {
  salesWasteStatus,
  WasteSalesGoalCard,
} from '@/components/features/admin/WasteSemaphoreCard';
import { statsRangeQuerySchema } from '@/lib/security/schemas/statsRange';
import {
  ADMIN_DASHBOARD_WINDOW_LABEL,
  adminDashboardWindow,
} from '@/lib/domains/stats/adminDashboardWindow';
import { adminHeaderMode } from '@/lib/navigation/appChrome';
import {
  calendarDaysInclusive,
  last30StoreDays,
  torontoRange,
  torontoToday,
} from '@/lib/domains/stats/storeTime';

test('the admin dashboard window is the rolling last 30 Toronto days', () => {
  const now = new Date('2026-06-15T16:00:00.000Z');
  const window = adminDashboardWindow(now);
  const expected = last30StoreDays(now);

  assert.equal(torontoToday(now), '2026-06-15');
  assert.equal(window.from, expected.from);
  assert.equal(window.to, expected.to);
  assert.equal(window.from, '2026-05-17');
  assert.equal(window.to, '2026-06-15');
  assert.equal(window.dayCount, 30);
  assert.equal(calendarDaysInclusive(window.from, window.to), 30);
  assert.equal(window.days.length, 30);
  assert.equal(window.days[0], window.from);
  assert.equal(window.days[29], window.to);
  assert.equal(window.label, 'Last 30 days');
  assert.equal(window.label, ADMIN_DASHBOARD_WINDOW_LABEL);

  const direct = torontoRange(window.from, window.to);
  assert.equal(window.range.startUtc.toISOString(), direct.startUtc.toISOString());
  assert.equal(window.range.endUtc.toISOString(), direct.endUtc.toISOString());
  assert.ok(window.range.startUtc < window.range.endUtc);

  const parsed = statsRangeQuerySchema.safeParse({ from: window.from, to: window.to });
  assert.equal(parsed.success, true);
  assert.equal(window.statsQuery, 'from=2026-05-17&to=2026-06-15');
  assert.equal(window.statsQuery.includes('preset'), false);
});

test('the window rolls on the Toronto midnight boundary, not UTC', () => {
  const before = adminDashboardWindow(new Date('2026-06-15T03:59:00.000Z'));
  const after = adminDashboardWindow(new Date('2026-06-15T04:00:00.000Z'));
  assert.equal(before.to, '2026-06-14');
  assert.equal(before.from, '2026-05-16');
  assert.equal(after.to, '2026-06-15');
  assert.equal(after.from, '2026-05-17');
  assert.equal(before.dayCount, 30);
  assert.equal(after.dayCount, 30);
});

test('Toronto day boundaries inside the window match torontoRange across DST', () => {
  const springNow = new Date('2026-03-08T17:00:00.000Z');
  const spring = adminDashboardWindow(springNow);
  assert.equal(spring.to, '2026-03-08');
  assert.equal(spring.days.includes('2026-03-08'), true);
  const springDay = torontoRange('2026-03-08', '2026-03-08');
  assert.equal(springDay.endUtc.getTime() - springDay.startUtc.getTime(), 23 * 60 * 60 * 1000);
  assert.equal(spring.range.endUtc.toISOString(), torontoRange(spring.from, spring.to).endUtc.toISOString());

  const fall = adminDashboardWindow(new Date('2026-11-02T16:00:00.000Z'));
  assert.equal(fall.to, '2026-11-02');
  assert.equal(fall.days.includes('2026-11-01'), true);
  const fallDay = torontoRange('2026-11-01', '2026-11-01');
  assert.equal(fallDay.endUtc.getTime() - fallDay.startUtc.getTime(), 25 * 60 * 60 * 1000);
  assert.equal(fall.range.startUtc.toISOString(), torontoRange(fall.from, fall.to).startUtc.toISOString());
});

test('the admin scorecard follows the shared date range and keeps on-hand live', () => {
  const dashboard = readFileSync('components/features/admin/AdminDashboard.tsx', 'utf8');
  const stats = readFileSync('components/features/admin/AdminStats.tsx', 'utf8');
  const figures = readFileSync('components/features/admin/DashboardFigures.tsx', 'utf8');
  const semaphore = readFileSync('components/features/admin/WasteSemaphoreCard.tsx', 'utf8');
  const page = readFileSync('app/admin/page.tsx', 'utf8');
  const adminLayout = readFileSync('app/admin/layout.tsx', 'utf8');
  const executive = readFileSync('app/admin/executive/page.tsx', 'utf8');
  const api = readFileSync('app/api/admin/stats/route.ts', 'utf8');
  const filter = readFileSync('components/features/admin/StatsDateFilter.tsx', 'utf8');
  const header = readFileSync('components/features/admin/AdminSectionHeader.tsx', 'utf8');
  const storeStats = readFileSync('lib/domains/stats/storeStats.ts', 'utf8');
  const periodClient = readFileSync('lib/domains/stats/adminPeriodClient.ts', 'utf8');
  const chart = readFileSync('components/features/admin/RescueOutcomeChart.tsx', 'utf8');

  assert.match(dashboard, /AdminStatsCard/);
  assert.equal(dashboard.includes('LazyRescueOutcomeChart'), false);
  assert.equal(dashboard.includes('RescueOutcomeChart'), false);
  assert.equal(dashboard.includes('AdminActionCenter'), false);
  assert.equal(dashboard.includes('Rescue rate'), false);
  assert.equal(dashboard.includes('StatsDateFilter'), false);

  assert.match(stats, /Inventory value/);
  assert.match(stats, /On hand now/);
  assert.match(stats, /Waste % of stock handled/);
  assert.match(stats, /Waste by department/);
  assert.equal(stats.includes('Scraps'), false);
  assert.match(stats, /Sales/);
  assert.match(stats, /Subtracted from main inventory/);
  assert.equal(stats.includes('Rescued'), false);
  assert.equal(stats.includes('>Lost<'), false);
  assert.equal(stats.includes('Of rescued \\+ discarded'), false);
  assert.match(stats, /useSearchParams/);
  assert.match(stats, /Suspense/);
  assert.equal(stats.includes('StatsDateFilter'), false);
  assert.equal(stats.includes("variant='full'"), false);
  assert.equal(stats.includes('Rescue rate'), false);
  assert.equal(stats.includes('wasteReductionPct'), false);
  assert.equal(stats.includes('cardRangeLabel'), false);
  assert.match(stats, /<details/);

  assert.match(semaphore, /WasteSalesGoalCard/);
  assert.equal(stats.includes('MarginHeadlineCard'), false);
  assert.match(figures, /<details/);
  assert.match(semaphore, /Waste vs sales/);
  assert.match(semaphore, /targetWastePct/);
  assert.equal(semaphore.includes('CONTROL_LOST_GOAL'), false);
  assert.equal(semaphore.includes('Waiting for'), false);
  assert.equal(semaphore.includes('POS'), false);

  assert.equal(figures.includes('preset=${activePreset}'), false);
  assert.equal(figures.includes('useSearchParams'), false);
  assert.match(figures, /fetchAdminStats\(''\)/);
  assert.equal(figures.includes('LazyDepartmentAlertsChart'), false);
  assert.equal(figures.includes('LazyRescueOutcomeChart'), false);
  assert.equal(figures.includes('adminDashboardWindow().statsQuery'), false);
  assert.equal(figures.includes('transferRangeLabel'), false);
  assert.equal(figures.includes('statsQuery ='), false);
  assert.match(figures, /short-dated/);
  assert.match(figures, /below par/);
  assert.match(figures, /row\.low > 0 \|\| row\.expiring > 0/);
  assert.match(figures, /setInventoryValue\(result\.stats\.inventoryValue\)/);
  assert.match(figures, /setInventoryValue\(initialStats\.inventoryValue\)/);

  assert.match(stats, /scope=period|periodFiguresQuery|createPeriodLoader/);
  assert.match(stats, /figuresForSelectedPreset\(preset, figures\)/);
  assert.match(stats, /applyPeriodLoad/);
  assert.match(stats, /role="alert"/);
  assert.match(figures, /if \(initialStats\) return/);
  assert.match(figures, /void refreshLive\(\)/);
  assert.match(stats, /Updating/);
  assert.match(periodClient, /scope=period/);
  assert.match(periodClient, /AbortController/);
  assert.match(periodClient, /myTicket !== ticket/);
  assert.match(periodClient, /statsBoundsCacheKey/);
  assert.match(periodClient, /productionTransfersAtCost/);
  assert.match(filter, /aria-label="Stats range"/);
  assert.match(filter, /Today/);
  assert.match(filter, /7 days/);
  assert.match(filter, /30 days/);
  assert.match(filter, /90 days/);
  assert.match(filter, /Month to date/);
  assert.equal(filter.includes('Last month'), false);
  assert.match(filter, /Custom/);
  assert.match(filter, /InvoiceDateField/);
  assert.match(filter, /Suspense/);
  assert.match(filter, /export function AdminDateFilter/);
  assert.equal(filter.includes("variant = 'full'"), false);
  assert.equal(filter.includes('variant === \'full\''), false);
  assert.match(header, /AdminDateFilter/);
  assert.match(header, /dateFilter/);
  assert.match(chart, /export function RescueOutcomeChart/);

  assert.match(page, /resolveAdminDateSearch\(/);
  assert.match(adminLayout, /AdminSectionHeader/);
  assert.equal(adminHeaderMode('/admin').dateFilter, true);
  assert.equal(page.includes('<AdminSectionHeader'), false);
  assert.equal(page.includes('adminDashboardWindowIgnoringQuery'), false);
  assert.match(page, /getAdminStoreStatsBundleRsc\(/);
  assert.match(executive, /permanentRedirect/);
  assert.match(executive, /parseRoiPeriod/);
  assert.equal(executive.includes('loadRoiReport'), false);
  assert.equal(page.includes('presetRange'), false);
  assert.equal(page.includes('statsRangeQuerySchema'), false);
  assert.equal(page.includes('rangeError'), false);

  assert.match(api, /presetRange/);
  assert.match(api, /statsRangeQuerySchema/);
  assert.match(api, /scope === 'period'/);
  assert.match(api, /getAdminPeriodFigures\(range\b/);
  const periodCall = api.indexOf('getAdminPeriodFigures(range');
  const bundleCall = api.indexOf('getAdminStoreStatsBundle(range');
  assert.ok(periodCall !== -1 && bundleCall !== -1 && periodCall < bundleCall);

  assert.match(storeStats, /export function getAdminPeriodFigures/);
  assert.match(storeStats, /getCachedRealTimeWastePctBounded/);
  assert.match(storeStats, /loadAdminWasteKpi/);
  assert.match(storeStats, /halfOpenWasteBounds\(transferRange\)/);
  assert.match(storeStats, /loadAdminWasteByDepartment/);
  assert.match(storeStats, /productionTransfersAtCost/);
  assert.equal(storeStats.includes('endUtc.getTime() - 1'), false);
  assert.match(storeStats, /"timestamp" < \$\{range\.endUtc\}/);
  const periodFn = storeStats.slice(
    storeStats.indexOf('async function loadAdminPeriodFigures'),
    storeStats.indexOf('async function loadStatProducts')
  );
  assert.match(periodFn, /Promise\.all/);
  assert.equal(periodFn.includes('getStockLevels'), false);
  assert.equal(periodFn.includes('outcomeDays'), false);
  assert.equal(periodFn.includes('departmentAlerts'), false);
  assert.equal(periodFn.includes('inventoryValue'), false);
  assert.equal(periodFn.includes('findMany'), false);
  assert.equal(storeStats.includes('inventoryTransaction.findMany'), false);
  const inventoryAt = storeStats.indexOf('let inventoryValue = 0;');
  const totalsAt = storeStats.indexOf('const cardTotals');
  assert.ok(inventoryAt !== -1 && totalsAt > inventoryAt);
  const inventoryBlock = storeStats.slice(inventoryAt, totalsAt);
  assert.equal(inventoryBlock.includes('transferRange'), false);
  assert.equal(inventoryBlock.includes('cardBounds'), false);
  assert.equal(inventoryBlock.includes('wasteKpiOptions'), false);
});

test('a withheld waste percent is not replaced by the stats copy', () => {
  assert.equal(scorecardWastePct({ wastePct: null }, 12), null);
  assert.equal(scorecardWastePct({ wastePct: 2.5 }, 12), 2.5);
  assert.equal(scorecardWastePct(null, 4), 4);
  assert.equal(scorecardWastePct(null, null), null);
  assert.equal(wastePctPendingForRange('mtd', 'week'), true);
  assert.equal(wastePctPendingForRange('mtd', 'mtd'), false);
  assert.equal(wastePctPendingForRange('mtd', null), true);
});

test('sales waste lights the store setting goal, not a lost-share goal', () => {
  assert.equal(salesWasteStatus(null, 2.5), 'on');
  assert.equal(salesWasteStatus(2.5, 2.5), 'on');
  assert.equal(salesWasteStatus(2.6, 2.5), 'over');
  assert.equal(salesWasteStatus(0, 2.5), 'on');
});

test('the scorecard renders waste goal, inventory, sales, rescued, and stock handled', () => {
  const html = renderToStaticMarkup(
    createElement(StatsScorecardRows, {
      periodPending: false,
      rescued: 1032,
      inventoryValue: 5533.6,
      sales: 400,
      wastePctStockHandled: 3.1,
      totalWasteValue: 200,
    })
  );
  assert.match(html, /Inventory value/);
  assert.match(html, /Waste % of stock handled/);
  assert.match(html, /3\.1%/);
  assert.equal(html.includes('Ledger waste ÷ sales'), false);
  assert.equal(html.includes('Control'), false);
  assert.equal(html.includes('Lost'), false);
  assert.equal(html.includes('Scraps'), false);
  assert.equal(html.includes('Rescued'), false);
  assert.equal(html.includes('$1,032'), false);

  const pending = renderToStaticMarkup(
    createElement(WasteSalesGoalCard, { wastePct: null, targetWastePct: 2.5, pending: true })
  );
  assert.match(pending, /Updating/);
  assert.match(pending, /≤ 2\.5%/);
  assert.equal(pending.includes('10%'), false);
});