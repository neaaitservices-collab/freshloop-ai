import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { phoneBarItems } from '@/lib/navigation/phoneNav';
import { navItemsForRole } from '@/lib/navigation/navItems';
import { isNavHrefActive, resolveCommittedNavHref } from '@/lib/navigation/activeNavHref';
import { countApprovalBlockReason } from '@/lib/domains/inventory/countSessions/countSessionApprovePolicy';
import { formatShelfDaysLabel } from '@/lib/domains/inventory/shelfDaysLabel';

test('UX fix 1 — orders read-only catalog edits, par rollback, and readOnlyQuantity card rows', () => {
  const buyList = readFileSync('components/features/orders/BuyList.tsx', 'utf8');
  assert.match(buyList, /canEditSharedCatalogSubject/);
  assert.match(buyList, /const canEditCatalog = Boolean/);
  assert.match(buyList, /if \(!canEditCatalog\) return/);
  assert.match(buyList, /confirmedLevelsRef/);
  assert.match(buyList, /const restoreParLevel = /);
  assert.match(buyList, /restoreParLevel\(row\.productId\)/);
  assert.match(buyList, /readOnlyQuantity: false/);
  assert.match(buyList, /stepOrderQty/);
  assert.match(buyList, /if \(!canEditCatalog\) return/);
  assert.match(buyList, /const savePar = async/);
  assert.match(buyList, /savePar\(nextRow\)/);
  assert.doesNotMatch(buyList, /onDecrease=\{\(id\) => stepPar\(id, -1\)\}/);
  assert.match(buyList, /if \(result === false\) setValue\(row\.supplier\)/);

  const card = readFileSync('components/features/orders/OrdersSupplierCard.tsx', 'utf8');
  assert.match(card, /readOnlyQuantity\?: boolean/);
  assert.match(card, /row\.readOnlyQuantity \?/);
});

test('UX fix 2 — mobile header name opens profile and sign out stays separate', () => {
  const nav = readFileSync('components/layout/Navigation.tsx', 'utf8');
  const mobileHeader = nav.slice(nav.indexOf('md:hidden">'), nav.indexOf('<nav', nav.indexOf('md:hidden">')));
  assert.match(mobileHeader, /href="\/profile"/);
  assert.match(mobileHeader, /aria-label="Open profile"/);
  assert.match(mobileHeader, /signOutUser\(\)/);
  assert.match(mobileHeader, /Sign out/);
  assert.doesNotMatch(
    mobileHeader,
    /<Link[^>]+href="\/profile"[^>]*>[\s\S]*<\/Link>[\s\S]*onClick=\{\(\) => void signOutUser\(\)\}[\s\S]*\{activeUser\.name\}/
  );
});

test('UX fix 3 — profile email change requires current password in UI and PATCH body', () => {
  const profile = readFileSync('components/features/profile/PersonalProfile.tsx', 'utf8');
  assert.match(profile, /const \[currentPassword, setCurrentPassword\]/);
  assert.match(profile, /const emailChanged = Boolean/);
  assert.match(profile, /emailChanged \? \{ currentPassword \}/);
  assert.match(profile, /autoComplete="current-password"/);
  assert.match(profile, /Required to confirm an email change/);
});

test('UX fix 4 — production recent batch row actions are larger and confirm Cancel/Void', () => {
  const source = readFileSync(
    'components/features/production/ProductionBatchKitchenSection.tsx',
    'utf8'
  );
  assert.match(source, /const \[confirmAction, setConfirmAction\]/);
  assert.match(source, /kind: 'cancel' \| 'void'/);
  assert.match(source, /Confirm cancel/);
  assert.match(source, /Confirm void/);
  const recentList = source.slice(source.indexOf('const recentBatchesList'), source.indexOf('const recentBatchesBlock'));
  assert.match(recentList, /min-h-11/);
  assert.match(recentList, /px-3 py-2 text-xs/);
  assert.match(source, /Could not cancel batch/);
  assert.match(source, /Could not void batch/);
  assert.match(source, /onClick=\{\(\) => setConfirmAction\(\{ batchId: b\.id, kind: 'cancel' \}\)\}/);
  assert.match(source, /onClick=\{\(\) => setConfirmAction\(\{ batchId: b\.id, kind: 'void' \}\)\}/);
});

test('UX fix 5 — Square disconnect uses inline confirm, loading, and error handling', () => {
  const source = readFileSync('components/features/admin/PosConnectionModal.tsx', 'utf8');
  assert.match(source, /const \[confirmDisconnect, setConfirmDisconnect\]/);
  assert.match(source, /const \[disconnecting, setDisconnecting\]/);
  assert.match(source, /const runDisconnect = async \(\) =>/);
  assert.match(source, /\/api\/admin\/pos\/square\/disconnect/);
  assert.match(source, /json\?\.success === false/);
  assert.match(source, /Could not disconnect Square\./);
  assert.match(source, /Disconnect Square\?/);
  assert.match(source, /Confirm disconnect/);
  assert.match(source, /Disconnecting…/);
});

