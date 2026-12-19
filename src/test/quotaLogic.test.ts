import test from 'node:test';
import assert from 'node:assert/strict';
import {
    MAX_RESET_HISTORY,
    SIX_HOURS_MS,
    SIXTY_MINUTES_MS,
    TWENTY_FOUR_HOURS_MS,
    applyHistoryAndResetEvents,
    buildResetRadar,
    classifyWindowTier,
    evaluateTransitionLevel,
    formatCountdown,
    formatResetClockTime,
    isPublicIp,
    parseQuotaSummaryPayload,
    parseUserStatusPayload,
    validateBridgeUrl,
} from '../quotaLogic';
import { AccountQuota, NativeModelQuota, ResetEvent } from '../types';

const NOW = 1_760_000_000_000;

test('classifyWindowTier classifies 5h vs weekly windows and rawConfig hints', () => {
    assert.equal(classifyWindowTier(0, NOW), '5h');
    assert.equal(classifyWindowTier(-100, NOW), '5h');
    assert.equal(classifyWindowTier(NOW - 5000, NOW), '5h');
    assert.equal(classifyWindowTier(NOW + SIX_HOURS_MS, NOW), '5h');
    assert.equal(classifyWindowTier(NOW + SIX_HOURS_MS + 1, NOW), 'weekly');

    // Raw config hints override even if timestamp is 0 or close to reset
    assert.equal(classifyWindowTier(0, NOW, { windowType: 'WEEKLY_LIMIT' }), 'weekly');
    assert.equal(
        classifyWindowTier(NOW + 1000, NOW, { quotaInfo: { resetWindow: '7d' } }),
        'weekly'
    );
    assert.equal(
        classifyWindowTier(NOW + 1000, NOW, { durationSeconds: 7 * 24 * 3600 }),
        'weekly'
    );
});

test('formatCountdown formats durations cleanly', () => {
    assert.equal(formatCountdown(Number.NaN), 'unknown');
    assert.equal(formatCountdown(0), 'Available');
    assert.equal(formatCountdown(-10_000), 'Available');
    assert.equal(formatCountdown(45_000), '45s');
    assert.equal(formatCountdown(25 * 60_000), '25 min');
    assert.equal(formatCountdown((2 * 60 + 15) * 60_000), '2h 15m');
    assert.equal(formatCountdown((27 * 60 + 5) * 60_000), '1d 3h 5m');
});

test('formatResetClockTime formats local HH:mm, MMM d HH:mm, and em-dash', () => {
    assert.equal(formatResetClockTime(0, NOW), '—');
    assert.equal(formatResetClockTime(-5, NOW), '—');
    assert.equal(formatResetClockTime(Number.NaN, NOW), '—');

    const within24h = NOW + 2 * 60 * 60 * 1000;
    const d1 = new Date(within24h);
    const expectedShort = `${String(d1.getHours()).padStart(2, '0')}:${String(d1.getMinutes()).padStart(2, '0')}`;
    assert.equal(formatResetClockTime(within24h, NOW), expectedShort);

    const beyond24h = NOW + TWENTY_FOUR_HOURS_MS + 3 * 60 * 60 * 1000;
    const d2 = new Date(beyond24h);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const expectedLong = `${months[d2.getMonth()]} ${d2.getDate()}, ${String(d2.getHours()).padStart(2, '0')}:${String(d2.getMinutes()).padStart(2, '0')}`;
    assert.equal(formatResetClockTime(beyond24h, NOW), expectedLong);
});

