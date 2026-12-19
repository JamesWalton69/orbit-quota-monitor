import {
    AccountQuota,
    CreditInfo,
    HistoryPoint,
    NativeModelQuota,
    QuotaBucketSummary,
    QuotaGroupSummary,
    RadarItem,
    ResetEvent,
    WindowTier,
} from './types';

export const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
export const SIXTY_MINUTES_MS = 60 * 60 * 1000;
export const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
export const MAX_RESET_HISTORY = 200;

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Inspects optional raw model/quota configuration hints for explicit weekly/multi-day indicators.
 */
function extractWindowHint(rawConfig: unknown): WindowTier | null {
    if (!rawConfig || typeof rawConfig !== 'object') {
        return null;
    }

    const obj = rawConfig as Record<string, unknown>;
    const nestedQuota = obj.quotaInfo && typeof obj.quotaInfo === 'object'
        ? (obj.quotaInfo as Record<string, unknown>)
        : null;

    const stringCandidates: unknown[] = [
        obj.windowTier,
        obj.windowType,
        obj.quotaType,
        obj.resetWindow,
        obj.resetPeriod,
        obj.cycle,
        obj.period,
        obj.interval,
        nestedQuota?.windowTier,
        nestedQuota?.windowType,
        nestedQuota?.quotaType,
        nestedQuota?.resetWindow,
        nestedQuota?.resetPeriod,
        nestedQuota?.cycle,
        nestedQuota?.period,
        nestedQuota?.interval,
    ];

    for (const val of stringCandidates) {
        if (typeof val === 'string') {
            const lower = val.toLowerCase();
            if (/week|7d|168h|multi[-_\s]?day/.test(lower)) {
                return 'weekly';
            }
            if (/5h|5[-_\s]?hour|short/.test(lower)) {
                return '5h';
            }
        }
    }

    const secondsCandidates: unknown[] = [
        obj.durationSeconds,
        obj.windowSeconds,
        obj.resetPeriodSeconds,
        nestedQuota?.durationSeconds,
        nestedQuota?.windowSeconds,
        nestedQuota?.resetPeriodSeconds,
    ];
    for (const val of secondsCandidates) {
        if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
            return val > 6 * 60 * 60 ? 'weekly' : '5h';
        }
    }

    const msCandidates: unknown[] = [
        obj.durationMs,
        obj.windowMs,
        nestedQuota?.durationMs,
        nestedQuota?.windowMs,
    ];
    for (const val of msCandidates) {
        if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
            return val > SIX_HOURS_MS ? 'weekly' : '5h';
        }
    }

    return null;
}

/**
 * Classifies a model's reset window into `'5h'` (short cycle) or `'weekly'` (long/multi-day lockout).
 */
export function classifyWindowTier(
    resetTimestamp: number,
    now: number = Date.now(),
    rawConfig?: unknown
): WindowTier {
    const hint = extractWindowHint(rawConfig);
    if (hint === 'weekly') {
        return 'weekly';
    }

    if (!Number.isFinite(resetTimestamp) || resetTimestamp <= 0 || resetTimestamp <= now) {
        return hint ?? '5h';
    }

    if (resetTimestamp - now > SIX_HOURS_MS) {
        return 'weekly';
    }

    return hint ?? '5h';
}

/**
 * Formats a remaining duration in milliseconds into a human-readable countdown string.
 */
export function formatCountdown(ms: number): string {
    if (!Number.isFinite(ms)) return 'unknown';
    if (ms <= 0) return 'Available';

    const minutes = Math.floor(ms / 60000);
    if (minutes === 0) {
        const secs = Math.max(1, Math.ceil(ms / 1000));
        return `${secs}s`;
    }
    if (minutes < 60) {
        return `${minutes} min`;
    }

    const d = Math.floor(minutes / 1440);
    const h = Math.floor((minutes % 1440) / 60);
    const m = minutes % 60;

    const parts: string[] = [];
    if (d > 0) parts.push(`${d}d`);
    if (h > 0) parts.push(`${h}h`);
    if (m > 0) parts.push(`${m}m`);

    return parts.join(' ');
}