test('UX fix 6 — unit catalog delete requires inline confirmation before DELETE', () => {
  const source = readFileSync('components/features/admin/UnitsCatalogPanel.tsx', 'utf8');
  assert.match(source, /const \[confirmDeleteId, setConfirmDeleteId\]/);
  assert.match(source, /const \[deletingId, setDeletingId\]/);
  assert.match(source, /confirmDeleteId === unit\.id/);
  assert.match(source, /Confirm delete/);
  assert.match(source, /onClick=\{\(\) => setConfirmDeleteId\(unit\.id\)\}/);
  assert.match(source, /method: 'DELETE'/);
});

test('UX fix 7 — countApprovalBlockReason respects admin fallback and manager self-approval rules', () => {
  const actorId = 'mgr-1';
  const otherId = 'mgr-2';

  assert.equal(
    countApprovalBlockReason({
      actorId,
      actorRole: 'ADMIN',
      submittedBy: actorId,
      counterIds: [actorId],
    }),
    null
  );

  assert.equal(
    countApprovalBlockReason({
      actorId,
      actorRole: 'STORE_MANAGER',
      submittedBy: actorId,
      counterIds: [],
    }),
    'You cannot approve a count you submitted.'
  );

  assert.equal(
    countApprovalBlockReason({
      actorId,
      actorRole: 'INVENTORY_MANAGER',
      submittedBy: otherId,
      counterIds: [actorId],
    }),
    'You cannot approve a count you helped count.'
  );

  assert.equal(
    countApprovalBlockReason({
      actorId,
      actorRole: 'STORE_MANAGER',
      submittedBy: otherId,
      counterIds: ['staff-3'],
    }),
    null
  );

  const policy = readFileSync(
    'lib/domains/inventory/countSessions/countSessionApprovePolicy.ts',
    'utf8'
  );
  assert.match(policy, /export function countApprovalBlockReason/);
  const review = readFileSync('components/features/inventory/CountSessionReviewPanel.tsx', 'utf8');
  assert.match(review, /countApprovalBlockReason/);
  assert.match(review, /approveBlockedReason/);
});

test('UX fix 8 — dismissible toast and floor transfer success/error wiring', () => {
  const toast = readFileSync('components/ui/Toast.tsx', 'utf8');
  assert.match(toast, /dismissible\?: boolean/);
  assert.match(toast, /aria-label="Dismiss notification"/);
  assert.match(toast, /onClick=\{onDismiss\}/);

  const floor = readFileSync('components/features/inventory/FloorTransferPage.tsx', 'utf8');
  assert.match(floor, /variant="destructive"[\s\S]*dismissible/);
  assert.match(floor, /variant="success"[\s\S]*dismissible/);
  assert.match(floor, /durationMs=\{4000\}/);
});

test('UX fix 9 — active nav href resolves admin suppliers and inventory floor paths', () => {
  const desktopAdmin = navItemsForRole('STORE_MANAGER');
  assert.equal(resolveCommittedNavHref('/admin/suppliers', desktopAdmin), '/admin/suppliers');

  const phoneAdmin = phoneBarItems(navItemsForRole('ADMIN'));
  assert.equal(resolveCommittedNavHref('/admin/suppliers', phoneAdmin), '/admin');

  const phoneIm = phoneBarItems(navItemsForRole('INVENTORY_MANAGER'));
  assert.equal(resolveCommittedNavHref('/admin/suppliers', phoneIm), '/admin/suppliers');
  assert.equal(phoneIm.some((item) => item.href === '/profile'), false);

  const receiving = navItemsForRole('RECEIVING_CLERK');
  assert.equal(resolveCommittedNavHref('/inventory/floor', receiving), '/inventory');

  const floorStaff = navItemsForRole('FLOOR_STAFF');
  assert.equal(resolveCommittedNavHref('/inventory/floor', floorStaff), '/inventory/floor');

  assert.equal(isNavHrefActive('/admin/executive', '/admin', false), false);
});

test('UX fix 10 — shelf day labels and priority floor panel hideHeading', () => {
  assert.equal(formatShelfDaysLabel(-6), 'Expired 6 days ago');
  assert.equal(formatShelfDaysLabel(-1), 'Expired 1 day ago');
  assert.equal(formatShelfDaysLabel(0), '0 days left');
  assert.equal(formatShelfDaysLabel(1), '1 day left');
  assert.equal(formatShelfDaysLabel(3), '3 days left');

  const meta = readFileSync('components/features/inventory/RetailFloorItemCardMeta.tsx', 'utf8');
  assert.match(meta, /formatShelfDaysLabel\(days\)/);

  const floor = readFileSync('components/features/inventory/FloorTransferPage.tsx', 'utf8');
  assert.match(floor, /<RetailFloorTransferPanel[\s\S]*layoutVariant="operations"/);
  const panel = readFileSync('components/features/inventory/RetailFloorTransferPanel.tsx', 'utf8');
  assert.match(panel, /hideHeading\?: boolean/);
});

test('UX fix 11 — count assignee checklists show ROLE_LABELS instead of raw enum text', () => {
  for (const file of ['app/inventory/counts/page.tsx', 'components/features/inventory/RequestDatedCountForm.tsx']) {
    const source = readFileSync(file, 'utf8');
    const checklistStart = source.indexOf('function AssignEmployeesChecklist');
    assert.ok(checklistStart !== -1, file);
    const checklist = source.slice(checklistStart, checklistStart + 2500);
    assert.match(
      checklist,
      /isRoleName\(member\.role\)\s*\?\s*ROLE_LABELS\[member\.role\]\s*:\s*member\.role\.replace/
    );
  }
});