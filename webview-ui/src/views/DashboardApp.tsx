import { useMemo, useState } from 'react';
import {
  RiCalendarScheduleLine,
  RiCheckDoubleLine,
  RiDashboardLine,
  RiHistoryLine,
  RiNotification3Line,
  RiPaletteLine,
  RiRadarLine,
  RiRefreshLine,
  RiSettings3Line,
  RiUserLine,
} from '@remixicon/react';
import { StatCards, type Stat } from '@/components/application/dashboard/stat-cards';
import { Chip } from '@/components/base/badges/chip';
import { Counter } from '@/components/base/badges/counter';
import { Button } from '@/components/base/buttons/button';
import { IconButton } from '@/components/base/buttons/icon-button';
import { Select, SelectItem } from '@/components/base/select/select';
import { Tab, TabList, TabPanel, Tabs } from '@/components/base/tabs/tabs';
import { AccountDetailView } from '../components/AccountDetailView';
import { BotsSettingsModal } from '../components/BotsSettingsModal';
import { OverviewBoard } from '../components/OverviewBoard';
import { ResetHistoryView } from '../components/ResetHistoryView';
import { ResetRadarPanel } from '../components/ResetRadarPanel';
import {
  formatRelativeAge,
  formatResetClockTime,
  isHostedBrowser,
  postToExtension,
  useExtensionBridge,
  useNowTick,
} from '../lib/vscode';
import type { CustomThemeColors, DashboardTheme } from '../types';

type DashboardTab = 'overview' | 'radar' | 'detail' | 'history';

