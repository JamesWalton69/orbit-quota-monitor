import { useMemo, useState } from 'react';
import { RiArrowRightLine, RiRefreshLine } from '@remixicon/react';
import { Chip } from '@/components/base/badges/chip';
import { StatusDot } from '@/components/base/badges/status-dot';
import { Button } from '@/components/base/buttons/button';
import { Meter } from '@/components/base/meter/meter';
import { SearchField } from '@/components/base/search-field/search-field';
import { SegmentedControl, SegmentedControlItem } from '@/components/base/segmented-control/segmented-control';
import { Select, SelectItem } from '@/components/base/select/select';
import {
  Table,
  TableBody,
  TableCell,
  TableColumn,
  TableHeader,
  TableRow,
} from '@/components/base/table/table';
import {
  formatCountdown,
  formatRelativeAge,
  formatResetClockTime,
  getChipColor,
  getMeterTone,
} from '../lib/vscode';
import type { AccountQuota, NativeModelQuota } from '../types';

interface OverviewBoardProps {
  accounts: AccountQuota[];
  activeEmail: string | null;
  now: number;
  warningThreshold: number;
  hostedBrowser?: boolean;
  isRefreshing?: boolean;
  onRefresh?: () => void;
  onSelectAccount: (email: string) => void;
}

type FilterMode = 'all' | 'ready' | 'radar60' | 'low' | 'weekly';
type SortMode = 'active' | 'lowest' | 'soonest';

interface AccountSummaryRow {
  account: AccountQuota;
  isActive: boolean;
  lowestModel: NativeModelQuota | null;
  lowestPct: number;
  avgPct: number;
  soonest5hModel: NativeModelQuota | null;
  soonestWeeklyModel: NativeModelQuota | null;
  weeklyLowestPct: number | null;
  weeklyGroupResetTs: number;
  weeklyGroupLabel: string | null;
  soonestModel: NativeModelQuota | null;
  hasRadar60m: boolean;
  hasWeeklyCooldown: boolean;
}

function summarizeAccount(acc: AccountQuota, activeEmail: string | null, now: number): AccountSummaryRow {
  const models = acc.models || [];
  let lowestModel: NativeModelQuota | null = null;
  let lowestPct = 100;
  let totalPct = 0;
  let soonest5hModel: NativeModelQuota | null = null;
  let soonest5hTs = Infinity;
  let soonestWeeklyModel: NativeModelQuota | null = null;
  let soonestWeeklyTs = Infinity;
  let weeklyLowestPct: number | null = null;
  let weeklyGroupResetTs = 0;
  let weeklyGroupLabel: string | null = null;
  let soonestModel: NativeModelQuota | null = null;
  let soonestTs = Infinity;
  let hasRadar60m = false;
  let hasWeeklyCooldown = false;

  for (const group of acc.quotaGroups || []) {
    for (const bucket of group.buckets || []) {
      if (bucket.window === 'weekly') {
        if (weeklyLowestPct === null || bucket.percentage < weeklyLowestPct) {
          weeklyLowestPct = bucket.percentage;
          weeklyGroupResetTs = bucket.resetTimestamp;
          weeklyGroupLabel = group.displayName;
        }
        if (bucket.percentage <= 0 && bucket.resetTimestamp > now) {
          hasWeeklyCooldown = true;
        }
      }
    }
  }

  for (const m of models) {
    totalPct += m.percentage;
    if (m.percentage <= lowestPct) {
      lowestPct = m.percentage;
      lowestModel = m;
    }
    if (m.windowTier === 'weekly') {
      weeklyLowestPct = weeklyLowestPct === null ? m.percentage : Math.min(weeklyLowestPct, m.percentage);
      if (m.resetTimestamp > now) {
        if (m.percentage <= 0) hasWeeklyCooldown = true;
        if (m.resetTimestamp < soonestWeeklyTs) {
          soonestWeeklyTs = m.resetTimestamp;
          soonestWeeklyModel = m;
        }
      }
    }
    if (m.resetTimestamp > now) {
      if (m.windowTier !== 'weekly' && m.resetTimestamp < soonest5hTs) {
        soonest5hTs = m.resetTimestamp;
        soonest5hModel = m;
      }
      if (m.percentage < 100 && m.resetTimestamp - now <= 60 * 60 * 1000) {
        hasRadar60m = true;
      }
      if (m.resetTimestamp < soonestTs) {
        soonestTs = m.resetTimestamp;
        soonestModel = m;
      }
    }
  }

  return {
    account: acc,
    isActive: acc.email === activeEmail,
    lowestModel,
    lowestPct: models.length > 0 ? lowestPct : 0,
    avgPct: models.length > 0 ? Math.round(totalPct / models.length) : 0,
    soonest5hModel,
    soonestWeeklyModel,
    weeklyLowestPct,
    weeklyGroupResetTs,
    weeklyGroupLabel,
    soonestModel,
    hasRadar60m,
    hasWeeklyCooldown,
  };
}

