import assert from 'node:assert/strict';
import test from 'node:test';
import { Department } from '@prisma/client';
import { mapSquareCategoryToDepartment } from '@/lib/domains/pos/squareCategoryDepartment';

test('maps primary department names case- and space-insensitively', () => {
  assert.equal(mapSquareCategoryToDepartment('  PRODUCE '), Department.PRODUCE);
  assert.equal(mapSquareCategoryToDepartment('dairy'), Department.DAIRY);
  assert.equal(mapSquareCategoryToDepartment('Bakery'), Department.BAKERY);
  assert.equal(mapSquareCategoryToDepartment('pantry'), Department.PANTRY);
  assert.equal(mapSquareCategoryToDepartment('Grocery'), Department.GROCERY);
});

test('maps deli and alcohol aliases', () => {
  assert.equal(mapSquareCategoryToDepartment('Deli'), Department.DELI_KITCHEN);
  assert.equal(mapSquareCategoryToDepartment('Prepared Foods'), Department.DELI_KITCHEN);
  assert.equal(mapSquareCategoryToDepartment('Kitchen'), Department.DELI_KITCHEN);
  assert.equal(mapSquareCategoryToDepartment('Beer'), Department.BEER_ALCOHOL);
  assert.equal(mapSquareCategoryToDepartment('Wine'), Department.BEER_ALCOHOL);
  assert.equal(mapSquareCategoryToDepartment('Alcohol'), Department.BEER_ALCOHOL);
  assert.equal(mapSquareCategoryToDepartment('Liquor'), Department.BEER_ALCOHOL);
});

test('ignores accents and unknown categories', () => {
  assert.equal(mapSquareCategoryToDepartment('Déli'), Department.DELI_KITCHEN);
  assert.equal(mapSquareCategoryToDepartment(null), null);
  assert.equal(mapSquareCategoryToDepartment(''), null);
  assert.equal(mapSquareCategoryToDepartment('Gift cards'), null);
  assert.equal(mapSquareCategoryToDepartment('Uncategorized'), null);
});