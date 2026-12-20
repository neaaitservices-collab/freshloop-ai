'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

export function CountDueBadge({ reserveSlot = false }: { reserveSlot?: boolean }) {
  const [label, setLabel] = useState<string | null>(null);
  useEffect(() => {
    void fetch('/api/count-sessions/cycle-due', { cache: 'no-store' })
      .then(async (response) => {
        const json = (await response.json()) as { due?: { due?: boolean; label?: string } };
        if (json.due?.due && json.due.label) setLabel(json.due.label);
      })
      .catch(() => undefined);
  }, []);
  const link = label ? (
    <Link
      href="/inventory/counts"
      className="inline-flex min-h-11 items-center rounded-full border border-amber-500/40 bg-amber-950/40 px-3 text-xs font-bold text-amber-100"
    >
      Count due — {label}
    </Link>
  ) : null;

  if (reserveSlot) {
    return <span className="inline-flex min-h-11 items-center">{link}</span>;
  }
  if (!label) return null;
  return link;
}