test('parseUserStatusPayload extracts account, credits, and dual-tier models', () => {
    assert.equal(parseUserStatusPayload(null, NOW), null);
    assert.equal(parseUserStatusPayload({ userStatus: {} }, NOW), null);

    const fiveHReset = new Date(NOW + 45 * 60_000).toISOString();
    const weeklyReset = new Date(NOW + 3 * TWENTY_FOUR_HOURS_MS).toISOString();

    const parsed = parseUserStatusPayload(
        {
            userStatus: {
                email: 'operator@example.com',
                userTier: { name: 'Pro' },
                planStatus: {
                    monthlyPromptCredits: 1000,
                    availablePromptCredits: 250,
                    monthlyFlowCredits: 500,
                    availableFlowCredits: 400,
                },
                cascadeModelConfigData: {
                    clientModelConfigs: [
                        {
                            label: 'Claude Sonnet 4',
                            quotaInfo: {
                                remainingFraction: 0.4,
                                resetTime: fiveHReset,
                            },
                        },
                        {
                            modelOrAlias: { model: 'gemini-3-pro' },
                            quotaInfo: {
                                remainingFraction: 0,
                                resetTime: weeklyReset,
                            },
                        },
                    ],
                },
            },
        },
        NOW
    );

    assert.ok(parsed);
    assert.equal(parsed.email, 'operator@example.com');
    assert.equal(parsed.tier, 'Pro');
    assert.equal(parsed.lastUpdated, NOW);
    assert.deepEqual(parsed.credits, {
        promptUsed: 750,
        promptTotal: 1000,
        promptPercent: 75,
        flowUsed: 100,
        flowTotal: 500,
        flowPercent: 20,
    });
    assert.equal(parsed.models.length, 2);
    assert.equal(parsed.models[0].name, 'Claude Sonnet 4');
    assert.equal(parsed.models[0].percentage, 40);
    assert.equal(parsed.models[0].windowTier, '5h');
    assert.equal(parsed.models[0].resetIn, '45 min');

    assert.equal(parsed.models[1].name, 'gemini-3-pro');
    assert.equal(parsed.models[1].percentage, 0);
    assert.equal(parsed.models[1].windowTier, 'weekly');
});

test('parseUserStatusPayload handles Antigravity 2.0 planInfo credits, empty quotaInfo, and proto3 zero fraction', () => {
    const resetIso = new Date(NOW + 90 * 60_000).toISOString();
    const parsed = parseUserStatusPayload(
        {
            userStatus: {
                email: 'agy2@example.com',
                userTier: { name: 'Google AI Pro' },
                planStatus: {
                    planInfo: {
                        monthlyPromptCredits: 50000,
                        monthlyFlowCredits: 150000,
                        teamsTier: 'TEAMS_TIER_PRO',
                    },
                    availablePromptCredits: 40000,
                    availableFlowCredits: 120000,
                },
                cascadeModelConfigData: {
                    clientModelConfigs: [
                        {
                            label: 'Gemini 4 Hydrogen (High)',
                            quotaInfo: {
                                remainingFraction: 0.82,
                                resetTime: resetIso,
                            },
                        },
                        {
                            label: 'Gemini 4 Carbon',
                            quotaInfo: {}, // empty internal alias -> skip
                        },
                        {
                            label: 'Claude Opus 4.6',
                            quotaInfo: {
                                // proto3 omits remainingFraction when 0, but includes resetTime
                                resetTime: resetIso,
                            },
                        },
                    ],
                },
            },
        },
        NOW
    );

    assert.ok(parsed);
    assert.equal(parsed.tier, 'Google AI Pro');
    assert.deepEqual(parsed.credits, {
        promptUsed: 10000,
        promptTotal: 50000,
        promptPercent: 20,
        flowUsed: 30000,
        flowTotal: 150000,
        flowPercent: 20,
    });
    assert.equal(parsed.models.length, 2);
    assert.equal(parsed.models[0].name, 'Gemini 4 Hydrogen (High)');
    assert.equal(parsed.models[0].percentage, 82);
    assert.equal(parsed.models[1].name, 'Claude Opus 4.6');
    assert.equal(parsed.models[1].percentage, 0);
});

