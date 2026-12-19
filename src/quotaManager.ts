import * as vscode from 'vscode';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as os from 'os';
import * as path from 'path';
import {
    AccountQuota,
    CreditInfo,
    HistoryPoint,
    NativeModelQuota,
    QuotaData,
    RadarItem,
    ResetEvent,
    WindowTier,
} from './types';
import {
    MAX_RESET_HISTORY,
    SIXTY_MINUTES_MS,
    appendResetEvent,
    applyHistoryAndResetEvents,
    buildResetRadar,
    classifyWindowTier,
    evaluateTransitionLevel,
    formatCountdown,
    formatResetClockTime,
    parseQuotaSummaryPayload,
    parseUserStatusPayload,
} from './quotaLogic';
import { NotificationDispatcher } from './notificationBridge';

export {
    AccountQuota,
    CreditInfo,
    HistoryPoint,
    NativeModelQuota,
    QuotaData,
    RadarItem,
    ResetEvent,
    WindowTier,
};

// Notification state tracking
interface NotificationState {
    level: 'ok' | 'warning' | 'critical' | 'empty';
    notifiedAt: number;
}

export class QuotaManager {
    private data: QuotaData = { accounts: {}, activeEmail: null, resetHistory: [] };
    private pollingInterval: NodeJS.Timeout | null = null;
    private resetTimer: NodeJS.Timeout | null = null; // fires at the next reset time
    public onChange: vscode.EventEmitter<QuotaData> = new vscode.EventEmitter<QuotaData>();
    private notifier: NotificationDispatcher;

    // Notification spam prevention
    private notificationStates: Map<string, NotificationState> = new Map();
    private notifiedRadarKeys: Map<string, number> = new Map();

    constructor(private context: vscode.ExtensionContext) {
        this.notifier = new NotificationDispatcher(context);
        this.loadData();

        this.context.subscriptions.push(
            vscode.workspace.onDidChangeConfiguration((e) => {
                if (e.affectsConfiguration('agq.refreshInterval')) {
                    if (this.pollingInterval) {
                        this.restartPolling();
                    }
                }
            })
        );
    }

    public getNotifier(): NotificationDispatcher {
        return this.notifier;
    }

    public async startTracking() {
        // On startup: if cached data has any model whose reset time already passed,
        // apply optimistic 100% immediately (handles extension load-after-reset case)
        this.applyOptimisticIfExpired();

        await this.fetchLocalApis();
        this.restartPolling();
    }

    private restartPolling() {
        if (this.pollingInterval) {
            clearInterval(this.pollingInterval);
        }
        const config = vscode.workspace.getConfiguration('agq');
        const intervalSecs = config.get<number>('refreshInterval', 15);
        this.pollingInterval = setInterval(() => this.fetchLocalApis(), intervalSecs * 1000);
    }

    private applyOptimisticIfExpired() {
        const config = vscode.workspace.getConfiguration('agq');
        if (!config.get<boolean>('enableOptimisticReset', true)) return;

        const now = Date.now();
        let anyExpired = false;

        for (const acc of Object.values(this.data.accounts)) {
            for (const model of acc.models) {
                if (model.resetTimestamp > 0 && model.resetTimestamp <= now && model.percentage < 100) {
                    model.percentage = 100;
                    model.resetIn = 'Available';
                    model.windowTier = classifyWindowTier(model.resetTimestamp, now);
                    model.isOptimistic = true;
                    anyExpired = true;
                }
            }
        }

        if (anyExpired) {
            this.onChange.fire(this.data);
        }
    }

    public stopTracking() {
        if (this.pollingInterval) {
            clearInterval(this.pollingInterval);
            this.pollingInterval = null;
        }
        if (this.resetTimer) {
            clearTimeout(this.resetTimer);
            this.resetTimer = null;
        }
    }

    public getData(): QuotaData {
        return this.data;
    }

