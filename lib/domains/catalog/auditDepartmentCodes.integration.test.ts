import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/domains/inventory/ledger';
import { runDepartmentCodeAudit } from '@/lib/domains/catalog/auditDepartmentCodes';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

test('department audit dry-run writes nothing and apply is idempotent', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `dept-audit-${Date.now()}`;
  const produce = await prisma.departmentRef.upsert({
    where: { code: 'PRODUCE' },
    update: {},
    create: {
      id: 'd1000000-0000-4000-8000-000000000001',
      code: 'PRODUCE',
      name: 'Produce',
      sortOrder: 10,
    },
  });
  const dairy = await prisma.departmentRef.upsert({
    where: { code: 'DAIRY' },
    update: {},
    create: {
      id: 'd1000000-0000-4000-8000-000000000002',
      code: 'DAIRY',
      name: 'Dairy',
      sortOrder: 20,
    },
  });
  const product = await prisma.product.create({
    data: {
      name: `Audit apples ${stamp}`,
      department: 'PRODUCE',
      departmentId: dairy.id,
      standardCost: 1,
      shelfLifeDays: 4,
    },
  });

  t.after(async () => {
    await prisma.product.deleteMany({ where: { id: product.id } });
  });

  const ledgerBefore = await prisma.inventoryTransaction.count({ where: { productId: product.id } });
  const dry = await runDepartmentCodeAudit(prisma, { apply: false, confirm: false, ids: [product.id] });
  assert.equal(dry.applied, false);
  assert.ok(dry.relinks.some((row) => row.id === product.id && row.toDepartmentId === produce.id));
  const afterDry = await prisma.product.findUnique({ where: { id: product.id } });
  assert.equal(afterDry?.departmentId, dairy.id);
  assert.equal(afterDry?.department, 'PRODUCE');

  const applied = await runDepartmentCodeAudit(prisma, { apply: true, confirm: true, ids: [product.id] });
  assert.equal(applied.applied, true);
  const linked = await prisma.product.findUnique({ where: { id: product.id } });
  assert.equal(linked?.departmentId, produce.id);
  assert.equal(linked?.department, 'PRODUCE');
  assert.equal(await prisma.inventoryTransaction.count({ where: { productId: product.id } }), ledgerBefore);

  const second = await runDepartmentCodeAudit(prisma, { apply: true, confirm: true, ids: [product.id] });
  assert.equal(
    second.relinks.some((row) => row.id === product.id),
    false
  );
  const still = await prisma.product.findUnique({ where: { id: product.id } });
  assert.equal(still?.departmentId, produce.id);
  assert.equal(await prisma.inventoryTransaction.count({ where: { productId: product.id } }), ledgerBefore);
});
