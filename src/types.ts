export interface HistoryPoint {
    timestamp: number;
    percentage: number;
}

export type WindowTier = '5h' | 'weekly' | 'unknown';

export interface NativeModelQuota {
    name: string;
    percentage: number;
    resetIn: string;
    resetTimestamp: number;
    windowTier: WindowTier;
    history: HistoryPoint[];
    isOptimistic?: boolean;
}

export interface CreditInfo {
    promptUsed: number;
    promptTotal: number;
    promptPercent: number;
    flowUsed: number;
    flowTotal: number;
    flowPercent: number;
}

export interface QuotaBucketSummary {
    bucketId: string;
    displayName: string;
    description?: string;
    window: WindowTier;
    percentage: number;
    remainingFraction: number;
    resetTimestamp: number;
    resetIn: string;
}

export interface QuotaGroupSummary {
    displayName: string;
    description?: string;
    buckets: QuotaBucketSummary[];
}

export interface AccountQuota {
    email: string;
    tier: string;
    lastUpdated: number;
    models: NativeModelQuota[];
    credits: CreditInfo | null;
    quotaGroups?: QuotaGroupSummary[];
    quotaSummaryDescription?: string;
}

export interface ResetEvent {
    id: string;
    email: string;
    modelName: string;
    windowTier: WindowTier;
    expectedResetAt: number;
    detectedAt: number;
    prevPercentage: number;
    newPercentage: number;
    source: 'api' | 'optimistic';
}

export interface RadarItem {
    email: string;
    tier: string;
    modelName: string;
    percentage: number;
    resetTimestamp: number;
    windowTier: WindowTier;
    status: 'resetting_soon' | 'ready';
    isActiveAccount: boolean;
}

export interface QuotaData {
    accounts: Record<string, AccountQuota>;
    activeEmail: string | null;
    resetHistory: ResetEvent[];
}

export type DashboardTheme = 'classic' | 'native' | 'vibrant' | 'light' | 'custom';

export interface CustomThemeColors {
    background: string;
    card: string;
    accent: string;
    textPrimary: string;
    textSecondary: string;
}

export interface ThemeConfig {
    theme: DashboardTheme;
    customTheme: CustomThemeColors;
}

export type WhatsAppMode = 'meta-cloud' | 'custom-bridge';

export interface BotEventToggles {
    notifyOnRadar60m: boolean;
    notifyOnWarning: boolean;
    notifyOnEmpty: boolean;
    notifyOnRestored: boolean;
}

export interface TelegramSettingsPublic extends BotEventToggles {
    enabled: boolean;
    chatId: string;
    hasBotToken: boolean;
}

export interface WhatsAppSettingsPublic extends BotEventToggles {
    enabled: boolean;
    mode: WhatsAppMode;
    phoneNumberId: string;
    recipientPhone: string;
    bridgeUrl: string;
    hasAccessToken: boolean;
    hasBridgeApiKey: boolean;
}

export interface CloudflareSettingsPublic {
    enabled: boolean;
    syncUrl: string;
    hasSyncSecret: boolean;
}

export interface BotSettingsPublic {
    enableRadarNotification: boolean;
    telegram: TelegramSettingsPublic;
    whatsapp: WhatsAppSettingsPublic;
    cloudflare: CloudflareSettingsPublic;
}

export interface BotConfigSavePayload {
    enableRadarNotification: boolean;
    telegram: TelegramSettingsPublic extends infer T
        ? Omit<T, 'hasBotToken'> & { botToken?: string; clearBotToken?: boolean }
        : never;
    whatsapp: WhatsAppSettingsPublic extends infer W
        ? Omit<W, 'hasAccessToken' | 'hasBridgeApiKey'> & {
              accessToken?: string;
              clearAccessToken?: boolean;
              bridgeApiKey?: string;
              clearBridgeApiKey?: boolean;
          }
        : never;
    cloudflare?: {
        enabled: boolean;
        syncUrl: string;
        syncSecret?: string;
        clearSyncSecret?: boolean;
    };
}

export interface WebviewStatePayload {
    quota: QuotaData;
    radar: RadarItem[];
    pinnedModels: string[];
    themeConfig: ThemeConfig;
    bots: BotSettingsPublic;
    thresholds: {
        warning: number;
        critical: number;
        notificationWarning: number;
    };
    generatedAt: number;
    syncedAt?: number;
    awaitingFirstSync?: boolean;
    awaitingManualRefresh?: boolean;
    hostingError?: string;
}

export type ExtensionToWebviewMessage =
    | { type: 'stateUpdate'; payload: WebviewStatePayload }
    | {
          type: 'botTestResult';
          payload: { channel: 'telegram' | 'whatsapp' | 'cloudflare'; ok: boolean; message: string };
      }
    | { type: 'botSaveResult'; payload: { ok: boolean; message: string } };

export type WebviewToExtensionMessage =
    | { command: 'ready' }
    | { command: 'openDashboard' }
    | { command: 'forceRefresh' }
    | { command: 'openSettings' }
    | { command: 'updatePins'; pins: string[] }
    | { command: 'setTheme'; theme: DashboardTheme }
    | { command: 'saveCustomColor'; key: keyof CustomThemeColors; value: string }
    | { command: 'saveBotConfig'; payload: BotConfigSavePayload }
    | { command: 'testBot'; channel: 'telegram' | 'whatsapp' | 'cloudflare' };