    public getRadarItems(now: number = Date.now()): RadarItem[] {
        return buildResetRadar(this.data.accounts, this.data.activeEmail, this.data.resetHistory, now);
    }

    public async clearResetHistory(): Promise<void> {
        this.data.resetHistory = [];
        await this.saveData();
    }

    public async forceScan(syncWebsite = false): Promise<void> {
        await this.fetchLocalApis();
        if (syncWebsite) {
            await this.syncToCloudflare(false);
        }
    }

    private loadData() {
        const stored = this.context.globalState.get<Partial<QuotaData>>('agq.nativeDataV3');
        if (stored) {
            const now = Date.now();
            const accounts = stored.accounts || {};
            for (const acc of Object.values(accounts)) {
                if (Array.isArray(acc.models)) {
                    for (const model of acc.models) {
                        if (!model.windowTier) {
                            model.windowTier = classifyWindowTier(model.resetTimestamp, now);
                        }
                    }
                } else {
                    acc.models = [];
                }
            }

            const resetHistory = Array.isArray(stored.resetHistory)
                ? stored.resetHistory.slice(-MAX_RESET_HISTORY)
                : [];

            this.data = {
                accounts,
                activeEmail: stored.activeEmail ?? null,
                resetHistory,
            };
        }
    }

    private async saveData() {
        if (this.data.resetHistory.length > MAX_RESET_HISTORY) {
            this.data.resetHistory = this.data.resetHistory.slice(-MAX_RESET_HISTORY);
        }
        await this.context.globalState.update('agq.nativeDataV3', this.data);
        this.onChange.fire(this.data);
        this.evaluateNotifications();
        this.scheduleNextResetFetch(); // re-arm timer after every save
    }

    public async syncToCloudflare(force = false): Promise<{ ok: boolean; message: string }> {
        const config = vscode.workspace.getConfiguration('agq');
        const pinnedModels = this.context.globalState.get<string[]>('agq.pinnedModels') || [];
        const rawTheme = config.get<string>('dashboardTheme', 'classic');
        const theme =
            rawTheme === 'native' || rawTheme === 'vibrant' || rawTheme === 'light' || rawTheme === 'custom'
                ? rawTheme
                : 'classic';

        return this.notifier.syncCloudflareSnapshot(
            {
                quota: this.data,
                radar: this.getRadarItems(),
                pinnedModels,
                themeConfig: {
                    theme,
                    customTheme: {
                        background: config.get<string>('customTheme.background', '#0f172a'),
                        card: config.get<string>('customTheme.card', '#1e293b'),
                        accent: config.get<string>('customTheme.accent', '#38bdf8'),
                        textPrimary: config.get<string>('customTheme.textPrimary', '#f8fafc'),
                        textSecondary: config.get<string>('customTheme.textSecondary', '#94a3b8'),
                    },
                },
                thresholds: {
                    warning: config.get<number>('warningThreshold', 70),
                    critical: config.get<number>('criticalThreshold', 90),
                    notificationWarning: config.get<number>('notificationWarningThreshold', 20),
                },
                generatedAt: Date.now(),
            },
            force
        );
    }

