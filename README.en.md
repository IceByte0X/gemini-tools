<p align="center">
  <img src="docs/app-icon.png" alt="Gemini Tools Icon" width="128" />
</p>

<h1 align="center">Gemini Tools</h1>

<p align="center">
  <strong>Native macOS Multi-Account Switcher, <code>curl code 35</code> Login Fixer &amp; API Relay Hub for Google Gemini Desktop &amp; CLI</strong><br/>
  <a href="./README.md">中文文档</a> · <a href="https://github.com/IceByte0X/gemini-tools/releases">Download Releases (.dmg)</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/macOS-13%2B-4285F4?style=flat-square" alt="macOS 13+" />
  <img src="https://img.shields.io/badge/Node.js-18%2B%20Zero%20Deps-34A853?style=flat-square" alt="Node 18+ Zero Deps" />
  <img src="https://img.shields.io/badge/UI-Swift%20Cocoa%20%2B%20WKWebView-FBBC05?style=flat-square" alt="Swift Cocoa" />
  <img src="https://img.shields.io/badge/License-MIT-EA4335?style=flat-square" alt="MIT License" />
</p>

---

## Screenshots

| Daylight Console | Gemini Dark Mode |
| :---: | :---: |
| ![Daylight Dashboard](docs/screenshots/dashboard-day.png) | ![Dark Dashboard](docs/screenshots/dashboard-dark.png) |

| 3-in-1 Account Onboarding | Relay Hub & Configurable Sponsor Slots |
| :---: | :---: |
| ![Add Account Modal](docs/screenshots/add-account-modal.png) | ![Relay Hub](docs/screenshots/relay-hub.png) |

---

## Why This Exists: Fixing macOS `Gemini.app` Login (`curl code 35`)

When running macOS `Gemini.app` alongside Clash Verge / proxy tools and Tailscale (or split IPv6 routing), clicking Sign In opens Chrome, completes Google OAuth, redirects to `localhost` showing **"You're signed in"**, yet the Gemini desktop client silently stays logged out.

Inspecting `~/Library/Caches/com.google.GeminiMacOS/Logs/diagnostic*.log` reveals why:

1. `Gemini.app`'s embedded C++ `argo` stack (`curl_api.cc`) includes native macOS system proxy resolution (`CFNetworkCopyProxiesForURL`), but ships with **`EnableProxyResolver` disabled by default** in production.
2. When disabled, `curl_api.cc` sets `CURLOPT_NOPROXY = "*"`, causing embedded `libcurl` to ignore all `HTTP_PROXY` / `HTTPS_PROXY` environment variables and attempt raw direct IPv6 connections to `www.googleapis.com/oauth2/v4/token`, failing with `Unsupported curl code 35` (`CURLE_SSL_CONNECT_ERROR`).

**Native Fix**: Gemini Tools writes `{"EnableProxyResolver": true}` to `~/Library/Application Support/com.google.GeminiMacOS/sys_preferences.json`, enabling `Gemini.app`'s own `ProxyResolverImpl` so OAuth token exchange and runtime traffic follow your macOS system proxy cleanly—even when launched directly from the Dock.

---

## Features

- **One-Click Gemini Computer Use Unlocker for macOS (v1.3.0+)**: Toggles `Gemini.app` alone to English (`defaults write com.google.GeminiMacOS AppleLanguages -array "en"`) so the `Computer use` switch appears on Chinese/non-English macOS systems—with one-click revert to system language, proxy-guarded `Gemini.app` restart, preserved English override across account switches, direct macOS Screen Recording & Accessibility Settings buttons, and a 3-step launch checklist.
- **Gemini Desktop Multi-Account Vault (`/Applications/Gemini.app`)**: Snapshots isolated per-account disk state (`Application Support`, `HTTPStorages`, `WebKit`, `Preferences`) without ever reading or modifying macOS Keychain (`Gemini Safe Storage`), allowing instant re-login-free switching from the UI or the compact macOS menu bar switcher.
- **3-in-1 Account Onboarding**:
  - **OAuth 2.0**: Personal / Enterprise account classification, per-flow proxy node & strict proxy mode toggle, local loopback callback listener with copyable Google authorization URL.
  - **Refresh Token**: Single or batch `1//...` token import & verification via selected proxy, plus optional `--refresh_token=` desktop bootstrap.
  - **Local / Database Import**: One-click capture of currently signed-in `Gemini.app`, read-only metadata checklist import from Antigravity Tools (no token copying), `~/.gemini` capture, and JSON directory backup/restore.