test('parseQuotaSummaryPayload extracts simultaneous weekly and 5h buckets', () => {
    const weeklyReset = new Date(NOW + (6 * 24 + 23) * 3600_000).toISOString();
    const fiveHReset = new Date(NOW + (4 * 60 + 43) * 60_000).toISOString();
    const parsed = parseQuotaSummaryPayload(
        {
            response: {
                description: 'Shared pool summary',
                groups: [
                    {
                        displayName: 'Gemini Models',
                        description: 'Models within this group: Gemini 4 Hydrogen',
                        buckets: [
                            {
                                bucketId: 'gemini-weekly',
                                displayName: 'Weekly Limit Remaining',
                                window: 'weekly',
                                remainingFraction: 0.92711407,
                                resetTime: weeklyReset,
                            },
                            {
                                bucketId: 'gemini-5h',
                                displayName: 'Five Hour Limit Remaining',
                                window: '5h',
                                remainingFraction: 0.72146827,
                                resetTime: fiveHReset,
                            },
                        ],
                    },
                ],
            },
        },
        NOW
    );

    assert.ok(parsed);
    assert.equal(parsed.description, 'Shared pool summary');
    assert.equal(parsed.groups.length, 1);
    assert.equal(parsed.groups[0].displayName, 'Gemini Models');
    assert.equal(parsed.groups[0].buckets.length, 2);

    const [weekly, fiveH] = parsed.groups[0].buckets;
    assert.equal(weekly.window, 'weekly');
    assert.equal(weekly.percentage, 93);
    assert.equal(weekly.resetIn, '6d 23h');

    assert.equal(fiveH.window, '5h');
    assert.equal(fiveH.percentage, 72);
    assert.equal(fiveH.resetIn, '4h 43m');
});

test('applyHistoryAndResetEvents records ResetEvent before wiping 24h history and caps at 200', () => {
    const oldResetTs = NOW - 5_000;
    const newResetTs = NOW + 5 * 60 * 60 * 1000;

    const existingModels: NativeModelQuota[] = [
        {
            name: 'Claude Sonnet',
            percentage: 10,
            resetIn: 'Available',
            resetTimestamp: oldResetTs,
            windowTier: '5h',
            history: [
                { timestamp: NOW - 25 * 60 * 60 * 1000, percentage: 100 },
                { timestamp: NOW - 30 * 60 * 1000, percentage: 10 },
            ],
        },
        {
            name: 'Flash',
            percentage: 80,
            resetIn: '2h',
            resetTimestamp: NOW + 2 * 60 * 60 * 1000,
            windowTier: '5h',
            history: [
                { timestamp: NOW - 25 * 60 * 60 * 1000, percentage: 100 }, // >24h -> pruned
                { timestamp: NOW - 20 * 60 * 1000, percentage: 80 },
            ],
        },
    ];

    const newModels: NativeModelQuota[] = [
        {
            name: 'Claude Sonnet',
            percentage: 100,
            resetIn: '5h',
            resetTimestamp: newResetTs,
            windowTier: '5h',
            history: [],
        },
        {
            name: 'Flash',
            percentage: 80, // unchanged & <1h -> should not append duplicate point
            resetIn: '2h',
            resetTimestamp: NOW + 2 * 60 * 60 * 1000,
            windowTier: '5h',
            history: [],
        },
    ];

    const existingResetHistory: ResetEvent[] = Array.from({ length: MAX_RESET_HISTORY }, (_, i) => ({
        id: `old-${i}`,
        email: 'a@test.com',
        modelName: 'Flash',
        windowTier: '5h',
        expectedResetAt: NOW - 100_000 - i,
        detectedAt: NOW - 100_000 - i,
        prevPercentage: 0,
        newPercentage: 100,
        source: 'api',
    }));

    const res = applyHistoryAndResetEvents(
        existingModels,
        newModels,
        'user@test.com',
        existingResetHistory,
        NOW
    );

    assert.equal(res.newResets.length, 1);
    assert.equal(res.newResets[0].email, 'user@test.com');
    assert.equal(res.newResets[0].modelName, 'Claude Sonnet');
    assert.equal(res.newResets[0].expectedResetAt, oldResetTs);
    assert.equal(res.newResets[0].detectedAt, NOW);
    assert.equal(res.newResets[0].prevPercentage, 10);
    assert.equal(res.newResets[0].newPercentage, 100);
    assert.equal(res.newResets[0].source, 'api');

    // Bounded to 200 and oldest dropped
    assert.equal(res.resetHistory.length, MAX_RESET_HISTORY);
    assert.equal(res.resetHistory[0].id, 'old-1');
    assert.equal(res.resetHistory[MAX_RESET_HISTORY - 1].modelName, 'Claude Sonnet');

    // Wiped history for reset model, pruned >24h for non-reset model
    assert.deepEqual(res.models[0].history, [{ timestamp: NOW, percentage: 100 }]);
    assert.deepEqual(res.models[1].history, [{ timestamp: NOW - 20 * 60 * 1000, percentage: 80 }]);
});