    // ========================
    // Reset-time scheduler
    // ========================
    private scheduleNextResetFetch() {
        if (this.resetTimer) {
            clearTimeout(this.resetTimer);
            this.resetTimer = null;
        }

        const now = Date.now();
        let nearestReset = Infinity;

        for (const acc of Object.values(this.data.accounts)) {
            for (const model of acc.models) {
                if (model.resetTimestamp > now && model.resetTimestamp < nearestReset) {
                    nearestReset = model.resetTimestamp;
                }
            }
        }

        if (nearestReset === Infinity) return;

        const delay = nearestReset - now;
        const MAX_DELAY = 24 * 60 * 60 * 1000;
        if (delay > MAX_DELAY) return;

        this.resetTimer = setTimeout(async () => {
            this.resetTimer = null;

            const config = vscode.workspace.getConfiguration('agq');
            const enableOptimistic = config.get<boolean>('enableOptimisticReset', true);

            if (enableOptimistic) {
                const resetNow = Date.now();
                for (const acc of Object.values(this.data.accounts)) {
                    for (const model of acc.models) {
                        if (model.resetTimestamp > 0 && model.resetTimestamp <= resetNow) {
                            const prevPct = model.percentage;
                            const expectedTs = model.resetTimestamp;
                            model.percentage = 100;
                            model.resetIn = 'Available';
                            model.windowTier = classifyWindowTier(model.resetTimestamp, resetNow);
                            model.isOptimistic = true;
                            if (prevPct < 100) {
                                this.data.resetHistory = appendResetEvent(this.data.resetHistory, {
                                    id: `${acc.email}::${model.name}::${expectedTs}::opt`,
                                    email: acc.email,
                                    modelName: model.name,
                                    windowTier: model.windowTier,
                                    expectedResetAt: expectedTs,
                                    detectedAt: resetNow,
                                    prevPercentage: prevPct,
                                    newPercentage: 100,
                                    source: 'optimistic',
                                });
                            }
                        }
                    }
                }
                this.onChange.fire(this.data);

                await new Promise((r) => setTimeout(r, 2000));
            }
            await this.fetchLocalApis();
        }, delay);
    }