- **Gemini CLI Vault & Per-Account Quota Refresh (`~/.gemini`)**: Instant switching of `~/.gemini/oauth_creds.json` and `google_accounts.json` with zero terminal restarts, plus a dedicated per-account quota refresh button on every Desktop & CLI card displaying live model remaining percentages (`2.5-pro`, `2.5-flash`) and reset countdowns for OAuth-linked accounts.
- **Built-in GitHub Releases Auto-Updater (v1.2.0+)**: Silently checks GitHub Releases on launch, highlights new releases in the HUD and macOS menu bar, and performs one-click in-app updates with `SHA256SUMS.txt` & `codesign` verification while preserving `~/.gemini_tools/`.
- **Warp-Pipe Network Doctor**: Live checks for `EnableProxyResolver`, Clash system proxy, Tailscale DNS precedence, IPv6 `curl 35`, and `gemini.google.com` TLS health, with reversible one-click fixes and a built-in diagnostic log viewer.
- **Relay Hub & Customizable Ad/Sponsor Slots**: Save multiple OpenAI / One-API / New-API compatible relay keys, query live remaining quota & `/v1/models`, sync local configs for **Gemini CLI**, **Claude Code**, and **Codex** (with automatic backups), and configure custom sponsor banners or reserved partner slots right from the UI.

---

## Install

### Option 1: Prebuilt `.dmg` (Recommended)

Download `Gemini-Tools-v1.3.0-macOS-arm64.dmg` from [GitHub Releases](https://github.com/IceByte0X/gemini-tools/releases), open it, and drag **Gemini Tools.app** into **Applications**. Starting with `v1.2.0`, future updates notify you automatically inside the app with one-click installation.

> Because the bundle is ad-hoc signed rather than Apple-notarized, macOS Gatekeeper may warn on first launch. Run once if needed:
> ```bash
> xattr -dr com.apple.quarantine "/Applications/Gemini Tools.app"
> ```

### Option 2: Build from Source

Requires macOS 13+, Node.js 18+ (zero runtime dependencies), and Xcode Command Line Tools (`xcode-select --install`).

```bash
git clone https://github.com/IceByte0X/gemini-tools.git
cd gemini-tools
chmod +x build-app.sh start-tools.sh
./build-app.sh --install
```

Package a clean `.dmg` and `.zip` into `dist/`:

```bash
./build-app.sh --dmg
```

Run the isolated test suite (runs against a temporary `GEMINI_TOOLS_TEST_HOME` sandbox):

```bash
npm test
```

---

## Security & Privacy

- Listens strictly on `127.0.0.1:18460`; zero external telemetry.
- Local vaults and backups are stored under `~/.gemini_tools/` (`0700` dirs, `0600` files).
- Never accesses, exports, or deletes macOS Keychain items.
- Contains zero hardcoded OAuth secrets or personal account credentials.

## Credits & License

- Visual inspiration from **LLM Hub** retro arcade UI and **Antigravity Tools** multi-account workflow.
- Bundled offline fonts: [Fusion Pixel Font](https://github.com/TakWolf/fusion-pixel-font) (SIL OFL 1.1) and [Press Start 2P](https://fonts.google.com/specimen/Press+Start+2P) (SIL OFL 1.1).
- Released under the [MIT License](./LICENSE).
