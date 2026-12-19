import { useMemo } from 'react';
import {
  RiDashboardLine,
  RiRadarLine,
  RiRefreshLine,
  RiSettings3Line,
  RiStarFill,
  RiStarLine,
  RiTimeLine,
} from '@remixicon/react';
import { Chip } from '@/components/base/badges/chip';
import { Counter } from '@/components/base/badges/counter';
import { StatusDot } from '@/components/base/badges/status-dot';
import { Button } from '@/components/base/buttons/button';
import { IconButton } from '@/components/base/buttons/icon-button';
import { Divider } from '@/components/base/divider/divider';
import { Meter } from '@/components/base/meter/meter';
import {
  formatCountdown,
  formatResetClockTime,
  getChipColor,
  getMeterTone,
  makeModelKey,
  postToExtension,
  useExtensionBridge,
  useNowTick,
} from '../lib/vscode';
import type { NativeModelQuota } from '../types';

export function SidebarApp() {
  const { state } = useExtensionBridge();
  const now = useNowTick(1000);

  const accounts = useMemo(() => {
    const list = Object.values(state?.quota.accounts || {});
    const active = state?.quota.activeEmail ?? null;
    list.sort((a, b) => {
      if (a.email === active) return -1;
      if (b.email === active) return 1;
      return a.email.localeCompare(b.email);
    });
    return list;
  }, [state?.quota.accounts, state?.quota.activeEmail]);

  const pinnedModels = state?.pinnedModels || [];
  const radarItems = state?.radar || [];
  const soonRadar = radarItems.filter((r) => r.status === 'resetting_soon' && r.resetTimestamp > now);

  const togglePin = (key: string) => {
    const next = pinnedModels.includes(key)
      ? pinnedModels.filter((p) => p !== key)
      : [...pinnedModels, key];
    postToExtension({ command: 'updatePins', pins: next });
  };

  const renderModelRow = (email: string, model: NativeModelQuota) => {
    const key = makeModelKey(email, model.name);
    const isPinned = pinnedModels.includes(key);
    const remainingMs = model.resetTimestamp - now;
    const isReady = model.resetTimestamp <= 0 || remainingMs <= 0;
    const countdown = isReady ? 'Available' : formatCountdown(remainingMs);
    const clock = formatResetClockTime(model.resetTimestamp, now);

    return (
      <div key={key} className="flex flex-col gap-1.5 py-1.5">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <IconButton
              size="small"
              icon={isPinned ? RiStarFill : RiStarLine}
              aria-label={isPinned ? `Unpin ${model.name}` : `Pin ${model.name}`}
              onClick={() => togglePin(key)}
              className={isPinned ? 'text-chart-8-active' : undefined}
            />
            <span className="truncate text-caption-1-medium text-text-primary" title={model.name}>
              {model.name}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {model.windowTier === 'weekly' && (
              <Chip variant="caption" color="purple">
                W
              </Chip>
            )}
            <Chip variant="caption" color={getChipColor(model.percentage)} className="tabular-nums">
              {model.percentage}%
            </Chip>
          </div>
        </div>

        <Meter
          aria-label={`${model.name} remaining quota`}
          value={model.percentage}
          showValueLabel={false}
          tone={getMeterTone(model.percentage)}
          size="sm"
        />

        <div className="flex items-center justify-between text-caption-1-medium text-text-tertiary tabular-nums">
          <span className="inline-flex items-center gap-1">
            <RiTimeLine className="size-3" aria-hidden />
            {isReady ? 'Available' : countdown}
          </span>
          {!isReady && <span>{clock}</span>}
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-screen flex-col gap-3 bg-background-full p-3 text-text-primary">
      <header className="flex items-center justify-between gap-2">
        <span className="text-body-medium text-text-primary">Quota Monitor</span>
        <div className="flex items-center gap-1">
          <IconButton
            size="small"
            icon={RiRefreshLine}
            aria-label="Refresh quota"
            onClick={() => postToExtension({ command: 'forceRefresh' })}
          />
          <IconButton
            size="small"
            icon={RiSettings3Line}
            aria-label="Open settings"
            onClick={() => postToExtension({ command: 'openSettings' })}
          />
        </div>
      </header>

      <Button
        variant="primary"
        size="small"
        leadingIcon={RiDashboardLine}
        onClick={() => postToExtension({ command: 'openDashboard' })}
        className="w-full"
      >
        Open 15-ID Dashboard
      </Button>

      {/* <=60m Reset Radar compact block */}
      {soonRadar.length > 0 && (
        <section
          aria-label="Resetting within 60 minutes"
          className="flex flex-col gap-2 rounded-xl border border-separator-border bg-background-secondary-default p-2.5"
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-caption-1-semibold text-text-primary">
              <RiRadarLine className="size-3.5 text-accent-500" aria-hidden />
              Resetting &lt;=60m
            </span>
            <Counter color="primary">{soonRadar.length}</Counter>
          </div>
          <div className="flex flex-col gap-1.5">
            {soonRadar.slice(0, 4).map((item) => (
              <div
                key={`${item.email}__${item.modelName}`}
                className="flex items-center justify-between gap-2 rounded-lg bg-background-primary-default px-2 py-1.5 text-caption-1-medium"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-text-primary">{item.email}</div>
                  <div className="truncate text-text-tertiary">{item.modelName}</div>
                </div>
                <Chip variant="caption" color="cyan" className="tabular-nums">
                  {formatCountdown(item.resetTimestamp - now)}
                </Chip>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Accounts list */}
      {accounts.length === 0 ? (
        <div className="rounded-xl border border-separator-border bg-background-secondary-default p-4 text-center text-caption-1-medium text-text-secondary">
          Connecting to Language Server… Open an Antigravity window to detect your active account.
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {accounts.map((acc) => {
            const isActive = acc.email === state?.quota.activeEmail;
            const pinnedList = acc.models.filter((m) =>
              pinnedModels.includes(makeModelKey(acc.email, m.name)),
            );
            const otherList = acc.models.filter(
              (m) => !pinnedModels.includes(makeModelKey(acc.email, m.name)),
            );

            return (
              <section
                key={acc.email}
                className="flex flex-col gap-2 rounded-xl border border-separator-border bg-background-primary-default p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <StatusDot color={isActive ? 'green' : 'indigo'} />
                    <span className="truncate text-body-medium text-text-primary" title={acc.email}>
                      {acc.email}
                    </span>
                  </div>
                  <Chip variant="caption" color="blue">
                    {acc.tier || 'Unknown'}
                  </Chip>
                </div>

                {(acc.quotaGroups || []).length > 0 && (
                  <div className="flex flex-col gap-1 rounded-lg border border-separator-border bg-background-secondary-default px-2.5 py-2">
                    {(acc.quotaGroups || []).flatMap((g) =>
                      g.buckets.map((b) => {
                        const rem = b.resetTimestamp - now;
                        const cd = b.resetTimestamp <= 0 || rem <= 0 ? 'Ready' : formatCountdown(rem);
                        return (
                          <div key={`${g.displayName}-${b.bucketId}`} className="flex items-center justify-between gap-2 text-caption-1-medium tabular-nums">
                            <span className="text-text-secondary">
                              {b.window === 'weekly' ? 'Weekly' : '5h'}
                            </span>
                            <span className="text-text-primary">
                              {b.percentage}% · {cd}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {pinnedList.length > 0 && (
                  <div className="flex flex-col">
                    <span className="text-caption-1-semibold text-text-tertiary">Pinned</span>
                    {pinnedList.map((m) => renderModelRow(acc.email, m))}
                    {otherList.length > 0 && <Divider className="my-1" />}
                  </div>
                )}

                <div className="flex flex-col">{otherList.map((m) => renderModelRow(acc.email, m))}</div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
