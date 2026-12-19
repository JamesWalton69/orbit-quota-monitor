import * as vscode from 'vscode';
import * as dns from 'dns';
import * as http from 'http';
import * as https from 'https';
import * as net from 'net';
import {
    BotConfigSavePayload,
    BotEventToggles,
    BotSettingsPublic,
    WhatsAppMode,
} from './types';
import { isPublicIp, validateBridgeUrl } from './quotaLogic';

export { validateBridgeUrl };

export type AlertEventType = 'radar_60m' | 'warning' | 'empty' | 'restored';

const SECRET_KEYS = {
    telegramBotToken: 'agq.secret.telegramBotToken',
    whatsappAccessToken: 'agq.secret.whatsappAccessToken',
    whatsappBridgeApiKey: 'agq.secret.whatsappBridgeApiKey',
    cloudflareSyncSecret: 'agq.secret.cloudflareSyncSecret',
} as const;

export const LAST_CF_SYNC_STATE_KEY = 'agq.lastCloudflareSyncAt';

const REQUEST_TIMEOUT_MS = 5000;

interface HttpPostResult {
    ok: boolean;
    statusCode: number;
    body: string;
    error?: string;
}

/**
 * Dispatches quota alerts to Telegram and WhatsApp channels while keeping all
 * credentials strictly inside `vscode.SecretStorage`.
 */
export class NotificationDispatcher {
    constructor(private readonly context: vscode.ExtensionContext) {}

    private getGlobalSetting<T>(config: vscode.WorkspaceConfiguration, key: string, fallback: T): T {
        const inspected = config.inspect<T>(key);
        if (inspected?.globalValue !== undefined) {
            return inspected.globalValue;
        }
        if (inspected?.defaultValue !== undefined) {
            return inspected.defaultValue;
        }
        return fallback;
    }

    public async getPublicSettings(): Promise<BotSettingsPublic> {
        const config = vscode.workspace.getConfiguration('agq');

        const [botToken, accessToken, bridgeApiKey, cloudflareSyncSecret] = await Promise.all([
            this.context.secrets.get(SECRET_KEYS.telegramBotToken),
            this.context.secrets.get(SECRET_KEYS.whatsappAccessToken),
            this.context.secrets.get(SECRET_KEYS.whatsappBridgeApiKey),
            this.context.secrets.get(SECRET_KEYS.cloudflareSyncSecret),
        ]);

        const rawWaMode = this.getGlobalSetting<string>(config, 'whatsapp.mode', 'meta-cloud');
        const waMode: WhatsAppMode = rawWaMode === 'custom-bridge' ? 'custom-bridge' : 'meta-cloud';

        return {
            enableRadarNotification: this.getGlobalSetting<boolean>(config, 'enableRadarNotification', true),
            telegram: {
                enabled: this.getGlobalSetting<boolean>(config, 'telegram.enabled', false),
                chatId: this.getGlobalSetting<string>(config, 'telegram.chatId', ''),
                notifyOnRadar60m: this.getGlobalSetting<boolean>(config, 'telegram.notifyOnRadar60m', true),
                notifyOnWarning: this.getGlobalSetting<boolean>(config, 'telegram.notifyOnWarning', true),
                notifyOnEmpty: this.getGlobalSetting<boolean>(config, 'telegram.notifyOnEmpty', true),
                notifyOnRestored: this.getGlobalSetting<boolean>(config, 'telegram.notifyOnRestored', true),
                hasBotToken: Boolean(botToken && botToken.trim().length > 0),
            },
            whatsapp: {
                enabled: this.getGlobalSetting<boolean>(config, 'whatsapp.enabled', false),
                mode: waMode,
                phoneNumberId: this.getGlobalSetting<string>(config, 'whatsapp.phoneNumberId', ''),
                recipientPhone: this.getGlobalSetting<string>(config, 'whatsapp.recipientPhone', ''),
                bridgeUrl: this.getGlobalSetting<string>(config, 'whatsapp.bridgeUrl', ''),
                notifyOnRadar60m: this.getGlobalSetting<boolean>(config, 'whatsapp.notifyOnRadar60m', true),
                notifyOnWarning: this.getGlobalSetting<boolean>(config, 'whatsapp.notifyOnWarning', true),
                notifyOnEmpty: this.getGlobalSetting<boolean>(config, 'whatsapp.notifyOnEmpty', true),
                notifyOnRestored: this.getGlobalSetting<boolean>(config, 'whatsapp.notifyOnRestored', true),
                hasAccessToken: Boolean(accessToken && accessToken.trim().length > 0),
                hasBridgeApiKey: Boolean(bridgeApiKey && bridgeApiKey.trim().length > 0),
            },
            cloudflare: {
                enabled: this.getGlobalSetting<boolean>(config, 'cloudflare.enabled', false),
                syncUrl: this.getGlobalSetting<string>(config, 'cloudflare.syncUrl', ''),
                hasSyncSecret: Boolean(cloudflareSyncSecret && cloudflareSyncSecret.trim().length > 0),
            },
        };
    }

