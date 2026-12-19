import * as vscode from 'vscode';
import { QuotaManager } from './quotaManager';
import {
    CustomThemeColors,
    DashboardTheme,
    ExtensionToWebviewMessage,
    WebviewToExtensionMessage,
} from './types';
import { buildWebviewStatePayload, renderWebviewHtml } from './webviewState';

const VALID_THEMES: ReadonlySet<string> = new Set(['classic', 'native', 'vibrant', 'light', 'custom']);
const VALID_COLOR_KEYS: ReadonlySet<string> = new Set([
    'background',
    'card',
    'accent',
    'textPrimary',
    'textSecondary',
]);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export class DashboardPanel {
    public static currentPanel: DashboardPanel | undefined;
    public static onPinsChanged?: (pins: string[]) => void;

    private readonly _panel: vscode.WebviewPanel;
    private _disposables: vscode.Disposable[] = [];

    private constructor(
        panel: vscode.WebviewPanel,
        private readonly extensionUri: vscode.Uri,
        private readonly quotaManager: QuotaManager,
        private readonly context: vscode.ExtensionContext
    ) {
        this._panel = panel;
        this._panel.webview.html = renderWebviewHtml(
            this._panel.webview,
            this.extensionUri,
            'dashboard.js',
            'AGQ Multi-ID Dashboard'
        );

        this._panel.onDidDispose(() => this.dispose(), null, this._disposables);
        this.quotaManager.onChange.event(() => {
            void this.postState();
        }, null, this._disposables);

        vscode.workspace.onDidChangeConfiguration(
            (e) => {
                if (e.affectsConfiguration('agq')) {
                    void this.postState();
                }
            },
            null,
            this._disposables
        );

        this._panel.webview.onDidReceiveMessage(
            async (message: WebviewToExtensionMessage) => {
                if (!message || typeof message !== 'object' || typeof message.command !== 'string') {
                    return;
                }

                const config = vscode.workspace.getConfiguration('agq');
                switch (message.command) {
                    case 'ready':
                        await this.postState();
                        break;

                    case 'forceRefresh':
                        await this.quotaManager.forceScan(true);
                        await this.postState();
                        break;

                    case 'openSettings':
                        await vscode.commands.executeCommand('workbench.action.openSettings', 'agq');
                        break;

                    case 'updatePins':
                        if (Array.isArray(message.pins) && message.pins.every((p) => typeof p === 'string')) {
                            await this.context.globalState.update('agq.pinnedModels', message.pins);
                            DashboardPanel.onPinsChanged?.(message.pins);
                            await this.postState();
                        }
                        break;

                    case 'setTheme':
                        if (VALID_THEMES.has(message.theme)) {
                            await config.update('dashboardTheme', message.theme as DashboardTheme, true);
                            await this.postState();
                        }
                        break;

                    case 'saveCustomColor':
                        if (
                            VALID_COLOR_KEYS.has(message.key) &&
                            typeof message.value === 'string' &&
                            HEX_COLOR_RE.test(message.value)
                        ) {
                            await config.update(
                                `customTheme.${message.key as keyof CustomThemeColors}`,
                                message.value,
                                true
                            );
                            await this.postState();
                        }
                        break;

                    case 'saveBotConfig':
                        if (message.payload && typeof message.payload === 'object') {
                            const result = await this.quotaManager.getNotifier().saveConfig(message.payload);
                            this._postMessage({ type: 'botSaveResult', payload: result });
                            await this.postState();
                        }
                        break;

                    case 'testBot':
                        if (
                            message.channel === 'telegram' ||
                            message.channel === 'whatsapp' ||
                            message.channel === 'cloudflare'
                        ) {
                            const res =
                                message.channel === 'cloudflare'
                                    ? await this.quotaManager.syncToCloudflare(true)
                                    : await this.quotaManager.getNotifier().sendTestAlert(message.channel);
                            this._postMessage({
                                type: 'botTestResult',
                                payload: { channel: message.channel, ok: res.ok, message: res.message },
                            });
                            if (message.channel === 'cloudflare') {
                                await this.postState();
                            }
                        }
                        break;
                }
            },
            null,
            this._disposables
        );
    }

    public static createOrShow(
        extensionUri: vscode.Uri,
        quotaManager: QuotaManager,
        context?: vscode.ExtensionContext
    ) {
        const column = vscode.window.activeTextEditor ? vscode.window.activeTextEditor.viewColumn : undefined;
        if (DashboardPanel.currentPanel) {
            DashboardPanel.currentPanel._panel.reveal(column);
            void DashboardPanel.currentPanel.postState();
            return;
        }
        if (!context) {
            throw new Error('ExtensionContext is required to initialize DashboardPanel');
        }
        const panel = vscode.window.createWebviewPanel(
            'agqDashboard',
            'AGQ Multi-ID Dashboard',
            column || vscode.ViewColumn.One,
            {
                enableScripts: true,
                retainContextWhenHidden: true,
                localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'media')],
            }
        );
        DashboardPanel.currentPanel = new DashboardPanel(panel, extensionUri, quotaManager, context);
    }

    public async postState() {
        const payload = await buildWebviewStatePayload(this.context, this.quotaManager);
        this._postMessage({ type: 'stateUpdate', payload });
    }

    private _postMessage(message: ExtensionToWebviewMessage) {
        void this._panel.webview.postMessage(message);
    }

    public dispose() {
        DashboardPanel.currentPanel = undefined;
        this._panel.dispose();
        while (this._disposables.length) {
            this._disposables.pop()?.dispose();
        }
    }
}
