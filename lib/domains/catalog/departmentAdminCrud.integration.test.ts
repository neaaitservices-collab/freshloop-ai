import assert from 'node:assert/strict';
import test from 'node:test';
import { DEPARTMENT_REF_IDS } from '@/lib/domains/catalog/departmentRef';
import { runDepartmentAdmin } from '@/lib/domains/catalog/departmentAdmin';
import { DEPARTMENT_BUILT_IN_NOT_DELETED } from '@/lib/domains/catalog/departmentDeleteRules';
import { departmentAdminDb } from '@/lib/domains/catalog/departmentAdminStore';
import { prisma } from '@/lib/db/prisma';
import {
  canRunDbIntegrationTests,
  connectIntegrationDbOrSkip,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

const skip = !isFreshloopCiTestDatabase(process.env.DATABASE_URL) && !canRunDbIntegrationTests();

test('department admin store delete rules on PG', { skip }, async (t) => {
  let connected = true;
  await connectIntegrationDbOrSkip(() => prisma.$connect(), (message) => {
    connected = false;
    t.skip(message);
  });
  if (!connected) return;

  const uncategorized = await prisma.departmentRef.findUnique({
    where: { id: DEPARTMENT_REF_IDS.UNCATEGORIZED },
  });
  assert.ok(uncategorized);
  assert.equal(uncategorized?.code, 'UNCATEGORIZED');

  const stamp = `dept-crud-${Date.now()}`;
  const code = `TEST_${stamp}`.replace(/[^A-Z0-9_]/g, '_').slice(0, 32);
  const created = await departmentAdminDb.insert({
    code,
    name: `Test ${stamp}`,
    active: true,
    sortOrder: 9990,
  });
  t.after(async () => {
    await prisma.departmentRef.deleteMany({ where: { id: created.id } }).catch(() => undefined);
  });

  assert.equal(await departmentAdminDb.countReferences(created), 0);
  assert.equal(await departmentAdminDb.deleteIfUnused(created), 'deleted');

  const recreated = await departmentAdminDb.insert({
    code,
    name: `Test ${stamp}`,
    active: true,
    sortOrder: 9990,
  });
  t.after(async () => {
    await prisma.product.deleteMany({ where: { departmentId: recreated.id } });
    await prisma.departmentRef.deleteMany({ where: { id: recreated.id } }).catch(() => undefined);
  });

  await prisma.product.create({
    data: {
      name: `Dept ref product ${stamp}`,
      department: 'PRODUCE',
      departmentId: recreated.id,
      supplier: 'Test',
      standardCost: 1,
      retailPrice: 2,
    },
  });
  assert.ok((await departmentAdminDb.countReferences(recreated)) >= 1);
  assert.equal(await departmentAdminDb.deleteIfUnused(recreated), 'in_use');
  assert.ok(await prisma.departmentRef.findUnique({ where: { id: recreated.id } }));

  const lineStamp = `dept-line-${Date.now()}`;
  const lineDept = await departmentAdminDb.insert({
    code: `LINE_${lineStamp}`.replace(/[^A-Z0-9_]/g, '_').slice(0, 32),
    name: `Line ${lineStamp}`,
    active: true,
    sortOrder: 9991,
  });
  const lineSupplier = await prisma.supplier.create({ data: { name: `Dept line vendor ${lineStamp}` } });
  t.after(async () => {
    await prisma.invoiceLineItem.deleteMany({ where: { departmentId: lineDept.id } });
    await prisma.vendorInvoice.deleteMany({ where: { supplierId: lineSupplier.id } });
    await prisma.supplier.deleteMany({ where: { id: lineSupplier.id } });
    await prisma.departmentRef.deleteMany({ where: { id: lineDept.id } }).catch(() => undefined);
  });
  await prisma.vendorInvoice.create({
    data: {
      vendorName: lineSupplier.name,
      supplierId: lineSupplier.id,
      invoiceDate: new Date(),
      totalAmount: 1,
      departmentBreakdown: { PRODUCE: 1 },
      invoiceLineItems: {
        create: {
          name: `Line item ${lineStamp}`,
          department: 'PRODUCE',
          departmentId: lineDept.id,
          quantity: 1,
          unit: 'cases',
          unitCost: 1,
          totalCost: 1,
        },
      },
    },
  });
  assert.equal(await departmentAdminDb.deleteIfUnused(lineDept), 'in_use');

  const invStamp = `dept-inv-${Date.now()}`;
  const invDept = await departmentAdminDb.insert({
    code: `INV_${invStamp}`.replace(/[^A-Z0-9_]/g, '_').slice(0, 32),
    name: `Inv ${invStamp}`,
    active: true,
    sortOrder: 9992,
  });
  t.after(async () => {
    await prisma.inventoryItem.deleteMany({ where: { departmentId: invDept.id } });
    await prisma.departmentRef.deleteMany({ where: { id: invDept.id } }).catch(() => undefined);
  });
  const now = new Date();
  await prisma.inventoryItem.create({
    data: {
      name: `Inventory ${invStamp}`,
      department: 'PRODUCE',
      departmentId: invDept.id,
      quantity: 1,
      unit: 'cases',
      receivedCost: 1,
      receivedDate: now,
      expirationDate: new Date(now.getTime() + 86_400_000),
      condition: 'Good',
      location: 'Main Storage',
    },
  });
  assert.equal(await departmentAdminDb.deleteIfUnused(invDept), 'in_use');

  const builtInDelete = await runDepartmentAdmin({
    role: 'ADMIN',
    method: 'DELETE',
    body: { id: DEPARTMENT_REF_IDS.PRODUCE },
    db: departmentAdminDb,
  });
  assert.equal(builtInDelete.status, 409);
  assert.equal(builtInDelete.body.error, DEPARTMENT_BUILT_IN_NOT_DELETED);
});