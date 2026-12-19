import { useCallback, useEffect, useState } from 'react';
import type {
  DashboardTheme,
  ExtensionToWebviewMessage,
  ThemeConfig,
  WebviewStatePayload,
  WebviewToExtensionMessage,
} from '../types';

interface VsCodeApi {
  postMessage(message: WebviewToExtensionMessage): void;
  getState<T>(): T | undefined;
  setState<T>(state: T): void;
}

declare global {
  interface Window {
    acquireVsCodeApi?: () => VsCodeApi;
    __AGQ_INITIAL_STATE__?: WebviewStatePayload;
  }
}

let cachedApi: VsCodeApi | null = null;
const BROWSER_THEME_STORAGE_KEY = 'agq.pages.theme';
const BROWSER_REFRESH_EVENT = 'agq:browserRefresh';

export function isHostedBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.acquireVsCodeApi !== 'function';
}

function getVsCodeApi(): VsCodeApi {
  if (cachedApi) return cachedApi;
  if (typeof window !== 'undefined' && typeof window.acquireVsCodeApi === 'function') {
    cachedApi = window.acquireVsCodeApi();
    return cachedApi;
  }
  cachedApi = {
    postMessage: () => {},
    getState: () => undefined,
    setState: () => {},
  };
  return cachedApi;
}

export function postToExtension(message: WebviewToExtensionMessage): void {
  if (isHostedBrowser()) {
    if (message.command === 'forceRefresh') {
      window.dispatchEvent(new CustomEvent(BROWSER_REFRESH_EVENT));
    } else if (message.command === 'setTheme') {
      try {
        window.localStorage.setItem(BROWSER_THEME_STORAGE_KEY, message.theme);
        window.dispatchEvent(new CustomEvent('agq:browserTheme', { detail: message.theme }));
      } catch {
        // ignore storage errors
      }
    }
    return;
  }
  getVsCodeApi().postMessage(message);
}

export function applyDocumentTheme(themeConfig: ThemeConfig): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-agq-theme', themeConfig.theme);

  const isVsCodeLight =
    document.body.classList.contains('vscode-light') ||
    document.body.classList.contains('vscode-high-contrast-light');

  if (themeConfig.theme === 'native') {
    root.classList.toggle('dark', !isVsCodeLight);
  } else if (themeConfig.theme === 'light') {
    root.classList.remove('dark');
  } else {
    root.classList.add('dark');
  }

  if (themeConfig.theme === 'custom') {
    root.style.setProperty('--agq-custom-bg', themeConfig.customTheme.background);
    root.style.setProperty('--agq-custom-card', themeConfig.customTheme.card);
    root.style.setProperty('--agq-custom-accent', themeConfig.customTheme.accent);
    root.style.setProperty('--agq-custom-tx', themeConfig.customTheme.textPrimary);
    root.style.setProperty('--agq-custom-tx2', themeConfig.customTheme.textSecondary);
  } else {
    ['--agq-custom-bg', '--agq-custom-card', '--agq-custom-accent', '--agq-custom-tx', '--agq-custom-tx2'].forEach(
      (prop) => root.style.removeProperty(prop),
    );
  }
}

