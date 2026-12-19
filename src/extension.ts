import * as vscode from 'vscode';
import { QuotaManager } from './quotaManager';
import { StatusBarController } from './statusBar';
import { DashboardPanel } from './dashboard';
import { SidebarProvider } from './sidebar';

export function activate(context: vscode.ExtensionContext) {
    console.log('Antigravity Multi-ID Quota is now active.');

    const quotaManager = new QuotaManager(context);
    void quotaManager.startTracking();

    const statusBarController = new StatusBarController(context, quotaManager);

    const sidebarProvider = new SidebarProvider(context.extensionUri, quotaManager, context);
    sidebarProvider.onPinsChanged = (pins) => {
        statusBarController.updatePins(pins);
        void DashboardPanel.currentPanel?.postState();
    };
    DashboardPanel.onPinsChanged = (pins) => {
        statusBarController.updatePins(pins);
        void sidebarProvider.postState();
    };

    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(SidebarProvider.viewType, sidebarProvider, {
            webviewOptions: { retainContextWhenHidden: true },
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('agq.showDashboard', () => {
            DashboardPanel.createOrShow(context.extensionUri, quotaManager, context);
        }),
        vscode.commands.registerCommand('agq.openDashboard', () => {
            DashboardPanel.createOrShow(context.extensionUri, quotaManager, context);
        }),
        vscode.commands.registerCommand('agq.refresh', () => {
            void quotaManager.forceScan(true);
            vscode.window.showInformationMessage('Refreshing Native Quotas from IDE Language Server...');
        })
    );

    context.subscriptions.push({ dispose: () => quotaManager.stopTracking() });
}

export function deactivate() {}
