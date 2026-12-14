import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { isLabelPrintingEnabled } from '@/lib/config/featureFlags';

const prior = process.env.NEXT_PUBLIC_FEATURE_LABEL_PRINTING;

afterEach(() => {
  if (prior === undefined) {
    delete process.env.NEXT_PUBLIC_FEATURE_LABEL_PRINTING;
  } else {
    process.env.NEXT_PUBLIC_FEATURE_LABEL_PRINTING = prior;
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
});