function readSavedBrowserTheme(): DashboardTheme {
  try {
    const saved = window.localStorage.getItem(BROWSER_THEME_STORAGE_KEY) as DashboardTheme | null;
    if (saved === 'classic' || saved === 'native' || saved === 'vibrant' || saved === 'light' || saved === 'custom') {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'classic';
}

function createHostedInitialState(): WebviewStatePayload {
  return {
    quota: { accounts: {}, activeEmail: null, resetHistory: [] },
    radar: [],
    pinnedModels: [],
    themeConfig: {
      theme: readSavedBrowserTheme(),
      customTheme: {
        background: '#0f172a',
        card: '#1e293b',
        accent: '#38bdf8',
        textPrimary: '#f8fafc',
        textSecondary: '#94a3b8',
      },
    },
    bots: {
      enableRadarNotification: true,
      telegram: {
        enabled: false,
        chatId: '',
        hasBotToken: false,
        notifyOnRadar60m: true,
        notifyOnWarning: true,
        notifyOnEmpty: true,
        notifyOnRestored: true,
      },
      whatsapp: {
        enabled: false,
        mode: 'meta-cloud',
        phoneNumberId: '',
        recipientPhone: '',
        bridgeUrl: '',
        hasAccessToken: false,
        hasBridgeApiKey: false,
        notifyOnRadar60m: true,
        notifyOnWarning: true,
        notifyOnEmpty: true,
        notifyOnRestored: true,
      },
      cloudflare: {
        enabled: false,
        syncUrl: '',
        hasSyncSecret: false,
      },
    },
    thresholds: { warning: 70, critical: 90, notificationWarning: 20 },
    generatedAt: 0,
    awaitingManualRefresh: true,
  };
}

export function useExtensionBridge() {
  const [state, setState] = useState<WebviewStatePayload | null>(() => {
    if (typeof window !== 'undefined' && window.__AGQ_INITIAL_STATE__) {
      return window.__AGQ_INITIAL_STATE__;
    }
    return isHostedBrowser() ? createHostedInitialState() : null;
  });
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [lastBotTest, setLastBotTest] = useState<{
    channel: 'telegram' | 'whatsapp' | 'cloudflare';
    ok: boolean;
    message: string;
    at: number;
  } | null>(null);
  const [lastBotSave, setLastBotSave] = useState<{ ok: boolean; message: string; at: number } | null>(null);

  useEffect(() => {
    if (state?.themeConfig) {
      applyDocumentTheme(state.themeConfig);
    }
  }, [state?.themeConfig]);

  const fetchBrowserState = useCallback(async () => {
    setIsRefreshing(true);
    setRefreshError(null);
    try {
      const res = await fetch('/api/state', { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) {
        setRefreshError(`Website API returned HTTP ${res.status}.`);
        return;
      }
      const data = (await res.json()) as WebviewStatePayload;
      data.themeConfig = {
        ...data.themeConfig,
        theme: readSavedBrowserTheme(),
      };
      data.awaitingManualRefresh = false;
      setState(data);
    } catch {
      setRefreshError('Failed to reach /api/state. Please try Refresh again.');
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (isHostedBrowser()) {
      void fetchBrowserState();
      const onManualRefresh = () => {
        void fetchBrowserState();
      };
      const onThemeChange = (e: Event) => {
        const nextTheme = (e as CustomEvent<DashboardTheme>).detail;
        setState((prev) =>
          prev
            ? {
                ...prev,
                themeConfig: { ...prev.themeConfig, theme: nextTheme },
              }
            : prev,
        );
      };
      window.addEventListener(BROWSER_REFRESH_EVENT, onManualRefresh);
      window.addEventListener('agq:browserTheme', onThemeChange);
      return () => {
        window.removeEventListener(BROWSER_REFRESH_EVENT, onManualRefresh);
        window.removeEventListener('agq:browserTheme', onThemeChange);
      };
    }

    const onMessage = (event: MessageEvent<ExtensionToWebviewMessage>) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'stateUpdate') {
        setState(msg.payload);
      } else if (msg.type === 'botTestResult') {
        setLastBotTest({ ...msg.payload, at: Date.now() });
      } else if (msg.type === 'botSaveResult') {
        setLastBotSave({ ...msg.payload, at: Date.now() });
      }
    };

    window.addEventListener('message', onMessage);
    postToExtension({ command: 'ready' });
    return () => window.removeEventListener('message', onMessage);
  }, [fetchBrowserState]);

  return { state, lastBotTest, lastBotSave, isRefreshing, refreshError };
}

export function useNowTick(intervalMs = 1000): number {
  const [now, setNow] = useState<number>(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function makeModelKey(email: string, modelName: string): string {
  return `${email.replace(/[@.]/g, '_')}__${modelName.replace(/\s+/g, '_')}`;
}

export function formatCountdown(ms: number): string {
  if (ms <= 0) return 'Available';
  const totalMins = Math.floor(ms / 60000);
  if (totalMins < 1) {
    const secs = Math.max(1, Math.floor(ms / 1000));
    return `${secs}s`;
  }
  if (totalMins < 60) return `${totalMins}m`;
  const d = Math.floor(totalMins / 1440);
  const h = Math.floor((totalMins % 1440) / 60);
  const m = totalMins % 60;
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0) parts.push(`${h}h`);
  if (m > 0) parts.push(`${m}m`);
  return parts.join(' ');
}

export function formatResetClockTime(resetTimestamp: number, now: number): string {
  if (!resetTimestamp || resetTimestamp <= 0) return '—';
  const date = new Date(resetTimestamp);
  if (Number.isNaN(date.getTime())) return '—';
  const diff = resetTimestamp - now;
  const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  if (diff > 20 * 60 * 60 * 1000 || diff < -12 * 60 * 60 * 1000) {
    const dayStr = date.toLocaleDateString([], { month: 'short', day: 'numeric' });
    return `${dayStr}, ${timeStr}`;
  }
  return timeStr;
}

export function formatRelativeAge(timestamp: number, now: number): string {
  if (!timestamp || timestamp <= 0) return 'Never';
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

export function getMeterTone(pct: number): 'success' | 'warning' | 'error' {
  if (pct < 20) return 'error';
  if (pct < 50) return 'warning';
  return 'success';
}

export function getChipColor(pct: number): 'lime' | 'yellow' | 'rose' {
  if (pct < 20) return 'rose';
  if (pct < 50) return 'yellow';
  return 'lime';
}