/**
 * Formats an epoch ms reset timestamp into local `HH:mm` or `MMM d, HH:mm` when >24h away,
 * or `'—'` when `<= 0` or invalid.
 */
export function formatResetClockTime(resetTimestamp: number, now: number = Date.now()): string {
    if (!Number.isFinite(resetTimestamp) || resetTimestamp <= 0) {
        return '—';
    }

    const date = new Date(resetTimestamp);
    if (Number.isNaN(date.getTime())) {
        return '—';
    }

    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');

    if (resetTimestamp - now > TWENTY_FOUR_HOURS_MS) {
        const month = MONTHS_SHORT[date.getMonth()];
        const day = date.getDate();
        return `${month} ${day}, ${hh}:${mm}`;
    }

    return `${hh}:${mm}`;
}

/**
 * Parses the local language server `GetUserStatus` JSON payload into an `AccountQuota`.
 */
export function parseUserStatusPayload(json: any, now: number = Date.now()): AccountQuota | null {
    const userStatus = json?.userStatus;
    if (!userStatus) return null;

    const email = userStatus.email;
    if (!email || typeof email !== 'string') return null;

    const planStatus = userStatus.planStatus || {};
    const planInfo = planStatus.planInfo || {};
    const tier = userStatus.userTier?.name || planInfo.teamsTier || 'Unknown';

    let credits: CreditInfo | null = null;
    const rawPromptTot = planStatus.monthlyPromptCredits ?? planInfo.monthlyPromptCredits;
    if (rawPromptTot !== undefined && planStatus.availablePromptCredits !== undefined) {
        const pTot = Number(rawPromptTot);
        const pAvail = Number(planStatus.availablePromptCredits);
        const pUsed = Math.max(0, pTot - pAvail);
        const pPct = pTot > 0 ? Math.round((pUsed / pTot) * 100) : 0;

        let fTot = 0;
        let fAvail = 0;
        let fUsed = 0;
        let fPct = 0;
        const rawFlowTot = planStatus.monthlyFlowCredits ?? planInfo.monthlyFlowCredits;
        if (rawFlowTot !== undefined && planStatus.availableFlowCredits !== undefined) {
            fTot = Number(rawFlowTot);
            fAvail = Number(planStatus.availableFlowCredits);
            fUsed = Math.max(0, fTot - fAvail);
            fPct = fTot > 0 ? Math.round((fUsed / fTot) * 100) : 0;
        }

        credits = {
            promptUsed: pUsed,
            promptTotal: pTot,
            promptPercent: pPct,
            flowUsed: fUsed,
            flowTotal: fTot,
            flowPercent: fPct,
        };
    }

    const models: NativeModelQuota[] = [];
    const clientConfigs = Array.isArray(userStatus.cascadeModelConfigData?.clientModelConfigs)
        ? userStatus.cascadeModelConfigData.clientModelConfigs
        : [];

    for (const config of clientConfigs) {
        if (!config?.quotaInfo) continue;

        const hasFraction = config.quotaInfo.remainingFraction !== undefined && config.quotaInfo.remainingFraction !== null;
        const rawResetTime = config.quotaInfo.resetTime;
        // Skip internal model aliases with empty quotaInfo: {} (no remainingFraction and no resetTime),
        // while keeping proto3-omitted remainingFraction=0 when resetTime is present.
        if (!hasFraction && !rawResetTime) {
            continue;
        }

        const resetDate = rawResetTime ? new Date(rawResetTime) : null;
        const resetTs = resetDate && !Number.isNaN(resetDate.getTime()) ? resetDate.getTime() : 0;

        let resetIn: string;
        if (!rawResetTime) {
            resetIn = 'Available';
        } else if (resetTs === 0) {
            resetIn = 'unknown';
        } else {
            resetIn = formatCountdown(resetTs - now);
        }

        const rawPct = Math.round((Number(config.quotaInfo.remainingFraction) || 0) * 100);
        const percentage = Math.max(0, Math.min(100, rawPct));

        models.push({
            name: config.label || config.modelOrAlias?.model || 'Unknown Model',
            percentage,
            resetIn,
            resetTimestamp: resetTs,
            windowTier: classifyWindowTier(resetTs, now, config),
            history: [],
            isOptimistic: false,
        });
    }

    return {
        email,
        tier,
        lastUpdated: now,
        models,
        credits,
    };
}