    // ========================
    // Smart Notifications
    // ========================
    private evaluateNotifications() {
        const config = vscode.workspace.getConfiguration('agq');
        const enableInIde = config.get<boolean>('enableNotifications', true);
        const enableRadar = config.get<boolean>('enableRadarNotification', true);
        const warningThreshold = config.get<number>('notificationWarningThreshold', 20);
        const criticalUsageThreshold = config.get<number>('criticalThreshold', 90);
        const criticalRemainingThreshold = Math.max(
            0,
            Math.min(warningThreshold, 100 - criticalUsageThreshold)
        );
        const now = Date.now();

        // Prune expired radar dedup entries
        for (const [radarKey, ts] of this.notifiedRadarKeys.entries()) {
            if (ts < now - 2 * SIXTY_MINUTES_MS) {
                this.notifiedRadarKeys.delete(radarKey);
            }
        }

        for (const email of Object.keys(this.data.accounts)) {
            const acc = this.data.accounts[email];
            for (const model of acc.models) {
                // 1. <= 60m Reset Radar notification (once per cycle per resetTimestamp)
                const delta = model.resetTimestamp - now;
                if (delta > 0 && delta <= SIXTY_MINUTES_MS) {
                    const radarKey = `${email}::${model.name}::${model.resetTimestamp}`;
                    if (!this.notifiedRadarKeys.has(radarKey)) {
                        this.notifiedRadarKeys.set(radarKey, model.resetTimestamp);
                        const countdown = formatCountdown(delta);
                        const resetAt = formatResetClockTime(model.resetTimestamp, now);

                        if (enableInIde && enableRadar) {
                            vscode.window
                                .showInformationMessage(
                                    `Reset radar: ${model.name} (${email}) resets in ${countdown} (at ${resetAt}).`,
                                    'Open Dashboard'
                                )
                                .then((choice) => {
                                    if (choice === 'Open Dashboard') {
                                        vscode.commands.executeCommand('agq.openDashboard');
                                    }
                                });
                        }

                        void this.notifier.dispatchAlert(
                            'radar_60m',
                            `Resetting in ${countdown}: ${model.name}`,
                            `Account: ${email}\nRemaining: ${model.percentage}%\nWindow: ${model.windowTier}\nResets at: ${resetAt}`
                        );
                    }
                }

                // 2. Level transition notifications (empty, critical/warning, restored)
                const key = `${email}::${model.name}`;
                const prev = this.notificationStates.get(key);
                const currentLevel = evaluateTransitionLevel(
                    model.percentage,
                    warningThreshold,
                    criticalRemainingThreshold
                );

                if (prev && prev.level === currentLevel) continue;

                if (currentLevel === 'empty' && (!prev || prev.level !== 'empty')) {
                    const suggestion = this.findBestAlternativeAccount(email, model.name, 50);
                    const suggestionText = suggestion
                        ? `\nSuggestion: Switch to ${suggestion.email} (${suggestion.percentage}%)`
                        : '';

                    if (enableInIde) {
                        vscode.window
                            .showErrorMessage(
                                `Quota depleted: ${model.name} (${email}) — 0% remaining.${suggestionText}`,
                                'Open Dashboard'
                            )
                            .then((choice) => {
                                if (choice === 'Open Dashboard') {
                                    vscode.commands.executeCommand('agq.openDashboard');
                                }
                            });
                    }

                    const resetAt = formatResetClockTime(model.resetTimestamp, now);
                    void this.notifier.dispatchAlert(
                        'empty',
                        `Quota Depleted (0%): ${model.name}`,
                        `Account: ${email}\nWindow: ${model.windowTier}\nResets at: ${resetAt}${suggestionText}`
                    );
                } else if (
                    (currentLevel === 'warning' || currentLevel === 'critical') &&
                    (!prev || prev.level === 'ok' || (currentLevel === 'critical' && prev.level === 'warning'))
                ) {
                    const suggestion = this.findBestAlternativeAccount(email, model.name, 80);
                    const suggestionText = suggestion
                        ? `\nSuggestion: ${suggestion.email} has ${suggestion.percentage}% available`
                        : '';

                    if (enableInIde) {
                        vscode.window
                            .showWarningMessage(
                                `Quota low (${model.percentage}%): ${model.name} (${email}).${suggestionText}`,
                                'Open Dashboard'
                            )
                            .then((choice) => {
                                if (choice === 'Open Dashboard') {
                                    vscode.commands.executeCommand('agq.openDashboard');
                                }
                            });
                    }

                    const resetAt = formatResetClockTime(model.resetTimestamp, now);
                    void this.notifier.dispatchAlert(
                        'warning',
                        `Quota Low (${model.percentage}%): ${model.name}`,
                        `Account: ${email}\nWindow: ${model.windowTier}\nResets at: ${resetAt}${suggestionText}`
                    );
                } else if (
                    currentLevel === 'ok' &&
                    prev &&
                    (prev.level === 'empty' || prev.level === 'critical' || prev.level === 'warning')
                ) {
                    if (enableInIde) {
                        vscode.window.showInformationMessage(
                            `Quota restored: ${model.name} (${email}) — ${model.percentage}%.`
                        );
                    }

                    void this.notifier.dispatchAlert(
                        'restored',
                        `Quota Restored (${model.percentage}%): ${model.name}`,
                        `Account: ${email}\nWindow: ${model.windowTier}`
                    );
                }

                this.notificationStates.set(key, { level: currentLevel, notifiedAt: now });
            }
        }
    }

    private findBestAlternativeAccount(
        excludeEmail: string,
        modelName: string,
        minPercentage: number
    ): { email: string; percentage: number } | null {
        for (const otherEmail of Object.keys(this.data.accounts)) {
            if (otherEmail === excludeEmail) continue;
            const otherModel = this.data.accounts[otherEmail].models.find((m) => m.name === modelName);
            if (otherModel && otherModel.percentage >= minPercentage) {
                return { email: otherEmail, percentage: otherModel.percentage };
            }
        }
        return null;
    }

