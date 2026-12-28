'use client';

import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
type RetagTask = {
  id: string;
  vendorName: string;
  invoiceNumber: string;
  createdByName: string | null;
  doneCount: number;
  lineCount: number;
  status?: string;
  lines: Array<{
    id: string;
    itemName: string;
    doneAt: string | null;
  }>;
};

export function ShelfRetagTasksCard({ tasks: initialTasks }: { tasks?: RetagTask[] }) {
  const [tasks, setTasks] = useState<RetagTask[]>(initialTasks ?? []);
  const [busyLine, setBusyLine] = useState<string | null>(null);

  useEffect(() => {
    if (initialTasks) return;
    void fetch('/api/receiving-invoices/retag-tasks?status=OPEN')
      .then(async (response) => {
        const json = (await response.json()) as { success?: boolean; tasks?: RetagTask[] };
        if (response.ok && json.success && json.tasks) setTasks(json.tasks);
      })
      .catch(() => undefined);
  }, [initialTasks]);

  if (tasks.length === 0) return null;

  const markDone = async (taskId: string, lineId: string) => {
    setBusyLine(lineId);
    try {
      const response = await fetch(`/api/receiving-invoices/retag-tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lineId, done: true }),
      });
      const json = (await response.json()) as { success?: boolean; task?: RetagTask };
      if (response.ok && json.success && json.task) {
        setTasks((prev) => prev.map((task) => (task.id === taskId ? json.task! : task)).filter((t) => t.status !== 'DONE'));
      }
    } finally {
      setBusyLine(null);
    }
  };

  return (
    <section className="mt-4 rounded-2xl border border-slate-800 bg-slate-900/50 p-4">
      <h2 className="text-base font-semibold text-slate-100">Shelf re-tag tasks</h2>
      <ul className="mt-3 space-y-4">
        {tasks.map((task) => (
          <li key={task.id} className="rounded-xl border border-slate-800 p-3">
            <p className="text-sm font-medium text-slate-100">
              Delegated by {task.createdByName ?? 'Manager'}
            </p>
            <p className="text-xs text-slate-400">
              {task.vendorName} · Invoice # {task.invoiceNumber} · {task.doneCount} of {task.lineCount}{' '}
              items re-tagged
            </p>
            <ul className="mt-2 divide-y divide-slate-800">
              {task.lines.map((line) => (
                <li key={line.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0 truncate text-slate-200">{line.itemName}</span>
                  {line.doneAt ? (
                    <span className="shrink-0 text-xs text-emerald-300">
                      Re-tagged · {new Date(line.doneAt).toLocaleTimeString()}
                    </span>
                  ) : (
                    <>
                      <span className="shrink-0 rounded-full border border-amber-500/40 px-2 text-xs text-amber-200">
                        To re-tag
                      </span>
                      <Button
                        variant="secondary"
                        className="min-h-11 shrink-0"
                        disabled={busyLine === line.id}
                        onClick={() => void markDone(task.id, line.id)}
                      >
                        Mark re-tagged
                      </Button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}