test('buildResetRadar sorts soonest resetting <=60m and deduplicates recently ready models', () => {
    const accounts: Record<string, AccountQuota> = {
        'acc1@test.com': {
            email: 'acc1@test.com',
            tier: 'Pro',
            lastUpdated: NOW,
            credits: null,
            models: [
                {
                    name: 'Sonnet',
                    percentage: 0,
                    resetIn: '45 min',
                    resetTimestamp: NOW + 45 * 60_000,
                    windowTier: '5h',
                    history: [],
                },
                {
                    name: 'Flash',
                    percentage: 100,
                    resetIn: '5h',
                    resetTimestamp: NOW + 5 * 60 * 60_000,
                    windowTier: '5h',
                    history: [],
                },
            ],
        },
        'acc2@test.com': {
            email: 'acc2@test.com',
            tier: 'Free',
            lastUpdated: NOW,
            credits: null,
            models: [
                {
                    name: 'Sonnet',
                    percentage: 15,
                    resetIn: '10 min',
                    resetTimestamp: NOW + 10 * 60_000,
                    windowTier: '5h',
                    history: [],
                },
                {
                    name: 'WeeklyModel',
                    percentage: 0,
                    resetIn: '2d',
                    resetTimestamp: NOW + 2 * TWENTY_FOUR_HOURS_MS,
                    windowTier: 'weekly',
                    history: [],
                },
            ],
        },
    };

    const resetHistory: ResetEvent[] = [
        {
            id: 'r1',
            email: 'acc1@test.com',
            modelName: 'Flash',
            windowTier: '5h',
            expectedResetAt: NOW - 5 * 60_000,
            detectedAt: NOW - 5 * 60_000,
            prevPercentage: 0,
            newPercentage: 100,
            source: 'api',
        },
        // Duplicate event for acc1 Flash
        {
            id: 'r2',
            email: 'acc1@test.com',
            modelName: 'Flash',
            windowTier: '5h',
            expectedResetAt: NOW - 15 * 60_000,
            detectedAt: NOW - 15 * 60_000,
            prevPercentage: 0,
            newPercentage: 100,
            source: 'api',
        },
        // Event older than 60m -> ignored
        {
            id: 'r3',
            email: 'acc2@test.com',
            modelName: 'WeeklyModel',
            windowTier: 'weekly',
            expectedResetAt: NOW - SIXTY_MINUTES_MS - 10_000,
            detectedAt: NOW - SIXTY_MINUTES_MS - 10_000,
            prevPercentage: 0,
            newPercentage: 0,
            source: 'api',
        },
    ];

    const radar = buildResetRadar(accounts, 'acc1@test.com', resetHistory, NOW);
    assert.equal(radar.length, 3);

    // Soonest first: acc2 Sonnet (10m), acc1 Sonnet (45m), then ready: acc1 Flash
    assert.equal(radar[0].email, 'acc2@test.com');
    assert.equal(radar[0].modelName, 'Sonnet');
    assert.equal(radar[0].status, 'resetting_soon');
    assert.equal(radar[0].isActiveAccount, false);

    assert.equal(radar[1].email, 'acc1@test.com');
    assert.equal(radar[1].modelName, 'Sonnet');
    assert.equal(radar[1].status, 'resetting_soon');
    assert.equal(radar[1].isActiveAccount, true);

    assert.equal(radar[2].email, 'acc1@test.com');
    assert.equal(radar[2].modelName, 'Flash');
    assert.equal(radar[2].status, 'ready');
    assert.equal(radar[2].isActiveAccount, true);
});

