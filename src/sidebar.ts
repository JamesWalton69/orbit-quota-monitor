import * as vscode from 'vscode';
import { QuotaManager } from './quotaManager';
import { WebviewToExtensionMessage } from './types';
import { buildWebviewStatePayload, renderWebviewHtml } from './webviewState';

export class SidebarProvider implements vscode.WebviewViewProvider {
    public static readonly viewType = 'agq.sidebarView';
    private _view?: vscode.WebviewView;
    public onPinsChanged?: (pins: string[]) => void;

    constructor(
        private readonly _extensionUri: vscode.Uri,
        private readonly quotaManager: QuotaManager,
        private readonly context: vscode.ExtensionContext
    ) {
        this.quotaManager.onChange.event(() => {
            void this.postState();
        });

        this.context.subscriptions.push(
            vscode.workspace.onDidChangeConfiguration((e) => {
                if (e.affectsConfiguration('agq')) {
                    void this.postState();
                }
            })
        );
    }

    public async postState() {
        if (!this._view) return;
        const payload = await buildWebviewStatePayload(this.context, this.quotaManager);
        void this._view.webview.postMessage({ type: 'stateUpdate', payload });
    }

    public resolveWebviewView(
        webviewView: vscode.WebviewView,
        _context: vscode.WebviewViewResolveContext,
        _token: vscode.CancellationToken
    ) {
        this._view = webviewView;

        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [vscode.Uri.joinPath(this._extensionUri, 'media')],
        };

        webviewView.webview.html = renderWebviewHtml(
            webviewView.webview,
            this._extensionUri,
            'sidebar.js',
            'Quota Overview'
        );

        webviewView.webview.onDidReceiveMessage(async (message: WebviewToExtensionMessage) => {
            if (!message || typeof message !== 'object' || typeof message.command !== 'string') {
                return;
            }

            switch (message.command) {
                case 'ready':
                    await this.postState();
                    break;
                case 'openDashboard':
                    await vscode.commands.executeCommand('agq.openDashboard');
                    break;
                case 'forceRefresh':
                    await this.quotaManager.forceScan(true);
                    await this.postState();
                    vscode.window.showInformationMessage('Syncing quota from language server...');
                    break;
                case 'openSettings':
                    await vscode.commands.executeCommand('workbench.action.openSettings', 'agq');
                    break;
                case 'updatePins':
                    if (Array.isArray(message.pins) && message.pins.every((p) => typeof p === 'string')) {
                        await this.context.globalState.update('agq.pinnedModels', message.pins);
                        this.onPinsChanged?.(message.pins);
                        await this.postState();
                    }
                    break;
            }
        });
    }
}