    public async saveConfig(payload: BotConfigSavePayload): Promise<{ ok: boolean; message: string }> {
        try {
            if (
                !payload ||
                typeof payload !== 'object' ||
                !payload.telegram ||
                typeof payload.telegram !== 'object' ||
                !payload.whatsapp ||
                typeof payload.whatsapp !== 'object'
            ) {
                return { ok: false, message: 'Invalid bot settings payload.' };
            }

            const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
            const waMode: WhatsAppMode =
                payload.whatsapp.mode === 'custom-bridge' ? 'custom-bridge' : 'meta-cloud';
            const trimmedBridgeUrl = str(payload.whatsapp.bridgeUrl);

            if (
                (waMode === 'custom-bridge' && Boolean(payload.whatsapp.enabled)) ||
                trimmedBridgeUrl.length > 0
            ) {
                validateBridgeUrl(trimmedBridgeUrl);
            }

            const cfPayload = payload.cloudflare;
            const trimmedCfUrl = cfPayload && typeof cfPayload === 'object' ? str(cfPayload.syncUrl) : undefined;
            if (
                cfPayload &&
                typeof cfPayload === 'object' &&
                (Boolean(cfPayload.enabled) || (trimmedCfUrl && trimmedCfUrl.length > 0))
            ) {
                validateBridgeUrl(trimmedCfUrl || '');
            }

            const config = vscode.workspace.getConfiguration('agq');
            const target = vscode.ConfigurationTarget.Global;

            const updates: Thenable<void>[] = [
                config.update('enableRadarNotification', Boolean(payload.enableRadarNotification), target),

                config.update('telegram.enabled', Boolean(payload.telegram.enabled), target),
                config.update('telegram.chatId', str(payload.telegram.chatId), target),
                config.update('telegram.notifyOnRadar60m', Boolean(payload.telegram.notifyOnRadar60m), target),
                config.update('telegram.notifyOnWarning', Boolean(payload.telegram.notifyOnWarning), target),
                config.update('telegram.notifyOnEmpty', Boolean(payload.telegram.notifyOnEmpty), target),
                config.update('telegram.notifyOnRestored', Boolean(payload.telegram.notifyOnRestored), target),

                config.update('whatsapp.enabled', Boolean(payload.whatsapp.enabled), target),
                config.update('whatsapp.mode', waMode, target),
                config.update('whatsapp.phoneNumberId', str(payload.whatsapp.phoneNumberId), target),
                config.update('whatsapp.recipientPhone', str(payload.whatsapp.recipientPhone), target),
                config.update('whatsapp.bridgeUrl', trimmedBridgeUrl, target),
                config.update('whatsapp.notifyOnRadar60m', Boolean(payload.whatsapp.notifyOnRadar60m), target),
                config.update('whatsapp.notifyOnWarning', Boolean(payload.whatsapp.notifyOnWarning), target),
                config.update('whatsapp.notifyOnEmpty', Boolean(payload.whatsapp.notifyOnEmpty), target),
                config.update('whatsapp.notifyOnRestored', Boolean(payload.whatsapp.notifyOnRestored), target),
            ];

            if (cfPayload && typeof cfPayload === 'object') {
                updates.push(
                    config.update('cloudflare.enabled', Boolean(cfPayload.enabled), target),
                    config.update('cloudflare.syncUrl', trimmedCfUrl || '', target)
                );
            }

            await Promise.all(updates);

            const tgToken = str(payload.telegram.botToken);
            if (payload.telegram.clearBotToken) {
                await this.context.secrets.delete(SECRET_KEYS.telegramBotToken);
            } else if (tgToken.length > 0) {
                await this.context.secrets.store(SECRET_KEYS.telegramBotToken, tgToken);
            }

            const waToken = str(payload.whatsapp.accessToken);
            if (payload.whatsapp.clearAccessToken) {
                await this.context.secrets.delete(SECRET_KEYS.whatsappAccessToken);
            } else if (waToken.length > 0) {
                await this.context.secrets.store(SECRET_KEYS.whatsappAccessToken, waToken);
            }

            const waBridgeKey = str(payload.whatsapp.bridgeApiKey);
            if (payload.whatsapp.clearBridgeApiKey) {
                await this.context.secrets.delete(SECRET_KEYS.whatsappBridgeApiKey);
            } else if (waBridgeKey.length > 0) {
                await this.context.secrets.store(SECRET_KEYS.whatsappBridgeApiKey, waBridgeKey);
            }

            if (cfPayload && typeof cfPayload === 'object') {
                const cfSecret = str(cfPayload.syncSecret);
                if (cfPayload.clearSyncSecret) {
                    await this.context.secrets.delete(SECRET_KEYS.cloudflareSyncSecret);
                } else if (cfSecret.length > 0) {
                    await this.context.secrets.store(SECRET_KEYS.cloudflareSyncSecret, cfSecret);
                }
            }

            return { ok: true, message: 'Bot alert settings saved securely.' };
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'Failed to save bot configuration.';
            return { ok: false, message: msg };
        }
    }

