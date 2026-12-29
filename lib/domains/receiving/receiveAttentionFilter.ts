export type ReceiveLineFilter = 'attention' | 'all';

export type LineAttentionFacts = {
  needsCatalog: boolean;
  requiresApproval: boolean;
  priceJump: boolean;
  abovePriceList: boolean;
  dockCredit: boolean;
  zeroMisreadNeedsPrice: boolean;
  unusualPrice?: boolean;
};

export function lineNeedsAttention(facts: LineAttentionFacts): boolean {
  return (
    facts.needsCatalog ||
    facts.requiresApproval ||
    facts.priceJump ||
    facts.abovePriceList ||
    facts.dockCredit ||
    facts.zeroMisreadNeedsPrice ||
    facts.unusualPrice === true
  );
}

export function attentionCountForLines(factsPerLine: readonly LineAttentionFacts[]): number {
  return factsPerLine.filter((facts) => lineNeedsAttention(facts)).length;
}

export function defaultLineFilter(attentionCount: number): ReceiveLineFilter {
  return attentionCount > 0 ? 'attention' : 'all';
}

export function attentionLineIndexes(factsPerLine: readonly LineAttentionFacts[]): number[] {
  const out: number[] = [];
  factsPerLine.forEach((facts, index) => {
    if (lineNeedsAttention(facts)) out.push(index);
  });
  return out;
}

const ALL_LINES_PREVIEW_CAP = 3;

/** Needs attention shows every matching line; All lines keeps the first three. */
export function visibleLineIndexes(input: {
  filter: ReceiveLineFilter;
  totalLineCount: number;
  attentionIndexes: readonly number[];
}): number[] {
  if (input.filter === 'attention') {
    return [...input.attentionIndexes];
  }
  const cap = Math.min(input.totalLineCount, ALL_LINES_PREVIEW_CAP);
  return Array.from({ length: cap }, (_, index) => index);
}