export function OverviewBoard({
  accounts,
  activeEmail,
  now,
  warningThreshold,
  hostedBrowser = false,
  isRefreshing = false,
  onRefresh,
  onSelectAccount,
}: OverviewBoardProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [sortBy, setSortBy] = useState<SortMode>('active');

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const summarized = accounts.map((acc) => summarizeAccount(acc, activeEmail, now));

    const filtered = summarized.filter((row) => {
      if (q) {
        const matchEmail = row.account.email.toLowerCase().includes(q);
        const matchTier = row.account.tier.toLowerCase().includes(q);
        const matchModel = row.account.models.some((m) => m.name.toLowerCase().includes(q));
        if (!matchEmail && !matchTier && !matchModel) return false;
      }

      switch (filter) {
        case 'ready':
          return row.lowestPct >= 50 && !row.hasWeeklyCooldown;
        case 'radar60':
          return row.hasRadar60m;
        case 'low':
          return row.lowestPct < warningThreshold;
        case 'weekly':
          return row.hasWeeklyCooldown;
        default:
          return true;
      }
    });

    filtered.sort((a, b) => {
      if (sortBy === 'active') {
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
        return b.lowestPct - a.lowestPct;
      }
      if (sortBy === 'lowest') {
        return a.lowestPct - b.lowestPct;
      }
      const aTs = a.soonestModel?.resetTimestamp ?? Infinity;
      const bTs = b.soonestModel?.resetTimestamp ?? Infinity;
      return aTs - bTs;
    });

    return filtered;
  }, [accounts, activeEmail, now, query, filter, sortBy, warningThreshold]);

  const bestBackup = useMemo(() => {
    const candidates = accounts
      .filter((acc) => acc.email !== activeEmail)
      .map((acc) => summarizeAccount(acc, activeEmail, now))
      .filter((row) => !row.hasWeeklyCooldown && row.lowestPct > 0);
    candidates.sort((a, b) => b.lowestPct - a.lowestPct || b.avgPct - a.avgPct);
    return candidates[0] ?? null;
  }, [accounts, activeEmail, now]);

  return (
    <section
      aria-label="All accounts overview"
      className="flex flex-col gap-3 rounded-2xl border border-separator-border bg-background-primary-default p-4 shadow-card"
    >
      {bestBackup && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-separator-border bg-background-secondary-default px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-2 text-caption-1-medium text-text-secondary">
            <Chip variant="caption" color="lime">
              Best backup ID
            </Chip>
            <span className="text-body-medium text-text-primary">{bestBackup.account.email}</span>
            <span className="tabular-nums">
              · {bestBackup.lowestPct}% min · Weekly Clear
            </span>
          </div>
          <Button
            variant="ghost"
            size="xs"
            trailingIcon={RiArrowRightLine}
            onClick={() => onSelectAccount(bestBackup.account.email)}
          >
            Inspect
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-headline-medium text-text-primary">
            All accounts ({accounts.length})
          </h2>
          <p className="text-caption-1-medium text-text-secondary">
            Single-screen status across cached IDs. Select a row to view per-model gauges and 24h trends.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SearchField
            aria-label="Filter accounts"
            placeholder="Search email, tier, model"
            size="small"
            shape="rounded"
            value={query}
            onChange={setQuery}
            className="w-56"
          />

          <Select
            aria-label="Filter accounts by status"
            size="sm"
            selectedKey={filter}
            onSelectionChange={(key) => {
              if (key) setFilter(String(key) as FilterMode);
            }}
            className="w-40"
          >
            <SelectItem id="all">All statuses</SelectItem>
            <SelectItem id="ready">Ready (&gt;=50%)</SelectItem>
            <SelectItem id="radar60">Resetting &lt;=60m</SelectItem>
            <SelectItem id="low">Low (&lt;{warningThreshold}%)</SelectItem>
            <SelectItem id="weekly">Weekly cooldown</SelectItem>
          </Select>

          <SegmentedControl
            aria-label="Sort accounts"
            selectedKeys={new Set([sortBy])}
            onSelectionChange={(keys) => {
              const first = Array.from(keys)[0];
              if (first) setSortBy(String(first) as SortMode);
            }}
          >
            <SegmentedControlItem id="active">Active first</SegmentedControlItem>
            <SegmentedControlItem id="lowest">Lowest</SegmentedControlItem>
            <SegmentedControlItem id="soonest">Soonest reset</SegmentedControlItem>
          </SegmentedControl>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-separator-border bg-background-secondary-default py-10 text-center">
          <div>
            <p className="text-body-medium text-text-primary">No matching accounts</p>
            <p className="mt-1 text-caption-1-medium text-text-secondary">
              {accounts.length === 0
                ? hostedBrowser
                  ? 'No data loaded yet. Click Refresh to fetch the latest snapshot from Cloudflare Pages.'
                  : 'Open an Antigravity session so the local Language Server can report your first account.'
                : 'Try clearing the search query or status filter.'}
            </p>
          </div>
          {hostedBrowser && accounts.length === 0 && onRefresh && (
            <Button
              variant="secondary"
              size="small"
              leadingIcon={RiRefreshLine}
              disabled={isRefreshing}
              onClick={onRefresh}
            >
              {isRefreshing ? 'Refreshing…' : 'Refresh telemetry'}
            </Button>
          )}
        </div>
      ) : (
        <Table aria-label="Antigravity accounts matrix" size="sm">
          <TableHeader>
            <TableColumn isRowHeader>Account</TableColumn>
            <TableColumn>Lowest quota</TableColumn>
            <TableColumn>Avg</TableColumn>
            <TableColumn>5h reset</TableColumn>
            <TableColumn>Weekly reset</TableColumn>
            <TableColumn>{hostedBrowser ? 'Snapshot age' : 'Local IDE read'}</TableColumn>
            <TableColumn>Details</TableColumn>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const {
                account,
                isActive,
                lowestModel,
                lowestPct,
                avgPct,
                soonest5hModel,
                soonestWeeklyModel,
                weeklyLowestPct,
                weeklyGroupResetTs,
                weeklyGroupLabel,
                hasRadar60m,
              } = row;
              const reset5hMs = soonest5hModel ? soonest5hModel.resetTimestamp - now : 0;
              const reset5hCountdown = soonest5hModel
                ? soonest5hModel.percentage >= 100
                  ? 'Full'
                  : reset5hMs <= 0
                    ? 'Ready'
                    : formatCountdown(reset5hMs)
                : 'Ready';
              const reset5hClock =
                soonest5hModel && soonest5hModel.percentage < 100
                  ? formatResetClockTime(soonest5hModel.resetTimestamp, now)
                  : null;

              const effectiveWeeklyTs = soonestWeeklyModel?.resetTimestamp || weeklyGroupResetTs;
              const weeklyMs = effectiveWeeklyTs > 0 ? effectiveWeeklyTs - now : 0;
              const weeklyCountdown = effectiveWeeklyTs > 0
                ? weeklyLowestPct !== null && weeklyLowestPct >= 100
                  ? 'Full'
                  : weeklyMs <= 0
                    ? 'Ready'
                    : formatCountdown(weeklyMs)
                : 'Clear';
              const weeklyClock =
                effectiveWeeklyTs > 0
                  ? weeklyLowestPct !== null && weeklyLowestPct >= 100
                    ? weeklyGroupLabel || 'Weekly quota'
                    : `at ${formatResetClockTime(effectiveWeeklyTs, now)}${weeklyGroupLabel ? ` · ${weeklyGroupLabel}` : ''}`
                  : 'No lock';
              const isStale = now - account.lastUpdated > 10 * 60 * 1000;

              return (
                <TableRow
                  key={account.email}
                  id={account.email}
                  className="cursor-pointer hover:bg-background-secondary-hover"
                  onAction={() => onSelectAccount(account.email)}
                >
                  <TableCell>
                    <div className="flex min-w-[200px] items-center gap-2">
                      <StatusDot color={isActive ? 'green' : hasRadar60m ? 'yellow' : 'indigo'} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-body-medium text-text-primary">{account.email}</span>
                          {isActive && (
                            <Chip variant="caption" color="lime">
                              Live
                            </Chip>
                          )}
                        </div>
                        <span className="block truncate text-caption-1-medium text-text-tertiary">
                          {account.tier || 'Unknown'} · {account.models.length} models
                        </span>
                      </div>
                    </div>
                  </TableCell>

                  <TableCell>
                    <div className="w-40">
                      <Meter
                        aria-label={`${account.email} lowest model`}
                        value={lowestPct}
                        valueLabel={`${lowestPct}%`}
                        tone={getMeterTone(lowestPct)}
                        size="sm"
                      />
                      {lowestModel && (
                        <span className="mt-0.5 block truncate text-caption-1-medium text-text-tertiary">
                          {lowestModel.name}
                        </span>
                      )}
                    </div>
                  </TableCell>

                  <TableCell>
                    <Chip variant="bold" color={getChipColor(avgPct)} className="tabular-nums">
                      {avgPct}%
                    </Chip>
                  </TableCell>

                  <TableCell>
                    <div className="flex flex-col tabular-nums">
                      <div className="flex items-center gap-1.5">
                        <span className="text-body-medium text-text-primary">{reset5hCountdown}</span>
                        {hasRadar60m && (
                          <Chip variant="caption" color="cyan">
                            &lt;=60m
                          </Chip>
                        )}
                      </div>
                      <span className="text-caption-1-medium text-text-tertiary">
                        {soonest5hModel ? (reset5hClock ? `at ${reset5hClock}` : '5h window full') : '5h ready'}
                      </span>
                    </div>
                  </TableCell>

                  <TableCell>
                    <div className="flex flex-col tabular-nums">
                      <Chip
                        variant="caption"
                        color={
                          weeklyLowestPct !== null
                            ? weeklyLowestPct <= 0
                              ? 'rose'
                              : weeklyLowestPct < 50
                                ? 'yellow'
                                : 'purple'
                            : 'soft'
                        }
                        className="w-fit"
                      >
                        {weeklyLowestPct !== null
                          ? `${weeklyLowestPct}% left · ${weeklyCountdown}`
                          : 'Clear'}
                      </Chip>
                      <span className="mt-0.5 text-caption-1-medium text-text-tertiary">{weeklyClock}</span>
                    </div>
                  </TableCell>

                  <TableCell>
                    <span
                      className={
                        isStale
                          ? 'text-caption-1-medium text-status-yellow-text tabular-nums'
                          : 'text-caption-1-medium text-text-secondary tabular-nums'
                      }
                      title={account.lastUpdated ? new Date(account.lastUpdated).toLocaleString() : 'Never'}
                    >
                      {formatRelativeAge(account.lastUpdated, now)}
                    </span>
                  </TableCell>

                  <TableCell>
                    <Button
                      variant="secondary"
                      size="xs"
                      trailingIcon={RiArrowRightLine}
                      onClick={() => onSelectAccount(account.email)}
                    >
                      Open
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
