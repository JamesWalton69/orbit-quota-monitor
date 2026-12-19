interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

interface Env {
  AGQ_KV?: KVNamespaceLike;
  SYNC_SECRET?: string;
}

const STATE_KEY = 'latest_state_v1';
const MAX_BODY_BYTES = 512 * 1024;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function timingSafeEqualStr(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

export const onRequestPost = async (context: { request: Request; env: Env }): Promise<Response> => {
  const { request, env } = context;

  if (!env.AGQ_KV) {
    return jsonResponse({ ok: false, error: 'AGQ_KV namespace binding is not configured.' }, 503);
  }
  if (!env.SYNC_SECRET || env.SYNC_SECRET.trim().length < 16) {
    return jsonResponse({ ok: false, error: 'SYNC_SECRET is not configured (min 16 chars).' }, 503);
  }

  const authHeader = request.headers.get('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !(await timingSafeEqualStr(match[1].trim(), env.SYNC_SECRET.trim()))) {
    return jsonResponse({ ok: false, error: 'Unauthorized.' }, 401);
  }

  const rawText = await request.text();
  if (rawText.length > MAX_BODY_BYTES) {
    return jsonResponse({ ok: false, error: 'Payload too large.' }, 413);
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body.' }, 400);
  }

  const quota = parsed?.quota as Record<string, unknown> | undefined;
  if (!quota || typeof quota !== 'object' || typeof quota.accounts !== 'object') {
    return jsonResponse({ ok: false, error: 'Missing quota.accounts object.' }, 400);
  }

  // Whitelist strictly non-secret fields before persisting to KV
  const sanitized = {
    quota: {
      accounts: quota.accounts,
      activeEmail: typeof quota.activeEmail === 'string' ? quota.activeEmail : null,
      resetHistory: Array.isArray(quota.resetHistory) ? quota.resetHistory.slice(-200) : [],
    },
    radar: Array.isArray(parsed.radar) ? parsed.radar : [],
    pinnedModels: Array.isArray(parsed.pinnedModels) ? parsed.pinnedModels : [],
    themeConfig: parsed.themeConfig && typeof parsed.themeConfig === 'object' ? parsed.themeConfig : undefined,
    thresholds: parsed.thresholds && typeof parsed.thresholds === 'object' ? parsed.thresholds : undefined,
    generatedAt: typeof parsed.generatedAt === 'number' ? parsed.generatedAt : Date.now(),
    syncedAt: Date.now(),
  };

  await env.AGQ_KV.put(STATE_KEY, JSON.stringify(sanitized));
  return jsonResponse({ ok: true, syncedAt: sanitized.syncedAt });
};
