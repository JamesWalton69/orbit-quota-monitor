interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
}

interface Env {
  AGQ_KV?: KVNamespaceLike;
}

const STATE_KEY = 'latest_state_v1';

const EMPTY_STATE = {
  quota: { accounts: {}, activeEmail: null, resetHistory: [] },
  radar: [],
  pinnedModels: [],
  themeConfig: {
    theme: 'classic',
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
};

export const onRequestGet = async (context: { env: Env }): Promise<Response> => {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };

  if (!context.env.AGQ_KV) {
    return new Response(
      JSON.stringify({ ...EMPTY_STATE, hostingError: 'AGQ_KV binding not configured in Cloudflare Pages.' }),
      { status: 200, headers },
    );
  }

  const raw = await context.env.AGQ_KV.get(STATE_KEY);
  if (!raw) {
    return new Response(JSON.stringify({ ...EMPTY_STATE, awaitingFirstSync: true }), { status: 200, headers });
  }

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const merged = {
      ...EMPTY_STATE,
      ...parsed,
      bots: EMPTY_STATE.bots, // Never expose bot destinations on public/Pages read endpoint
    };
    return new Response(JSON.stringify(merged), { status: 200, headers });
  } catch {
    return new Response(JSON.stringify(EMPTY_STATE), { status: 200, headers });
  }
};
