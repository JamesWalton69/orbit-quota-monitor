# Architectural Blueprint: Option A — BoardUI + Radar + Bot Alerts

## 1. Codebase Impact Analysis

### Files to Create
- `src/types.ts`: Shared domain types (`QuotaData`, `AccountQuota`, `NativeModelQuota`, `ResetEvent`, `WindowTier`, `BotSettingsPublic`, `ExtensionToWebviewMessage`, `WebviewToExtensionMessage`).
- `src/quotaLogic.ts`: Pure, unit-testable functions (`classifyWindowTier`, `buildResetRadar`, `appendResetEvent`, `formatResetClockTime`, `formatCountdown`, `evaluateTransitionLevel`, `parseUserStatusPayload`).
- `src/notificationBridge.ts`: `NotificationDispatcher` handling Telegram Bot API (`https://api.telegram.org`) and WhatsApp Bot (`meta-cloud` via `https://graph.facebook.com` + `custom-bridge` with SSRF validation), backed by `vscode.SecretStorage`.
- `src/test/quotaLogic.test.ts`: Unit tests using Node's built-in `node:test` + `node:assert/strict`.
- `webview-ui/`: Dedicated Vite + React 19 + TypeScript + Tailwind CSS v4 + BoardUI sub-project:
  - `webview-ui/package.json`, `webview-ui/tsconfig.json`, `webview-ui/vite.config.ts`, `webview-ui/boardui.json`
  - `webview-ui/src/styles/globals.css` (BoardUI theme + typography + VS Code theme adapter)
  - `webview-ui/src/components/base/*` & `webview-ui/src/components/application/*` (installed via BoardUI MCP)
  - `webview-ui/src/lib/vscode.ts` (typed `acquireVsCodeApi` wrapper + live 1s clock hook)
  - `webview-ui/src/entries/dashboard.tsx` & `webview-ui/src/entries/sidebar.tsx`
  - `webview-ui/src/views/DashboardApp.tsx`, `OverviewBoard.tsx`, `ResetRadarPanel.tsx`, `AccountDetailView.tsx`, `ResetHistoryView.tsx`, `BotsSettingsModal.tsx`, `SidebarApp.tsx`, `SparklineChart.tsx`.

### Files to Modify
- `src/quotaManager.ts`:
  - Replace `cp.exec` with `cp.execFile(..., { shell: false })` and use PowerShell `Get-CimInstance Win32_Process` on Windows (with `wmic` fallback if needed).
  - Track `windowTier` (`'5h' | 'weekly'`), `resetHistory: ResetEvent[]`, and `rawMeta` hints.
  - Dispatch `radar_60m`, `warning`, `empty`, and `restored` events to `NotificationDispatcher`.
  - Await `saveData()` properly and avoid clobbering `activeEmail` randomly when multiple processes exist (prefer matching active IDE pid/latest).
- `src/dashboard.ts`:
  - Serve built `media/webview/dashboard.js` and `media/webview/style.css` with strict nonce CSP.
  - Use `webview.postMessage({ type: 'stateUpdate', payload })` instead of rebuilding HTML on every `onChange`.
  - Handle messages: `ready`, `forceRefresh`, `setTheme`, `saveCustomColor`, `saveBotConfig`, `testBot`, `openSettings`.
- `src/sidebar.ts`:
  - Serve built `media/webview/sidebar.js` and `media/webview/style.css` with strict nonce CSP.
  - Push `stateUpdate` via `postMessage` and keep `updatePins` synced with `StatusBarController`.
- `src/statusBar.ts`:
  - Wire `agq.statusBarPosition`, `agq.warningThreshold`, `agq.criticalThreshold`, and show `<= 60m` radar count in status bar tooltip.
- `src/extension.ts`:
  - Instantiate `NotificationDispatcher(context)` and pass into `QuotaManager` and `DashboardPanel`.
- `package.json`:
  - Add Telegram/WhatsApp non-secret configuration properties (`agq.telegram.*`, `agq.whatsapp.*`, `agq.enableRadarNotification`), update scripts (`compile`, `build:webview`, `test`, `vscode:prepublish`), and remove/wire unused settings cleanly.

## 2. Design Architecture (Apple HIG × BoardUI × Unslop)
- **Direction**:
  - *Product*: Multi-account AI quota telemetry console for a solo operator running 15 Antigravity IDs.
  - *Character*: Quiet, exact, shift-console clarity.
  - *World*: Instrument cluster / flight telemetry — neutral graphite surfaces (`bg-background-primary-default` / `bg-background-secondary-default`), one clear signal per metric, `tabular-nums` alignment.
  - *Signature Moment*: The **≤ 60-Minute Reset Radar** strip with live ticking countdowns and crisp readiness status, paired with the single-screen 15-Account Matrix.
- **BoardUI Components to Install (Free Tier via `boardui` MCP)**:
  - Foundations: `theme`, `typography`, `globals`, `cx`
  - Base/Application: `button`, `icon-button`, `badge` (`counter`), `chip`, `status-dot`, `tabs`, `segmented-control`, `progress`, `meter`, `search-field`, `select`, `input`, `switch`, `tooltip`, `modal`, `divider`, `data-table`, `table`, `stat-cards`
- **Unslop & Apple HIG Guardrails**:
  - `@remixicon/react` line icons only (zero decorative emojis in labels/tabs/headers).
  - Semantic tokens only; no raw hex in components (except dynamic SVG stroke colors mapped from semantic status or user custom theme variables).
  - Strict 4px spacing grid, `tabular-nums`, accessible `aria-label` on all icon buttons, `>= 28x28px` targets, `prefers-reduced-motion` respected on all transitions.

## 3. Security Controls (`/claude-red` Gate)
- `/offensive-rce`: `execFile` with `shell: false` for `netstat.exe`, `powershell.exe`, `ps`, `lsof`.
- `/offensive-xss`: Strict CSP (`default-src 'none'`, `script-src 'nonce-...'`), React text rendering only, no `dangerouslySetInnerHTML`, strict runtime type checks on `onDidReceiveMessage`.
- `/offensive-ssrf` & `/offensive-api-security`: Allowlisted hosts for Telegram (`api.telegram.org`) & Meta WhatsApp (`graph.facebook.com`); strict scheme + host/IP check for custom WhatsApp bridge (allow `https://` public hosts or `http://127.0.0.1` / `http://localhost` only; block `169.254.0.0/16`, `file:`, redirects); secrets stored exclusively in `vscode.SecretStorage`.

## 4. Risk Assessment
- **Vite Webview Bundling**: VS Code webviews load scripts from `asWebviewUri(...)` with no dev server in production. Vite library/multi-entry build (`rollupOptions.input` producing deterministic `dashboard.js`, `sidebar.js`, and `style.css` in `media/webview/`, `cssCodeSplit: false`) avoids hashed filenames and guarantees reliable CSP loading.
- **BoardUI Dependencies**: Tailwind CSS v4 + `@tailwindcss/vite` + `react` + `react-dom` + `react-aria-components` + `@remixicon/react` + `@tanstack/react-table` (for `data-table`). Because `webview-ui` is bundled into `media/webview/` at build time, `.vscodeignore` should exclude `webview-ui/node_modules` and `webview-ui/src` if desired while keeping `.vsix` lean!