/**
 * Parses Antigravity's `RetrieveUserQuotaSummary` response containing grouped
 * Weekly & 5-hour quota buckets (e.g., `gemini-weekly`, `gemini-5h`).
 */
export function parseQuotaSummaryPayload(
    json: any,
    now: number = Date.now()
): { groups: QuotaGroupSummary[]; description?: string } | null {
    const root = json?.response && typeof json.response === 'object' ? json.response : json;
    if (!root || !Array.isArray(root.groups)) {
        return null;
    }

    const groups: QuotaGroupSummary[] = [];
    for (const rawGroup of root.groups) {
        if (!rawGroup || typeof rawGroup !== 'object') continue;
        const displayName =
            typeof rawGroup.displayName === 'string' && rawGroup.displayName.trim()
                ? rawGroup.displayName.trim()
                : 'Model Group';
        const description =
            typeof rawGroup.description === 'string' && rawGroup.description.trim()
                ? rawGroup.description.trim()
                : undefined;

        const rawBuckets = Array.isArray(rawGroup.buckets) ? rawGroup.buckets : [];
        const buckets: QuotaBucketSummary[] = [];
        for (const b of rawBuckets) {
            if (!b || typeof b !== 'object') continue;
            const hasFrac = b.remainingFraction !== undefined && b.remainingFraction !== null;
            const rawReset = typeof b.resetTime === 'string' ? b.resetTime : undefined;
            if (!hasFrac && !rawReset) continue;

            const frac = hasFrac ? Math.max(0, Math.min(1, Number(b.remainingFraction) || 0)) : 0;
            const percentage = Math.max(0, Math.min(100, Math.round(frac * 100)));
            const resetDate = rawReset ? new Date(rawReset) : null;
            const resetTimestamp = resetDate && !Number.isNaN(resetDate.getTime()) ? resetDate.getTime() : 0;
            const resetIn = !rawReset ? 'Available' : resetTimestamp === 0 ? 'unknown' : formatCountdown(resetTimestamp - now);

            const winStr = `${String(b.window || '')} ${String(b.bucketId || '')} ${String(b.displayName || '')}`.toLowerCase();
            let window: WindowTier;
            if (/week|7d|168h/.test(winStr)) {
                window = 'weekly';
            } else if (/5h|5-hour|five hour/.test(winStr)) {
                window = '5h';
            } else {
                window = classifyWindowTier(resetTimestamp, now, b);
            }

            buckets.push({
                bucketId: typeof b.bucketId === 'string' ? b.bucketId : `${displayName}-${window}`,
                displayName: typeof b.displayName === 'string' && b.displayName.trim() ? b.displayName.trim() : window,
                description: typeof b.description === 'string' && b.description.trim() ? b.description.trim() : undefined,
                window,
                percentage,
                remainingFraction: frac,
                resetTimestamp,
                resetIn,
            });
        }

        if (buckets.length > 0) {
            groups.push({ displayName, description, buckets });
        }
    }

    if (groups.length === 0) {
        return null;
    }

    const topDesc =
        typeof root.description === 'string' && root.description.trim() ? root.description.trim() : undefined;
    return { groups, description: topDesc };
}

/**
 * Appends a `ResetEvent` while bounding the log to `maxEvents` (default 200).
 */
