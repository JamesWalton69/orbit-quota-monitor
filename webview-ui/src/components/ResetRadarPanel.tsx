import { RiArrowRightLine, RiRadarLine, RiTimeLine } from '@remixicon/react';
import { Chip } from '@/components/base/badges/chip';
import { StatusDot } from '@/components/base/badges/status-dot';
import { Button } from '@/components/base/buttons/button';
import { Meter } from '@/components/base/meter/meter';
import { formatCountdown, formatResetClockTime, getMeterTone } from '../lib/vscode';
import type { RadarItem } from '../types';

interface ResetRadarPanelProps {
  items: RadarItem[];
  now: number;
  onInspectAccount: (email: string) => void;
  compact?: boolean;
}

export function ResetRadarPanel({ items, now, onInspectAccount, compact = false }: ResetRadarPanelProps) {
  const resettingSoon = items.filter((item) => item.status === 'resetting_soon' && item.resetTimestamp > now);
  const readyNow = items.filter((item) => item.status === 'ready' || item.resetTimestamp <= now);

  if (items.length === 0) {
    return (
      <section className="flex flex-col gap-2 rounded-2xl border border-separator-border bg-background-secondary-default p-4">
        <div className="flex items-center gap-2">
          <RiRadarLine className="size-4 text-foreground-icon-secondary" aria-hidden />
          <h2 className="text-headline-medium text-text-primary">60-minute reset radar</h2>
        </div>
        <p className="text-body-regular text-text-secondary">
          No accounts are within 60 minutes of resetting or recently reset. Accounts entering the final hour appear here automatically, sorted soonest first.
        </p>
      </section>
    );
  }

  const displayList = compact ? items.slice(0, 6) : items;

  return (
    <section
      aria-label="60-minute reset radar"
      className="flex flex-col gap-3 rounded-2xl border border-separator-border bg-background-secondary-default p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <RiRadarLine className="size-4 text-accent-500" aria-hidden />
          <h2 className="text-headline-medium text-text-primary">60-minute reset radar</h2>
          <Chip variant="caption" color="blue">
            {resettingSoon.length} soon · {readyNow.length} ready
          </Chip>
        </div>
        <span className="text-caption-1-medium text-text-tertiary">
          Ordered by earliest availability
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {displayList.map((item) => {
          const remainingMs = item.resetTimestamp - now;
          const isReady = item.status === 'ready' || remainingMs <= 0;
          const countdown = isReady ? 'Available' : formatCountdown(remainingMs);
          const clock = formatResetClockTime(item.resetTimestamp, now);

          return (
            <div
              key={`${item.email}__${item.modelName}`}
              className="flex flex-col gap-2.5 rounded-xl border border-separator-border bg-background-primary-default p-3 shadow-card"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <StatusDot color={isReady ? 'green' : item.isActiveAccount ? 'indigo' : 'yellow'} />
                    <span className="truncate text-body-medium text-text-primary" title={item.email}>
                      {item.email}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-caption-1-medium text-text-secondary" title={item.modelName}>
                    {item.modelName}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <Chip variant="caption" color={item.windowTier === 'weekly' ? 'purple' : 'soft'}>
                    {item.windowTier === 'weekly' ? 'Weekly' : '5h'}
                  </Chip>
                  <Chip variant="caption" color={isReady ? 'lime' : 'cyan'}>
                    {isReady ? 'Ready' : countdown}
                  </Chip>
                </div>
              </div>

              <Meter
                aria-label={`${item.email} ${item.modelName} quota`}
                value={item.percentage}
                valueLabel={`${item.percentage}%`}
                tone={getMeterTone(item.percentage)}
                size="sm"
              />

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="inline-flex items-center gap-1 text-caption-1-medium text-text-tertiary tabular-nums">
                  <RiTimeLine className="size-3.5" aria-hidden />
                  {isReady ? 'Reset complete' : `Resets at ${clock}`}
                </span>
                <Button
                  variant="ghost"
                  size="xs"
                  trailingIcon={RiArrowRightLine}
                  onClick={() => onInspectAccount(item.email)}
                >
                  Inspect
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
