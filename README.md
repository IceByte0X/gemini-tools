<p align="center">
  <img src="docs/app-icon.png" alt="Gemini Tools Icon" width="128" />
</p>

<h1 align="center">Gemini Tools</h1>

<p align="center">
  macOS Google Gemini 桌面端 &amp; Gemini CLI 多账号管理、登录代理修复与中转站工作台<br/>
  Native macOS multi-account manager, <code>curl code 35</code> login fixer, and API relay hub for Google Gemini Desktop &amp; CLI.<br/>
  <a href="./README.en.md">English README</a> · <a href="https://github.com/IceByte0X/gemini-tools/releases">下载 Release 安装包 (.dmg)</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/macOS-13%2B-4285F4?style=flat-square" alt="macOS 13+" />
  <img src="https://img.shields.io/badge/Node.js-18%2B%20Zero%20Deps-34A853?style=flat-square" alt="Node 18+ Zero Deps" />
  <img src="https://img.shields.io/badge/UI-Swift%20Cocoa%20%2B%20WKWebView-FBBC05?style=flat-square" alt="Swift Cocoa" />
  <img src="https://img.shields.io/badge/License-MIT-EA4335?style=flat-square" alt="MIT License" />
</p>

---

## 界面预览

| 日间晴空模式 | Gemini 暗夜模式 |
| :---: | :---: |
| ![日间控制台](docs/screenshots/dashboard-day.png) | ![暗夜控制台](docs/screenshots/dashboard-dark.png) |

| 三合一添加账号弹窗（OAuth / Refresh Token / 数据库导入） | 中转站与可配置推广位 |
| :---: | :---: |
| ![添加账号弹窗](docs/screenshots/add-account-modal.png) | ![中转站与广告位](docs/screenshots/relay-hub.png) |

---

## 为什么做这个工具

### 1. 根治 macOS `Gemini.app`「Chrome 点完登录但客户端无反应」（`curl code 35`）

在同时使用 Clash Verge / 代理工具与 Tailscale（或 IPv6 未进 TUN）的 macOS 环境下，Google 官方 `Gemini.app` 经常在 Chrome 跳转回 `localhost` 显示「你已登录」后客户端却毫无反应。

排查 `Gemini.app` 日志（`~/Library/Caches/com.google.GeminiMacOS/Logs/diagnostic*.log`）与底层网络栈后确认：

- `Gemini.app` 内置的 C++ `argo` 网络库自带 macOS 系统代理解析器（`CFNetworkCopyProxiesForURL`），但正式版将开关 **`EnableProxyResolver` 默认设为了 `false`**。
- 当开关关闭时，`curl_api.cc` 会显式对 `libcurl` 设置 `CURLOPT_NOPROXY = "*"`，导致哪怕手动注入 `HTTP_PROXY` / `HTTPS_PROXY` 环境变量也会被完全忽略，换取 OAuth Token 时强行直连原始 IPv6 触发 `Unsupported curl code 35`（TLS 握手中断）。

**Gemini Tools 的原生修复方式**：自动向 `Gemini.app` 官方配置路径写入 `sys_preferences.json`：

```json
{
  "EnableProxyResolver": true
}
```

开启后 `Gemini.app` 启动日志会输出 `Enabling proxy resolver`，通过 macOS 系统代理（如 `127.0.0.1:7897`）完成 OAuth 换取 Token 与后续请求，从 Dock 直接启动同样生效。

---

## 核心功能

- **Computer Use（Mac 后台接管）一键解锁（v1.3.0+）**
  - 一键将 `Gemini.app` 单独切换为英文（`defaults write com.google.GeminiMacOS AppleLanguages -array "en"`），解决中文系统下设置里不显示 `Computer use` 开关的问题，并支持一键还原跟随系统与一键重启 `Gemini.app`（切号时自动保留英文设定，不会回退中文）。
  - 联动展示 `EnableProxyResolver: true` 代理体检状态与美/日/印/韩多账号秒切状态，内置 macOS「隐私与安全性 → 录屏 / 辅助功能」直达按钮和三步解锁引导。
- **Gemini 桌面端多账号秒切（`/Applications/Gemini.app`）**
  - 为每个 Google AI Pro / Ultra / Workspace 账号建立独立加密目录快照（`Application Support`、`HTTPStorages`、`WebKit`、`Preferences`）。
  - **绝不修改或删除 macOS Keychain（`Gemini Safe Storage`）**，切回任意已绑定账号均可直接解密免重登。
  - 顶部 macOS 状态栏提供紧凑切号图标，关闭主窗口后仍可一键下拉切换账号。
- **三合一添加账号弹窗**
  - **OAuth 授权**：支持个人账号与企业/GCP 分类、独立代理节点与严格代理模式开关，启动本地回调服务生成可复制的 Google OAuth 链接，完成授权后自动换取 Token 并同步建档。
  - **Refresh Token 导入**：支持单条或批量 `1//...` Refresh Token 通过指定代理校验并拉取邮箱，支持以 `--refresh_token=` 拉起桌面端。
  - **从数据库导入**：支持一键捕获当前已登录的 `Gemini.app`、只读勾选导入本地 `Antigravity Tools` 账号名录（绝不复制原 Token）、捕获 `~/.gemini` 以及 JSON 名录导入导出。
- **Gemini CLI 多账号管理与单账号额度刷新（`~/.gemini`）**
  - 管理多套 `~/.gemini/oauth_creds.json` 与 `google_accounts.json` 快照，支持后台自动刷新与点击即切，无需重启终端。
  - 每张桌面端与 CLI 账号卡片均提供独立「刷额度」按钮，针对已关联 OAuth 的账号实时拉取 Google Code Assist 模型剩余百分比（如 `2.5-pro` / `2.5-flash`）与重置倒计时。
