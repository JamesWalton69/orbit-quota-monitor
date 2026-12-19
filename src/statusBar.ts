import * as vscode from 'vscode';
import { QuotaManager, QuotaData } from './quotaManager';
import { WindowTier } from './types';
import { formatCountdown, formatResetClockTime } from './quotaLogic';

export class StatusBarController {
    private statusBarItem: vscode.StatusBarItem;
    private currentPosition: 'left' | 'right';
    private pinnedKeys: string[] = [];
    private disposables: vscode.Disposable[] = [];

    constructor(private context: vscode.ExtensionContext, private quotaManager: QuotaManager) {
        this.currentPosition = this.readPosition();
        this.statusBarItem = this.createStatusBarItem(this.currentPosition);

        // Load persisted pins
        this.pinnedKeys = this.context.globalState.get<string[]>('agq.pinnedModels') || [];

        this.disposables.push(
            this.quotaManager.onChange.event((data) => this.update(data)),
            vscode.workspace.onDidChangeConfiguration((e) => {
                if (e.affectsConfiguration('agq.statusBarPosition')) {
                    const nextPos = this.readPosition();
                    if (nextPos !== this.currentPosition) {
                        this.currentPosition = nextPos;
                        this.statusBarItem.dispose();
                        this.statusBarItem = this.createStatusBarItem(nextPos);
                        this.update(this.quotaManager.getData());
                    }
                } else if (
                    e.affectsConfiguration('agq.warningThreshold') ||
                    e.affectsConfiguration('agq.criticalThreshold')
                ) {
                    this.update(this.quotaManager.getData());
                }
            })
        );

        this.context.subscriptions.push(this);
        this.update(this.quotaManager.getData());
    }

    private readPosition(): 'left' | 'right' {
        const pos = vscode.workspace.getConfiguration('agq').get<string>('statusBarPosition', 'right');
        return pos === 'left' ? 'left' : 'right';
    }

    private createStatusBarItem(position: 'left' | 'right'): vscode.StatusBarItem {
        const alignment =
            position === 'left' ? vscode.StatusBarAlignment.Left : vscode.StatusBarAlignment.Right;
        const item = vscode.window.createStatusBarItem(alignment, 100);
        item.command = 'agq.openDashboard';
        return item;
    }

    private getRemainingThresholds(): { warningRemaining: number; criticalRemaining: number } {
        const config = vscode.workspace.getConfiguration('agq');
        // Settings express usage % (default: 70% used => 30% remaining; 90% used => 10% remaining)
        const warningUsage = config.get<number>('warningThreshold', 70);
        const criticalUsage = config.get<number>('criticalThreshold', 90);
        const warningRemaining = Math.max(0, Math.min(100, 100 - warningUsage));
        const criticalRemaining = Math.max(0, Math.min(warningRemaining, 100 - criticalUsage));
        return { warningRemaining, criticalRemaining };
    }

    private formatTierTag(tier: WindowTier | undefined): string {
        if (tier === 'weekly') return 'Weekly';
        if (tier === '5h') return '5h';
        return '5h';
    }

    public updatePins(pins: string[]) {
        this.pinnedKeys = pins;
        this.update(this.quotaManager.getData());
    }

    public update(data: QuotaData) {
        if (!data.activeEmail || !data.accounts[data.activeEmail]) {
            this.statusBarItem.text = '$(sync~spin) AGQ: Syncing...';
            this.statusBarItem.tooltip = 'Scanning for native IDE quotas...';
            this.statusBarItem.show();
            return;
        }

        const now = Date.now();
        const activeAccount = data.accounts[data.activeEmail];
        const emailId = data.activeEmail.replace(/[@.]/g, '_');
        const { warningRemaining, criticalRemaining } = this.getRemainingThresholds();

        const pickIcon = (pct: number, okIcon: string): string => {
            if (pct <= criticalRemaining) return '$(error)';
            if (pct <= warningRemaining) return '$(warning)';
            return okIcon;
        };

        const esc = (s: string): string => s.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, '\\$&');

        // Build tooltip markdown
        const md = new vscode.MarkdownString();
        md.isTrusted = true;
        md.supportThemeIcons = true;
        md.appendMarkdown(`### $(dashboard) Native Quota Monitor\n\n`);
        md.appendMarkdown(
            `$(account) &nbsp;**${esc(data.activeEmail)}**&nbsp;&nbsp;|&nbsp;&nbsp;$(verified-filled) *${esc(activeAccount.tier || 'Unknown')}*\n\n---\n\n`
        );

        let statusText = '';
        let lowestPercent = 100;

