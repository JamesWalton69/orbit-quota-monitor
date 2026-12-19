# Antigravity Multi-ID Quota — Project Constitution

## 1. Core Architectural Principles
- **Local-First, Zero Public OAuth Abuse**: All quota telemetry MUST be sourced locally from the running Antigravity Language Server (`127.0.0.1` + ephemeral CSRF token) and cached locally. Never call `daily-cloudcode-pa.googleapis.com` directly using third-party OAuth tokens.
- **Host / Webview Separation**:
  - `src/` contains the VS Code Extension Host (Node.js / TypeScript `strict: true`, compiling to `out/`).
  - `webview-ui/` contains the bundled React + TypeScript + Tailwind CSS v4 + BoardUI application, compiling to `media/webview/`.
  - State updates flow from Extension Host to Webviews via typed `postMessage` payloads (`stateUpdate`), preserving client UI state (active tab, search, filters, scroll) across polling cycles.
- **Design System Discipline**:
  - Use installed BoardUI components (`@/components/base/*`, `@/components/application/*`) and semantic tokens (`text-text-primary`, `bg-background-primary-default`, `border-border-button-default`).
  - Use `@remixicon/react` consistently for line icons; eliminate decorative emojis in UI labels.
  - Enforce Apple HIG 5-Lens standards (WCAG AA contrast `>= 4.5:1` / `>= 3:1`, `>= 28x28px` desktop hit targets, `tabular-nums`, keyboard accessibility, `prefers-reduced-motion`).

## 2. Code & Reliability Standards
- Strict TypeScript (`strict: true`, no implicit `any` in new interfaces/messages).
- No shell-interpolated `child_process.exec` calls where `execFile(..., { shell: false })` works.
- Windows process discovery must use PowerShell `Get-CimInstance Win32_Process` (not deprecated `wmic`) with clean timeout bounds.
- All configuration keys declared in `package.json` must be either wired into runtime behavior or pruned/documented accurately.

## 3. Security & Privacy Standards
- **Secrets Hygiene**: Telegram Bot Tokens, WhatsApp Cloud Access Tokens, and Custom Bridge API keys MUST live exclusively in `vscode.SecretStorage` (OS keychain) — never in `settings.json`, `globalState`, logs, or echoed back into Webview state (expose only boolean `configured` flags).
- **Webview Hardening**: Enforce strict Content Security Policy (`default-src 'none'`, script `'nonce-<random>'`, no inline event handlers), validate all incoming `webview.onDidReceiveMessage` payloads, and never use `dangerouslySetInnerHTML`.
- **Egress / SSRF Controls**: Lock Telegram calls to `https://api.telegram.org` and Meta WhatsApp Cloud calls to `https://graph.facebook.com`; validate custom WhatsApp bridge URLs (HTTPS or explicit loopback `127.0.0.1`/`localhost` only, block link-local/cloud metadata `169.254.169.254`, disable redirects, enforce timeouts).

## 4. Quality & Verification Gates
- `npm run compile` (extension host TypeScript) MUST pass with zero errors.
- `webview-ui` Vite production build + TypeScript check MUST pass with zero errors.
- Unit tests (`node --test` / Node test runner on compiled logic) MUST verify:
  - 5-hour vs. Weekly window classification
  - `<= 60m` Reset Radar filtering and sorting
  - Reset History logging & 24h sparkline wipe preservation
  - Notification state transitions (including `<= 60m` radar, depleted, restored, cooldown/anti-spam)
  - URL/SSRF validation for WhatsApp bridge & Telegram/WhatsApp payload formatting.