export function appendResetEvent(
    resetHistory: ResetEvent[],
    event: ResetEvent,
    maxEvents: number = MAX_RESET_HISTORY
): ResetEvent[] {
    const next = [...resetHistory, event];
    if (next.length > maxEvents) {
        return next.slice(next.length - maxEvents);
    }
    return next;
}

/**
 * Updates 24h sparkline history per model and records persistent `ResetEvent` entries
 * BEFORE wiping the 24h sparkline history when a quota window rolls over.
 */
export function applyHistoryAndResetEvents(
    existingModels: NativeModelQuota[] | undefined,
    newModels: NativeModelQuota[],
    email: string,
    resetHistory: ResetEvent[],
    now: number = Date.now()
): { models: NativeModelQuota[]; resetHistory: ResetEvent[]; newResets: ResetEvent[] } {
    let nextResetHistory = [...(resetHistory || [])];
    const newResets: ResetEvent[] = [];

    const updatedModels: NativeModelQuota[] = newModels.map((model) => {
        const existing = existingModels?.find((m) => m.name === model.name);
        const prevHistory: HistoryPoint[] = existing?.history || [];

        const oldResetTs = existing?.resetTimestamp ?? 0;
        const newResetTs = model.resetTimestamp;
        const quotaJustReset = oldResetTs > 0 && newResetTs !== oldResetTs && oldResetTs <= now;

        if (quotaJustReset) {
            const event: ResetEvent = {
                id: `${email}::${model.name}::${oldResetTs}::${now}`,
                email,
                modelName: model.name,
                windowTier:
                    existing?.windowTier && existing.windowTier !== 'unknown'
                        ? existing.windowTier
                        : model.windowTier,
                expectedResetAt: oldResetTs,
                detectedAt: now,
                prevPercentage: existing?.percentage ?? 0,
                newPercentage: model.percentage,
                source: 'api',
            };
            nextResetHistory = appendResetEvent(nextResetHistory, event);
            newResets.push(event);

            return {
                ...model,
                history: [{ timestamp: now, percentage: model.percentage }],
            };
        }

        const prunedHistory = prevHistory.filter((h) => now - h.timestamp < TWENTY_FOUR_HOURS_MS);
        const lastPoint = prunedHistory[prunedHistory.length - 1];
        const shouldAdd =
            !lastPoint ||
            lastPoint.percentage !== model.percentage ||
            now - lastPoint.timestamp >= SIXTY_MINUTES_MS;

        if (shouldAdd) {
            prunedHistory.push({ timestamp: now, percentage: model.percentage });
        }

        return {
            ...model,
            history: prunedHistory,
        };
    });

    if (nextResetHistory.length > MAX_RESET_HISTORY) {
        nextResetHistory = nextResetHistory.slice(nextResetHistory.length - MAX_RESET_HISTORY);
    }

    return {
        models: updatedModels,
        resetHistory: nextResetHistory,
        newResets,
    };
}

/**
 * Builds the `<= 60m` Reset Radar list across all accounts, including models resetting
 * within 60 minutes (sorted soonest-first) and recently reset models ready for use.
 */
