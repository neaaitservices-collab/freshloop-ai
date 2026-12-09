import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
function read(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), "utf8");
}

test("receive list is labeled as deliveries", () => {
  const carousel = read("components/features/receive/InvoiceItemsCarousel.tsx");
  const dashboard = read(
    "components/features/receive/YieldPricingDashboard.tsx",
  );
  assert.match(carousel, /aria-label="Recent deliveries"/);
  assert.match(carousel, /Recent deliveries \(\{items\.length\}\)/);
  assert.match(carousel, /Swipe to browse deliveries/);
  assert.equal(carousel.includes("Invoice items"), false);
  assert.equal(dashboard.includes('text-slate-400">Deliveries'), false);
});

test("dialog close controls stay above the backdrop", () => {
  const shell = read("components/ui/layout/ModalShell.tsx");
  assert.match(shell, /createPortal\(dialog, document\.body\)/);
  assert.match(shell, /setMounted\(true\)/);
  assert.equal(shell.includes("typeof document"), false);
  assert.match(shell, /topModal\(\) !== id/);
  assert.match(shell, /className="absolute inset-0 z-0"/);
  assert.match(shell, /pointer-events-auto relative z-10/);
  for (const file of [
    "components/features/admin/StaffEmployeeModal.tsx",
    "components/features/admin/ScrapBucketSettingsModal.tsx",
    "components/features/inventory/ItemSettingsModal.tsx",
  ]) {
    const src = read(file);
    const close = src.indexOf('aria-label="Close');
    assert.ok(close !== -1, file);
    assert.match(
      src.slice(close - 220, close),
      /pointer-events-auto relative z-30|relative z-30 pointer-events-auto/,
    );
  }
});
