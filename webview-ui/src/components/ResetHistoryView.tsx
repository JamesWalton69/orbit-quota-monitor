import { RiHistoryLine } from '@remixicon/react';
import { Chip } from '@/components/base/badges/chip';
import {
  Table,
  TableBody,
  TableCell,
  TableColumn,
  TableHeader,
  TableRow,
} from '@/components/base/table/table';
import type { ResetEvent } from '../types';

interface ResetHistoryViewProps {
  events: ResetEvent[];
}

function formatClock(ts: number): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function ResetHistoryView({ events }: ResetHistoryViewProps) {
  const ordered = [...events].sort((a, b) => b.detectedAt - a.detectedAt);

  return (
    <section
      aria-label="Reset history log"
      className="flex flex-col gap-3 rounded-2xl border border-separator-border bg-background-primary-default p-4 shadow-card"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <RiHistoryLine className="size-4 text-foreground-icon-secondary" aria-hidden />
          <h2 className="text-headline-medium text-text-primary">Reset history</h2>
        </div>
        <span className="text-caption-1-medium text-text-tertiary tabular-nums">
          {ordered.length} recorded cycles
        </span>
      </div>

      {ordered.length === 0 ? (
        <div className="rounded-xl border border-separator-border bg-background-secondary-default p-8 text-center">
          <p className="text-body-medium text-text-primary">No reset transitions logged yet</p>
          <p className="mt-1 text-caption-1-medium text-text-secondary">
            When a model rolls over to a new quota cycle, the exact expected and detected timestamps are preserved here.
          </p>
        </div>
      ) : (
        <Table aria-label="Quota reset history" size="sm">
          <TableHeader>
            <TableColumn isRowHeader>Account</TableColumn>
            <TableColumn>Model</TableColumn>
            <TableColumn>Window</TableColumn>
            <TableColumn>Transition</TableColumn>
            <TableColumn>Expected reset</TableColumn>
            <TableColumn>Detected at</TableColumn>
            <TableColumn>Source</TableColumn>
          </TableHeader>
          <TableBody>
            {ordered.map((ev) => (
              <TableRow key={ev.id} id={ev.id}>
                <TableCell>
                  <span className="text-body-medium text-text-primary">{ev.email}</span>
                </TableCell>
                <TableCell>
                  <span className="text-body-regular text-text-secondary">{ev.modelName}</span>
                </TableCell>
                <TableCell>
                  <Chip variant="caption" color={ev.windowTier === 'weekly' ? 'purple' : 'soft'}>
                    {ev.windowTier === 'weekly' ? 'Weekly' : '5h'}
                  </Chip>
                </TableCell>
                <TableCell>
                  <span className="text-body-medium text-text-primary tabular-nums">
                    {ev.prevPercentage}% -&gt; {ev.newPercentage}%
                  </span>
                </TableCell>
                <TableCell>
                  <span className="text-caption-1-medium text-text-secondary tabular-nums">
                    {formatClock(ev.expectedResetAt)}
                  </span>
                </TableCell>
                <TableCell>
                  <span className="text-caption-1-medium text-text-primary tabular-nums">
                    {formatClock(ev.detectedAt)}
                  </span>
                </TableCell>
                <TableCell>
                  <Chip variant="caption" color={ev.source === 'api' ? 'lime' : 'blue'}>
                    {ev.source === 'api' ? 'Live API' : 'Optimistic'}
                  </Chip>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