export function buildResetRadar(
    accounts: Record<string, AccountQuota>,
    activeEmail: string | null,
    resetHistory: ResetEvent[],
    now: number = Date.now()
): RadarItem[] {
    const radarMap = new Map<string, RadarItem>();

    // 1. Models resetting within the next 60 minutes
    for (const acc of Object.values(accounts || {})) {
        for (const model of acc.models || []) {
            const delta = model.resetTimestamp - now;
            if (model.percentage < 100 && delta > 0 && delta <= SIXTY_MINUTES_MS) {
                const key = `${acc.email}::${model.name}`;
                radarMap.set(key, {
                    email: acc.email,
                    tier: acc.tier,
                    modelName: model.name,
                    percentage: model.percentage,
                    resetTimestamp: model.resetTimestamp,
                    windowTier: model.windowTier || classifyWindowTier(model.resetTimestamp, now),
                    status: 'resetting_soon',
                    isActiveAccount: acc.email === activeEmail,
                });
            }
        }
    }

    // 2. Recently reset models (detected within the last 60 minutes)
    const recentEvents = [...(resetHistory || [])]
        .filter((evt) => now - evt.detectedAt >= 0 && now - evt.detectedAt <= SIXTY_MINUTES_MS)
        .sort((a, b) => b.detectedAt - a.detectedAt);

    for (const evt of recentEvents) {
        const key = `${evt.email}::${evt.modelName}`;
        if (radarMap.has(key)) {
            continue;
        }

        const acc = accounts?.[evt.email];
        const model = acc?.models?.find((m) => m.name === evt.modelName);
        if (!acc || !model) {
            continue;
        }

        if (model.percentage >= 95 || (model.resetTimestamp > 0 && model.resetTimestamp <= now) || model.resetTimestamp === 0) {
            radarMap.set(key, {
                email: acc.email,
                tier: acc.tier,
                modelName: model.name,
                percentage: model.percentage,
                resetTimestamp: model.resetTimestamp,
                windowTier: model.windowTier || evt.windowTier,
                status: 'ready',
                isActiveAccount: acc.email === activeEmail,
            });
        }
    }

    const items = Array.from(radarMap.values());
    items.sort((a, b) => {
        if (a.status !== b.status) {
            return a.status === 'resetting_soon' ? -1 : 1;
        }
        if (a.status === 'resetting_soon') {
            return a.resetTimestamp - b.resetTimestamp;
        }
        return a.email.localeCompare(b.email) || a.modelName.localeCompare(b.modelName);
    });

    return items;
}

/**
 * Evaluates a model's remaining percentage against warning/critical thresholds.
 */
export function evaluateTransitionLevel(
    percentage: number,
    warningThreshold: number,
    criticalThreshold?: number
): 'ok' | 'warning' | 'critical' | 'empty' {
    if (percentage <= 0) {
        return 'empty';
    }
    if (criticalThreshold !== undefined && criticalThreshold > 0 && percentage < criticalThreshold) {
        return 'critical';
    }
    if (percentage < warningThreshold) {
        return 'warning';
    }
    return 'ok';
}

/**
 * Parses an IPv4 dotted-quad string into 4 octets, or null if not valid IPv4.
 */
function parseIpv4Octets(ip: string): [number, number, number, number] | null {
    const parts = ip.split('.');
    if (parts.length !== 4) return null;
    const nums: number[] = [];
    for (const p of parts) {
        if (!/^\d{1,3}$/.test(p)) return null;
        const n = Number(p);
        if (n < 0 || n > 255) return null;
        nums.push(n);
    }
    return [nums[0], nums[1], nums[2], nums[3]];
}

function isPublicIpv4(octets: [number, number, number, number]): boolean {
    const [a, b] = octets;
    if (a === 0) return false; // 0.0.0.0/8
    if (a === 10) return false; // 10.0.0.0/8 RFC1918
    if (a === 127) return false; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return false; // 169.254.0.0/16 link-local / IMDS
    if (a === 172 && b >= 16 && b <= 31) return false; // 172.16.0.0/12 RFC1918
    if (a === 192 && b === 168) return false; // 192.168.0.0/16 RFC1918
    if (a === 100 && b >= 64 && b <= 127) return false; // 100.64.0.0/10 CGNAT / Alibaba 100.100.100.200
    if (a === 168 && b === 63 && octets[2] === 129 && octets[3] === 16) return false; // Azure Wireserver
    if (a >= 224) return false; // Multicast & reserved (224.0.0.0/4+)
    return true;
}

/**
 * Checks whether an IPv4 or IPv6 literal is publicly routable (not loopback,
 * RFC1918, link-local, CGNAT, ULA, multicast, or IPv4-mapped private IP).
 */
