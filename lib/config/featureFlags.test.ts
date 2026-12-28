import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { isLabelPrintingEnabled, isMultiStoreFeatureEnabled } from '@/lib/config/featureFlags';

const prior = process.env.NEXT_PUBLIC_FEATURE_LABEL_PRINTING;
const priorMultiStore = process.env.FEATURE_MULTI_STORE;

afterEach(() => {
  if (prior === undefined) {
    delete process.env.NEXT_PUBLIC_FEATURE_LABEL_PRINTING;
  } else {
    process.env.NEXT_PUBLIC_FEATURE_LABEL_PRINTING = prior;
  }
  if (priorMultiStore === undefined) {
    delete process.env.FEATURE_MULTI_STORE;
  } else {
    process.env.FEATURE_MULTI_STORE = priorMultiStore;
  }
});

describe('featureFlags', () => {
  test('label printing is off when unset', () => {
    delete process.env.NEXT_PUBLIC_FEATURE_LABEL_PRINTING;
    assert.equal(isLabelPrintingEnabled(), false);
  });

  test('label printing is on only for the string true', () => {
    process.env.NEXT_PUBLIC_FEATURE_LABEL_PRINTING = 'true';
    assert.equal(isLabelPrintingEnabled(), true);
    process.env.NEXT_PUBLIC_FEATURE_LABEL_PRINTING = 'false';
    assert.equal(isLabelPrintingEnabled(), false);
    process.env.NEXT_PUBLIC_FEATURE_LABEL_PRINTING = '1';
    assert.equal(isLabelPrintingEnabled(), false);
  });

  test('multi-store is off when unset', () => {
    delete process.env.FEATURE_MULTI_STORE;
    assert.equal(isMultiStoreFeatureEnabled(), false);
  });

  test('multi-store is on only for the string true', () => {
    process.env.FEATURE_MULTI_STORE = 'true';
    assert.equal(isMultiStoreFeatureEnabled(), true);
    process.env.FEATURE_MULTI_STORE = 'false';
    assert.equal(isMultiStoreFeatureEnabled(), false);
    process.env.FEATURE_MULTI_STORE = '1';
    assert.equal(isMultiStoreFeatureEnabled(), false);
    process.env.FEATURE_MULTI_STORE = 'TRUE';
    assert.equal(isMultiStoreFeatureEnabled(), false);
  });
});