    // ========================
    // API Fetch
    // ========================
    private fetchRpc(
        port: number,
        csrfToken: string,
        protocol: 'https' | 'http',
        methodName: 'GetUserStatus' | 'RetrieveUserQuotaSummary'
    ): Promise<any> {
        return new Promise((resolve) => {
            const payload =
                methodName === 'GetUserStatus'
                    ? JSON.stringify({
                          metadata: { ideName: 'antigravity', extensionName: 'antigravity', locale: 'en' },
                      })
                    : '{}';
            const client = protocol === 'https' ? https : http;
            const options = {
                hostname: '127.0.0.1',
                port,
                path: `/exa.language_server_pb.LanguageServerService/${methodName}`,
                method: 'POST',
                headers: {
                    'Connect-Protocol-Version': '1',
                    'X-Codeium-Csrf-Token': csrfToken,
                    'Content-Type': 'application/json',
                },
                timeout: 5000,
                rejectUnauthorized: false, // Local self-signed certificates
            };
            const req = client.request(options, (res) => {
                let data = '';
                res.on('data', (c) => (data += c));
                res.on('end', () => {
                    if (res.statusCode === 200) {
                        try {
                            resolve(JSON.parse(data));
                        } catch {
                            resolve(null);
                        }
                    } else {
                        resolve(null);
                    }
                });
            });
            req.on('timeout', () => {
                req.destroy();
                resolve(null);
            });
            req.on('error', () => resolve(null));
            req.write(payload);
            req.end();
        });
    }

    private execFileSafe(file: string, args: string[], timeoutMs = 8000): Promise<string | null> {
        return new Promise((resolve) => {
            cp.execFile(
                file,
                args,
                { shell: false, timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 },
                (err, stdout) => {
                    if (err || !stdout) {
                        resolve(null);
                        return;
                    }
                    resolve(stdout);
                }
            );
        });
    }

    private applyParsedAccount(accountData: AccountQuota) {
        const existingAccount = this.data.accounts[accountData.email];
        const existingModels = existingAccount?.models;
        const result = applyHistoryAndResetEvents(
            existingModels,
            accountData.models,
            accountData.email,
            this.data.resetHistory
        );
        accountData.models = result.models;
        if (!accountData.quotaGroups && existingAccount?.quotaGroups) {
            accountData.quotaGroups = existingAccount.quotaGroups;
            accountData.quotaSummaryDescription = existingAccount.quotaSummaryDescription;
        }
        this.data.resetHistory = result.resetHistory;
        this.data.accounts[accountData.email] = accountData;
        this.data.activeEmail = accountData.email;
    }

    private isProcessAlive(pid: number): boolean {
        if (!Number.isInteger(pid) || pid <= 0) return false;
        try {
            process.kill(pid, 0);
            return true;
        } catch (err: any) {
            // EPERM means process exists but owned by another user; ESRCH means dead
            return err?.code === 'EPERM';
        }
    }

    /**
     * Reads active Antigravity 2.0 (`agy --hub`) daemon descriptors from
     * `~/.gemini/antigravity/daemon/hub_*.json`, filtering to live PIDs.
     */
    private async collectAgyHubTargets(
        pidPortsMap: Record<number, number[]>
    ): Promise<Array<{ csrfToken: string; ports: Array<{ port: number; protocol: 'https' | 'http' }> }>> {
        const daemonDir = path.join(os.homedir(), '.gemini', 'antigravity', 'daemon');
        let entries: string[];
        try {
            entries = await fs.promises.readdir(daemonDir);
        } catch {
            return [];
        }

        const targets: Array<{ csrfToken: string; ports: Array<{ port: number; protocol: 'https' | 'http' }> }> = [];
        for (const name of entries) {
            if (!/^hub_\d+\.json$/i.test(name)) continue;
            try {
                const raw = await fs.promises.readFile(path.join(daemonDir, name), 'utf8');
                const parsed = JSON.parse(raw) as {
                    pid?: unknown;
                    httpsPort?: unknown;
                    httpPort?: unknown;
                    csrfToken?: unknown;
                };
                const pid = Number(parsed?.pid);
                const csrfToken = typeof parsed?.csrfToken === 'string' ? parsed.csrfToken.trim() : '';
                if (!csrfToken) continue;

                const hasListeningPort = Array.isArray(pidPortsMap[pid]) && pidPortsMap[pid].length > 0;
                if (!hasListeningPort && !this.isProcessAlive(pid)) {
                    continue;
                }

                const candidatePorts: Array<{ port: number; protocol: 'https' | 'http' }> = [];
                const httpsPort = Number(parsed?.httpsPort);
                const httpPort = Number(parsed?.httpPort);
                if (Number.isInteger(httpsPort) && httpsPort > 0 && httpsPort <= 65535) {
                    candidatePorts.push({ port: httpsPort, protocol: 'https' });
                }
                if (Number.isInteger(httpPort) && httpPort > 0 && httpPort <= 65535) {
                    candidatePorts.push({ port: httpPort, protocol: 'http' });
                }

                if (candidatePorts.length > 0) {
                    targets.push({ csrfToken, ports: candidatePorts });
                }
            } catch {
                // Ignore malformed or transient daemon files
            }
        }
        return targets;
    }

