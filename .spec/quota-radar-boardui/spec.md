# Feature Specification: 15-Account BoardUI Upgrade, Dual-Tier Radar & Bot Alerts

## 1. User Stories
1. **Unified 15-Account Visibility**: As a solo operator managing ~15 personal Antigravity accounts, I want to see all cached accounts on a single overview board without clicking 15 separate tabs, so I can immediately pick an account with available quota.
2. **5-Hour vs. Weekly Limit Awareness**: As a heavy user, I want each account and model to clearly distinguish between a 5-hour rolling window and a Weekly cooldown/limit (`resetTimestamp - now > 6h` or API-reported fields), so I don't waste time switching to a weekly-locked account.
3. **<= 60-Minute Reset Radar**: As a user waiting on exhausted accounts, I want a dedicated `<= 60m` Reset Radar showing every account/model resetting within the next 60 minutes (and recently reset accounts), sorted soonest-first, so I know what becomes usable next.
4. **Reset History & Exact Timestamps**: As a user tracking cycles across 15 accounts, I want exact local `reset_at` clock times alongside live countdowns, plus a persistent Reset History log that survives the 24h sparkline wipe.
5. **Multi-Channel Bot Alerts**: As a user who may be away from the editor or focused elsewhere, I want in-IDE notifications plus optional **Telegram Bot** and **WhatsApp Bot** alerts (Meta Cloud API or local WhatsApp bridge) when an account enters the `<= 60m` window, hits `0%`, or resets back to available.
6. **Upgraded React + Tailwind + BoardUI Interface**: As a user, I want a crisp, responsive, non-flickering React + BoardUI dashboard and sidebar that preserve my active view, search, and selected account tab across 15s polling updates.

## 2. Functional Requirements
- **FR-1 (Single-Screen 15-Account Board)**: Default dashboard view shows KPI stat cards (Total Accounts, Ready Accounts, `<= 60m` Resetting Soon, Weekly Locked) + searchable/filterable BoardUI Data Table / Account Matrix of all cached accounts (`email`, `tier`, lowest/primary model `%`, 5h vs Weekly status, nearest reset countdown & exact `reset_at`, `lastUpdated` staleness age, active/offline indicator). Clicking any account opens its Detail Drawer/Tab without losing state on refresh.
- **FR-2 (Dual-Tier Classification)**: Classify each `NativeModelQuota` window:
  - `windowType`: `'5h'` when `resetTimestamp - now <= 6h` (or `0`/available), `'weekly'` when `resetTimestamp - now > 6h` (or if raw API fields indicate weekly/multi-day limit).
  - Track `account.hasWeeklyLimit` and `account.nearestResetTimestamp` / `account.lowestPercentage` / `account.readyCount` as computed summary fields.
  - Capture and preserve optional raw `quotaInfo` / `planStatus` metadata safely if present in `GetUserStatus` responses.
- **FR-3 (<= 60m Reset Radar)**:
  - Compute radar entries where `0 < (resetTimestamp - now) <= 60 * 60 * 1000`, sorted ascending by `resetTimestamp`, plus recently reset entries (`detectedAt` within last 60 minutes).
  - Show a dedicated Reset Radar strip/tab in Dashboard and a compact "Resetting <= 60m" group in the Sidebar.
- **FR-4 (Reset History & Exact Timestamps)**:
  - Persist `resetHistory: ResetEvent[]` (capped e.g. last 200 events) in `QuotaData` (`email`, `modelName`, `windowType`, `expectedResetAt`, `detectedAt`, `prevPercentage`, `newPercentage`, `source: 'api' | 'optimistic'`).
  - Record an event whenever `quotaJustReset` triggers, BEFORE clearing the 24h sparkline `history`.
  - Display formatted local `reset_at` (`HH:mm` or `MMM d, HH:mm`) next to live 1s countdowns.
- **FR-5 (In-IDE + Telegram + WhatsApp Alerts)**:
  - Notification events: `radar_60m` (optional toggle, default true), `warning` (`< warningThreshold`), `empty` (`0%`), `restored` (recovered from warning/empty/0%).
  - **In-IDE**: VS Code notifications with anti-spam transition tracking and cross-account suggestion.
  - **Telegram Bot**: Send formatted Markdown/HTML-escaped or plain-text alert via `https://api.telegram.org/bot<token>/sendMessage` using `chatId` and token from `SecretStorage`.
  - **WhatsApp Bot**: Support two modes:
    - `meta-cloud`: Official WhatsApp Cloud API (`https://graph.facebook.com/v21.0/<phoneNumberId>/messages`) with Bearer token in `SecretStorage`.
    - `custom-bridge`: User-hosted local bridge / webhook (e.g., WAHA / Evolution API / custom gateway) over `https://` or `http://127.0.0.1|localhost` with optional API key in `SecretStorage` and strict SSRF validation.
  - Provide an in-Dashboard **Alerts & Bots Settings Modal** to configure Telegram/WhatsApp, save secrets securely to `SecretStorage`, and trigger a **Test Alert**.
- **FR-6 (State-Preserving Webview Bridge)**:
  - Extension host pushes `stateUpdate` messages via `webview.postMessage` on `QuotaManager.onChange` instead of overwriting `webview.html` on every poll.
  - Wire existing `package.json` settings (`agq.statusBarPosition`, `agq.warningThreshold`, `agq.criticalThreshold`, `agq.showTokens`) cleanly so configuration has no dead toggles.

## 3. Acceptance Criteria (Given / When / Then)
- **Given** 15 cached accounts with mixed 5h, `<= 60m`, and `> 6h` weekly lockouts, **When** the Dashboard opens, **Then** the Overview Board renders all 15 accounts on one screen with KPI counts, `5h`/`Weekly` badges, `reset_at` times, and staleness age without requiring tab clicks.
- **Given** an account model has `resetTimestamp` 35 minutes in the future, **When** viewing the Reset Radar or Sidebar, **Then** it appears in the `<= 60m` Reset Radar sorted by soonest reset and ticks down every second.
- **Given** a model resets from `0%` to `100%` (either via live API or optimistic timer), **When** `recordHistory` processes the rollover, **Then** a `ResetEvent` is appended to `resetHistory` before the 24h sparkline resets, and configured alert channels (IDE / Telegram / WhatsApp) fire once without duplicate spam.
- **Given** the user enters a Telegram Bot token or WhatsApp token in the Settings modal, **When** saved, **Then** the secret is stored only in `vscode.SecretStorage`, never written to `settings.json` or `globalState`, and never returned in plaintext to the Webview.
- **Given** a 15-second background poll updates quota data while the user is inspecting Account #7 or typing in the search filter, **When** `stateUpdate` arrives, **Then** the UI updates in place without losing the active tab, search query, or modal state.

## 4. Edge Cases & Out of Scope
- **Edge Cases**: Offline accounts with stale `lastUpdated`, Windows 11 systems without `wmic.exe`, invalid/expired bot tokens (surface inline status error in Alerts modal without crashing polling), `resetTimestamp === 0` or invalid date strings, `prefers-reduced-motion`.
- **Out of Scope**: Automating Google OAuth login/account switching inside Antigravity binary, running an embedded headless WhatsApp Web/Baileys browser session inside the extension host, or building a standalone remote web server (Option B).