    public async dispatchAlert(eventType: AlertEventType, title: string, body: string): Promise<void> {
        try {
            const settings = await this.getPublicSettings();
            if (eventType === 'radar_60m' && !settings.enableRadarNotification) {
                return;
            }

            const text = body ? `${title}\n${body}` : title;
            const tasks: Promise<unknown>[] = [];

            if (settings.telegram.enabled && this.isEventEnabled(settings.telegram, eventType)) {
                tasks.push(this.sendTelegramMessage(settings.telegram.chatId, text));
            }

            if (settings.whatsapp.enabled && this.isEventEnabled(settings.whatsapp, eventType)) {
                tasks.push(
                    this.sendWhatsAppMessage(
                        settings.whatsapp.mode,
                        settings.whatsapp.phoneNumberId,
                        settings.whatsapp.recipientPhone,
                        settings.whatsapp.bridgeUrl,
                        text
                    )
                );
            }

            if (tasks.length > 0) {
                await Promise.allSettled(tasks);
            }
        } catch {
            // Never allow alert dispatch failures to disrupt quota polling
        }
    }

    public async syncCloudflareSnapshot(
        snapshot: {
            quota: unknown;
            radar: unknown[];
            pinnedModels: string[];
            themeConfig: unknown;
            thresholds: unknown;
            generatedAt: number;
        },
        force = false
    ): Promise<{ ok: boolean; message: string }> {
        try {
            const settings = await this.getPublicSettings();
            if (!force && !settings.cloudflare.enabled) {
                return { ok: false, message: 'Cloudflare Pages sync is disabled.' };
            }

            const syncUrl = settings.cloudflare.syncUrl.trim();
            if (!syncUrl) {
                return { ok: false, message: 'Cloudflare Pages Sync URL is missing.' };
            }

            const syncSecret = (await this.context.secrets.get(SECRET_KEYS.cloudflareSyncSecret))?.trim();
            if (!syncSecret) {
                return { ok: false, message: 'Cloudflare Sync Secret is missing in SecretStorage.' };
            }

            const parsedUrl = validateBridgeUrl(syncUrl);
            const res = await this.postJson(
                parsedUrl,
                snapshot,
                { Authorization: `Bearer ${syncSecret}` }
            );

            if (res.ok) {
                let serverSyncedAt = Date.now();
                try {
                    const bodyJson = JSON.parse(res.body) as { syncedAt?: unknown };
                    if (typeof bodyJson.syncedAt === 'number' && Number.isFinite(bodyJson.syncedAt)) {
                        serverSyncedAt = bodyJson.syncedAt;
                    }
                } catch {
                    // fallback to local timestamp
                }
                await this.context.globalState.update(LAST_CF_SYNC_STATE_KEY, serverSyncedAt);
                return { ok: true, message: 'Snapshot synced to Cloudflare Pages.' };
            }

            return {
                ok: false,
                message: res.error || `Cloudflare Pages returned HTTP ${res.statusCode}`,
            };
        } catch (err) {
            return {
                ok: false,
                message: err instanceof Error ? err.message : 'Cloudflare Pages sync failed.',
            };
        }
    }

