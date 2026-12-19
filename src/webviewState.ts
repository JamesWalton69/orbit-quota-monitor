import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { QuotaManager } from './quotaManager';
import { CustomThemeColors, DashboardTheme, WebviewStatePayload } from './types';
import { LAST_CF_SYNC_STATE_KEY } from './notificationBridge';

export function getNonce(): string {
    return crypto.randomBytes(16).toString('base64');
}

export function getThemeConfig(): { theme: DashboardTheme; customTheme: CustomThemeColors } {
    const config = vscode.workspace.getConfiguration('agq');
    const rawTheme = config.get<string>('dashboardTheme', 'classic');
    const theme: DashboardTheme =
        rawTheme === 'native' || rawTheme === 'vibrant' || rawTheme === 'light' || rawTheme === 'custom'
            ? rawTheme
            : 'classic';

    return {
        theme,
        customTheme: {
            background: config.get<string>('customTheme.background', '#0f172a'),
            card: config.get<string>('customTheme.card', '#1e293b'),
            accent: config.get<string>('customTheme.accent', '#38bdf8'),
            textPrimary: config.get<string>('customTheme.textPrimary', '#f8fafc'),
            textSecondary: config.get<string>('customTheme.textSecondary', '#94a3b8'),
        },
    };
}

export async function buildWebviewStatePayload(
    context: vscode.ExtensionContext,
    quotaManager: QuotaManager
): Promise<WebviewStatePayload> {
    const config = vscode.workspace.getConfiguration('agq');
    const pinnedModels = context.globalState.get<string[]>('agq.pinnedModels') || [];
    const bots = await quotaManager.getNotifier().getPublicSettings();

    const syncedAt = context.globalState.get<number>(LAST_CF_SYNC_STATE_KEY);

    return {
        quota: quotaManager.getData(),
        radar: quotaManager.getRadarItems(),
        pinnedModels,
        themeConfig: getThemeConfig(),
        bots,
        thresholds: {
            warning: config.get<number>('warningThreshold', 70),
            critical: config.get<number>('criticalThreshold', 90),
            notificationWarning: config.get<number>('notificationWarningThreshold', 20),
        },
        generatedAt: Date.now(),
        ...(typeof syncedAt === 'number' && syncedAt > 0 ? { syncedAt } : {}),
    };
}

export function renderWebviewHtml(
    webview: vscode.Webview,
    extensionUri: vscode.Uri,
    entryFile: 'dashboard.js' | 'sidebar.js',
    title: string
): string {
    const nonce = getNonce();
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'webview', entryFile));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'webview', 'style.css'));

    return `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}' ${webview.cspSource}; font-src ${webview.cspSource};" />
    <title>${title}</title>
    <link rel="stylesheet" href="${styleUri}" />
</head>
<body>
    <div id="root"></div>
    <script type="module" nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
