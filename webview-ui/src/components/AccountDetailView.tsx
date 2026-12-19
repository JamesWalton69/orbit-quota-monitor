import { RiStarFill, RiStarLine, RiTimeLine } from '@remixicon/react';
import { Chip } from '@/components/base/badges/chip';
import { StatusDot } from '@/components/base/badges/status-dot';
import { IconButton } from '@/components/base/buttons/icon-button';
import { Meter } from '@/components/base/meter/meter';
import { ProgressCircle } from '@/components/base/progress/progress';
import { Select, SelectItem } from '@/components/base/select/select';
import {
  formatCountdown,
  formatRelativeAge,
  formatResetClockTime,
  getChipColor,
  getMeterTone,
  isHostedBrowser,
  makeModelKey,
} from '../lib/vscode';
import type { AccountQuota } from '../types';
import { SparklineChart } from './SparklineChart';

interface AccountDetailViewProps {
  accounts: AccountQuota[];
  selectedEmail: string | null;
  activeEmail: string | null;
  pinnedModels: string[];
  syncedAt?: number;
  cloudflareEnabled?: boolean;
  now: number;
  onSelectEmail: (email: string) => void;
  onTogglePin: (modelKey: string) => void;
}

function fmtNum(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

export function AccountDetailView({
  accounts,
  selectedEmail,
  activeEmail,
  pinnedModels,
  syncedAt,
  cloudflareEnabled = false,
  now,
  onSelectEmail,
  onTogglePin,
}: AccountDetailViewProps) {
  const current =
    accounts.find((a) => a.email === selectedEmail) ||
    accounts.find((a) => a.email === activeEmail) ||
    accounts[0];

  if (!current) {
    return (
      <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-8 text-center">
        <p className="text-body-medium text-text-primary">No accounts cached yet</p>
        <p className="mt-1 text-caption-1-medium text-text-secondary">
          Launch Antigravity with an active account to populate per-model details.
        </p>
      </div>
    );
  }

  const hostedBrowser = isHostedBrowser();
  const isActive = current.email === activeEmail;
  const avgPct =
    current.models.length > 0
      ? Math.round(current.models.reduce((sum, m) => sum + m.percentage, 0) / current.models.length)
      : 0;

  const fiveHModels = current.models.filter((m) => m.windowTier !== 'weekly');
  const weeklyModels = current.models.filter((m) => m.windowTier === 'weekly');

  const soonest5h = fiveHModels
    .filter((m) => m.resetTimestamp > now)
    .sort((a, b) => a.resetTimestamp - b.resetTimestamp)[0];
  const soonestWeekly = weeklyModels
    .filter((m) => m.resetTimestamp > now)
    .sort((a, b) => a.resetTimestamp - b.resetTimestamp)[0];

  const quotaGroups = current.quotaGroups || [];
  const weeklyBuckets = quotaGroups.flatMap((g) => g.buckets.filter((b) => b.window === 'weekly'));
  const lowestWeeklyBucket = [...weeklyBuckets].sort((a, b) => a.percentage - b.percentage)[0];
  const fiveHBuckets = quotaGroups.flatMap((g) => g.buckets.filter((b) => b.window === '5h'));
  const lowestFiveHBucket = [...fiveHBuckets].sort((a, b) => a.percentage - b.percentage)[0];

  const weeklyLowestPct =
    lowestWeeklyBucket !== undefined
      ? lowestWeeklyBucket.percentage
      : weeklyModels.length > 0
        ? Math.min(...weeklyModels.map((m) => m.percentage))
        : null;
  const effectiveWeeklyResetTs =
    lowestWeeklyBucket?.resetTimestamp || soonestWeekly?.resetTimestamp || 0;
  const effective5hResetTs =
    soonest5h?.resetTimestamp || lowestFiveHBucket?.resetTimestamp || 0;

  const bottleneckModel = [...current.models].sort((a, b) => a.percentage - b.percentage)[0];
  const readyModelsCount = current.models.filter((m) => m.percentage >= 50).length;

  return (
    <div className="flex flex-col gap-4">
      {/* Account switcher bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-separator-border bg-background-primary-default p-4 shadow-card">
        <div className="flex min-w-0 items-center gap-3">
          <ProgressCircle
            size="lg"
            value={avgPct}
            aria-label={`Average quota ${avgPct}%`}
            className={
              avgPct < 20
                ? 'text-notification-error-foreground'
                : avgPct < 50
                  ? 'text-chart-8-active'
                  : 'text-notification-success-foreground'
            }
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <StatusDot color={isActive ? 'green' : 'indigo'} />
              <h2 className="truncate text-title-3-semibold text-text-primary">{current.email}</h2>
              <Chip variant="caption" color={isActive ? 'lime' : 'neutral'}>
                {isActive ? 'Live session' : 'Cached'}
              </Chip>
              <Chip variant="caption" color="blue">
                {current.tier || 'Unknown'}
              </Chip>
            </div>
            <p className="mt-0.5 text-caption-1-medium text-text-secondary tabular-nums">
              Average remaining {avgPct}% · {hostedBrowser ? 'Website snapshot' : 'Local IDE read'}{' '}
              {formatRelativeAge(current.lastUpdated, now)}
            </p>
          </div>
        </div>

        <Select
          aria-label="Choose account"
          selectedKey={current.email}
          onSelectionChange={(key) => {
            if (key) onSelectEmail(String(key));
          }}
          className="w-72"
        >
          {accounts.map((acc) => (
            <SelectItem key={acc.email} id={acc.email} textValue={acc.email}>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate">{acc.email}</span>
                <span className="text-caption-1-medium text-text-tertiary">{acc.tier}</span>
              </div>
            </SelectItem>
          ))}
        </Select>
      </div>

      {/* 5h vs Weekly + Bottleneck Telemetry Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="flex flex-col gap-1 rounded-2xl border border-separator-border bg-background-secondary-default p-4">
          <span className="text-caption-1-medium text-text-tertiary">5h rolling reset</span>
          <span className="text-headline-medium text-text-primary tabular-nums">
            {lowestFiveHBucket
              ? `${lowestFiveHBucket.percentage}% left · ${effective5hResetTs > now ? formatCountdown(effective5hResetTs - now) : 'Ready'}`
              : soonest5h
                ? formatCountdown(soonest5h.resetTimestamp - now)
                : 'Ready / Clear'}
          </span>
          <span className="text-caption-1-medium text-text-secondary tabular-nums">
            {effective5hResetTs > now
              ? `Next at ${formatResetClockTime(effective5hResetTs, now)} · ${soonest5h?.name || '5h pool'}`
              : `${fiveHModels.length} models in 5h tier`}
          </span>
        </div>

        <div className="flex flex-col gap-1 rounded-2xl border border-separator-border bg-background-secondary-default p-4">
          <span className="text-caption-1-medium text-text-tertiary">Weekly limit &amp; reset</span>
          <span className="text-headline-medium text-text-primary tabular-nums">
            {weeklyLowestPct !== null
              ? `${weeklyLowestPct}% left · ${effectiveWeeklyResetTs > now ? formatCountdown(effectiveWeeklyResetTs - now) : 'Ready'}`
              : 'Clear (5h tier)'}
          </span>
          <span className="text-caption-1-medium text-text-secondary tabular-nums">
            {effectiveWeeklyResetTs > now
              ? `Refreshes ${formatResetClockTime(effectiveWeeklyResetTs, now)}${weeklyBuckets.length > 0 ? ` · ${weeklyBuckets.length} pool(s)` : ` · ${weeklyModels.length} capped`}`
              : 'No active weekly limit data'}
          </span>
        </div>

        <div className="flex flex-col gap-1 rounded-2xl border border-separator-border bg-background-secondary-default p-4">
          <span className="text-caption-1-medium text-text-tertiary">Bottleneck pool</span>
          <span className="text-headline-medium text-text-primary tabular-nums">
            {bottleneckModel ? `${bottleneckModel.percentage}% remaining` : '—'}
          </span>
          <span className="truncate text-caption-1-medium text-text-secondary" title={bottleneckModel?.name}>
            {bottleneckModel
              ? `${bottleneckModel.name} · ${readyModelsCount}/${current.models.length} ready`
              : 'No model telemetry'}
          </span>
        </div>

        <div className="flex flex-col gap-1 rounded-2xl border border-separator-border bg-background-secondary-default p-4">
          <span className="text-caption-1-medium text-text-tertiary">Cloudflare sync</span>
          <span className="text-headline-medium text-text-primary tabular-nums">
            {syncedAt
              ? `${formatRelativeAge(syncedAt, now)} (${formatResetClockTime(syncedAt, now)})`
              : hostedBrowser
                ? 'Not loaded yet'
                : cloudflareEnabled
                  ? 'Not pushed yet'
                  : 'Sync disabled'}
          </span>
          <span className="text-caption-1-medium text-text-secondary">
            {hostedBrowser
              ? 'Manual web fetch (clicks Refresh only)'
              : 'Manual push only (clicks Refresh or Test Sync)'}
          </span>
        </div>
      </div>

      {/* Weekly & 5h Quota Pools (from Antigravity RetrieveUserQuotaSummary) */}
      {quotaGroups.length > 0 && (
        <section
          aria-label="Weekly and 5-hour quota pools"
          className="flex flex-col gap-3 rounded-2xl border border-separator-border bg-background-primary-default p-4 shadow-card"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-headline-medium text-text-primary">Pool usage limits (Weekly &amp; 5h)</h3>
              {current.quotaSummaryDescription && (
                <p className="mt-0.5 text-caption-1-medium text-text-secondary">
                  {current.quotaSummaryDescription}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {quotaGroups.map((group) => (
              <div
                key={group.displayName}
                className="flex flex-col gap-3 rounded-xl border border-separator-border bg-background-secondary-default p-4"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="text-body-medium text-text-primary">{group.displayName}</span>
                  {group.description && (
                    <span className="text-caption-1-medium text-text-tertiary">{group.description}</span>
                  )}
                </div>

                <div className="flex flex-col gap-3">
                  {group.buckets.map((bucket) => {
                    const msLeft = bucket.resetTimestamp - now;
                    const ready = bucket.resetTimestamp <= 0 || msLeft <= 0;
                    const countdown = ready ? 'Available' : formatCountdown(msLeft);
                    const clock = formatResetClockTime(bucket.resetTimestamp, now);
                    const isWeekly = bucket.window === 'weekly';

                    return (
                      <div key={bucket.bucketId} className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <Chip variant="caption" color={isWeekly ? 'purple' : 'blue'}>
                              {isWeekly ? 'Weekly limit' : '5h limit'}
                            </Chip>
                            <span className="text-caption-1-medium text-text-secondary">{bucket.displayName}</span>
                          </div>
                          <Chip variant="bold" color={getChipColor(bucket.percentage)} className="tabular-nums">
                            {bucket.percentage}% left
                          </Chip>
                        </div>

                        <Meter
                          aria-label={`${group.displayName} ${bucket.displayName}`}
                          value={bucket.percentage}
                          showValueLabel={false}
                          tone={getMeterTone(bucket.percentage)}
                          size="sm"
                        />

                        <div className="flex items-center justify-between text-caption-1-medium text-text-tertiary tabular-nums">
                          <span>{ready ? 'Refresh ready' : `Resets in ${countdown}`}</span>
                          {!ready && <span>at {clock}</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Monthly credits */}
      {current.credits && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-4">
            <Meter
              label="Prompt credits used"
              value={current.credits.promptPercent}
              valueLabel={`${fmtNum(current.credits.promptUsed)} / ${fmtNum(current.credits.promptTotal)} (${current.credits.promptPercent}%)`}
              tone={getMeterTone(100 - current.credits.promptPercent)}
            />
          </div>
          <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-4">
            <Meter
              label="Flow credits used"
              value={current.credits.flowPercent}
              valueLabel={`${fmtNum(current.credits.flowUsed)} / ${fmtNum(current.credits.flowTotal)} (${current.credits.flowPercent}%)`}
              tone={getMeterTone(100 - current.credits.flowPercent)}
            />
          </div>
        </div>
      )}

      {/* Per-model cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {current.models.map((model) => {
          const modelKey = makeModelKey(current.email, model.name);
          const isPinned = pinnedModels.includes(modelKey);
          const msRemaining = model.resetTimestamp - now;
          const isReady = model.resetTimestamp <= 0 || msRemaining <= 0;
          const countdown = isReady ? 'Available' : formatCountdown(msRemaining);
          const clock = formatResetClockTime(model.resetTimestamp, now);
          const isRadar = !isReady && msRemaining <= 60 * 60 * 1000;

          return (
            <article
              key={modelKey}
              className="flex flex-col gap-3 rounded-2xl border border-separator-border bg-background-primary-default p-4 shadow-card"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-body-medium text-text-primary" title={model.name}>
                    {model.name}
                  </h3>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <Chip variant="caption" color={model.windowTier === 'weekly' ? 'purple' : 'soft'}>
                      {model.windowTier === 'weekly' ? 'Weekly' : '5h window'}
                    </Chip>
                    {isRadar && (
                      <Chip variant="caption" color="cyan">
                        &lt;=60m
                      </Chip>
                    )}
                    {model.isOptimistic && (
                      <Chip variant="caption" color="blue">
                        Syncing
                      </Chip>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <Chip variant="bold" color={getChipColor(model.percentage)} className="tabular-nums">
                    {model.percentage}%
                  </Chip>
                  {!hostedBrowser && (
                    <IconButton
                      size="small"
                      icon={isPinned ? RiStarFill : RiStarLine}
                      aria-label={isPinned ? `Unpin ${model.name}` : `Pin ${model.name} to status bar`}
                      onClick={() => onTogglePin(modelKey)}
                      className={isPinned ? 'text-chart-8-active' : undefined}
                    />
                  )}
                </div>
              </div>

              <Meter
                aria-label={`${model.name} remaining quota`}
                value={model.percentage}
                showValueLabel={false}
                tone={getMeterTone(model.percentage)}
                size="md"
              />

              <div className="flex items-center justify-between text-caption-1-medium text-text-secondary tabular-nums">
                <span className="inline-flex items-center gap-1">
                  <RiTimeLine className="size-3.5 text-foreground-icon-secondary" aria-hidden />
                  {isReady
                    ? 'Available now'
                    : `${model.windowTier === 'weekly' ? 'Weekly reset' : '5h reset'} in ${countdown}`}
                </span>
                {!isReady && <span className="text-text-tertiary">at {clock}</span>}
              </div>

              {!isReady && model.windowTier !== 'weekly' && msRemaining <= 5 * 60 * 60 * 1000 && (
                <div className="flex items-center justify-between text-caption-1-medium text-text-tertiary tabular-nums">
                  <span>
                    Elapsed {formatCountdown(5 * 60 * 60 * 1000 - msRemaining)} of 5h cycle
                  </span>
                  <span>{100 - model.percentage}% used</span>
                </div>
              )}

              <SparklineChart
                modelName={model.name}
                history={model.history || []}
                percentage={model.percentage}
              />
            </article>
          );
        })}
      </div>
    </div>
  );
}
