import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';
import { PosConnectionEntryCard } from '@/components/features/admin/PosConnectionEntryCard';

test('PosConnectionEntryCard shows connected copy when squareConnected', () => {
  const connected = renderToStaticMarkup(React.createElement(PosConnectionEntryCard, { squareConnected: true }));
  assert.match(connected, /Square POS connected/);
  assert.match(connected, /Manage POS/);
});

test('PosConnectionEntryCard shows default connect copy when not connected', () => {
  const disconnected = renderToStaticMarkup(React.createElement(PosConnectionEntryCard));
  assert.match(disconnected, /Connect your POS/);
  assert.doesNotMatch(disconnected, /Manage POS/);
});