    private async probeDaemonTargets(
        targets: Array<{ csrfToken: string; ports: Array<{ port: number; protocol: 'https' | 'http' }> }>,
        seenKeys: Set<string>
    ): Promise<boolean> {
        let anyUpdates = false;
        for (const target of targets) {
            for (const ep of target.ports) {
                const key = `${ep.protocol}:${ep.port}:${target.csrfToken}`;
                if (seenKeys.has(key)) continue;
                seenKeys.add(key);

                const resp = await this.fetchRpc(ep.port, target.csrfToken, ep.protocol, 'GetUserStatus');
                if (resp) {
                    const accountData = parseUserStatusPayload(resp);
                    if (accountData) {
                        const summaryResp = await this.fetchRpc(
                            ep.port,
                            target.csrfToken,
                            ep.protocol,
                            'RetrieveUserQuotaSummary'
                        );
                        const summary = summaryResp ? parseQuotaSummaryPayload(summaryResp) : null;
                        if (summary) {
                            accountData.quotaGroups = summary.groups;
                            accountData.quotaSummaryDescription = summary.description;
                        }
                        this.applyParsedAccount(accountData);
                        anyUpdates = true;
                        break;
                    }
                }
            }
        }
        return anyUpdates;
    }

    // ========================
    // Windows: Antigravity 2.0 hub_*.json + netstat/CIM legacy language_server
    // ========================
    private async findAndFetchWindows() {
        const netstatOut = await this.execFileSafe('netstat.exe', ['-ano']);
        const pidPortsMap: Record<number, number[]> = {};
        if (netstatOut) {
            const lines = netstatOut.split('\n');
            for (const l of lines) {
                const parts = l.trim().split(/\s+/);
                if (parts.length >= 5 && parts[3]?.toUpperCase().includes('LISTEN')) {
                    const portMatch = parts[1].match(/:(\d+)$/);
                    const pid = parseInt(parts[parts.length - 1], 10);
                    if (portMatch && !Number.isNaN(pid)) {
                        if (!pidPortsMap[pid]) pidPortsMap[pid] = [];
                        pidPortsMap[pid].push(parseInt(portMatch[1], 10));
                    }
                }
            }
        }

        const seenKeys = new Set<string>();
        const hubTargets = await this.collectAgyHubTargets(pidPortsMap);
        let anyUpdates = await this.probeDaemonTargets(hubTargets, seenKeys);

        const processes: Array<{ pid: number; cmdLine: string }> = [];

        const psOut = await this.execFileSafe(
            'powershell.exe',
            [
                '-NoProfile',
                '-NonInteractive',
                '-Command',
                "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*language_server*' -and $_.CommandLine -like '*--csrf_token*' } | ForEach-Object { \"$($_.ProcessId)||$($_.CommandLine)\" }",
            ],
            8000
        );

        if (psOut) {
            for (const line of psOut.split(/\r?\n/)) {
                const match = line.trim().match(/^(\d+)\|\|(.+)$/);
                if (match) {
                    processes.push({ pid: parseInt(match[1], 10), cmdLine: match[2] });
                }
            }
        } else {
            const wmicOut = await this.execFileSafe('wmic.exe', [
                'process',
                'get',
                'processid,commandline',
                '/format:csv',
            ]);
            if (wmicOut) {
                const lines = wmicOut
                    .split(/\r?\n/)
                    .filter((l) => l.includes('language_server') && l.includes('--csrf_token'));
                for (const l of lines) {
                    const match = l.match(/,([^,]+),(\d+)\s*$/);
                    if (match) {
                        processes.push({ pid: parseInt(match[2], 10), cmdLine: match[1] });
                    }
                }
            }
        }

        for (const proc of processes) {
            const csrfMatch = proc.cmdLine.match(/--csrf_token[=\s]+([a-zA-Z0-9\-_.]+)/);
            if (!csrfMatch) continue;
            const csrfToken = csrfMatch[1];

            const ports = pidPortsMap[proc.pid] || [];
            const legacyTargets = [
                {
                    csrfToken,
                    ports: ports.flatMap((port) => [
                        { port, protocol: 'https' as const },
                        { port, protocol: 'http' as const },
                    ]),
                },
            ];
            if (await this.probeDaemonTargets(legacyTargets, seenKeys)) {
                anyUpdates = true;
            }
        }

        if (anyUpdates) {
            await this.saveData();
        }
    }