- **GitHub Releases 自动检测更新与一键热更新（v1.2.0+）**
  - 启动时静默检查 GitHub Releases 最新版本，顶部 HUD 与 macOS 菜单栏均支持手动「检查更新」。
  - 发现新版本后支持应用内一键下载 `.zip`、校验 `SHA256SUMS.txt` 与签名并热替换 `/Applications/Gemini Tools.app`，本地 `~/.gemini_tools` 账号库与设置零丢失。
- **登录体检与网络管道视图（Warp-Pipe Network Doctor）**
  - 实时探测 `EnableProxyResolver` 状态、Clash 系统代理、Tailscale DNS 抢占、直连 IPv6 `curl 35` 与 `gemini.google.com` 连通性，并提供全部可逆的一键修复选项。
- **中转站与可配置推广位**
  - 内置可自定义的合作中转推广横幅与预留广告位，可在界面中直接编辑标题、文案、优惠码、邀请链接与默认 Base URL。
  - 支持 API Key 密钥管理、实时额度查询（兼容 One-API / New-API `/api/usage/token` 与 OpenAI Billing 接口）及 `/v1/models` 模型检索。
  - 支持将中转配置一键同步至 **Gemini CLI**（`~/.gemini/.env`）、**Claude Code**（`~/.claude/settings.json`）与 **Codex**（`~/.codex/config.toml` & `auth.json`），写入前自动备份原文件。
- **Google 四色 × 复古街机界面**
  - 融合新版 Google 四色 Gemini 视觉与复古街机控制台交互，支持日间晴空 / Gemini 暗夜双主题、像素字 / 清晰体切换、Web Audio 8-bit 音效与离线字体打包。

---

## 快速开始

### 方式一：直接下载 Release 安装包（推荐）

前往 [GitHub Releases](https://github.com/IceByte0X/gemini-tools/releases) 下载最新版 `Gemini-Tools-v1.3.0-macOS-arm64.dmg`，打开后将 **Gemini Tools.app** 拖入 **Applications** 即可（安装 `v1.2.0` 及以上版本后，后续发布新版本均可在应用内自动收到提示并一键升级）。

> 由于开源构建采用本地 ad-hoc 签名（未经过 Apple 公证），首次打开如遇到系统安全提示，在终端执行一次即可：
> ```bash
> xattr -dr com.apple.quarantine "/Applications/Gemini Tools.app"
> ```

### 方式二：从源码构建安装

#### 环境要求

- macOS 13+（Apple Silicon 或 Intel）
- Node.js 18+（零第三方 npm 依赖）
- Xcode Command Line Tools（用于编译原生 Swift 桌面壳：`xcode-select --install`）

#### 构建并安装为原生 macOS 应用

```bash
git clone https://github.com/IceByte0X/gemini-tools.git
cd gemini-tools
chmod +x build-app.sh start-tools.sh
./build-app.sh --install
```

如需打包 `.dmg` 与 `.zip` 安装包到 `dist/`：

```bash
./build-app.sh --dmg
```

### 仅运行本地 Web 控制台

```bash
npm start
# 打开 http://127.0.0.1:18460
```

### 运行隔离测试套件

所有单测都在临时 `GEMINI_TOOLS_TEST_HOME` 沙盒目录中执行，不会修改本机任何真实数据：

```bash
npm test
```

---

## 目录结构

```text
gemini-tools/
├── server.mjs           # 零依赖 Node.js 本地服务 (127.0.0.1:18460)
├── test.mjs             # 隔离沙盒单元测试与 HTTP API 测试套件
├── build-app.sh         # 生成图标、编译 Swift 原生壳、打包并 ad-hoc 签名
├── start-tools.sh       # 命令行启动后端脚本
├── macos/
│   ├── main.swift       # Cocoa 窗口、WKWebView、启动闪屏与菜单栏快捷切号
│   └── make_icon.swift  # CoreGraphics 矢量四色 Gemini × 金币角标图标生成器
└── public/
    ├── index.html       # 单页控制台结构与 16x16 像素 SVG 精灵表
    ├── styles.css       # Google 四色 × 街机控制台双主题样式
    ├── app.js           # 前端交互、OAuth 轮询、Web Audio 音效与粒子系统
    └── assets/          # 离线像素字体与动图资源
```

---

## 隐私与安全说明

- **100% 本地运行**：后端仅监听 `127.0.0.1:18460`，不向任何第三方遥测服务器上传账号或凭证。
- **本地隔离存储**：配置、账号快照与配置备份均保存在 `~/.gemini_tools/`（目录权限 `0700`，敏感文件权限 `0600`）。
- **不触碰 Keychain**：切换 `Gemini.app` 账号期间从不读取、导出或删除系统钥匙串中的加密密钥。
- **不硬编码凭据**：OAuth 客户端参数在运行时从本机已安装的开源 `@google/gemini-cli` 动态读取，源码仓库不包含任何密钥或个人账号信息。

---

## 致谢

- 界面风格致敬 **LLM Hub** 复古街机控制台与 **Antigravity Tools** 多账号工作流设计。
- 内置离线字体：[Fusion Pixel Font](https://github.com/TakWolf/fusion-pixel-font)（SIL OFL 1.1）与 [Press Start 2P](https://fonts.google.com/specimen/Press+Start+2P)（SIL OFL 1.1）。

## License

[MIT](./LICENSE)