export function DashboardApp() {
  const { state, lastBotTest, lastBotSave, isRefreshing, refreshError } = useExtensionBridge();
  const now = useNowTick(1000);

  const [activeTab, setActiveTab] = useState<DashboardTab>('overview');
  const [selectedEmail, setSelectedEmail] = useState<string | null>(null);
  const [botsModalOpen, setBotsModalOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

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

  const radarItems = state?.radar ?? [];
  const resetHistory = state?.quota.resetHistory ?? [];

  const stats: Stat[] = useMemo(() => {
    let readyAccounts = 0;
    let weeklyCooldowns = 0;

    for (const acc of accounts) {
      const models = acc.models || [];
      const minPct = models.length > 0 ? Math.min(...models.map((m) => m.percentage)) : 0;
      const hasWeeklyCooldown =
        models.some((m) => m.windowTier === 'weekly' && m.percentage <= 0 && m.resetTimestamp > now) ||
        (acc.quotaGroups || []).some((group) =>
          (group.buckets || []).some(
            (bucket) => bucket.window === 'weekly' && bucket.percentage <= 0 && bucket.resetTimestamp > now,
          ),
        );
      if (hasWeeklyCooldown) weeklyCooldowns += 1;
      if (minPct >= 50 && !hasWeeklyCooldown) readyAccounts += 1;
    }

    const soonRadar = radarItems.filter((r) => r.status === 'resetting_soon' && r.resetTimestamp > now).length;

    return [
      {
        icon: RiUserLine,
        label: 'Tracked accounts',
        value: String(accounts.length),
        delta: state?.quota.activeEmail ? '1 live' : 'Idle',
        deltaColor: state?.quota.activeEmail ? 'lime' : 'neutral',
      },
      {
        icon: RiCheckDoubleLine,
        label: 'Ready (>=50%)',
        value: String(readyAccounts),
        delta: accounts.length > 0 ? `${Math.round((readyAccounts / accounts.length) * 100)}%` : '0%',
        deltaColor: readyAccounts > 0 ? 'lime' : 'neutral',
      },
      {
        icon: RiRadarLine,
        label: 'Resetting <=60m',
        value: String(soonRadar),
        delta: `${radarItems.length} total`,
        deltaColor: soonRadar > 0 ? 'lime' : 'neutral',
      },
      {
        icon: RiCalendarScheduleLine,
        label: 'Weekly cooldowns',
        value: String(weeklyCooldowns),
        delta: weeklyCooldowns > 0 ? 'Limited' : 'Clear',
        deltaColor: weeklyCooldowns > 0 ? 'rose' : 'lime',
      },
    ];
  }, [accounts, now, radarItems, state?.quota.activeEmail]);

  if (!state) {
    return (
      <main className="mx-auto flex min-h-screen max-w-[1440px] items-center justify-center bg-background-full p-8 text-text-secondary">
        <p className="text-body-medium">Connecting to Antigravity Quota Monitor…</p>
      </main>
    );
  }

  const handleInspectAccount = (email: string) => {
    setSelectedEmail(email);
    setActiveTab('detail');
  };

  const handleTogglePin = (modelKey: string) => {
    const current = state.pinnedModels || [];
    const next = current.includes(modelKey)
      ? current.filter((k) => k !== modelKey)
      : [...current, modelKey];
    postToExtension({ command: 'updatePins', pins: next });
  };

  const handleThemeChange = (theme: DashboardTheme) => {
    postToExtension({ command: 'setTheme', theme });
    if (theme !== 'custom') setPaletteOpen(false);
  };

  const handleCustomColor = (key: keyof CustomThemeColors, value: string) => {
    postToExtension({ command: 'saveCustomColor', key, value });
  };

  const hostedBrowser = isHostedBrowser();
  const botActiveCount =
    (state.bots.telegram.enabled ? 1 : 0) +
    (state.bots.whatsapp.enabled ? 1 : 0) +
    (state.bots.cloudflare?.enabled ? 1 : 0);

  return (
    <div className="min-h-screen bg-background-full text-text-primary">
      <div className="mx-auto flex max-w-[1440px] flex-col gap-6 p-6">
        {/* Top Toolbar */}
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-separator-border pb-4">
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-title-2-medium text-text-primary">Orbit Antigravity Multi-ID Quota</h1>
              {hostedBrowser && (
                <Chip variant="caption" color="blue">
                  Cloudflare Pages
                </Chip>
              )}
              {state.quota.activeEmail && (
                <Chip variant="caption" color="lime">
                  Active: {state.quota.activeEmail}
                </Chip>
              )}
              <Chip variant="caption" color={state.syncedAt ? 'cyan' : 'neutral'} className="tabular-nums">
                {hostedBrowser
                  ? state.syncedAt
                    ? `CF snapshot: ${formatRelativeAge(state.syncedAt, now)} (${formatResetClockTime(state.syncedAt, now)})`
                    : 'CF snapshot: Not loaded'
                  : state.bots.cloudflare?.enabled
                    ? state.syncedAt
                      ? `CF sync: ${formatRelativeAge(state.syncedAt, now)} (Manual)`
                      : 'CF sync: Manual (not pushed)'
                    : 'CF sync: Off (Local only)'}
              </Chip>
            </div>
            <p className="text-body-regular text-text-secondary">
              {hostedBrowser
                ? 'Synced read-only telemetry across cached accounts, 5h & weekly windows, and 60-minute reset radar.'
                : 'Local Language Server telemetry across all cached accounts, 5h & weekly windows, and 60-minute reset radar.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="small"
              leadingIcon={RiRefreshLine}
              disabled={isRefreshing}
              onClick={() => postToExtension({ command: 'forceRefresh' })}
            >
              {isRefreshing ? 'Refreshing…' : 'Refresh'}
            </Button>

            {!hostedBrowser && (
              <Button
                variant="secondary"
                size="small"
                leadingIcon={RiNotification3Line}
                onClick={() => setBotsModalOpen(true)}
              >
                Bots &amp; Sync
                {botActiveCount > 0 && (
                  <Counter color="primary" className="ms-1.5">
                    {botActiveCount}
                  </Counter>
                )}
              </Button>
            )}

            <Select
              aria-label="Dashboard theme"
              size="sm"
              selectedKey={state.themeConfig.theme}
              onSelectionChange={(key) => {
                if (key) handleThemeChange(String(key) as DashboardTheme);
              }}
              className="w-36"
            >
              <SelectItem id="classic">Classic Dark</SelectItem>
              <SelectItem id="light">Light</SelectItem>
              {!hostedBrowser && <SelectItem id="native">VS Code Native</SelectItem>}
              <SelectItem id="vibrant">Vibrant</SelectItem>
              {!hostedBrowser && <SelectItem id="custom">Custom</SelectItem>}
            </Select>

            {!hostedBrowser && state.themeConfig.theme === 'custom' && (
              <IconButton
                size="small"
                icon={RiPaletteLine}
                aria-label="Toggle custom palette"
                onClick={() => setPaletteOpen((o) => !o)}
              />
            )}

            {!hostedBrowser && (
              <IconButton
                size="small"
                icon={RiSettings3Line}
                aria-label="Open extension settings"
                onClick={() => postToExtension({ command: 'openSettings' })}
              />
            )}
          </div>
        </header>

        {hostedBrowser && (state.hostingError || refreshError || state.awaitingManualRefresh || state.awaitingFirstSync) && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-separator-border bg-background-secondary-default px-4 py-3 text-body-regular text-text-secondary">
            <span>
              {state.hostingError ||
                refreshError ||
                (state.awaitingManualRefresh
                  ? 'Manual refresh mode active: no API connection is sent until you click Refresh.'
                  : 'Waiting for the first snapshot push from your local Antigravity extension (click Refresh inside your IDE).')}
            </span>
            <Button
              variant="primary"
              size="small"
              leadingIcon={RiRefreshLine}
              disabled={isRefreshing}
              onClick={() => postToExtension({ command: 'forceRefresh' })}
            >
              {isRefreshing ? 'Refreshing…' : 'Refresh'}
            </Button>
          </div>
        )}

        {/* Custom Theme Palette Bar */}
        {state.themeConfig.theme === 'custom' && paletteOpen && (
          <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-separator-border bg-background-secondary-default p-4">
            {(
              [
                ['background', 'Background'],
                ['card', 'Surface'],
                ['accent', 'Accent'],
                ['textPrimary', 'Primary Text'],
                ['textSecondary', 'Secondary Text'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-caption-1-medium text-text-secondary">
                <input
                  type="color"
                  value={state.themeConfig.customTheme[key]}
                  onChange={(e) => handleCustomColor(key, e.target.value)}
                  className="size-7 cursor-pointer rounded-md border border-border-button-default bg-transparent"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        )}

        {/* KPI Row */}
        <StatCards variant="plain" columns={4} stats={stats} />

        {/* Navigation Tabs */}
        <Tabs
          selectedKey={activeTab}
          onSelectionChange={(key) => setActiveTab(String(key) as DashboardTab)}
        >
          <TabList aria-label="Dashboard views">
            <Tab id="overview" icon={RiDashboardLine} count={accounts.length}>
              Overview
            </Tab>
            <Tab id="radar" icon={RiRadarLine} count={radarItems.length}>
              &lt;=60m Radar
            </Tab>
            <Tab id="detail" icon={RiUserLine}>
              Account Detail
            </Tab>
            <Tab id="history" icon={RiHistoryLine} count={resetHistory.length}>
              Reset History
            </Tab>
          </TabList>

          <TabPanel id="overview" className="flex flex-col gap-5">
            {radarItems.length > 0 && (
              <ResetRadarPanel
                items={radarItems}
                now={now}
                compact
                onInspectAccount={handleInspectAccount}
              />
            )}
            <OverviewBoard
              accounts={accounts}
              activeEmail={state.quota.activeEmail}
              now={now}
              warningThreshold={state.thresholds.notificationWarning}
              hostedBrowser={hostedBrowser}
              isRefreshing={isRefreshing}
              onRefresh={() => postToExtension({ command: 'forceRefresh' })}
              onSelectAccount={handleInspectAccount}
            />
          </TabPanel>

          <TabPanel id="radar">
            <ResetRadarPanel
              items={radarItems}
              now={now}
              onInspectAccount={handleInspectAccount}
            />
          </TabPanel>

          <TabPanel id="detail">
            <AccountDetailView
              accounts={accounts}
              selectedEmail={selectedEmail}
              activeEmail={state.quota.activeEmail}
              pinnedModels={state.pinnedModels || []}
              syncedAt={state.syncedAt}
              cloudflareEnabled={Boolean(state.bots.cloudflare?.enabled)}
              now={now}
              onSelectEmail={setSelectedEmail}
              onTogglePin={handleTogglePin}
            />
          </TabPanel>

          <TabPanel id="history">
            <ResetHistoryView events={resetHistory} />
          </TabPanel>
        </Tabs>
      </div>

      {!hostedBrowser && (
        <BotsSettingsModal
          isOpen={botsModalOpen}
          onOpenChange={setBotsModalOpen}
          bots={state.bots}
          lastBotTest={lastBotTest}
          lastBotSave={lastBotSave}
        />
      )}
    </div>
  );
}