export function isPublicIp(rawIp: string): boolean {
    const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
    if (!ip) return false;

    const v4 = parseIpv4Octets(ip);
    if (v4) {
        return isPublicIpv4(v4);
    }

    if (!ip.includes(':')) {
        return false;
    }

    // Strip IPv4-mapped prefix (`::ffff:a.b.c.d` or normalized `::ffff:xxxx:yyyy`)
    const mappedDotted = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mappedDotted) {
        const mappedV4 = parseIpv4Octets(mappedDotted[1]);
        return mappedV4 ? isPublicIpv4(mappedV4) : false;
    }
    const mappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
        const hi = parseInt(mappedHex[1], 16);
        const lo = parseInt(mappedHex[2], 16);
        const octets: [number, number, number, number] = [
            (hi >> 8) & 0xff,
            hi & 0xff,
            (lo >> 8) & 0xff,
            lo & 0xff,
        ];
        return isPublicIpv4(octets);
    }

    // Block IPv6 unspecified, loopback, ULA (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
    if (ip === '::' || ip === '::1') return false;
    const firstHextetMatch = ip.match(/^([0-9a-f]{1,4}):/);
    if (firstHextetMatch) {
        const firstHextet = parseInt(firstHextetMatch[1], 16);
        if ((firstHextet & 0xfe00) === 0xfc00) return false; // fc00::/7 ULA
        if ((firstHextet & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
        if ((firstHextet & 0xff00) === 0xff00) return false; // ff00::/8 multicast
    }

    return true;
}

/**
 * Strictly validates a custom WhatsApp bridge URL to prevent SSRF attacks.
 * Allows `https:` for public hosts/IPs, or `http:` strictly for loopback (`127.0.0.1`, `::1`, `localhost`).
 * Rejects `file:`, `gopher:`, `ftp:`, embedded credentials, private/reserved/mapped IPs, and metadata hosts.
 */
export function validateBridgeUrl(rawUrl: string): URL {
    const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (!trimmed) {
        throw new Error('Bridge URL cannot be empty.');
    }

    let parsed: URL;
    try {
        parsed = new URL(trimmed);
    } catch {
        throw new Error('Invalid Bridge URL format.');
    }

    if (parsed.username || parsed.password) {
        throw new Error('Bridge URL must not contain embedded credentials.');
    }

    const protocol = parsed.protocol.toLowerCase();
    const rawHost = parsed.hostname.toLowerCase();
    const unbracketed = rawHost.startsWith('[') && rawHost.endsWith(']')
        ? rawHost.slice(1, -1)
        : rawHost;
    const host = unbracketed.replace(/\.+$/, '');

    if (!host || host.includes('%')) {
        throw new Error('Bridge URL must include a valid hostname.');
    }

    const isExactLoopback = host === '127.0.0.1' || host === '::1' || host === 'localhost';

    if (protocol === 'http:') {
        if (isExactLoopback) {
            return parsed;
        }
        throw new Error('HTTP is only permitted for localhost / 127.0.0.1 / ::1; use HTTPS for remote hosts.');
    }

    if (protocol !== 'https:') {
        throw new Error(`Unsupported URL scheme "${protocol}". Only HTTPS (or HTTP for loopback) is allowed.`);
    }

    // Reject internal/metadata hostnames
    if (
        isExactLoopback ||
        host === 'metadata.google.internal' ||
        host === 'metadata.goog' ||
        host.endsWith('.internal') ||
        host.endsWith('.local') ||
        host.endsWith('.localhost')
    ) {
        throw new Error('Bridge URL points to a blocked internal or metadata host.');
    }

    // If IP literal (v4 or v6), ensure it is publicly routable
    if (parseIpv4Octets(host) !== null || host.includes(':')) {
        if (!isPublicIp(host)) {
            throw new Error('Bridge URL IP address is private, loopback, link-local, or reserved.');
        }
        return parsed;
    }

    // Non-IP hostname over HTTPS must be a multi-label public domain
    if (!host.includes('.')) {
        throw new Error('Bridge URL must use a fully qualified public domain name.');
    }

    return parsed;
}