    // ========================
    // macOS / Linux: Antigravity 2.0 hub_*.json + ps/lsof legacy language_server
    // ========================
    private async findAndFetchUnix() {
        const lsofOut = await this.execFileSafe('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN']);
        const pidPortsMap: Record<number, number[]> = {};
        if (lsofOut) {
            const lsofLines = lsofOut.split('\n');
            for (const l of lsofLines) {
                const parts = l.trim().split(/\s+/);
                if (parts.length >= 9) {
                    const pid = parseInt(parts[1], 10);
                    const nameField = parts[parts.length - 1];
                    const portMatch = nameField.match(/:(\d+)$/);
                    if (portMatch && !Number.isNaN(pid)) {
                        if (!pidPortsMap[pid]) pidPortsMap[pid] = [];
                        pidPortsMap[pid].push(parseInt(portMatch[1], 10));
                    }
                }
            }
        }

        const seenKeys = new Set<string>();
        const hubTargets = await this.collectAgyHubTargets(pidPortsMap);
        let anyUpdates = await this.probeDaemonTargets(hubTargets, seenKeys);

        const psOut = await this.execFileSafe('ps', ['x', '-o', 'pid,command']);
        if (psOut) {
            const lsLines = psOut
                .split('\n')
                .filter((l) => l.includes('language_server') && l.includes('--csrf_token'));

            for (const l of lsLines) {
                const pidMatch = l.trim().match(/^(\d+)/);
                if (!pidMatch) continue;
                const pid = parseInt(pidMatch[1], 10);

                const csrfMatch = l.match(/--csrf_token[=\s]+([a-zA-Z0-9\-_.]+)/);
                if (!csrfMatch) continue;
                const csrfToken = csrfMatch[1];

                const ports = pidPortsMap[pid] || [];
                const legacyTargets = [
                    {
                        csrfToken,
                        ports: ports.flatMap((port) => [
                            { port, protocol: 'https' as const },
                            { port, protocol: 'http' as const },
                        ]),
                    },
                ];
                if (await this.probeDaemonTargets(legacyTargets, seenKeys)) {
                    anyUpdates = true;
                }
            }
        }

        if (anyUpdates) {
            await this.saveData();
        }
    }

    // ========================
    // Main entry: auto-detect OS
    // ========================
    private async findAndFetch() {
        if (os.platform() === 'win32') {
            return this.findAndFetchWindows();
        } else {
            return this.findAndFetchUnix();
        }
    }

    private async fetchLocalApis() {
        try {
            await this.findAndFetch();
        } catch (e) {
            console.error('Error fetching local API:', e);
        }
    }
}