    public async sendTestAlert(channel: 'telegram' | 'whatsapp'): Promise<{ ok: boolean; message: string }> {
        try {
            const settings = await this.getPublicSettings();
            const testText = `[Antigravity Multi-ID Quota] Test alert (${new Date().toLocaleTimeString()}). Bot notifications are configured and working.`;

            if (channel === 'telegram') {
                return await this.sendTelegramMessage(settings.telegram.chatId, testText);
            }

            return await this.sendWhatsAppMessage(
                settings.whatsapp.mode,
                settings.whatsapp.phoneNumberId,
                settings.whatsapp.recipientPhone,
                settings.whatsapp.bridgeUrl,
                testText
            );
        } catch (err) {
            return {
                ok: false,
                message: err instanceof Error ? err.message : 'Failed to send test alert.',
            };
        }
    }

    private isEventEnabled(toggles: BotEventToggles, eventType: AlertEventType): boolean {
        switch (eventType) {
            case 'radar_60m':
                return toggles.notifyOnRadar60m;
            case 'warning':
                return toggles.notifyOnWarning;
            case 'empty':
                return toggles.notifyOnEmpty;
            case 'restored':
                return toggles.notifyOnRestored;
        }
    }

    private async sendTelegramMessage(
        chatId: string,
        text: string
    ): Promise<{ ok: boolean; message: string }> {
        const token = (await this.context.secrets.get(SECRET_KEYS.telegramBotToken))?.trim() || '';
        if (!token) {
            return { ok: false, message: 'Telegram Bot Token is not configured.' };
        }
        if (/[\s/?#\\]/.test(token)) {
            return { ok: false, message: 'Telegram Bot Token format is invalid.' };
        }

        const trimmedChatId = (chatId || '').trim();
        if (!trimmedChatId) {
            return { ok: false, message: 'Telegram Chat ID is required.' };
        }

        const targetUrl = new URL(`https://api.telegram.org/bot${token}/sendMessage`);
        const res = await this.postJson(targetUrl, {
            chat_id: trimmedChatId,
            text,
        });

        if (res.ok) {
            return { ok: true, message: 'Telegram alert delivered.' };
        }

        const safeErr = res.error || `Telegram API returned HTTP ${res.statusCode}`;
        return { ok: false, message: safeErr };
    }

    private async sendWhatsAppMessage(
        mode: WhatsAppMode,
        phoneNumberId: string,
        recipientPhone: string,
        bridgeUrl: string,
        text: string
    ): Promise<{ ok: boolean; message: string }> {
        const to = (recipientPhone || '').trim();
        if (!to) {
            return { ok: false, message: 'WhatsApp recipient phone number is required.' };
        }

        if (mode === 'meta-cloud') {
            const accessToken = (await this.context.secrets.get(SECRET_KEYS.whatsappAccessToken))?.trim() || '';
            const phoneId = (phoneNumberId || '').trim();
            if (!accessToken) {
                return { ok: false, message: 'WhatsApp Meta Cloud Access Token is not configured.' };
            }
            if (!phoneId) {
                return { ok: false, message: 'WhatsApp Phone Number ID is required.' };
            }

            const targetUrl = new URL(
                `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/messages`
            );
            const res = await this.postJson(
                targetUrl,
                {
                    messaging_product: 'whatsapp',
                    to,
                    type: 'text',
                    text: { body: text },
                },
                {
                    Authorization: `Bearer ${accessToken}`,
                }
            );

            if (res.ok) {
                return { ok: true, message: 'WhatsApp (Meta Cloud) alert delivered.' };
            }

            return {
                ok: false,
                message: res.error || `Meta Cloud API returned HTTP ${res.statusCode}`,
            };
        }

        // custom-bridge mode
        let validatedUrl: URL;
        try {
            validatedUrl = validateBridgeUrl(bridgeUrl);
        } catch (err) {
            return {
                ok: false,
                message: err instanceof Error ? err.message : 'Invalid WhatsApp bridge URL.',
            };
        }

        const bridgeApiKey = (await this.context.secrets.get(SECRET_KEYS.whatsappBridgeApiKey))?.trim() || '';
        const headers: Record<string, string> = {};
        if (bridgeApiKey) {
            headers.Authorization = `Bearer ${bridgeApiKey}`;
        }

        const res = await this.postJson(
            validatedUrl,
            {
                to,
                text,
                source: 'antigravity-multi-id-quota',
                timestamp: Date.now(),
            },
            headers
        );

        if (res.ok) {
            return { ok: true, message: 'WhatsApp (Custom Bridge) alert delivered.' };
        }

        return {
            ok: false,
            message: res.error || `Custom bridge returned HTTP ${res.statusCode}`,
        };
    }

    private async postJson(
        url: URL,
        payload: unknown,
        extraHeaders: Record<string, string> = {}
    ): Promise<HttpPostResult> {
        const rawHost = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
        const isLoopbackHost = rawHost === '127.0.0.1' || rawHost === '::1' || rawHost === 'localhost';
        let pinnedAddress: { address: string; family: 4 | 6 } | null = null;

        if (!isLoopbackHost && net.isIP(rawHost) === 0) {
            try {
                const resolved = await dns.promises.lookup(rawHost, { all: true });
                if (resolved.length === 0 || !resolved.every((r) => isPublicIp(r.address))) {
                    return {
                        ok: false,
                        statusCode: 0,
                        body: '',
                        error: 'Target hostname resolved to a private or non-public IP address.',
                    };
                }
                const first = resolved[0];
                pinnedAddress = { address: first.address, family: first.family === 6 ? 6 : 4 };
            } catch {
                return {
                    ok: false,
                    statusCode: 0,
                    body: '',
                    error: 'Failed to resolve target hostname.',
                };
            }
        }

        return new Promise((resolve) => {
            const bodyStr = JSON.stringify(payload);
            const client = url.protocol === 'https:' ? https : http;
            let settled = false;

            const finish = (result: HttpPostResult) => {
                if (!settled) {
                    settled = true;
                    resolve(result);
                }
            };

            try {
                const req = client.request(
                    {
                        protocol: url.protocol,
                        hostname: url.hostname,
                        port: url.port ? Number(url.port) : undefined,
                        path: `${url.pathname}${url.search}`,
                        method: 'POST',
                        lookup: pinnedAddress
                            ? (_hostname, _opts, cb) => cb(null, pinnedAddress.address, pinnedAddress.family)
                            : undefined,
                        headers: {
                            'Content-Type': 'application/json',
                            'Content-Length': Buffer.byteLength(bodyStr),
                            ...extraHeaders,
                        },
                        timeout: REQUEST_TIMEOUT_MS,
                    },
                    (res) => {
                        const statusCode = res.statusCode ?? 0;

                        // Block redirects (never follow 3xx)
                        if (statusCode >= 300 && statusCode < 400) {
                            res.resume();
                            finish({
                                ok: false,
                                statusCode,
                                body: '',
                                error: `Redirect responses (HTTP ${statusCode}) are blocked.`,
                            });
                            return;
                        }

                        let data = '';
                        res.on('data', (chunk) => {
                            if (data.length < 4096) {
                                data += String(chunk);
                            }
                        });
                        res.on('end', () => {
                            if (statusCode >= 200 && statusCode < 300) {
                                finish({ ok: true, statusCode, body: data });
                            } else {
                                let apiMsg = '';
                                try {
                                    const parsed = JSON.parse(data);
                                    apiMsg =
                                        parsed?.description ||
                                        parsed?.error?.message ||
                                        parsed?.message ||
                                        '';
                                } catch {
                                    // ignore non-JSON error bodies
                                }
                                finish({
                                    ok: false,
                                    statusCode,
                                    body: data,
                                    error: apiMsg
                                        ? `HTTP ${statusCode}: ${apiMsg}`
                                        : `HTTP ${statusCode}`,
                                });
                            }
                        });
                    }
                );

                req.on('timeout', () => {
                    req.destroy(new Error('Request timed out after 5s.'));
                });

                req.on('error', (err) => {
                    finish({
                        ok: false,
                        statusCode: 0,
                        body: '',
                        error: err instanceof Error ? err.message : 'Network error.',
                    });
                });

                req.write(bodyStr);
                req.end();
            } catch (err) {
                finish({
                    ok: false,
                    statusCode: 0,
                    body: '',
                    error: err instanceof Error ? err.message : 'Request initialization failed.',
                });
            }
        });
    }
}