test('evaluateTransitionLevel evaluates empty, critical, warning, and ok', () => {
    assert.equal(evaluateTransitionLevel(0, 20, 10), 'empty');
    assert.equal(evaluateTransitionLevel(-1, 20, 10), 'empty');
    assert.equal(evaluateTransitionLevel(5, 20, 10), 'critical');
    assert.equal(evaluateTransitionLevel(10, 20, 10), 'warning');
    assert.equal(evaluateTransitionLevel(19, 20, 10), 'warning');
    assert.equal(evaluateTransitionLevel(20, 20, 10), 'ok');
    assert.equal(evaluateTransitionLevel(5, 20), 'warning');
});

test('validateBridgeUrl enforces SSRF protections', () => {
    // Valid URLs
    assert.equal(validateBridgeUrl('https://wa-bridge.example.com/webhook').hostname, 'wa-bridge.example.com');
    assert.equal(validateBridgeUrl('http://127.0.0.1:3000/api/send').hostname, '127.0.0.1');
    assert.equal(validateBridgeUrl('http://localhost:8080/send').hostname, 'localhost');
    assert.equal(validateBridgeUrl('http://[::1]:3000/send').hostname, '[::1]');

    // Blocked schemes, remote HTTP, credentials, metadata IPs
    assert.throws(() => validateBridgeUrl(''));
    assert.throws(() => validateBridgeUrl('not-a-url'));
    assert.throws(() => validateBridgeUrl('http://example.com/hook'));
    assert.throws(() => validateBridgeUrl('file:///etc/passwd'));
    assert.throws(() => validateBridgeUrl('gopher://127.0.0.1:70'));
    assert.throws(() => validateBridgeUrl('ftp://example.com/file'));
    assert.throws(() => validateBridgeUrl('https://user:pass@example.com/hook'));
    assert.throws(() => validateBridgeUrl('http://169.254.169.254/latest/meta-data/'));
    assert.throws(() => validateBridgeUrl('https://169.254.169.254/latest/meta-data/'));
    assert.throws(() => validateBridgeUrl('https://169.254.10.5/hook'));
    assert.throws(() => validateBridgeUrl('https://metadata.google.internal/computeMetadata/v1/'));
    assert.throws(() => validateBridgeUrl('https://metadata.google.internal./computeMetadata/v1/'));
    assert.throws(() => validateBridgeUrl('https://0.0.0.0:3000/hook'));
    assert.throws(() => validateBridgeUrl('https://10.0.0.1/hook'));
    assert.throws(() => validateBridgeUrl('https://172.16.0.10/hook'));
    assert.throws(() => validateBridgeUrl('https://192.168.1.50/hook'));
    assert.throws(() => validateBridgeUrl('https://100.64.0.1/hook'));
    assert.throws(() => validateBridgeUrl('https://127.0.0.2/hook'));
    assert.throws(() => validateBridgeUrl('https://[::ffff:169.254.169.254]/hook'));
    assert.throws(() => validateBridgeUrl('https://[::ffff:127.0.0.1]/hook'));
    assert.throws(() => validateBridgeUrl('https://[fe80::1]/hook'));
    assert.throws(() => validateBridgeUrl('https://[fc00::1]/hook'));
    assert.throws(() => validateBridgeUrl('https://intranet/hook'));
    assert.throws(() => validateBridgeUrl('https://service.local/hook'));

    assert.equal(isPublicIp('8.8.8.8'), true);
    assert.equal(isPublicIp('2606:4700:4700::1111'), true);
    assert.equal(isPublicIp('::ffff:169.254.169.254'), false);
    assert.equal(isPublicIp('::ffff:a9fe:a9fe'), false);
    assert.equal(isPublicIp('192.168.0.1'), false);
});
