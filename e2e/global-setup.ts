import { chromium, type FullConfig } from '@playwright/test';
import { hashPassword } from '@/lib/auth/password';
import { saveInvoiceOcrDraft } from '@/lib/domains/receiving/invoiceOcrCommit';
import { assertConfirmCommitE2eOnly, assertE2eEnvironment } from '@/lib/domains/testing/e2eGuard';
import { prisma } from '@/lib/domains/inventory/ledger';
import { clearE2eState, writeE2eState } from './e2e-state';
import fs from 'node:fs';
import path from 'node:path';

async function globalSetup(config: FullConfig): Promise<void> {
  assertE2eEnvironment();
  assertConfirmCommitE2eOnly('browser');
  clearE2eState();

  const stamp = `e2e-ocr-${Date.now()}`;
  const email = `e2e.${stamp}@freshloop.test`;
  const password = `E2e-${stamp.slice(-8)}!`;
  const lineName = `E2E Dragonfruit ${stamp}`;
  const invoiceNumber = `E2E-INV-${stamp}`;
  const supplierName = `E2E Supplier ${stamp}`;

  const staff = await prisma.user.create({
    data: {
      name: `E2E Manager ${stamp}`,
      email,
      passwordHash: await hashPassword(password),
      position: 'Manager',
      role: 'STORE_MANAGER',
    },
  });
  const supplier = await prisma.supplier.create({ data: { name: supplierName } });

  const payload = {
    vendorName: supplierName,
    invoiceNumber,
    invoiceDate: '2026-12-01',
    totalAmount: 9,
    departmentBreakdown: { PRODUCE: 9 },
    scanStatus: 'ready' as const,
    scanAudited: true,
    clientScanId: stamp,
    pageCount: 1,
    scanPages: [
      {
        index: 1,
        status: 'read',
        attempt: 1,
        updatedAt: new Date().toISOString(),
      },
    ],
    supplierId: supplier.id,
    lines: [
      {
        product_id: '',
        quantity: 3,
        quantity_kind: 'units' as const,
        unit_cost: 3,
        line_name: lineName,
        department: 'PRODUCE' as const,
        case_pack_size: 1,
        line_confidence: 0.96,
        requires_approval: false,
        create_new: false,
      },
    ],
  };

  const draft = await saveInvoiceOcrDraft(staff.id, payload);

  await prisma.invoiceOcrDraft.update({
    where: { id: draft.id },
    data: { payload },
  });

  writeE2eState({
    stamp,
    staffId: staff.id,
    email,
    password,
    supplierId: supplier.id,
    supplierName,
    draftId: draft.id,
    lineName,
    invoiceNumber,
  });

  const baseURL = config.projects[0]?.use?.baseURL ?? process.env.FRESHLOOP_E2E_BASE_URL;
  if (!baseURL) throw new Error('Playwright baseURL is required for E2E login.');

  const authDir = path.join(process.cwd(), 'e2e', '.auth');
  fs.mkdirSync(authDir, { recursive: true });

  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`${baseURL}/login`);
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForURL((url) => !url.pathname.endsWith('/login'), { timeout: 60_000 });
  await page.context().storageState({ path: path.join(authDir, 'user.json') });
  await browser.close();
}

export default globalSetup;