        if (this.pinnedKeys.length > 0) {
            const pinnedModels = activeAccount.models.filter((m) => {
                const key = `${emailId}__${m.name.replace(/\s+/g, '_')}`;
                return this.pinnedKeys.includes(key);
            });

            if (pinnedModels.length > 0) {
                const parts = pinnedModels.map((m) => {
                    if (m.percentage < lowestPercent) lowestPercent = m.percentage;

                    let shortName = m.name;
                    if (m.name.includes('Pro (High)')) shortName = 'Pro (High)';
                    else if (m.name.includes('Pro (Low)')) shortName = 'Pro (Low)';
                    else if (m.name.includes('Flash')) shortName = 'Flash';
                    else if (m.name.includes('Sonnet')) shortName = 'Sonnet';
                    else if (m.name.includes('Opus')) shortName = 'Opus';
                    else if (m.name.includes('GPT-OSS')) shortName = 'GPT';
                    else {
                        const match = m.name.match(/\(([^)]+)\)/);
                        shortName = m.name.split(' ')[0] + (match ? ` (${match[1]})` : '');
                    }

                    return `${shortName}: ${m.percentage}%`;
                });

                const alertIcon = pickIcon(lowestPercent, '$(check)');
                statusText = `${alertIcon} ${parts.join(' | ')}`;
            } else {
                activeAccount.models.forEach((m) => {
                    if (m.percentage < lowestPercent) lowestPercent = m.percentage;
                });
                const alertIcon = pickIcon(lowestPercent, '$(check)');
                statusText = `${alertIcon} AGQ: ${lowestPercent}%`;
            }
        } else {
            activeAccount.models.forEach((m) => {
                if (m.percentage < lowestPercent) lowestPercent = m.percentage;
            });
            const alertIcon = pickIcon(lowestPercent, '$(check)');
            statusText = `${alertIcon} AGQ: ${lowestPercent}%`;
        }

        // Build full tooltip with all models + 5h/Weekly tags
        activeAccount.models.forEach((m) => {
            const key = `${emailId}__${m.name.replace(/\s+/g, '_')}`;
            const isPinned = this.pinnedKeys.includes(key);
            const icon = pickIcon(m.percentage, '$(pass)');
            const pinMark = isPinned ? ' $(pinned)' : '';
            const tierTag = this.formatTierTag(m.windowTier);
            const resetAt = formatResetClockTime(m.resetTimestamp, now);
            const resetLabel = m.resetTimestamp > 0 ? `${m.resetIn} (${resetAt})` : m.resetIn;

            md.appendMarkdown(`${icon} **${esc(m.name)}** \`${tierTag}\`${pinMark}\n\n`);
            md.appendMarkdown(
                `&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;$(pie-chart) **${m.percentage}%** remaining &nbsp;•&nbsp; $(clock) *Resets in ${esc(resetLabel)}*\n\n`
            );
        });

        // <= 60m Reset Radar summary
        const radarItems = this.quotaManager.getRadarItems(now);
        const soonCount = radarItems.filter((r) => r.status === 'resetting_soon').length;
        const readyCount = radarItems.filter((r) => r.status === 'ready').length;
        md.appendMarkdown(
            `---\n\n#### $(clock) <= 60m Reset Radar (${radarItems.length} total — ${soonCount} soon, ${readyCount} ready)\n\n`
        );
        if (radarItems.length > 0) {
            const preview = radarItems.slice(0, 5);
            for (const item of preview) {
                const tierTag = this.formatTierTag(item.windowTier);
                if (item.status === 'resetting_soon') {
                    const countdown = formatCountdown(item.resetTimestamp - now);
                    const clockAt = formatResetClockTime(item.resetTimestamp, now);
                    md.appendMarkdown(
                        `$(watch) **${esc(item.modelName)}** \`${tierTag}\` (${esc(item.email)}) — ${countdown} (${clockAt})\n\n`
                    );
                } else {
                    md.appendMarkdown(
                        `$(pass) **${esc(item.modelName)}** \`${tierTag}\` (${esc(item.email)}) — Ready (${item.percentage}%)\n\n`
                    );
                }
            }
            if (radarItems.length > 5) {
                md.appendMarkdown(`*+${radarItems.length - 5} more in Dashboard*\n\n`);
            }
        } else {
            md.appendMarkdown(`*No models resetting within 60 minutes.*\n\n`);
        }

        const otherEmails = Object.keys(data.accounts).filter((e) => e !== data.activeEmail);
        if (otherEmails.length > 0) {
            md.appendMarkdown('---\n\n#### $(organization) Offline Accounts\n\n');
            otherEmails.forEach((e) => {
                md.appendMarkdown(`$(circle-outline) ${esc(e)}\n\n`);
            });
        }

        md.appendMarkdown(
            '---\n\n[$(link-external) Open Full Dashboard](command:agq.openDashboard "Launch the interactive dashboard panel")'
        );

        this.statusBarItem.text = statusText;
        this.statusBarItem.color = undefined;
        this.statusBarItem.tooltip = md;
        this.statusBarItem.show();
    }

    public dispose() {
        this.statusBarItem.dispose();
        while (this.disposables.length) {
            this.disposables.pop()?.dispose();
        }
    }
}
