#!/usr/bin/env node
/**
 * Gemini Tools (Gemini 多账号管理与网络护航工作台)
 * Zero-dependency macOS account switcher & login-network doctor for:
 *   1) Google Gemini Desktop Client (/Applications/Gemini.app - com.google.GeminiMacOS)
 *   2) Gemini CLI (~/.gemini/oauth_creds.json + google_accounts.json)
 * Plus read-only account directory import from Antigravity Tools (~/.antigravity_tools/accounts.json).
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

const PORT = Number(process.env.GEMINI_TOOLS_PORT || 18460);
const HOST = '127.0.0.1';
export const APP_VERSION = '1.3.0';
const GITHUB_REPO = 'IceByte0X/gemini-tools';
let cachedUpdateCheck = { at: 0, data: null };

const HOME = process.env.GEMINI_TOOLS_TEST_HOME || os.homedir();
const TOOLS_HOME = path.join(HOME, '.gemini_tools');
const CONFIG_PATH = path.join(TOOLS_HOME, 'config.json');
const DESKTOP_VAULT_DIR = path.join(TOOLS_HOME, 'desktop_vault');
const CLI_VAULT_DIR = path.join(TOOLS_HOME, 'cli_vault');
const BACKUPS_DIR = path.join(TOOLS_HOME, 'backups');

const GEMINI_APP = '/Applications/Gemini.app';
const GEMINI_BIN = path.join(GEMINI_APP, 'Contents/MacOS/Gemini');
const GEMINI_LAUNCHER_BIN = path.join(
  GEMINI_APP,
  'Contents/Helpers/GeminiAppLauncher.app/Contents/MacOS/GeminiAppLauncher'
);
const GEMINI_BUNDLE_ID = 'com.google.GeminiMacOS';
const GEMINI_SHARED_DOMAIN = 'com.google.GeminiMacOS.shareddata';

const GEMINI_APP_SUPPORT = path.join(HOME, 'Library/Application Support/com.google.GeminiMacOS');
const GEMINI_SYS_PREFS = path.join(GEMINI_APP_SUPPORT, 'sys_preferences.json');
const GEMINI_HTTP_STORAGES = path.join(HOME, 'Library/HTTPStorages/com.google.GeminiMacOS');
const GEMINI_WEBKIT = path.join(HOME, 'Library/WebKit/com.google.GeminiMacOS');
const GEMINI_GROUP_PREFS = path.join(
  HOME,
  'Library/Group Containers/group.com.google.gemini/Library/Preferences/group.com.google.gemini.plist'
);
const GEMINI_LOGS_DIR = path.join(HOME, 'Library/Caches/com.google.GeminiMacOS/Logs');

const GEMINI_CLI_DIR = path.join(HOME, '.gemini');
const GEMINI_CLI_OAUTH = path.join(GEMINI_CLI_DIR, 'oauth_creds.json');
const GEMINI_CLI_ACCOUNTS = path.join(GEMINI_CLI_DIR, 'google_accounts.json');

const AGY_TOOLS_DIR = path.join(HOME, '.antigravity_tools');
const AGY_ACCOUNTS_INDEX = path.join(AGY_TOOLS_DIR, 'accounts.json');
const AGY_ACCOUNTS_DIR = path.join(AGY_TOOLS_DIR, 'accounts');

const PALETTE = ['#4285f4', '#34a853', '#fbbc05', '#ea4335', '#1a73e8', '#0f9d58', '#f59e0b', '#0891b2'];

let operationLock = false;
const activeOAuthSessions = new Map();

function defaultRelayConfig() {
  return {
    sponsor: {
      enabled: true,
      logoText: '{GT}',
      logoColor: '#4285f4',
      name: '合作中转站（广告位预留）',
      badge: '官方合作中转',
      description:
        '支持 Gemini 2.5 Pro、Claude、OpenAI、Codex 等主流大模型高稳定 API 接入，一键同步至 Gemini CLI、Claude Code、Codex 本地配置。点击右上角「配置广告位」即可替换成你的专属推广中转站、返佣链接与折扣文案。',
      ctaText: '立即查看',
      ctaUrl: 'https://ai.google.dev/',
      defaultBaseUrl: 'https://api.openai.com',
      promoCode: 'GEMINITOOLS'
    },
    extraAds: [
      {
        id: 'ad-slot-1',
        enabled: true,
        tag: '预留广告位 #1',
        title: '高性价比 Gemini / Claude 中转推广位',
        desc: '支持自定义标题、邀请链接、优惠码与主题色，方便接入自有中转站或合作推广返佣。',
        url: '',
        color: '#34a853'
      },
      {
        id: 'ad-slot-2',
        enabled: true,
        tag: '预留广告位 #2',
        title: '专线代理 / 开发者工具推广位',
        desc: '支持展示代理专线、云主机或 AI 工具合作伙伴，在「配置广告位」弹窗中随时编辑或隐藏。',
        url: '',
        color: '#fbbc05'
      }
    ],
    keys: [],
    activeKeyId: null
  };
}

function ensureDirs() {
  for (const d of [TOOLS_HOME, DESKTOP_VAULT_DIR, CLI_VAULT_DIR, BACKUPS_DIR]) {
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  }
}

function defaultConfig() {
  return {
    version: 1,
    activeDesktopSlotId: null,
    activeCliSlotId: null,
    proxy: {
      mode: 'auto', // 'auto' | 'custom' | 'direct'
      customUrl: 'http://127.0.0.1:7897',
      noProxy: '127.0.0.1,localhost,::1',
      strictMode: true,
      nodes: []
    },
    desktopSlots: [],
    cliSlots: [],
    relay: defaultRelayConfig()
  };
}

export function loadConfig() {
  ensureDirs();
  if (!fs.existsSync(CONFIG_PATH)) {
    const cfg = defaultConfig();
    saveConfig(cfg);
    return cfg;
  }
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    const def = defaultConfig();
    const defRelay = defaultRelayConfig();
    const parsedRelay = parsed?.relay || {};
    return {
      version: 1,
      activeDesktopSlotId: parsed.activeDesktopSlotId || null,
      activeCliSlotId: parsed.activeCliSlotId || null,
      proxy: {
        mode: ['auto', 'custom', 'direct'].includes(parsed?.proxy?.mode) ? parsed.proxy.mode : def.proxy.mode,
        customUrl: typeof parsed?.proxy?.customUrl === 'string' && parsed.proxy.customUrl.trim()
          ? parsed.proxy.customUrl.trim()
          : def.proxy.customUrl,
        noProxy: typeof parsed?.proxy?.noProxy === 'string' && parsed.proxy.noProxy.trim()
          ? parsed.proxy.noProxy.trim()
          : def.proxy.noProxy,
        strictMode: typeof parsed?.proxy?.strictMode === 'boolean' ? parsed.proxy.strictMode : true,
        nodes: Array.isArray(parsed?.proxy?.nodes) ? parsed.proxy.nodes : []
      },
      desktopSlots: Array.isArray(parsed.desktopSlots) ? parsed.desktopSlots : [],
      cliSlots: Array.isArray(parsed.cliSlots) ? parsed.cliSlots : [],
      relay: {
        sponsor: { ...defRelay.sponsor, ...(parsedRelay.sponsor || {}) },
        extraAds: Array.isArray(parsedRelay.extraAds) ? parsedRelay.extraAds : defRelay.extraAds,
        keys: Array.isArray(parsedRelay.keys) ? parsedRelay.keys : [],
        activeKeyId: parsedRelay.activeKeyId || null
      }
    };
  } catch {
    const cfg = defaultConfig();
    saveConfig(cfg);
    return cfg;
  }
}

export function saveConfig(cfg) {
  ensureDirs();
  const tmp = `${CONFIG_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, CONFIG_PATH);
}

function slugId(prefix = 'acc') {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

function pickColor(index) {
  return PALETTE[index % PALETTE.length];
}

function safeRm(target) {
  if (fs.existsSync(target)) {
    fs.rmSync(target, { recursive: true, force: true });
  }
}

function dirSizeAndCount(dir) {
  let bytes = 0;
  let files = 0;
  if (!fs.existsSync(dir)) return { bytes, files };
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
      } else if (ent.isFile()) {
        try {
          bytes += fs.statSync(full).size;
          files += 1;
        } catch {
          // ignore
        }
      }
    }
  }
  return { bytes, files };
}

function copyDirClean(src, dst) {
  safeRm(dst);
  if (!fs.existsSync(src)) return false;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, {
    recursive: true,
    force: true,
    filter: (sourcePath) => {
      const base = path.basename(sourcePath);
      // Skip transient lock files or UNIX sockets
      if (base === 'flockfile' || base.endsWith('.sock') || base.endsWith('.lock')) return false;
      try {
        const st = fs.lstatSync(sourcePath);
        if (st.isSocket() || st.isFIFO()) return false;
      } catch {
        return false;
      }
      return true;
    }
  });
  return true;
}

export function inspectAppSupportAuthFiles(appSupportDir = GEMINI_APP_SUPPORT) {
  const authFiles = [];
  let hasAccountConfig = false;
  if (!fs.existsSync(appSupportDir)) {
    return { hasAuth: false, hasAccountConfig: false, authFiles: [] };
  }
  const stack = [appSupportDir];
  while (stack.length) {
    const cur = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      const rel = path.relative(appSupportDir, full);
      if (ent.isDirectory()) {
        // Keep search shallow enough to stay instant
        if (rel.split(path.sep).length <= 3) stack.push(full);
      } else if (ent.isFile()) {
        const lower = ent.name.toLowerCase();
        if (lower === 'account_config' || lower.startsWith('account_config')) {
          hasAccountConfig = true;
          authFiles.push(rel);
        } else if (lower === 'auth' || lower.startsWith('auth_') || lower.includes('credential')) {
          authFiles.push(rel);
        }
      }
    }
  }
  return {
    hasAuth: hasAccountConfig || authFiles.length > 0,
    hasAccountConfig,
    authFiles: authFiles.sort()
  };
}

export function parseGeminiDiagnosticLog(text) {
  const lines = String(text || '').split(/\r?\n/);
  let version = null;
  let updateAvailable = null;
  let lastAuthStatus = 'unknown';
  let activeUserAlias = null;
  let lastOAuthError = null;
  let curlCode35Detected = false;
  let oauthSucceeded = false;
  let callbackReceived = false;
  let proxyResolverEnabled = false;
  const recentAuthLines = [];

  for (const line of lines) {
    if (!line.trim()) continue;
    const verMatch = line.match(/App launched: version=([^\s]+)/);
    if (verMatch) version = verMatch[1];

    const updMatch = line.match(/Update available:\s*([^\s]+)/);
    if (updMatch) updateAvailable = updMatch[1];

    if (
      line.includes('Enabling proxy resolver') ||
      line.includes('enable_proxy_resolver=1') ||
      line.includes('enable_proxy_resolver=true')
    ) {
      proxyResolverEnabled = true;
    }

    if (line.includes('Accepted client-') || line.includes('Exchanging authorization code')) {
      callbackReceived = true;
    }
    if (line.includes('Unsupported curl code 35')) {
      curlCode35Detected = true;
      lastOAuthError = 'curl code 35 (Gemini 默认关闭 EnableProxyResolver 并强制 libcurl NOPROXY="*"，忽略代理直连 IPv6 导致 TLS 中断)';
    }
    if (line.includes('Failed to exchange auth code')) {
      if (!lastOAuthError) lastOAuthError = '授权码换取 Token 失败（NETWORK_TRANSPORT_ERROR）';
    }
    const activeMatch = line.match(/Active account set to '([^']+)'/);
    if (activeMatch) {
      activeUserAlias = activeMatch[1];
      lastAuthStatus = 'signed_in';
    }
    if (line.includes('Active account set to none') || line.includes('signinStatus=noActiveAccount')) {
      if (lastAuthStatus !== 'signed_in') lastAuthStatus = 'signed_out';
    }
    if (line.includes('Stored credential successfully')) {
      oauthSucceeded = true;
      lastAuthStatus = 'signed_in';
      lastOAuthError = null;
    }
    if (
      line.includes('oauth_') ||
      line.includes('account_manager') ||
      line.includes('account_context') ||
      line.includes('curl_api') ||
      line.includes('AuthCoordinator') ||
      line.includes('UserServiceImpl') ||
      line.includes('handleOAuthFailure')
    ) {
      recentAuthLines.push(line);
    }
  }

  return {
    version,
    updateAvailable,
    lastAuthStatus,
    activeUserAlias,
    callbackReceived,
    curlCode35Detected,
    oauthSucceeded,
    proxyResolverEnabled,
    lastOAuthError,
    recentAuthLines: recentAuthLines.slice(-25)
  };
}

export function readGeminiSysPreferences(filePath = GEMINI_SYS_PREFS) {
  if (!fs.existsSync(filePath)) {
    return { exists: false, enableProxyResolver: false, directConnection: false, raw: {} };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return {
      exists: true,
      enableProxyResolver: raw?.EnableProxyResolver === true,
      directConnection: raw?.DirectConnection === true,
      raw: raw && typeof raw === 'object' ? raw : {}
    };
  } catch {
    return { exists: true, enableProxyResolver: false, directConnection: false, raw: {} };
  }
}

export async function syncGeminiProxyResolver(enable, filePath = GEMINI_SYS_PREFS) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  let obj = {};
  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) obj = parsed;
    } catch {
      obj = {};
    }
  }
  obj.EnableProxyResolver = Boolean(enable);
  if (enable && obj.DirectConnection === true) {
    delete obj.DirectConnection;
  }
  fs.writeFileSync(filePath, `${JSON.stringify(obj, null, 2)}\n`, 'utf8');

  // Belt-and-suspenders: also align Gemini's NSUserDefaults flag (skip during isolated unit tests)
  if (!process.env.GEMINI_TOOLS_TEST_HOME) {
    const hex = Buffer.from(JSON.stringify({ defaultValue: { _0: Boolean(enable) } }), 'utf8').toString('hex');
    await execSafe('/usr/bin/defaults', ['write', GEMINI_BUNDLE_ID, 'app_enableProxyResolver', '-data', hex], 3000);
  }
  return readGeminiSysPreferences(filePath);
}

function readLatestDiagnosticLog() {
  if (!fs.existsSync(GEMINI_LOGS_DIR)) {
    return { exists: false, file: null, parsed: parseGeminiDiagnosticLog('') };
  }
  const files = fs
    .readdirSync(GEMINI_LOGS_DIR)
    .filter((f) => f.startsWith('diagnostic') && f.endsWith('.log'))
    .map((f) => {
      const full = path.join(GEMINI_LOGS_DIR, f);
      return { name: f, full, mtime: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);

  if (!files.length) {
    return { exists: false, file: null, parsed: parseGeminiDiagnosticLog('') };
  }
  const latest = files[0];
  let content = '';
  try {
    content = fs.readFileSync(latest.full, 'utf8');
  } catch {
    content = '';
  }
  return {
    exists: true,
    file: latest.full,
    fileName: latest.name,
    updatedAt: new Date(latest.mtime).toISOString(),
    parsed: parseGeminiDiagnosticLog(content),
    tail: content.split(/\r?\n/).slice(-80).join('\n')
  };
}

async function execSafe(bin, args, timeout = 8000, env = undefined) {
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      timeout,
      maxBuffer: 4 * 1024 * 1024,
      env: env || process.env
    });
    return { ok: true, code: 0, stdout: stdout || '', stderr: stderr || '' };
  } catch (err) {
    return {
      ok: false,
      code: typeof err.code === 'number' ? err.code : 1,
      stdout: err.stdout || '',
      stderr: err.stderr || err.message || ''
    };
  }
}

export function parseScutilProxy(text) {
  const getVal = (key) => {
    const m = String(text || '').match(new RegExp(`\\b${key}\\s*:\\s*([^\\n]+)`));
    return m ? m[1].trim() : null;
  };
  const httpEnabled = getVal('HTTPEnable') === '1';
  const httpHost = getVal('HTTPProxy');
  const httpPort = getVal('HTTPPort');
  const httpsEnabled = getVal('HTTPSEnable') === '1';
  const httpsHost = getVal('HTTPSProxy');
  const httpsPort = getVal('HTTPSPort');
  const socksEnabled = getVal('SOCKSEnable') === '1';
  const socksHost = getVal('SOCKSProxy');
  const socksPort = getVal('SOCKSPort');

  let recommendedHttpProxy = null;
  if (httpEnabled && httpHost && httpPort) {
    recommendedHttpProxy = `http://${httpHost}:${httpPort}`;
  } else if (httpsEnabled && httpsHost && httpsPort) {
    // Note: macOS HTTPSProxy points to a plaintext HTTP CONNECT proxy (e.g. Clash mixed-port),
    // so the scheme MUST be http://, never https://.
    recommendedHttpProxy = `http://${httpsHost}:${httpsPort}`;
  }

  return {
    httpEnabled,
    httpHost,
    httpPort,
    httpsEnabled,
    httpsHost,
    httpsPort,
    socksEnabled,
    socksHost,
    socksPort,
    recommendedHttpProxy
  };
}

async function detectSystemProxy() {
  const res = await execSafe('/usr/sbin/scutil', ['--proxy'], 3000);
  if (!res.ok) return parseScutilProxy('');
  return parseScutilProxy(res.stdout);
}

async function resolveEffectiveProxy(cfg) {
  const sys = await detectSystemProxy();
  if (cfg.proxy.mode === 'direct') {
    return { enabled: false, url: null, source: 'direct', noProxy: cfg.proxy.noProxy, systemProxy: sys };
  }
  if (cfg.proxy.mode === 'custom') {
    return {
      enabled: Boolean(cfg.proxy.customUrl),
      url: cfg.proxy.customUrl,
      source: 'custom',
      noProxy: cfg.proxy.noProxy,
      systemProxy: sys
    };
  }
  // auto
  const url = sys.recommendedHttpProxy || cfg.proxy.customUrl || null;
  return {
    enabled: Boolean(url),
    url,
    source: sys.recommendedHttpProxy ? 'system_auto' : 'fallback_custom',
    noProxy: cfg.proxy.noProxy,
    systemProxy: sys
  };
}

function getGeminiDefaultsDomain() {
  if (process.env.GEMINI_TOOLS_TEST_HOME) {
    ensureDirs();
    return path.join(fs.realpathSync(TOOLS_HOME), 'test_gemini_prefs.plist');
  }
  return GEMINI_BUNDLE_ID;
}

export function parseAppleLanguagesOutput(stdout) {
  const txt = String(stdout || '').trim();
  if (!txt) return [];
  const inner = txt.replace(/^\(/, '').replace(/\)$/, '');
  return inner
    .split(',')
    .map((s) => s.trim().replace(/^"(.*)"$/, '$1').trim())
    .filter(Boolean);
}

export async function readGeminiLanguageConfig() {
  const domain = getGeminiDefaultsDomain();
  const r = await execSafe('/usr/bin/defaults', ['read', domain, 'AppleLanguages'], 3000);
  if (!r.ok) {
    return {
      mode: 'system',
      languages: [],
      isEnglishOverride: false
    };
  }
  const languages = parseAppleLanguagesOutput(r.stdout);
  const isEnglishOverride = languages.length > 0 && /^en(\b|[-_])/i.test(languages[0]);
  return {
    mode: isEnglishOverride ? 'en' : languages.length ? 'custom' : 'system',
    languages,
    isEnglishOverride
  };
}

export async function setGeminiLanguageMode(mode) {
  const domain = getGeminiDefaultsDomain();
  if (mode === 'en') {
    const r = await execSafe('/usr/bin/defaults', ['write', domain, 'AppleLanguages', '-array', 'en'], 3000);
    if (!r.ok) {
      throw new Error(`切换 Gemini 英文语言失败：${r.stderr || 'defaults write 失败'}`);
    }
  } else if (mode === 'system') {
    const r = await execSafe('/usr/bin/defaults', ['delete', domain, 'AppleLanguages'], 3000);
    if (!r.ok && !/does not exist|not found/i.test(`${r.stderr} ${r.stdout}`)) {
      throw new Error(`还原 Gemini 跟随系统语言失败：${r.stderr || 'defaults delete 失败'}`);
    }
  } else {
    throw new Error('不支持的语言模式，仅支持 en 或 system');
  }
  return readGeminiLanguageConfig();
}

async function getGeminiAppInfo() {
  const installed = fs.existsSync(GEMINI_BIN);
  let version = '未知';
  if (fs.existsSync(path.join(GEMINI_APP, 'Contents/Info.plist'))) {
    const r = await execSafe('/usr/libexec/PlistBuddy', [
      '-c',
      'Print :CFBundleShortVersionString',
      path.join(GEMINI_APP, 'Contents/Info.plist')
    ]);
    if (r.ok && r.stdout.trim()) version = r.stdout.trim();
  }
  const [procs, language] = await Promise.all([getGeminiProcesses(), readGeminiLanguageConfig()]);
  const authInspect = inspectAppSupportAuthFiles(GEMINI_APP_SUPPORT);
  const diagLog = readLatestDiagnosticLog();
  const sysPrefs = readGeminiSysPreferences();
  return {
    installed,
    appPath: GEMINI_APP,
    binPath: GEMINI_BIN,
    version,
    running: procs.mainPids.length > 0,
    launcherRunning: procs.launcherPids.length > 0,
    mainPids: procs.mainPids,
    launcherPids: procs.launcherPids,
    liveAuth: authInspect,
    language,
    proxyResolver: {
      enabled: sysPrefs.enableProxyResolver,
      fileExists: sysPrefs.exists,
      activeInLatestLog: Boolean(diagLog.parsed.proxyResolverEnabled)
    },
    latestLog: {
      exists: diagLog.exists,
      fileName: diagLog.fileName || null,
      updatedAt: diagLog.updatedAt || null,
      ...diagLog.parsed
    }
  };
}

async function getGeminiProcesses() {
  const r = await execSafe('/bin/ps', ['-axo', 'pid=,args='], 3000);
  const mainPids = [];
  const launcherPids = [];
  if (!r.ok) return { mainPids, launcherPids };
  for (const line of r.stdout.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(.*)$/);
    if (!m) continue;
    const pid = Number(m[1]);
    const cmd = m[2];
    if (cmd.startsWith(GEMINI_BIN)) {
      mainPids.push(pid);
    } else if (cmd.startsWith(GEMINI_LAUNCHER_BIN)) {
      launcherPids.push(pid);
    }
  }
  return { mainPids, launcherPids };
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function stopGeminiGracefully() {
  const before = await getGeminiProcesses();
  const allPids = [...before.mainPids, ...before.launcherPids];
  if (allPids.length === 0) return { stopped: true, hadRunning: false };

  // Ask main Gemini app to quit cleanly first so SQLite WAL & account_config flush properly
  if (before.mainPids.length > 0) {
    await execSafe('/usr/bin/osascript', ['-e', `tell application id "${GEMINI_BUNDLE_ID}" to quit`], 2500);
  }
  for (const pid of before.launcherPids) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // ignore
    }
  }

  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const cur = await getGeminiProcesses();
    if (cur.mainPids.length === 0 && cur.launcherPids.length === 0) {
      await sleep(250);
      return { stopped: true, hadRunning: true };
    }
    await sleep(200);
  }

  // Fallback SIGTERM then SIGKILL for stubborn helper processes
  const remaining = await getGeminiProcesses();
  for (const pid of [...remaining.mainPids, ...remaining.launcherPids]) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // ignore
    }
  }
  await sleep(600);
  const still = await getGeminiProcesses();
  for (const pid of [...still.mainPids, ...still.launcherPids]) {
    if (isPidAlive(pid)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // ignore
      }
    }
  }
  await sleep(250);
  return { stopped: true, hadRunning: true };
}

async function exportDefaultsDomain(domain, outFile) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const r = await execSafe('/usr/bin/defaults', ['export', domain, outFile], 4000);
  return r.ok && fs.existsSync(outFile) && fs.statSync(outFile).size > 0;
}

async function importDefaultsDomain(domain, inFile) {
  if (!fs.existsSync(inFile)) return false;
  const r = await execSafe('/usr/bin/defaults', ['import', domain, inFile], 4000);
  return r.ok;
}

async function snapshotLiveDesktopToDir(targetDir, { skipStop = false } = {}) {
  if (!skipStop) {
    await stopGeminiGracefully();
  }
  fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
  const appSupportDst = path.join(targetDir, 'app_support');
  const httpDst = path.join(targetDir, 'http_storages');
  const webkitDst = path.join(targetDir, 'webkit');
  const prefsDir = path.join(targetDir, 'prefs');
  const groupPrefsFile = path.join(targetDir, 'group_prefs.plist');

  copyDirClean(GEMINI_APP_SUPPORT, appSupportDst);
  copyDirClean(GEMINI_HTTP_STORAGES, httpDst);
  copyDirClean(GEMINI_WEBKIT, webkitDst);

  safeRm(prefsDir);
  fs.mkdirSync(prefsDir, { recursive: true });
  await exportDefaultsDomain(GEMINI_BUNDLE_ID, path.join(prefsDir, `${GEMINI_BUNDLE_ID}.plist`));
  await exportDefaultsDomain(GEMINI_SHARED_DOMAIN, path.join(prefsDir, `${GEMINI_SHARED_DOMAIN}.plist`));

  if (fs.existsSync(GEMINI_GROUP_PREFS)) {
    fs.copyFileSync(GEMINI_GROUP_PREFS, groupPrefsFile);
  }

  const auth = inspectAppSupportAuthFiles(appSupportDst);
  const stats = dirSizeAndCount(targetDir);
  const meta = {
    capturedAt: new Date().toISOString(),
    hasAuth: auth.hasAuth,
    hasAccountConfig: auth.hasAccountConfig,
    authFiles: auth.authFiles,
    bytes: stats.bytes,
    files: stats.files
  };
  fs.writeFileSync(path.join(targetDir, 'meta.json'), JSON.stringify(meta, null, 2), { mode: 0o600 });
  return meta;
}

async function clearLiveDesktopAuthState({ preserveSettings = false } = {}) {
  await stopGeminiGracefully();

  if (preserveSettings) {
    // Only remove auth/config files while keeping minichat UI preferences
    const auth = inspectAppSupportAuthFiles(GEMINI_APP_SUPPORT);
    for (const rel of auth.authFiles) {
      safeRm(path.join(GEMINI_APP_SUPPORT, rel));
    }
    safeRm(path.join(GEMINI_APP_SUPPORT, 'config'));
  } else {
    safeRm(GEMINI_APP_SUPPORT);
  }
  safeRm(GEMINI_HTTP_STORAGES);
  safeRm(GEMINI_WEBKIT);
}

async function restoreDirToLiveDesktop(sourceDir) {
  await stopGeminiGracefully();
  const appSupportSrc = path.join(sourceDir, 'app_support');
  const httpSrc = path.join(sourceDir, 'http_storages');
  const webkitSrc = path.join(sourceDir, 'webkit');
  const prefsDir = path.join(sourceDir, 'prefs');
  const groupPrefsFile = path.join(sourceDir, 'group_prefs.plist');

  safeRm(GEMINI_APP_SUPPORT);
  if (fs.existsSync(appSupportSrc)) {
    copyDirClean(appSupportSrc, GEMINI_APP_SUPPORT);
  }
  safeRm(GEMINI_HTTP_STORAGES);
  if (fs.existsSync(httpSrc)) {
    copyDirClean(httpSrc, GEMINI_HTTP_STORAGES);
  }
  safeRm(GEMINI_WEBKIT);
  if (fs.existsSync(webkitSrc)) {
    copyDirClean(webkitSrc, GEMINI_WEBKIT);
  }

  const prevLang = await readGeminiLanguageConfig();

  await importDefaultsDomain(GEMINI_BUNDLE_ID, path.join(prefsDir, `${GEMINI_BUNDLE_ID}.plist`));
  await importDefaultsDomain(GEMINI_SHARED_DOMAIN, path.join(prefsDir, `${GEMINI_SHARED_DOMAIN}.plist`));

  // Preserve English override for Computer Use even if the restored vault snapshot predated it
  if (prevLang.isEnglishOverride) {
    await setGeminiLanguageMode('en').catch(() => {});
  }

  if (fs.existsSync(groupPrefsFile) && fs.existsSync(path.dirname(GEMINI_GROUP_PREFS))) {
    fs.copyFileSync(groupPrefsFile, GEMINI_GROUP_PREFS);
  }
}

async function launchGeminiWithProxy(cfg, { restartIfNeeded = false, overrideProxyUrl = null, extraArgs = [] } = {}) {
  if (!fs.existsSync(GEMINI_BIN)) {
    throw new Error(`未找到 Gemini 客户端：${GEMINI_APP}`);
  }
  const eff = await resolveEffectiveProxy(cfg);
  const effectiveUrl = overrideProxyUrl === '__DIRECT__' ? null : (overrideProxyUrl || (eff.enabled ? eff.url : null));
  const useProxy = Boolean(effectiveUrl);

  // CRITICAL: Gemini.app's argo C++ libcurl defaults to EnableProxyResolver=false and
  // sets CURLOPT_NOPROXY="*" (ignoring ALL http_proxy/https_proxy env vars!).
  // Writing sys_preferences.json {"EnableProxyResolver": true} unlocks native macOS
  // CFNetwork system proxy resolution (e.g. Clash Verge 127.0.0.1:7897) inside Gemini.app.
  await syncGeminiProxyResolver(useProxy);

  if (restartIfNeeded) {
    const procs = await getGeminiProcesses();
    if (procs.mainPids.length > 0) {
      await stopGeminiGracefully();
    }
  }

  const env = { ...process.env };
  // Clean conflicting proxy keys first
  for (const k of ['http_proxy', 'https_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'all_proxy', 'ALL_PROXY', 'grpc_proxy']) {
    delete env[k];
  }
  if (useProxy && effectiveUrl) {
    // Use http:// CONNECT proxy for gRPC (http_proxy_mapper) and any child tools
    env.http_proxy = effectiveUrl;
    env.https_proxy = effectiveUrl;
    env.HTTP_PROXY = effectiveUrl;
    env.HTTPS_PROXY = effectiveUrl;
    env.grpc_proxy = effectiveUrl;
    env.no_proxy = eff.noProxy;
    env.NO_PROXY = eff.noProxy;
  }

  const child = spawn(GEMINI_BIN, Array.isArray(extraArgs) ? extraArgs : [], {
    detached: true,
    stdio: 'ignore',
    env
  });
  child.unref();

  await sleep(900);
  await execSafe('/usr/bin/osascript', ['-e', `tell application id "${GEMINI_BUNDLE_ID}" to activate`], 2500);
  return {
    pid: child.pid,
    proxyUsed: useProxy ? effectiveUrl : null,
    proxySource: overrideProxyUrl ? 'custom_node' : eff.source,
    proxyResolverEnabled: useProxy
  };
}

function getSlotVaultMeta(slotId) {
  const dir = path.join(DESKTOP_VAULT_DIR, slotId);
  const metaPath = path.join(dir, 'meta.json');
  if (!fs.existsSync(metaPath)) {
    return { hasSnapshot: false, hasAuth: false, capturedAt: null, bytes: 0, files: 0, authFiles: [] };
  }
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    return {
      hasSnapshot: true,
      hasAuth: Boolean(meta.hasAuth),
      hasAccountConfig: Boolean(meta.hasAccountConfig),
      capturedAt: meta.capturedAt || null,
      bytes: meta.bytes || 0,
      files: meta.files || 0,
      authFiles: Array.isArray(meta.authFiles) ? meta.authFiles : []
    };
  } catch {
    return { hasSnapshot: false, hasAuth: false, capturedAt: null, bytes: 0, files: 0, authFiles: [] };
  }
}

// ============================================================================
// Gemini CLI (~/.gemini) Account Management
// ============================================================================

export function decodeJwtPayload(jwt) {
  if (typeof jwt !== 'string' || jwt.split('.').length < 2) return null;
  try {
    const part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = part.length % 4 ? '='.repeat(4 - (part.length % 4)) : '';
    const raw = Buffer.from(part + pad, 'base64').toString('utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function inspectLiveCliAuth() {
  const hasOauth = fs.existsSync(GEMINI_CLI_OAUTH);
  const hasAccounts = fs.existsSync(GEMINI_CLI_ACCOUNTS);
  let email = null;
  let name = null;
  let expiryDate = null;
  let expired = null;
  let oldEmails = [];

  if (hasAccounts) {
    try {
      const acc = JSON.parse(fs.readFileSync(GEMINI_CLI_ACCOUNTS, 'utf8'));
      if (typeof acc.active === 'string' && acc.active.trim()) email = acc.active.trim();
      if (Array.isArray(acc.old)) oldEmails = acc.old;
    } catch {
      // ignore
    }
  }
  if (hasOauth) {
    try {
      const creds = JSON.parse(fs.readFileSync(GEMINI_CLI_OAUTH, 'utf8'));
      if (creds.expiry_date) {
        expiryDate = new Date(creds.expiry_date).toISOString();
        expired = Date.now() > Number(creds.expiry_date);
      }
      const claims = decodeJwtPayload(creds.id_token);
      if (claims) {
        if (!email && claims.email) email = claims.email;
        if (claims.name) name = claims.name;
      }
    } catch {
      // ignore
    }
  }
  return {
    loggedIn: hasOauth,
    email,
    name,
    expiryDate,
    expired,
    oldEmails
  };
}

function getCliVaultMeta(slotId) {
  const dir = path.join(CLI_VAULT_DIR, slotId);
  const oauthPath = path.join(dir, 'oauth_creds.json');
  const metaPath = path.join(dir, 'meta.json');
  if (!fs.existsSync(oauthPath)) {
    return { hasSnapshot: false, capturedAt: null, expiryDate: null };
  }
  let meta = {};
  try {
    meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  } catch {
    // ignore
  }
  return {
    hasSnapshot: true,
    capturedAt: meta.capturedAt || null,
    expiryDate: meta.expiryDate || null,
    email: meta.email || null
  };
}

function snapshotLiveCliToSlot(slotId) {
  if (!fs.existsSync(GEMINI_CLI_OAUTH)) {
    throw new Error('当前 ~/.gemini/oauth_creds.json 不存在，尚未登录 Gemini CLI');
  }
  const dir = path.join(CLI_VAULT_DIR, slotId);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.copyFileSync(GEMINI_CLI_OAUTH, path.join(dir, 'oauth_creds.json'));
  fs.chmodSync(path.join(dir, 'oauth_creds.json'), 0o600);
  if (fs.existsSync(GEMINI_CLI_ACCOUNTS)) {
    fs.copyFileSync(GEMINI_CLI_ACCOUNTS, path.join(dir, 'google_accounts.json'));
    fs.chmodSync(path.join(dir, 'google_accounts.json'), 0o600);
  }
  const live = inspectLiveCliAuth();
  const meta = {
    capturedAt: new Date().toISOString(),
    email: live.email,
    name: live.name,
    expiryDate: live.expiryDate
  };
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2), { mode: 0o600 });
  return meta;
}

function restoreCliSlotToLive(slotId) {
  const dir = path.join(CLI_VAULT_DIR, slotId);
  const srcOauth = path.join(dir, 'oauth_creds.json');
  const srcAccounts = path.join(dir, 'google_accounts.json');
  if (!fs.existsSync(srcOauth)) {
    throw new Error('该 CLI 槽位尚未保存登录快照');
  }
  fs.mkdirSync(GEMINI_CLI_DIR, { recursive: true });
  const tmpOauth = `${GEMINI_CLI_OAUTH}.tmp`;
  fs.copyFileSync(srcOauth, tmpOauth);
  fs.chmodSync(tmpOauth, 0o600);
  fs.renameSync(tmpOauth, GEMINI_CLI_OAUTH);

  if (fs.existsSync(srcAccounts)) {
    const tmpAcc = `${GEMINI_CLI_ACCOUNTS}.tmp`;
    fs.copyFileSync(srcAccounts, tmpAcc);
    fs.chmodSync(tmpAcc, 0o600);
    fs.renameSync(tmpAcc, GEMINI_CLI_ACCOUNTS);
  }
}

// ============================================================================
// Native Google OAuth 2.0, Refresh Token Exchange & Relay Billing Engine
// ============================================================================

let cachedCliOAuthClient = null;

function discoverGeminiCliOAuthClient() {
  if (cachedCliOAuthClient) return cachedCliOAuthClient;
  const candidateBins = ['/opt/homebrew/bin/gemini', '/usr/local/bin/gemini'];
  const searchDirs = [];
  for (const bin of candidateBins) {
    try {
      if (fs.existsSync(bin)) {
        const real = fs.realpathSync(bin);
        searchDirs.push(path.dirname(real));
      }
    } catch {
      // ignore
    }
  }
  searchDirs.push('/opt/homebrew/lib/node_modules/@google/gemini-cli/bundle');
  searchDirs.push('/usr/local/lib/node_modules/@google/gemini-cli/bundle');

  let clientId = null;
  let clientSecret = null;
  let scopes = [
    'https://www.googleapis.com/auth/cloud-platform',
    'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/userinfo.profile'
  ];

  for (const dir of [...new Set(searchDirs)]) {
    if (!fs.existsSync(dir)) continue;
    let files = [];
    try {
      files = fs.readdirSync(dir).filter((f) => f.endsWith('.js') || f.endsWith('.mjs'));
    } catch {
      continue;
    }
    for (const f of files) {
      try {
        const txt = fs.readFileSync(path.join(dir, f), 'utf8');
        if (!clientId) {
          const m = txt.match(/OAUTH_CLIENT_ID\s*=\s*['"]([^'"]+\.apps\.googleusercontent\.com)['"]/);
          if (m) clientId = m[1];
        }
        if (!clientSecret) {
          const m = txt.match(/OAUTH_CLIENT_SECRET\s*=\s*['"](GOCSPX-[^'"]+)['"]/);
          if (m) clientSecret = m[1];
        }
        const mSc = txt.match(/OAUTH_SCOPE\s*=\s*\[([^\]]+)\]/);
        if (mSc) {
          const parsed = [...mSc[1].matchAll(/['"](https:\/\/[^'"]+)['"]/g)].map((x) => x[1]);
          if (parsed.length) scopes = parsed;
        }
        if (clientId && clientSecret) break;
      } catch {
        // ignore
      }
    }
    if (clientId && clientSecret) break;
  }

  cachedCliOAuthClient = {
    available: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    scopes
  };
  return cachedCliOAuthClient;
}

async function resolveNodeProxy(cfg, { proxyMode = 'default', customProxyUrl = '', strictProxy = null } = {}) {
  const eff = await resolveEffectiveProxy(cfg);
  const strict = typeof strictProxy === 'boolean' ? strictProxy : Boolean(cfg.proxy?.strictMode);
  if (proxyMode === 'direct') {
    return { proxyUrl: null, strict: false, label: '直连' };
  }
  if (proxyMode === 'custom') {
    const u = String(customProxyUrl || '').trim();
    if (!u && strict) throw new Error('严格代理模式已开启，请填写自定义代理地址（例如 http://127.0.0.1:7897）');
    return { proxyUrl: u || null, strict, label: u || '直连' };
  }
  // Check saved proxy node id
  const matchedNode = (cfg.proxy?.nodes || []).find((n) => n.id === proxyMode);
  if (matchedNode && matchedNode.url) {
    return { proxyUrl: matchedNode.url, strict, label: `${matchedNode.name} (${matchedNode.url})` };
  }
  if (!eff.enabled && strict) {
    throw new Error('严格代理模式已开启，但当前未检测到可用系统代理，请检查 Clash Verge 或关闭严格代理模式');
  }
  return { proxyUrl: eff.enabled ? eff.url : null, strict, label: eff.enabled ? eff.url : '直连' };
}

async function curlRequest({ url, method = 'GET', headers = {}, body = null, proxyUrl = null, strictProxy = false, timeoutSec = 10 }) {
  const runOnce = async (useProxy) => {
    const args = ['-sS', '-L', '--max-time', String(timeoutSec), '-X', method, '-w', '\n__HTTP_STATUS__:%{http_code}'];
    if (useProxy) {
      args.push('-x', useProxy);
    } else {
      args.push('--noproxy', '*');
    }
    for (const [k, v] of Object.entries(headers || {})) {
      if (v !== undefined && v !== null) args.push('-H', `${k}: ${v}`);
    }
    if (body !== null && body !== undefined) {
      args.push('--data-raw', typeof body === 'string' ? body : JSON.stringify(body));
    }
    args.push(url);
    const r = await execSafe('/usr/bin/curl', args, (timeoutSec + 3) * 1000);
    const raw = r.stdout || '';
    const markerIdx = raw.lastIndexOf('\n__HTTP_STATUS__:');
    const bodyText = markerIdx >= 0 ? raw.slice(0, markerIdx) : raw;
    const httpCode = markerIdx >= 0 ? Number(raw.slice(markerIdx + '\n__HTTP_STATUS__:'.length).trim()) : 0;
    let json = null;
    try {
      json = JSON.parse(bodyText);
    } catch {
      // non-json response
    }
    return { ok: r.ok && httpCode >= 200 && httpCode < 300, httpCode, bodyText, json, stderr: r.stderr, exitCode: r.code };
  };

  const first = await runOnce(proxyUrl);
  if (!first.ok && first.httpCode === 0 && proxyUrl && !strictProxy) {
    return runOnce(null);
  }
  return first;
}

function writeOAuthCredsToCliVault(slotId, creds, email, name) {
  const dir = path.join(CLI_VAULT_DIR, slotId);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const oauthPath = path.join(dir, 'oauth_creds.json');
  const accPath = path.join(dir, 'google_accounts.json');
  const metaPath = path.join(dir, 'meta.json');
  fs.writeFileSync(oauthPath, JSON.stringify(creds, null, 2), { mode: 0o600 });
  if (email) {
    fs.writeFileSync(accPath, JSON.stringify({ active: email, old: [] }, null, 2), { mode: 0o600 });
  }
  const meta = {
    capturedAt: new Date().toISOString(),
    email: email || null,
    name: name || null,
    expiryDate: creds.expiry_date ? new Date(creds.expiry_date).toISOString() : null
  };
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), { mode: 0o600 });
  return meta;
}

function saveAccountFromTokens(cfg, tokenData, userInfo, opts = {}) {
  const email = (userInfo?.email || opts.email || '').trim();
  const name = (userInfo?.name || opts.name || (email ? email.split('@')[0] : `Google Pro 账号 ${cfg.desktopSlots.length + 1}`)).trim();
  const tier = opts.tier || (opts.accountType === 'enterprise' ? 'Google Workspace' : 'Google AI Pro');
  const expiryDateMs = tokenData.expires_in ? Date.now() + Number(tokenData.expires_in) * 1000 : Date.now() + 3600_000;

  const creds = {
    access_token: tokenData.access_token || '',
    refresh_token: tokenData.refresh_token || opts.refreshToken || '',
    token_type: tokenData.token_type || 'Bearer',
    expiry_date: expiryDateMs,
    id_token: tokenData.id_token || '',
    scope: tokenData.scope || ''
  };

  // 1) Upsert CLI slot & vault
  let cliSlot = cfg.cliSlots.find((s) => email && s.email && s.email.toLowerCase() === email.toLowerCase());
  if (!cliSlot) {
    cliSlot = {
      id: slugId('cli'),
      name,
      email,
      tier,
      accountType: opts.accountType || 'personal',
      proxyNode: opts.proxyLabel || '默认',
      note: opts.note || (opts.accountType === 'enterprise' ? '企业 / GCP 账号' : '通过 OAuth / Token 导入'),
      color: pickColor(cfg.cliSlots.length),
      createdAt: new Date().toISOString(),
      lastUsedAt: new Date().toISOString()
    };
    cfg.cliSlots.push(cliSlot);
  } else {
    cliSlot.name = name || cliSlot.name;
    cliSlot.tier = tier || cliSlot.tier;
    cliSlot.accountType = opts.accountType || cliSlot.accountType || 'personal';
    cliSlot.proxyNode = opts.proxyLabel || cliSlot.proxyNode || '默认';
    cliSlot.lastUsedAt = new Date().toISOString();
  }
  writeOAuthCredsToCliVault(cliSlot.id, creds, email, name);

  // Activate into ~/.gemini if requested or no active CLI slot yet
  if (opts.activateCli !== false) {
    restoreCliSlotToLive(cliSlot.id);
    cfg.activeCliSlotId = cliSlot.id;
  }

  // 2) Also ensure matching Desktop slot exists so user can bind/switch Gemini.app seamlessly
  let desktopSlot = cfg.desktopSlots.find((s) => email && s.email && s.email.toLowerCase() === email.toLowerCase());
  if (!desktopSlot && opts.syncDesktopSlot !== false) {
    desktopSlot = {
      id: slugId('desk'),
      name,
      email,
      tier,
      accountType: opts.accountType || 'personal',
      proxyNode: opts.proxyLabel || '默认',
      note: opts.note || (opts.accountType === 'enterprise' ? '企业 / GCP 账号' : '由 OAuth 授权自动建档'),
      color: pickColor(cfg.desktopSlots.length),
      createdAt: new Date().toISOString(),
      lastUsedAt: null
    };
    cfg.desktopSlots.push(desktopSlot);
  } else if (desktopSlot) {
    if (name && !desktopSlot.name) desktopSlot.name = name;
    if (opts.proxyLabel) desktopSlot.proxyNode = opts.proxyLabel;
    if (opts.accountType) desktopSlot.accountType = opts.accountType;
  }

  saveConfig(cfg);
  return { email, name, tier, cliSlot, desktopSlot, hasRefreshToken: Boolean(creds.refresh_token) };
}

async function fetchGoogleUserInfo(accessToken, idToken, proxyUrl, strictProxy) {
  let email = null;
  let name = null;
  let picture = null;
  const claims = decodeJwtPayload(idToken);
  if (claims) {
    if (claims.email) email = claims.email;
    if (claims.name) name = claims.name;
    if (claims.picture) picture = claims.picture;
  }
  if ((!email || !name) && accessToken) {
    const res = await curlRequest({
      url: 'https://www.googleapis.com/oauth2/v2/userinfo',
      headers: { Authorization: `Bearer ${accessToken}` },
      proxyUrl,
      strictProxy,
      timeoutSec: 8
    });
    if (res.ok && res.json) {
      if (!email && res.json.email) email = res.json.email;
      if (!name && res.json.name) name = res.json.name;
      if (!picture && res.json.picture) picture = res.json.picture;
    }
  }
  return { email, name, picture };
}

async function exchangeOAuthCodeForTokens({ code, redirectUri, proxyUrl, strictProxy }) {
  const client = discoverGeminiCliOAuthClient();
  if (!client.available) {
    throw new Error('未在本机找到 @google/gemini-cli OAuth 客户端组件，请先安装 gemini CLI 或使用桌面端登录绑定');
  }
  const params = new URLSearchParams({
    code,
    client_id: client.clientId,
    client_secret: client.clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code'
  });
  const res = await curlRequest({
    url: 'https://oauth2.googleapis.com/token',
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
    proxyUrl,
    strictProxy,
    timeoutSec: 12
  });
  if (!res.ok || !res.json?.access_token) {
    const errMsg = res.json?.error_description || res.json?.error || res.stderr || `HTTP ${res.httpCode}`;
    throw new Error(`OAuth 换取 Token 失败：${errMsg}`);
  }
  return res.json;
}

async function exchangeRefreshTokenForAccess({ refreshToken, proxyUrl, strictProxy }) {
  const client = discoverGeminiCliOAuthClient();
  if (!client.available) {
    throw new Error('未在本机找到 @google/gemini-cli OAuth 客户端组件，无法验证 Refresh Token');
  }
  const params = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: client.clientId,
    client_secret: client.clientSecret,
    grant_type: 'refresh_token'
  });
  const res = await curlRequest({
    url: 'https://oauth2.googleapis.com/token',
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
    proxyUrl,
    strictProxy,
    timeoutSec: 12
  });
  if (!res.ok || !res.json?.access_token) {
    const errMsg = res.json?.error_description || res.json?.error || res.stderr || `HTTP ${res.httpCode}`;
    throw new Error(`Refresh Token 验证失败：${errMsg}`);
  }
  return { ...res.json, refresh_token: res.json.refresh_token || refreshToken };
}

function closeOAuthSession(sessionId) {
  const s = activeOAuthSessions.get(sessionId);
  if (!s) return;
  if (s.timer) clearTimeout(s.timer);
  if (s.server) {
    try {
      s.server.close();
    } catch {
      // ignore
    }
  }
  activeOAuthSessions.delete(sessionId);
}

async function startOAuthSession(cfg, opts = {}) {
  // Close any stale sessions
  for (const id of [...activeOAuthSessions.keys()]) {
    closeOAuthSession(id);
  }

  const target = opts.target || 'cli_and_desktop';
  const accountType = opts.accountType === 'enterprise' ? 'enterprise' : 'personal';
  const proxyInfo = await resolveNodeProxy(cfg, opts);

  if (target === 'desktop_only') {
    const sessionId = slugId('oauth');
    const session = {
      id: sessionId,
      mode: 'desktop_only',
      accountType,
      status: 'waiting',
      authUrl: 'geminimacos://signin (通过 Gemini.app 原生授权，已解锁 EnableProxyResolver)',
      proxyUsed: proxyInfo.proxyUrl,
      proxyLabel: proxyInfo.label,
      error: null,
      result: null,
      createdAt: Date.now()
    };
    activeOAuthSessions.set(sessionId, session);
    session.timer = setTimeout(() => closeOAuthSession(sessionId), 10 * 60 * 1000);

    // Backup existing live auth if present, clear live disk auth, and launch Gemini.app with proxy
    await withLock(async () => {
      const liveAuth = inspectAppSupportAuthFiles(GEMINI_APP_SUPPORT);
      if (cfg.activeDesktopSlotId && liveAuth.hasAuth) {
        await snapshotLiveDesktopToDir(path.join(DESKTOP_VAULT_DIR, cfg.activeDesktopSlotId));
      } else if (liveAuth.hasAuth) {
        await snapshotLiveDesktopToDir(path.join(BACKUPS_DIR, `pre-oauth-${Date.now()}`));
      }
      await clearLiveDesktopAuthState({ preserveSettings: false });
      await launchGeminiWithProxy(cfg, {
        overrideProxyUrl: proxyInfo.proxyUrl || '__DIRECT__'
      });
    });

    return {
      sessionId,
      mode: 'desktop_only',
      authUrl: session.authUrl,
      proxyUsed: proxyInfo.proxyUrl,
      proxyLabel: proxyInfo.label
    };
  }

  const client = discoverGeminiCliOAuthClient();
  if (!client.available) {
    throw new Error('未检测到本地 @google/gemini-cli OAuth 配置，请切换到「Gemini.app 桌面端授权」模式');
  }

  const stateToken = crypto.randomBytes(16).toString('hex');
  const sessionId = slugId('oauth');

  const cbServer = http.createServer(async (cbReq, cbRes) => {
    try {
      const u = new URL(cbReq.url || '/', 'http://127.0.0.1');
      if (u.pathname !== '/oauth2callback') {
        cbRes.writeHead(404);
        cbRes.end('Not Found');
        return;
      }
      const errParam = u.searchParams.get('error');
      const code = u.searchParams.get('code');
      const stParam = u.searchParams.get('state');
      const sess = activeOAuthSessions.get(sessionId);
      if (!sess) {
        cbRes.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        cbRes.end('<h3>授权会话已结束，可关闭此标签页。</h3>');
        return;
      }
      if (errParam) {
        sess.status = 'error';
        sess.error = `Google 返回授权错误：${errParam}`;
        cbRes.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        cbRes.end(`<html><body style="font-family:-apple-system,sans-serif;text-align:center;padding:60px;"><h2>授权未完成</h2><p>${errParam}</p></body></html>`);
        return;
      }
      if (!code || stParam !== stateToken) {
        cbRes.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        cbRes.end('<h3>无效的 OAuth 回调参数</h3>');
        return;
      }

      sess.status = 'exchanging';
      cbRes.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      cbRes.end(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Gemini Tools 授权成功</title></head>
        <body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f8fafd;font-family:-apple-system,BlinkMacSystemFont,sans-serif;color:#202124;">
          <div style="background:#fff;border:2px solid #202124;box-shadow:0 5px 0 rgba(32,33,36,0.18);border-radius:20px;padding:34px 40px;text-align:center;max-width:420px;">
            <div style="font-size:38px;margin-bottom:8px;">✦</div>
            <h2 style="margin:0 0 8px;">Google OAuth 授权成功</h2>
            <p style="margin:0;color:#5f6368;font-size:14px;line-height:1.6;">正在通过代理节点交换 Token 并写入 Gemini Tools 账号保险库，你可以关闭此标签页返回控制台。</p>
          </div>
        </body></html>`);

      try {
        const tokens = await exchangeOAuthCodeForTokens({
          code,
          redirectUri: sess.redirectUri,
          proxyUrl: sess.proxyUsed,
          strictProxy: sess.strictProxy
        });
        const userInfo = await fetchGoogleUserInfo(tokens.access_token, tokens.id_token, sess.proxyUsed, sess.strictProxy);
        const latestCfg = loadConfig();
        const saved = saveAccountFromTokens(latestCfg, tokens, userInfo, {
          accountType: sess.accountType,
          proxyLabel: sess.proxyLabel,
          activateCli: true,
          syncDesktopSlot: true
        });
        sess.status = 'completed';
        sess.result = saved;
      } catch (ex) {
        sess.status = 'error';
        sess.error = ex.message || 'Token 交换失败';
      } finally {
        try {
          cbServer.close();
        } catch {
          // ignore
        }
      }
    } catch {
      try {
        cbRes.writeHead(500);
        cbRes.end('Internal Error');
      } catch {
        // ignore
      }
    }
  });

  await new Promise((resolve, reject) => {
    cbServer.once('error', reject);
    cbServer.listen(0, '127.0.0.1', resolve);
  });

  const cbPort = cbServer.address().port;
  const redirectUri = `http://127.0.0.1:${cbPort}/oauth2callback`;
  const authParams = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: client.scopes.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state: stateToken
  });
  const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${authParams.toString()}`;

  const session = {
    id: sessionId,
    mode: 'google_oauth',
    target,
    accountType,
    status: 'waiting',
    authUrl,
    redirectUri,
    stateToken,
    proxyUsed: proxyInfo.proxyUrl,
    proxyLabel: proxyInfo.label,
    strictProxy: proxyInfo.strict,
    server: cbServer,
    error: null,
    result: null,
    createdAt: Date.now()
  };
  session.timer = setTimeout(() => closeOAuthSession(sessionId), 10 * 60 * 1000);
  activeOAuthSessions.set(sessionId, session);

  if (opts.openBrowser !== false) {
    await execSafe('/usr/bin/open', [authUrl], 3000);
  }

  return {
    sessionId,
    mode: 'google_oauth',
    authUrl,
    redirectUri,
    proxyUsed: proxyInfo.proxyUrl,
    proxyLabel: proxyInfo.label
  };
}

export function normalizeRelayBaseUrl(rawUrl) {
  const cleaned = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!cleaned) return '';
  return cleaned.replace(/\/v1$/i, '');
}

async function queryRelayApi(cfg, { baseUrl, apiKey, useProxy = false }) {
  const root = normalizeRelayBaseUrl(baseUrl);
  if (!root || !/^https?:\/\//i.test(root)) {
    throw new Error('请输入有效的 HTTP/HTTPS 中转站地址（例如 https://api.example.com）');
  }
  const key = String(apiKey || '').trim();
  if (!key) {
    throw new Error('请输入中转站 API Key');
  }

  const eff = await resolveEffectiveProxy(cfg);
  const proxyUrl = useProxy && eff.enabled ? eff.url : null;
  const authHeaders = {
    Authorization: `Bearer ${key}`,
    Accept: 'application/json'
  };

  const todayStr = new Date().toISOString().slice(0, 10);
  const tomorrowStr = new Date(Date.now() + 86400_000).toISOString().slice(0, 10);
  const startMonthStr = `${todayStr.slice(0, 7)}-01`;

  const [modelsRes, subRes, usageRes, todayUsageRes, newApiRes] = await Promise.all([
    curlRequest({ url: `${root}/v1/models`, headers: authHeaders, proxyUrl, timeoutSec: 8 }),
    curlRequest({ url: `${root}/v1/dashboard/billing/subscription`, headers: authHeaders, proxyUrl, timeoutSec: 8 }),
    curlRequest({
      url: `${root}/v1/dashboard/billing/usage?start_date=${startMonthStr}&end_date=${tomorrowStr}`,
      headers: authHeaders,
      proxyUrl,
      timeoutSec: 8
    }),
    curlRequest({
      url: `${root}/v1/dashboard/billing/usage?start_date=${todayStr}&end_date=${tomorrowStr}`,
      headers: authHeaders,
      proxyUrl,
      timeoutSec: 8
    }),
    curlRequest({ url: `${root}/api/usage/token`, headers: authHeaders, proxyUrl, timeoutSec: 8 })
  ]);

  let models = [];
  if (modelsRes.ok && Array.isArray(modelsRes.json?.data)) {
    models = modelsRes.json.data
      .map((m) => (typeof m === 'string' ? m : m?.id))
      .filter(Boolean)
      .sort();
  }

  let totalUsd = null;
  let usedUsd = null;
  let remainingUsd = null;
  let unlimited = false;
  let todayRequests = null;
  let todayTokens = null;
  let totalRequests = null;
  let totalTokens = null;
  let source = 'none';

  // Format 1: New-API / One-API /api/usage/token
  if (newApiRes.ok && newApiRes.json && (newApiRes.json.code === true || newApiRes.json.success === true || newApiRes.json.data)) {
    const d = newApiRes.json.data || newApiRes.json;
    const quotaUnit = 500000; // standard One-API/New-API 500k = $1
    if (d.unlimited_quota === true) unlimited = true;
    if (typeof d.total_granted === 'number') totalUsd = d.total_granted > 10000 ? d.total_granted / quotaUnit : d.total_granted;
    if (typeof d.total_used === 'number') usedUsd = d.total_used > 10000 ? d.total_used / quotaUnit : d.total_used;
    if (typeof d.total_available === 'number') {
      remainingUsd = d.total_available > 10000 ? d.total_available / quotaUnit : d.total_available;
    } else if (totalUsd !== null && usedUsd !== null) {
      remainingUsd = Math.max(0, totalUsd - usedUsd);
    }
    if (typeof d.today_requests === 'number') todayRequests = d.today_requests;
    if (typeof d.today_tokens === 'number') todayTokens = d.today_tokens;
    if (typeof d.total_requests === 'number') totalRequests = d.total_requests;
    if (typeof d.total_tokens === 'number') totalTokens = d.total_tokens;
    source = 'new_api';
  }

  // Format 2: Standard OpenAI / One-API /v1/dashboard/billing/*
  if (remainingUsd === null && subRes.ok && subRes.json) {
    const hard = Number(subRes.json.hard_limit_usd ?? subRes.json.system_hard_limit_usd);
    if (Number.isFinite(hard)) {
      totalUsd = hard;
      if (hard >= 100000000) unlimited = true;
      if (usageRes.ok && usageRes.json && Number.isFinite(Number(usageRes.json.total_usage))) {
        usedUsd = Number(usageRes.json.total_usage) / 100;
        remainingUsd = Math.max(0, totalUsd - usedUsd);
      } else {
        remainingUsd = totalUsd;
      }
      source = 'openai_billing';
    }
  }
  if (todayUsageRes.ok && todayUsageRes.json && Array.isArray(todayUsageRes.json.daily_costs)) {
    let reqs = 0;
    for (const day of todayUsageRes.json.daily_costs) {
      if (Array.isArray(day.line_items)) reqs += day.line_items.length;
    }
    if (todayRequests === null && reqs > 0) todayRequests = reqs;
  }

  if (!modelsRes.ok && remainingUsd === null && !unlimited) {
    const errMsg =
      modelsRes.json?.error?.message ||
      subRes.json?.error?.message ||
      modelsRes.stderr ||
      `中转站返回 HTTP ${modelsRes.httpCode || subRes.httpCode || 0}`;
    throw new Error(`查询失败：${errMsg}`);
  }

  return {
    baseUrl: root,
    stats: {
      remainingUsd,
      usedUsd,
      totalUsd,
      unlimited,
      todayRequests,
      todayTokens,
      totalRequests,
      totalTokens,
      modelsCount: models.length,
      source
    },
    models
  };
}

function backupFileIfExists(filePath, tag) {
  if (!fs.existsSync(filePath)) return null;
  const bkDir = path.join(BACKUPS_DIR, `env-${tag}-${Date.now()}`);
  fs.mkdirSync(bkDir, { recursive: true, mode: 0o700 });
  const dst = path.join(bkDir, path.basename(filePath));
  fs.copyFileSync(filePath, dst);
  return bkDir;
}

export function configureLocalDevEnv({ tool, baseUrl, apiKey }) {
  const root = normalizeRelayBaseUrl(baseUrl);
  const key = String(apiKey || '').trim();
  if (!root || !/^https?:\/\//i.test(root)) throw new Error('请先填写有效的中转站 Base URL');
  if (!key) throw new Error('请先填写 API Key');

  const writtenFiles = [];
  const backups = [];

  if (tool === 'gemini') {
    fs.mkdirSync(GEMINI_CLI_DIR, { recursive: true });
    const envPath = path.join(GEMINI_CLI_DIR, '.env');
    const bk = backupFileIfExists(envPath, 'gemini');
    if (bk) backups.push(bk);
    let lines = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8').split(/\r?\n/) : [];
    const setKv = (k, v) => {
      const idx = lines.findIndex((l) => l.trim().startsWith(`${k}=`));
      if (idx >= 0) lines[idx] = `${k}=${v}`;
      else lines.push(`${k}=${v}`);
    };
    setKv('GOOGLE_GEMINI_BASE_URL', root);
    setKv('GEMINI_API_KEY', key);
    fs.writeFileSync(envPath, `${lines.filter((l, i, arr) => l.trim() || i < arr.length - 1).join('\n')}\n`, { mode: 0o600 });
    writtenFiles.push(envPath);
  } else if (tool === 'claude') {
    const claudeDir = path.join(HOME, '.claude');
    fs.mkdirSync(claudeDir, { recursive: true });
    const settingsPath = path.join(claudeDir, 'settings.json');
    const bk = backupFileIfExists(settingsPath, 'claude');
    if (bk) backups.push(bk);
    let data = {};
    if (fs.existsSync(settingsPath)) {
      try {
        data = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      } catch {
        data = {};
      }
    }
    data.env = {
      ...(data.env && typeof data.env === 'object' ? data.env : {}),
      ANTHROPIC_BASE_URL: root,
      ANTHROPIC_AUTH_TOKEN: key
    };
    fs.writeFileSync(settingsPath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    writtenFiles.push(settingsPath);
  } else if (tool === 'codex') {
    const codexDir = path.join(HOME, '.codex');
    fs.mkdirSync(codexDir, { recursive: true });
    const authPath = path.join(codexDir, 'auth.json');
    const cfgPath = path.join(codexDir, 'config.toml');
    const bk1 = backupFileIfExists(authPath, 'codex-auth');
    const bk2 = backupFileIfExists(cfgPath, 'codex-cfg');
    if (bk1) backups.push(bk1);
    if (bk2) backups.push(bk2);

    let auth = {};
    if (fs.existsSync(authPath)) {
      try {
        auth = JSON.parse(fs.readFileSync(authPath, 'utf8'));
      } catch {
        auth = {};
      }
    }
    auth.OPENAI_API_KEY = key;
    fs.writeFileSync(authPath, `${JSON.stringify(auth, null, 2)}\n`, { mode: 0o600 });
    writtenFiles.push(authPath);

    const apiV1 = `${root}/v1`;
    let toml = fs.existsSync(cfgPath) ? fs.readFileSync(cfgPath, 'utf8') : '';
    if (/^\s*base_url\s*=/m.test(toml)) {
      toml = toml.replace(/^\s*base_url\s*=.*$/m, `base_url = "${apiV1}"`);
    } else {
      toml = `${toml.trimEnd()}\n\n# Configured by Gemini Tools\nmodel_provider = "custom_relay"\n\n[model_providers.custom_relay]\nname = "Custom Relay"\nbase_url = "${apiV1}"\nwire_api = "responses"\n`.trimStart();
    }
    fs.writeFileSync(cfgPath, toml, { mode: 0o600 });
    writtenFiles.push(cfgPath);
  } else {
    throw new Error(`不支持的工具类型：${tool}`);
  }

  return { tool, writtenFiles, backups };
}

// ============================================================================
// Per-Account Quota Refresh (Google Code Assist / Gemini CLI) & Auto-Updater
// ============================================================================

export function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split(/[-+]/)[0].split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split(/[-+]/)[0].split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export function parseQuotaBuckets(rawQuota) {
  const rawBuckets = Array.isArray(rawQuota?.buckets) ? rawQuota.buckets : [];
  const byModel = new Map();
  for (const b of rawBuckets) {
    if (!b || !b.modelId || b.remainingFraction === null || b.remainingFraction === undefined) continue;
    const frac = Math.max(0, Math.min(1, Number(b.remainingFraction)));
    if (!Number.isFinite(frac)) continue;
    const id = String(b.modelId);
    const prev = byModel.get(id);
    if (!prev || frac < prev.remainingFraction) {
      let label = id
        .replace(/^models\//, '')
        .replace(/^gemini-/, '')
        .replace(/-preview.*$/, ' (Preview)')
        .replace(/-exp.*$/, ' (Exp)');
      byModel.set(id, {
        modelId: id,
        label,
        remainingFraction: frac,
        remainingPct: Math.round(frac * 100),
        resetTime: b.resetTime || null,
        tokenType: b.tokenType || 'REQUESTS'
      });
    }
  }
  const priority = (id) => {
    const l = id.toLowerCase();
    if (l.includes('2.5-pro')) return 1;
    if (l.includes('2.5-flash') && !l.includes('lite')) return 2;
    if (l.includes('pro')) return 3;
    if (l.includes('flash') && !l.includes('lite')) return 4;
    return 5;
  };
  return [...byModel.values()].sort((x, y) => priority(x.modelId) - priority(y.modelId) || x.modelId.localeCompare(y.modelId));
}

function findOAuthCredsForAccount(cfg, { email, cliSlotId }) {
  const normEmail = (email || '').trim().toLowerCase();
  if (cliSlotId) {
    const p = path.join(CLI_VAULT_DIR, cliSlotId, 'oauth_creds.json');
    if (fs.existsSync(p)) {
      try {
        return { source: 'cli_vault', cliSlotId, filePath: p, creds: JSON.parse(fs.readFileSync(p, 'utf8')) };
      } catch {
        // ignore
      }
    }
  }
  if (normEmail) {
    const matched = cfg.cliSlots.find((s) => (s.email || '').trim().toLowerCase() === normEmail);
    if (matched) {
      const p = path.join(CLI_VAULT_DIR, matched.id, 'oauth_creds.json');
      if (fs.existsSync(p)) {
        try {
          return { source: 'cli_vault', cliSlotId: matched.id, filePath: p, creds: JSON.parse(fs.readFileSync(p, 'utf8')) };
        } catch {
          // ignore
        }
      }
    }
    const liveCli = inspectLiveCliAuth();
    if (liveCli.loggedIn && (liveCli.email || '').trim().toLowerCase() === normEmail && fs.existsSync(GEMINI_CLI_OAUTH)) {
      try {
        return { source: 'live_cli', cliSlotId: null, filePath: GEMINI_CLI_OAUTH, creds: JSON.parse(fs.readFileSync(GEMINI_CLI_OAUTH, 'utf8')) };
      } catch {
        // ignore
      }
    }
  }
  return null;
}

async function refreshSingleAccountQuota(cfg, { desktopSlotId = null, cliSlotId = null } = {}) {
  const deskSlot = desktopSlotId ? cfg.desktopSlots.find((s) => s.id === desktopSlotId) : null;
  const cliSlot = cliSlotId ? cfg.cliSlots.find((s) => s.id === cliSlotId) : null;
  const primary = deskSlot || cliSlot;
  if (!primary) throw new Error('未找到目标账号槽位');

  const email = (primary.email || '').trim();
  const normEmail = email.toLowerCase();
  const matchedDesk = deskSlot || (normEmail ? cfg.desktopSlots.find((s) => (s.email || '').trim().toLowerCase() === normEmail) : null);
  const matchedCli = cliSlot || (normEmail ? cfg.cliSlots.find((s) => (s.email || '').trim().toLowerCase() === normEmail) : null);

  const found = findOAuthCredsForAccount(cfg, { email, cliSlotId: matchedCli?.id || cliSlotId });
  if (!found || !found.creds) {
    const snapMeta = matchedDesk ? getSlotVaultMeta(matchedDesk.id) : null;
    const quota = {
      updatedAt: new Date().toISOString(),
      source: 'desktop_snapshot_only',
      needsOAuth: true,
      buckets: [],
      note: snapMeta?.hasAuth
        ? '桌面端加密快照完好；通过「OAuth 授权」关联该邮箱即可实时查询 Pro / Flash 配额百分比'
        : '尚未绑定快照或 OAuth Token，请先完成授权绑定'
    };
    if (matchedDesk) matchedDesk.quota = quota;
    saveConfig(cfg);
    return { ok: true, needsOAuth: true, quota };
  }

  const eff = await resolveEffectiveProxy(cfg);
  const proxyUrl = eff.enabled ? eff.url : null;
  const strictProxy = false;

  let creds = { ...found.creds };
  let accessToken = creds.access_token || '';
  const needsRefresh = !accessToken || !creds.expiry_date || Date.now() > Number(creds.expiry_date) - 120_000;

  if (needsRefresh) {
    if (!creds.refresh_token) {
      throw new Error('当前凭证已过期且缺少 refresh_token，请通过「OAuth 授权」重新登录');
    }
    try {
      const fresh = await exchangeRefreshTokenForAccess({
        refreshToken: creds.refresh_token,
        proxyUrl,
        strictProxy
      });
      accessToken = fresh.access_token;
      creds = {
        ...creds,
        access_token: fresh.access_token,
        id_token: fresh.id_token || creds.id_token,
        expiry_date: Date.now() + Number(fresh.expires_in || 3600) * 1000
      };
      if (found.cliSlotId) {
        writeOAuthCredsToCliVault(found.cliSlotId, creds, email, primary.name);
        if (cfg.activeCliSlotId === found.cliSlotId) restoreCliSlotToLive(found.cliSlotId);
      } else if (found.source === 'live_cli') {
        fs.writeFileSync(GEMINI_CLI_OAUTH, JSON.stringify(creds, null, 2), { mode: 0o600 });
      }
    } catch (err) {
      const msg = String(err.message || '');
      if (msg.includes('unauthorized_client')) {
        const quota = {
          updatedAt: new Date().toISOString(),
          source: 'token_client_mismatch',
          needsOAuth: true,
          buckets: [],
          note: '该凭证由其他客户端签发且令牌已过期，请点右上角「+ → OAuth 授权」重新授权一次即可实时查询配额'
        };
        if (matchedDesk) matchedDesk.quota = quota;
        if (matchedCli) matchedCli.quota = quota;
        saveConfig(cfg);
        return { ok: true, needsOAuth: true, quota };
      }
      throw err;
    }
  }

  const authHeaders = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json'
  };

  const loadRes = await curlRequest({
    url: 'https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist',
    method: 'POST',
    headers: authHeaders,
    body: {
      metadata: {
        ideType: 'IDE_UNSPECIFIED',
        platform: 'PLATFORM_UNSPECIFIED',
        pluginType: 'GEMINI'
      }
    },
    proxyUrl,
    strictProxy,
    timeoutSec: 12
  });

  if (!loadRes.ok || !loadRes.json) {
    const errMsg = loadRes.json?.error?.message || loadRes.stderr || `HTTP ${loadRes.httpCode}`;
    throw new Error(`拉取账号订阅信息失败：${errMsg}`);
  }

  const projectId = loadRes.json.cloudaicompanionProject || null;
  const rawTierName = loadRes.json.paidTier?.name || loadRes.json.currentTier?.name || '';
  const rawTierId = loadRes.json.paidTier?.id || loadRes.json.currentTier?.id || '';
  let detectedTier = null;
  if (/ultra/i.test(rawTierName) || /ultra/i.test(rawTierId)) detectedTier = 'Google AI Ultra';
  else if (/pro|g1/i.test(rawTierName) || /pro|g1/i.test(rawTierId)) detectedTier = 'Google AI Pro';
  else if (/standard|enterprise|workspace/i.test(rawTierName) || /standard/i.test(rawTierId)) detectedTier = 'Google Workspace';
  else if (/free/i.test(rawTierName) || /free/i.test(rawTierId)) detectedTier = 'Free';

  let buckets = [];
  if (projectId) {
    const quotaRes = await curlRequest({
      url: 'https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota',
      method: 'POST',
      headers: authHeaders,
      body: { project: projectId },
      proxyUrl,
      strictProxy,
      timeoutSec: 12
    });
    if (quotaRes.ok && quotaRes.json) {
      buckets = parseQuotaBuckets(quotaRes.json);
    }
  }

  const quota = {
    updatedAt: new Date().toISOString(),
    source: 'google_code_assist',
    needsOAuth: false,
    tierName: rawTierName || detectedTier || primary.tier || null,
    projectId,
    buckets,
    note: buckets.length ? null : 'Token 有效，该账号暂无细分模型配额桶返回'
  };

  if (matchedDesk) {
    matchedDesk.quota = quota;
    if (detectedTier) matchedDesk.tier = detectedTier;
  }
  if (matchedCli) {
    matchedCli.quota = quota;
    if (detectedTier) matchedCli.tier = detectedTier;
  }
  saveConfig(cfg);
  return { ok: true, needsOAuth: false, quota, detectedTier };
}

async function checkForUpdates(cfg, { force = false } = {}) {
  const now = Date.now();
  if (!force && cachedUpdateCheck.data && now - cachedUpdateCheck.at < 3600_000) {
    return cachedUpdateCheck.data;
  }
  const eff = await resolveEffectiveProxy(cfg);
  const proxyUrl = eff.enabled ? eff.url : null;
  const res = await curlRequest({
    url: `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': `Gemini-Tools/${APP_VERSION}`
    },
    proxyUrl,
    strictProxy: false,
    timeoutSec: 8
  });

  if (!res.ok || !res.json?.tag_name) {
    const errMsg = res.json?.message || res.stderr || `HTTP ${res.httpCode}`;
    return {
      ok: false,
      currentVersion: APP_VERSION,
      latestVersion: null,
      hasUpdate: false,
      releaseUrl: `https://github.com/${GITHUB_REPO}/releases`,
      error: `检查更新失败：${errMsg}`,
      checkedAt: new Date().toISOString()
    };
  }

  const rel = res.json;
  const latestVersion = String(rel.tag_name).replace(/^v/i, '');
  const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
  const assets = Array.isArray(rel.assets) ? rel.assets : [];
  const pickAsset = (ext) =>
    assets.find((a) => a.name?.endsWith(ext) && a.name.includes(arch)) ||
    assets.find((a) => a.name?.endsWith(ext)) ||
    null;

  const zipAsset = pickAsset('.zip');
  const dmgAsset = pickAsset('.dmg');
  const shaAsset = assets.find((a) => a.name === 'SHA256SUMS.txt') || null;

  const data = {
    ok: true,
    currentVersion: APP_VERSION,
    latestVersion,
    hasUpdate: compareSemver(latestVersion, APP_VERSION) > 0,
    releaseUrl: rel.html_url || `https://github.com/${GITHUB_REPO}/releases`,
    releaseName: rel.name || rel.tag_name,
    releaseNotes: String(rel.body || '').slice(0, 4000),
    publishedAt: rel.published_at || null,
    zipAsset: zipAsset ? { name: zipAsset.name, url: zipAsset.browser_download_url, size: zipAsset.size } : null,
    dmgAsset: dmgAsset ? { name: dmgAsset.name, url: dmgAsset.browser_download_url, size: dmgAsset.size } : null,
    shaAsset: shaAsset ? { name: shaAsset.name, url: shaAsset.browser_download_url } : null,
    canAutoInstall: Boolean(zipAsset && fs.existsSync('/Applications/Gemini Tools.app')),
    checkedAt: new Date().toISOString()
  };
  cachedUpdateCheck = { at: now, data };
  return data;
}

async function installLatestUpdate(cfg) {
  const info = await checkForUpdates(cfg, { force: true });
  if (!info.ok) throw new Error(info.error || '无法连接 GitHub Releases');
  if (!info.hasUpdate) throw new Error(`当前已是最新版本 v${APP_VERSION}`);
  if (!info.zipAsset?.url) throw new Error('该 Release 未包含可自动安装的 .zip 包，请前往 GitHub 下载 .dmg');

  const eff = await resolveEffectiveProxy(cfg);
  const proxyArgs = eff.enabled && eff.url ? ['-x', eff.url] : [];
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-tools-update-'));
  const zipPath = path.join(workDir, info.zipAsset.name);
  const extractDir = path.join(workDir, 'extracted');
  fs.mkdirSync(extractDir, { recursive: true });

  const downloadFile = async (url, dst) => {
    let r = await execSafe('/usr/bin/curl', ['-fsSL', '--max-time', '90', ...proxyArgs, '-o', dst, url], 95_000);
    if (!r.ok && proxyArgs.length) {
      r = await execSafe('/usr/bin/curl', ['-fsSL', '--max-time', '90', '--noproxy', '*', '-o', dst, url], 95_000);
    }
    if (!r.ok) throw new Error(`下载更新失败：${r.stderr || '网络错误'}`);
  };

  await downloadFile(info.zipAsset.url, zipPath);

  // Verify SHA-256 against SHA256SUMS.txt if published
  if (info.shaAsset?.url) {
    const shaPath = path.join(workDir, 'SHA256SUMS.txt');
    await downloadFile(info.shaAsset.url, shaPath);
    const shaText = fs.readFileSync(shaPath, 'utf8');
    const matchLine = shaText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.endsWith(info.zipAsset.name));
    if (matchLine) {
      const expected = matchLine.split(/\s+/)[0].toLowerCase();
      const actual = crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex').toLowerCase();
      if (expected !== actual) {
        safeRm(workDir);
        throw new Error('更新包 SHA-256 校验失败，已中止安装以保证安全');
      }
    }
  }

  const unzip = await execSafe('/usr/bin/ditto', ['-x', '-k', zipPath, extractDir], 30_000);
  if (!unzip.ok) {
    safeRm(workDir);
    throw new Error(`解压更新包失败：${unzip.stderr}`);
  }

  const newApp = path.join(extractDir, 'Gemini Tools.app');
  if (!fs.existsSync(newApp)) {
    safeRm(workDir);
    throw new Error('更新包中未找到 Gemini Tools.app');
  }

  const verify = await execSafe('/usr/bin/codesign', ['--verify', '--deep', '--strict', newApp], 10_000);
  if (!verify.ok) {
    safeRm(workDir);
    throw new Error('更新包签名校验未通过，已中止安装');
  }

  // Spawn detached handoff script so current app can quit cleanly while swapping /Applications/Gemini Tools.app
  const scriptPath = path.join(workDir, 'apply-update.sh');
  const scriptBody = `#!/bin/sh
sleep 1.2
osascript -e 'tell application "Gemini Tools" to quit' >/dev/null 2>&1 || true
pkill -x "GeminiTools" >/dev/null 2>&1 || true
pkill -f "Gemini Tools.app/Contents/Resources/server.mjs" >/dev/null 2>&1 || true
sleep 1
BACKUP_APP="${workDir}/Gemini Tools.app.bak"
if [ -d "/Applications/Gemini Tools.app" ]; then
  mv "/Applications/Gemini Tools.app" "$BACKUP_APP" || exit 1
fi
if cp -R "${newApp}" "/Applications/Gemini Tools.app"; then
  xattr -dr com.apple.quarantine "/Applications/Gemini Tools.app" >/dev/null 2>&1 || true
  open "/Applications/Gemini Tools.app"
  rm -rf "${workDir}"
else
  if [ -d "$BACKUP_APP" ]; then
    mv "$BACKUP_APP" "/Applications/Gemini Tools.app" >/dev/null 2>&1 || true
  fi
  exit 1
fi
`;
  fs.writeFileSync(scriptPath, scriptBody, { mode: 0o700 });
  const child = spawn('/bin/sh', [scriptPath], { detached: true, stdio: 'ignore' });
  child.unref();

  return {
    ok: true,
    targetVersion: info.latestVersion,
    relaunching: true
  };
}

// ============================================================================
// Antigravity Tools Read-Only Account Directory Reader
// ============================================================================

export function readAntigravityDirectory() {
  if (!fs.existsSync(AGY_ACCOUNTS_INDEX)) {
    return { available: false, count: 0, accounts: [] };
  }
  try {
    const idx = JSON.parse(fs.readFileSync(AGY_ACCOUNTS_INDEX, 'utf8'));
    const list = Array.isArray(idx.accounts) ? idx.accounts : [];
    const accounts = list.map((item) => {
      let tier = 'Google';
      const detailPath = path.join(AGY_ACCOUNTS_DIR, `${item.id}.json`);
      if (fs.existsSync(detailPath)) {
        try {
          const detail = JSON.parse(fs.readFileSync(detailPath, 'utf8'));
          const rawTier = detail?.quota?.subscription_tier || detail?.quota?.raw_tier || '';
          if (/ultra/i.test(rawTier)) tier = 'Google AI Ultra';
          else if (/pro/i.test(rawTier)) tier = 'Google AI Pro';
          else if (rawTier) tier = String(rawTier);
        } catch {
          // ignore
        }
      }
      // Strictly metadata only — never read or expose Antigravity OAuth tokens
      return {
        sourceId: item.id,
        email: item.email || '',
        name: item.name || '',
        tier,
        disabled: Boolean(item.disabled)
      };
    });
    return { available: true, count: accounts.length, accounts };
  } catch {
    return { available: false, count: 0, accounts: [] };
  }
}

// ============================================================================
// Network Doctor & Self-Healing
// ============================================================================

async function runCurlProbe(url, extraArgs = []) {
  const start = Date.now();
  const r = await execSafe(
    '/usr/bin/curl',
    [
      '-sS',
      '-o',
      '/dev/null',
      '--max-time',
      '5',
      '-w',
      '%{http_code}|%{remote_ip}|%{time_connect}|%{time_appconnect}|%{time_total}',
      ...extraArgs,
      url
    ],
    7000
  );
  const parts = (r.stdout || '').trim().split('|');
  const httpCode = Number(parts[0] || 0);
  return {
    ok: r.ok && httpCode > 0,
    exitCode: r.code,
    httpCode,
    remoteIp: parts[1] || '',
    connectSec: Number(parts[2] || 0),
    tlsSec: Number(parts[3] || 0),
    totalMs: Date.now() - start,
    error: r.ok ? null : (r.stderr || '').trim().slice(0, 200)
  };
}

function findTailscaleBin() {
  for (const p of ['/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale']) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

async function runNetworkDoctor(cfg) {
  const tsBin = findTailscaleBin();
  const [sysProxy, dnsRes, tsStatusRes, launchctlHttps, digGemini, digOauthA, digOauthAAAA] = await Promise.all([
    detectSystemProxy(),
    execSafe('/usr/sbin/scutil', ['--dns'], 3000),
    tsBin ? execSafe(tsBin, ['dns', 'status'], 3000) : Promise.resolve({ ok: false, stdout: '', stderr: '' }),
    execSafe('/bin/launchctl', ['getenv', 'HTTPS_PROXY'], 2000),
    execSafe('/usr/bin/dscacheutil', ['-q', 'host', '-a', 'name', 'gemini.google.com'], 3000),
    execSafe('/usr/bin/dscacheutil', ['-q', 'host', '-a', 'name', 'www.googleapis.com'], 3000),
    execSafe('/usr/bin/dig', ['+short', '@114.114.114.114', 'www.googleapis.com', 'A'], 3000)
  ]);

  const effProxy = await resolveEffectiveProxy(cfg);
  const proxyArgs = effProxy.enabled && effProxy.url ? ['-x', effProxy.url] : [];

  const [probeOauthDirectV4, probeOauthDirectV6, probeOauthProxy, probeGeminiDirect, probeGeminiProxy] =
    await Promise.all([
      runCurlProbe('https://www.googleapis.com/oauth2/v4/token', ['-4']),
      runCurlProbe('https://www.googleapis.com/oauth2/v4/token', ['-6']),
      effProxy.enabled ? runCurlProbe('https://www.googleapis.com/oauth2/v4/token', proxyArgs) : Promise.resolve(null),
      runCurlProbe('https://gemini.google.com/', []),
      effProxy.enabled ? runCurlProbe('https://gemini.google.com/', proxyArgs) : Promise.resolve(null)
    ]);

  // Analyze Tailscale DNS override
  const tailscaleDnsEnabled = /Tailscale DNS:\s*enabled/i.test(tsStatusRes.stdout);
  const firstResolverHas100 = /resolver #1[\s\S]*?100\.100\.100\.100/.test(dnsRes.stdout);
  const geminiIps = [...(digGemini.stdout || '').matchAll(/ip_address:\s*([^\s]+)/g)].map((m) => m[1]);
  const wwwIpv4 = [...(digOauthA.stdout || '').matchAll(/ip_address:\s*([^\s]+)/g)].map((m) => m[1]);
  const wwwIpv6 = [...(digOauthA.stdout || '').matchAll(/ipv6_address:\s*([^\s]+)/g)].map((m) => m[1]);
  const clashFakeIpWorking = /^198\.18\./.test((digOauthAAAA.stdout || '').trim());

  const geminiDnsPoisoned =
    geminiIps.some((ip) => ip.startsWith('173.252.') || ip.startsWith('31.13.') || ip.startsWith('157.240.')) ||
    (!probeGeminiDirect.ok && Boolean(probeGeminiProxy?.ok));

  const diagLog = readLatestDiagnosticLog();
  const sysPrefs = readGeminiSysPreferences();
  const issues = [];

  if (!sysPrefs.enableProxyResolver) {
    issues.push({
      id: 'gemini_proxy_resolver_disabled',
      severity: 'critical',
      title: 'Gemini.app 原生代理解析开关 (EnableProxyResolver) 未开启',
      detail:
        'Google Gemini macOS 默认关闭 EnableProxyResolver 并强制 libcurl 使用 NOPROXY="*"（会忽略所有 HTTPS_PROXY 环境变量），导致换取 Token 时绕过 Clash Verge 强行直连 IPv6 触发 curl code 35。点击下方一键写入 sys_preferences.json 即可根治！',
      fixAction: 'enable_gemini_proxy_resolver'
    });
  }
  if (tailscaleDnsEnabled && firstResolverHas100) {
    issues.push({
      id: 'tailscale_dns_override',
      severity: sysPrefs.enableProxyResolver ? 'warning' : 'critical',
      title: 'Tailscale DNS (100.100.100.100) 抢占在 Clash Verge TUN 之前',
      detail:
        'macOS resolver #1 指向 Tailscale MagicDNS，绕过了 Clash Verge 的 Fake-IP DNS 劫持。开启 Gemini 原生系统代理开关后登录不再受此影响，也可按需一键关闭 Tailscale DNS。',
      fixAction: 'disable_tailscale_dns'
    });
  }
  if (!probeOauthDirectV6.ok && probeOauthDirectV6.exitCode === 35 && !sysPrefs.enableProxyResolver) {
    issues.push({
      id: 'ipv6_curl_35',
      severity: 'critical',
      title: '直连 IPv6 访问 www.googleapis.com 触发 curl code 35 (TLS 握手中断)',
      detail:
        '本机 IPv6 走物理网卡 en13 未进入 Clash TUN，未开启 EnableProxyResolver 时 Gemini 会撞上此错误，导致 Chrome 点完登录后客户端无反应。',
      fixAction: 'enable_gemini_proxy_resolver'
    });
  }
  if (geminiDnsPoisoned) {
    issues.push({
      id: 'gemini_dns_poisoned',
      severity: 'warning',
      title: `gemini.google.com 系统 DNS 解析异常 (${geminiIps.join(', ') || '超时'})`,
      detail: '通过代理 (127.0.0.1:7897) 可正常 TLS 连接，但系统默认 DNS 未命中 Clash Fake-IP。',
      fixAction: 'disable_tailscale_dns'
    });
  }
  if (diagLog.parsed.curlCode35Detected && !diagLog.parsed.proxyResolverEnabled) {
    issues.push({
      id: 'log_curl_35',
      severity: 'info',
      title: '最近一次 Gemini.app 日志记录了 curl code 35 登录失败（当时原生代理未开启）',
      detail: `日志文件：${diagLog.fileName} — 开启 EnableProxyResolver 并重启 Gemini 后即可通过系统代理完成登录。`,
      fixAction: 'enable_gemini_proxy_resolver'
    });
  }

  return {
    checkedAt: new Date().toISOString(),
    healthy: issues.filter((i) => i.severity === 'critical').length === 0 && Boolean(probeOauthProxy?.ok || probeOauthDirectV4.ok),
    systemProxy: sysProxy,
    effectiveProxy: effProxy,
    geminiProxyResolver: {
      enabled: sysPrefs.enableProxyResolver,
      fileExists: sysPrefs.exists,
      path: GEMINI_SYS_PREFS,
      activeInLatestLog: Boolean(diagLog.parsed.proxyResolverEnabled)
    },
    launchctlHttpsProxy: (launchctlHttps.stdout || '').trim() || null,
    tailscaleInstalled: Boolean(tsBin),
    tailscaleDnsEnabled,
    firstResolverIsTailscale: firstResolverHas100,
    clashFakeIpAvailable: clashFakeIpWorking,
    dns: {
      geminiIps,
      wwwIpv4,
      wwwIpv6,
      geminiDnsPoisoned
    },
    probes: {
      oauthDirectV4: probeOauthDirectV4,
      oauthDirectV6: probeOauthDirectV6,
      oauthProxy: probeOauthProxy,
      geminiDirect: probeGeminiDirect,
      geminiProxy: probeGeminiProxy
    },
    latestLog: diagLog.parsed,
    issues
  };
}

// ============================================================================
// HTTP State Builder & API Router
// ============================================================================

async function buildState() {
  const cfg = loadConfig();
  const [appInfo, effProxy] = await Promise.all([getGeminiAppInfo(), resolveEffectiveProxy(cfg)]);
  const liveCli = inspectLiveCliAuth();
  const agyDir = readAntigravityDirectory();

  const desktopSlots = cfg.desktopSlots.map((slot) => ({
    ...slot,
    active: cfg.activeDesktopSlotId === slot.id,
    vault: getSlotVaultMeta(slot.id)
  }));

  const cliSlots = cfg.cliSlots.map((slot) => ({
    ...slot,
    active: cfg.activeCliSlotId === slot.id,
    vault: getCliVaultMeta(slot.id)
  }));

  const oauthClient = discoverGeminiCliOAuthClient();
  return {
    appName: 'Gemini Tools',
    version: APP_VERSION,
    port: PORT,
    busy: operationLock,
    proxy: cfg.proxy,
    effectiveProxy: effProxy,
    oauthReady: oauthClient.available,
    geminiApp: appInfo,
    computerUse: {
      language: appInfo.language,
      proxyResolverReady: Boolean(appInfo.proxyResolver?.enabled),
      boundAccounts: desktopSlots.filter((s) => s.vault?.hasSnapshot && s.vault?.hasAuth).length,
      totalAccounts: desktopSlots.length,
      activeAccountName: desktopSlots.find((s) => s.active)?.name || null,
      supportedRegions: ['US 美区', 'JP 日区', 'IN 印区', 'KR 韩区']
    },
    activeDesktopSlotId: cfg.activeDesktopSlotId,
    desktopSlots,
    geminiCli: {
      installed: fs.existsSync('/opt/homebrew/bin/gemini') || fs.existsSync('/usr/local/bin/gemini'),
      live: liveCli,
      activeCliSlotId: cfg.activeCliSlotId,
      slots: cliSlots
    },
    antigravityDirectory: agyDir,
    relay: cfg.relay
  };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

async function withLock(fn) {
  if (operationLock) {
    const err = new Error('正在执行切换或快照操作，请稍候...');
    err.statusCode = 409;
    throw err;
  }
  operationLock = true;
  try {
    return await fn();
  } finally {
    operationLock = false;
  }
}

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const full = path.resolve(PUBLIC_DIR, rel);
  if (!full.startsWith(PUBLIC_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  const ext = path.extname(full).toLowerCase();
  const mime =
    {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.gif': 'image/gif',
      '.woff2': 'font/woff2',
      '.woff': 'font/woff',
      '.json': 'application/json; charset=utf-8'
    }[ext] || 'application/octet-stream';
  const cacheCtl = ext === '.woff2' || ext === '.gif' ? 'public, max-age=86400' : 'no-store';
  res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': cacheCtl });
  fs.createReadStream(full).pipe(res);
}

async function handleApi(req, res, pathname) {
  const method = req.method || 'GET';

  if (method === 'GET' && pathname === '/api/state') {
    return sendJson(res, 200, await buildState());
  }

  if (method === 'GET' && pathname === '/api/doctor') {
    const cfg = loadConfig();
    return sendJson(res, 200, await runNetworkDoctor(cfg));
  }

  if (method === 'GET' && pathname === '/api/logs') {
    return sendJson(res, 200, readLatestDiagnosticLog());
  }

  // --- Proxy config ---
  if (method === 'POST' && pathname === '/api/settings/proxy') {
    const body = await readJsonBody(req);
    const cfg = loadConfig();
    if (['auto', 'custom', 'direct'].includes(body.mode)) cfg.proxy.mode = body.mode;
    if (typeof body.customUrl === 'string' && body.customUrl.trim()) cfg.proxy.customUrl = body.customUrl.trim();
    if (typeof body.noProxy === 'string' && body.noProxy.trim()) cfg.proxy.noProxy = body.noProxy.trim();
    if (typeof body.strictMode === 'boolean') cfg.proxy.strictMode = body.strictMode;
    if (Array.isArray(body.nodes)) cfg.proxy.nodes = body.nodes;
    saveConfig(cfg);
    const eff = await resolveEffectiveProxy(cfg);
    await syncGeminiProxyResolver(eff.enabled);
    return sendJson(res, 200, { ok: true, state: await buildState() });
  }

  // --- Open external URL in default browser ---
  if (method === 'POST' && pathname === '/api/open-url') {
    const body = await readJsonBody(req);
    const url = String(body.url || '').trim();
    if (!/^https?:\/\//i.test(url)) {
      return sendJson(res, 400, { ok: false, error: '仅支持打开 http:// 或 https:// 链接' });
    }
    await execSafe('/usr/bin/open', [url], 3000);
    return sendJson(res, 200, { ok: true });
  }

  // --- OAuth Flow (Screenshot 2: OAuth 授权 / Refresh Token / 从数据库导入) ---
  if (method === 'POST' && pathname === '/api/oauth/start') {
    const body = await readJsonBody(req);
    const cfg = loadConfig();
    const result = await startOAuthSession(cfg, body);
    return sendJson(res, 200, { ok: true, ...result });
  }

  const oauthStatusMatch = pathname.match(/^\/api\/oauth\/status\/([^/]+)$/);
  if (oauthStatusMatch && method === 'GET') {
    const sessionId = decodeURIComponent(oauthStatusMatch[1]);
    const sess = activeOAuthSessions.get(sessionId);
    if (!sess) {
      return sendJson(res, 404, { ok: false, error: 'OAuth 会话已过期或不存在' });
    }
    const desktopAuth = inspectAppSupportAuthFiles(GEMINI_APP_SUPPORT);
    return sendJson(res, 200, {
      ok: true,
      sessionId: sess.id,
      mode: sess.mode,
      status: sess.status,
      authUrl: sess.authUrl,
      proxyUsed: sess.proxyUsed,
      proxyLabel: sess.proxyLabel,
      error: sess.error,
      result: sess.result,
      desktopAuthReady: desktopAuth.hasAuth,
      state: sess.status === 'completed' ? await buildState() : undefined
    });
  }

  if (method === 'POST' && pathname === '/api/oauth/complete') {
    const body = await readJsonBody(req);
    const cfg = loadConfig();
    const sess = body.sessionId ? activeOAuthSessions.get(body.sessionId) : null;

    if (sess && sess.status === 'completed') {
      const result = sess.result;
      closeOAuthSession(sess.id);
      return sendJson(res, 200, { ok: true, completed: true, result, state: await buildState() });
    }

    // Manual callback URL paste fallback (if browser didn't auto-callback)
    if (sess && sess.mode === 'google_oauth' && typeof body.callbackUrl === 'string' && body.callbackUrl.includes('code=')) {
      const u = new URL(body.callbackUrl.trim());
      const code = u.searchParams.get('code');
      if (!code) throw new Error('回调链接中未包含 code 参数');
      const tokens = await exchangeOAuthCodeForTokens({
        code,
        redirectUri: sess.redirectUri,
        proxyUrl: sess.proxyUsed,
        strictProxy: sess.strictProxy
      });
      const userInfo = await fetchGoogleUserInfo(tokens.access_token, tokens.id_token, sess.proxyUsed, sess.strictProxy);
      const saved = saveAccountFromTokens(cfg, tokens, userInfo, {
        accountType: sess.accountType,
        proxyLabel: sess.proxyLabel,
        activateCli: true,
        syncDesktopSlot: true
      });
      closeOAuthSession(sess.id);
      return sendJson(res, 200, { ok: true, completed: true, result: saved, state: await buildState() });
    }

    // Desktop-only OAuth mode: capture live Gemini.app login once account_config lands
    if (!sess || sess.mode === 'desktop_only') {
      const liveAuth = inspectAppSupportAuthFiles(GEMINI_APP_SUPPORT);
      if (!liveAuth.hasAuth) {
        return sendJson(res, 400, {
          ok: false,
          error: '尚未检测到 Gemini.app 凭证落盘，请先在浏览器点完登录并等 Gemini 桌面端进入聊天主界面后再点击继续'
        });
      }
      const captured = await withLock(async () => {
        const latestCfg = loadConfig();
        const email = String(body.email || '').trim();
        const name = String(body.name || '').trim() || (email ? email.split('@')[0] : `Google Pro 账号 ${latestCfg.desktopSlots.length + 1}`);
        const tier = String(body.tier || (sess?.accountType === 'enterprise' ? 'Google Workspace' : 'Google AI Pro'));
        let slot = latestCfg.desktopSlots.find((s) => email && s.email && s.email.toLowerCase() === email.toLowerCase());
        if (!slot) {
          slot = {
            id: slugId('desk'),
            name,
            email,
            tier,
            accountType: sess?.accountType || 'personal',
            proxyNode: sess?.proxyLabel || '默认',
            note: '通过 Gemini.app 原生 OAuth 捕获',
            color: pickColor(latestCfg.desktopSlots.length),
            createdAt: new Date().toISOString(),
            lastUsedAt: new Date().toISOString()
          };
          latestCfg.desktopSlots.push(slot);
        }
        const meta = await snapshotLiveDesktopToDir(path.join(DESKTOP_VAULT_DIR, slot.id));
        latestCfg.activeDesktopSlotId = slot.id;
        slot.lastUsedAt = new Date().toISOString();
        saveConfig(latestCfg);
        await launchGeminiWithProxy(latestCfg);
        return { slot, meta };
      });
      if (sess) closeOAuthSession(sess.id);
      return sendJson(res, 200, { ok: true, completed: true, result: captured, state: await buildState() });
    }

    return sendJson(res, 400, {
      ok: false,
      error: sess.error || '浏览器回调尚未到达，请在浏览器完成 Google 登录授权，或将跳转后的 localhost 链接粘贴进来'
    });
  }

  if (method === 'POST' && pathname === '/api/oauth/cancel') {
    const body = await readJsonBody(req);
    if (body.sessionId) closeOAuthSession(body.sessionId);
    return sendJson(res, 200, { ok: true });
  }

  // --- Refresh Token Import (Single or Batch) ---
  if (method === 'POST' && pathname === '/api/accounts/import-refresh-token') {
    const body = await readJsonBody(req);
    const cfg = loadConfig();
    const proxyInfo = await resolveNodeProxy(cfg, body);
    const accountType = body.accountType === 'enterprise' ? 'enterprise' : 'personal';
    const tier = String(body.tier || (accountType === 'enterprise' ? 'Google Workspace' : 'Google AI Pro'));
    const target = body.target || 'cli_and_desktop';

    let items = [];
    const rawText = String(body.tokens || body.refreshToken || '').trim();
    if (!rawText) {
      return sendJson(res, 400, { ok: false, error: '请粘贴至少一条 Google OAuth Refresh Token（通常以 1// 开头）' });
    }
    if (rawText.startsWith('[') || rawText.startsWith('{')) {
      try {
        const parsed = JSON.parse(rawText);
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        items = arr
          .map((x) => (typeof x === 'string' ? { refreshToken: x } : { refreshToken: x.refresh_token || x.refreshToken, email: x.email, name: x.name }))
          .filter((x) => x.refreshToken);
      } catch {
        // fallback to line split
      }
    }
    if (!items.length) {
      items = rawText
        .split(/[\r\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((refreshToken) => ({ refreshToken }));
    }

    const imported = [];
    const failed = [];
    for (const item of items) {
      try {
        if (target === 'desktop_launch') {
          await launchGeminiWithProxy(cfg, {
            restartIfNeeded: true,
            overrideProxyUrl: proxyInfo.proxyUrl || '__DIRECT__',
            extraArgs: [`--refresh_token=${item.refreshToken}`]
          });
          imported.push({ email: item.email || '桌面端已通过 --refresh_token 启动', launchedDesktop: true });
          continue;
        }
        const tokens = await exchangeRefreshTokenForAccess({
          refreshToken: item.refreshToken,
          proxyUrl: proxyInfo.proxyUrl,
          strictProxy: proxyInfo.strict
        });
        const userInfo = await fetchGoogleUserInfo(tokens.access_token, tokens.id_token, proxyInfo.proxyUrl, proxyInfo.strict);
        const saved = saveAccountFromTokens(cfg, tokens, userInfo, {
          email: item.email,
          name: item.name,
          accountType,
          tier,
          proxyLabel: proxyInfo.label,
          activateCli: imported.length === 0,
          syncDesktopSlot: true
        });
        imported.push({ email: saved.email, name: saved.name });
      } catch (err) {
        failed.push({ tokenPreview: `${item.refreshToken.slice(0, 12)}...`, error: err.message });
      }
    }

    if (!imported.length && failed.length) {
      return sendJson(res, 400, { ok: false, error: failed[0].error, failed });
    }
    return sendJson(res, 200, { ok: true, imported, failed, state: await buildState() });
  }

  // --- Database / Local Imports ---
  if (method === 'POST' && pathname === '/api/accounts/import-live-desktop') {
    const body = await readJsonBody(req);
    const liveAuth = inspectAppSupportAuthFiles(GEMINI_APP_SUPPORT);
    if (!liveAuth.hasAuth) {
      return sendJson(res, 400, { ok: false, error: '当前 Gemini.app 尚未登录（未检测到 account_config 凭证文件）' });
    }
    const result = await withLock(async () => {
      const cfg = loadConfig();
      const email = String(body.email || '').trim();
      const name = String(body.name || '').trim() || (email ? email.split('@')[0] : `当前桌面账号 ${cfg.desktopSlots.length + 1}`);
      const tier = String(body.tier || 'Google AI Pro');
      let slot = body.slotId ? cfg.desktopSlots.find((s) => s.id === body.slotId) : null;
      if (!slot && email) {
        slot = cfg.desktopSlots.find((s) => s.email && s.email.toLowerCase() === email.toLowerCase());
      }
      if (!slot) {
        slot = {
          id: slugId('desk'),
          name,
          email,
          tier,
          note: '从当前已登录 Gemini.app 自动捕获',
          color: pickColor(cfg.desktopSlots.length),
          createdAt: new Date().toISOString(),
          lastUsedAt: new Date().toISOString()
        };
        cfg.desktopSlots.push(slot);
      }
      const meta = await snapshotLiveDesktopToDir(path.join(DESKTOP_VAULT_DIR, slot.id));
      cfg.activeDesktopSlotId = slot.id;
      slot.lastUsedAt = new Date().toISOString();
      saveConfig(cfg);
      await launchGeminiWithProxy(cfg);
      return { slot, meta };
    });
    return sendJson(res, 200, { ok: true, ...result, state: await buildState() });
  }

  if (method === 'POST' && pathname === '/api/accounts/import-antigravity-selected') {
    const body = await readJsonBody(req);
    const selectedEmails = new Set((Array.isArray(body.emails) ? body.emails : []).map((e) => String(e).toLowerCase()));
    const cfg = loadConfig();
    const dir = readAntigravityDirectory();
    if (!dir.available) return sendJson(res, 404, { ok: false, error: '未检测到 Antigravity Tools 账号数据库' });
    const existingEmails = new Set(cfg.desktopSlots.map((s) => (s.email || '').toLowerCase()).filter(Boolean));
    let added = 0;
    for (const acc of dir.accounts) {
      if (!acc.email) continue;
      const lower = acc.email.toLowerCase();
      if (selectedEmails.size > 0 && !selectedEmails.has(lower)) continue;
      if (existingEmails.has(lower)) continue;
      cfg.desktopSlots.push({
        id: slugId('desk'),
        name: acc.name || acc.email.split('@')[0],
        email: acc.email,
        tier: acc.tier || 'Google AI Pro',
        note: acc.disabled ? '来自 Antigravity Tools（原状态：停用）' : '来自 Antigravity Tools 数据库',
        color: pickColor(cfg.desktopSlots.length),
        createdAt: new Date().toISOString(),
        lastUsedAt: null
      });
      existingEmails.add(lower);
      added += 1;
    }
    saveConfig(cfg);
    return sendJson(res, 200, { ok: true, added, state: await buildState() });
  }

  if (method === 'GET' && pathname === '/api/accounts/export-json') {
    const cfg = loadConfig();
    return sendJson(res, 200, {
      exportedAt: new Date().toISOString(),
      app: 'Gemini Tools',
      desktopSlots: cfg.desktopSlots,
      cliSlots: cfg.cliSlots
    });
  }

  if (method === 'POST' && pathname === '/api/accounts/import-json') {
    const body = await readJsonBody(req);
    const list = Array.isArray(body.desktopSlots) ? body.desktopSlots : Array.isArray(body.accounts) ? body.accounts : [];
    const cfg = loadConfig();
    const existingEmails = new Set(cfg.desktopSlots.map((s) => (s.email || '').toLowerCase()).filter(Boolean));
    let added = 0;
    for (const item of list) {
      const email = String(item.email || '').trim();
      const name = String(item.name || '').trim() || (email ? email.split('@')[0] : '');
      if (!name && !email) continue;
      if (email && existingEmails.has(email.toLowerCase())) continue;
      cfg.desktopSlots.push({
        id: slugId('desk'),
        name: name || email,
        email,
        tier: String(item.tier || 'Google AI Pro'),
        note: String(item.note || '从 JSON 备份导入'),
        color: item.color || pickColor(cfg.desktopSlots.length),
        createdAt: new Date().toISOString(),
        lastUsedAt: null
      });
      if (email) existingEmails.add(email.toLowerCase());
      added += 1;
    }
    saveConfig(cfg);
    return sendJson(res, 200, { ok: true, added, state: await buildState() });
  }

  // --- Refresh All (Screenshot 3: 刷新所有 / 后台自动刷新) ---
  if (method === 'POST' && pathname === '/api/accounts/refresh-all') {
    const body = await readJsonBody(req);
    const cfg = loadConfig();
    let cliRefreshed = 0;
    let quotaRefreshed = 0;
    const seenEmails = new Set();

    if (body.refreshCliTokens !== false) {
      for (const slot of cfg.cliSlots) {
        const key = (slot.email || slot.id).toLowerCase();
        seenEmails.add(key);
        try {
          const qr = await refreshSingleAccountQuota(cfg, { cliSlotId: slot.id });
          if (qr.ok && !qr.needsOAuth) quotaRefreshed += 1;
          cliRefreshed += 1;
        } catch {
          // continue refreshing other accounts
        }
      }
      for (const slot of cfg.desktopSlots) {
        const key = (slot.email || slot.id).toLowerCase();
        if (seenEmails.has(key)) continue;
        try {
          const qr = await refreshSingleAccountQuota(cfg, { desktopSlotId: slot.id });
          if (qr.ok && !qr.needsOAuth) quotaRefreshed += 1;
        } catch {
          // continue
        }
      }
    }
    const state = await buildState();
    const boundCount = state.desktopSlots.filter((s) => s.vault?.hasSnapshot && s.vault?.hasAuth).length;
    return sendJson(res, 200, {
      ok: true,
      summary: {
        desktopTotal: state.desktopSlots.length,
        desktopBound: boundCount,
        cliTotal: state.geminiCli.slots.length,
        cliRefreshed,
        quotaRefreshed,
        proxyResolverEnabled: Boolean(state.geminiApp?.proxyResolver?.enabled),
        refreshedAt: new Date().toISOString()
      },
      state
    });
  }

  // --- Per-Account Single Quota Refresh ---
  const deskQuotaMatch = pathname.match(/^\/api\/desktop\/slots\/([^/]+)\/refresh-quota$/);
  if (deskQuotaMatch && method === 'POST') {
    const slotId = decodeURIComponent(deskQuotaMatch[1]);
    const cfg = loadConfig();
    const result = await refreshSingleAccountQuota(cfg, { desktopSlotId: slotId });
    return sendJson(res, 200, { ok: true, ...result, state: await buildState() });
  }

  const cliQuotaMatch = pathname.match(/^\/api\/cli\/slots\/([^/]+)\/refresh-quota$/);
  if (cliQuotaMatch && method === 'POST') {
    const slotId = decodeURIComponent(cliQuotaMatch[1]);
    const cfg = loadConfig();
    const result = await refreshSingleAccountQuota(cfg, { cliSlotId: slotId });
    return sendJson(res, 200, { ok: true, ...result, state: await buildState() });
  }

  // --- Auto-Update Check & One-Click Install (GitHub Releases) ---
  if (method === 'GET' && pathname === '/api/update/check') {
    const u = new URL(req.url || '/', `http://${HOST}:${PORT}`);
    const force = u.searchParams.get('force') === '1';
    const cfg = loadConfig();
    const result = await checkForUpdates(cfg, { force });
    return sendJson(res, 200, result);
  }

  if (method === 'POST' && pathname === '/api/update/install') {
    const cfg = loadConfig();
    const result = await withLock(() => installLatestUpdate(cfg));
    return sendJson(res, 200, result);
  }

  // --- Computer Use (macOS Background Control) Quick Unlock ---
  if (method === 'POST' && pathname === '/api/computer-use/language') {
    const body = await readJsonBody(req);
    const mode = body.mode === 'system' ? 'system' : 'en';
    const restart = Boolean(body.restart);
    const language = await setGeminiLanguageMode(mode);
    let launch = null;
    if (restart) {
      const cfg = loadConfig();
      launch = await withLock(() => launchGeminiWithProxy(cfg, { restartIfNeeded: true }));
    }
    return sendJson(res, 200, {
      ok: true,
      language,
      restarted: restart,
      launch,
      state: await buildState()
    });
  }

  if (method === 'POST' && pathname === '/api/computer-use/restart-gemini') {
    const cfg = loadConfig();
    const launch = await withLock(() => launchGeminiWithProxy(cfg, { restartIfNeeded: true }));
    return sendJson(res, 200, { ok: true, launch, state: await buildState() });
  }

  if (method === 'POST' && pathname === '/api/computer-use/open-privacy') {
    const body = await readJsonBody(req);
    const paneMap = {
      screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
      accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
    };
    const url = paneMap[body.pane];
    if (!url) {
      return sendJson(res, 400, { ok: false, error: '无效的隐私设置入口，仅支持 screen 或 accessibility' });
    }
    if (process.env.GEMINI_TOOLS_TEST_HOME) {
      return sendJson(res, 200, { ok: true, pane: body.pane, url, dryRun: true });
    }
    const r = await execSafe('/usr/bin/open', [url], 4000);
    if (!r.ok) {
      return sendJson(res, 500, { ok: false, error: r.stderr || '无法打开系统隐私设置' });
    }
    return sendJson(res, 200, { ok: true, pane: body.pane, url });
  }

  // --- Relay / Partner Promotion & Reserved Ad Slots (Screenshot 4: 中转站) ---
  if (method === 'POST' && pathname === '/api/relay/sponsor') {
    const body = await readJsonBody(req);
    const cfg = loadConfig();
    if (body.sponsor && typeof body.sponsor === 'object') {
      cfg.relay.sponsor = { ...cfg.relay.sponsor, ...body.sponsor };
    }
    if (Array.isArray(body.extraAds)) {
      cfg.relay.extraAds = body.extraAds;
    }
    saveConfig(cfg);
    return sendJson(res, 200, { ok: true, relay: cfg.relay, state: await buildState() });
  }

  if (method === 'POST' && pathname === '/api/relay/keys') {
    const body = await readJsonBody(req);
    const cfg = loadConfig();
    const apiKey = String(body.apiKey || '').trim();
    const baseUrl = normalizeRelayBaseUrl(body.baseUrl || cfg.relay.sponsor?.defaultBaseUrl || '');
    if (!apiKey) return sendJson(res, 400, { ok: false, error: '请填写 API Key' });
    if (!baseUrl) return sendJson(res, 400, { ok: false, error: '请填写中转站地址' });
    const name = String(body.name || '').trim() || new URL(baseUrl).host;

    let item = body.id ? cfg.relay.keys.find((k) => k.id === body.id) : cfg.relay.keys.find((k) => k.apiKey === apiKey && k.baseUrl === baseUrl);
    if (!item) {
      item = {
        id: slugId('key'),
        name,
        baseUrl,
        apiKey,
        createdAt: new Date().toISOString(),
        lastCheckedAt: null,
        lastStats: null
      };
      cfg.relay.keys.unshift(item);
    } else {
      item.name = name;
      item.baseUrl = baseUrl;
      item.apiKey = apiKey;
    }
    cfg.relay.activeKeyId = item.id;
    saveConfig(cfg);
    return sendJson(res, 200, { ok: true, key: item, state: await buildState() });
  }

  const relayKeyDel = pathname.match(/^\/api\/relay\/keys\/([^/]+)$/);
  if (relayKeyDel && method === 'DELETE') {
    const keyId = decodeURIComponent(relayKeyDel[1]);
    const cfg = loadConfig();
    cfg.relay.keys = cfg.relay.keys.filter((k) => k.id !== keyId);
    if (cfg.relay.activeKeyId === keyId) cfg.relay.activeKeyId = cfg.relay.keys[0]?.id || null;
    saveConfig(cfg);
    return sendJson(res, 200, { ok: true, state: await buildState() });
  }

  if (method === 'POST' && pathname === '/api/relay/query') {
    const body = await readJsonBody(req);
    const cfg = loadConfig();
    const resData = await queryRelayApi(cfg, {
      baseUrl: body.baseUrl || cfg.relay.sponsor?.defaultBaseUrl,
      apiKey: body.apiKey,
      useProxy: Boolean(body.useProxy)
    });
    if (body.keyId) {
      const k = cfg.relay.keys.find((x) => x.id === body.keyId);
      if (k) {
        k.lastCheckedAt = new Date().toISOString();
        k.lastStats = resData.stats;
        cfg.relay.activeKeyId = k.id;
        saveConfig(cfg);
      }
    }
    return sendJson(res, 200, { ok: true, ...resData, state: await buildState() });
  }

  if (method === 'POST' && pathname === '/api/relay/configure-env') {
    const body = await readJsonBody(req);
    const resData = configureLocalDevEnv({
      tool: body.tool,
      baseUrl: body.baseUrl,
      apiKey: body.apiKey
    });
    return sendJson(res, 200, { ok: true, ...resData });
  }

  // --- Launch / Stop Gemini Desktop ---
  if (method === 'POST' && pathname === '/api/desktop/launch') {
    const cfg = loadConfig();
    const result = await withLock(() => launchGeminiWithProxy(cfg, { restartIfNeeded: true }));
    return sendJson(res, 200, { ok: true, ...result, state: await buildState() });
  }

  if (method === 'POST' && pathname === '/api/desktop/stop') {
    const result = await withLock(() => stopGeminiGracefully());
    return sendJson(res, 200, { ok: true, ...result, state: await buildState() });
  }

  // --- Desktop Account Slots CRUD ---
  if (method === 'POST' && pathname === '/api/desktop/slots') {
    const body = await readJsonBody(req);
    const cfg = loadConfig();
    const email = String(body.email || '').trim();
    const name = String(body.name || '').trim() || (email ? email.split('@')[0] : `Google Pro 账号 ${cfg.desktopSlots.length + 1}`);
    const slot = {
      id: slugId('desk'),
      name,
      email,
      tier: String(body.tier || 'Google AI Pro').trim(),
      note: String(body.note || '').trim(),
      color: body.color || pickColor(cfg.desktopSlots.length),
      createdAt: new Date().toISOString(),
      lastUsedAt: null
    };
    cfg.desktopSlots.push(slot);
    saveConfig(cfg);
    return sendJson(res, 200, { ok: true, slot, state: await buildState() });
  }

  // Import account metadata (read-only) from Antigravity Tools
  if (method === 'POST' && pathname === '/api/desktop/import-antigravity') {
    const cfg = loadConfig();
    const dir = readAntigravityDirectory();
    if (!dir.available) {
      return sendJson(res, 404, { ok: false, error: '未检测到 ~/.antigravity_tools/accounts.json' });
    }
    const existingEmails = new Set(cfg.desktopSlots.map((s) => (s.email || '').toLowerCase()).filter(Boolean));
    let added = 0;
    for (const acc of dir.accounts) {
      if (!acc.email || existingEmails.has(acc.email.toLowerCase())) continue;
      cfg.desktopSlots.push({
        id: slugId('desk'),
        name: acc.name || acc.email.split('@')[0],
        email: acc.email,
        tier: acc.tier || 'Google AI Pro',
        note: acc.disabled ? '来自 Antigravity Tools（原状态：停用）' : '来自 Antigravity Tools 名录',
        color: pickColor(cfg.desktopSlots.length),
        createdAt: new Date().toISOString(),
        lastUsedAt: null
      });
      existingEmails.add(acc.email.toLowerCase());
      added += 1;
    }
    saveConfig(cfg);
    return sendJson(res, 200, { ok: true, added, state: await buildState() });
  }

  const slotEditMatch = pathname.match(/^\/api\/desktop\/slots\/([^/]+)$/);
  if (slotEditMatch && method === 'PATCH') {
    const slotId = decodeURIComponent(slotEditMatch[1]);
    const body = await readJsonBody(req);
    const cfg = loadConfig();
    const slot = cfg.desktopSlots.find((s) => s.id === slotId);
    if (!slot) return sendJson(res, 404, { ok: false, error: '未找到该账号槽位' });
    if (typeof body.name === 'string' && body.name.trim()) slot.name = body.name.trim();
    if (typeof body.email === 'string') slot.email = body.email.trim();
    if (typeof body.tier === 'string' && body.tier.trim()) slot.tier = body.tier.trim();
    if (typeof body.note === 'string') slot.note = body.note.trim();
    if (typeof body.color === 'string' && body.color.trim()) slot.color = body.color.trim();
    saveConfig(cfg);
    return sendJson(res, 200, { ok: true, slot, state: await buildState() });
  }

  if (slotEditMatch && method === 'DELETE') {
    const slotId = decodeURIComponent(slotEditMatch[1]);
    const cfg = loadConfig();
    cfg.desktopSlots = cfg.desktopSlots.filter((s) => s.id !== slotId);
    if (cfg.activeDesktopSlotId === slotId) cfg.activeDesktopSlotId = null;
    safeRm(path.join(DESKTOP_VAULT_DIR, slotId));
    saveConfig(cfg);
    return sendJson(res, 200, { ok: true, state: await buildState() });
  }

  // Capture currently logged-in Gemini.app disk state into this slot's vault
  const captureMatch = pathname.match(/^\/api\/desktop\/slots\/([^/]+)\/capture$/);
  if (captureMatch && method === 'POST') {
    const slotId = decodeURIComponent(captureMatch[1]);
    const body = await readJsonBody(req);
    const relaunch = body.relaunch !== false;
    const result = await withLock(async () => {
      const cfg = loadConfig();
      const slot = cfg.desktopSlots.find((s) => s.id === slotId);
      if (!slot) throw new Error('未找到该账号槽位');
      const liveAuth = inspectAppSupportAuthFiles(GEMINI_APP_SUPPORT);
      const meta = await snapshotLiveDesktopToDir(path.join(DESKTOP_VAULT_DIR, slotId));
      cfg.activeDesktopSlotId = slotId;
      slot.lastUsedAt = new Date().toISOString();
      saveConfig(cfg);
      let launch = null;
      if (relaunch) {
        launch = await launchGeminiWithProxy(cfg);
      }
      return { meta, hadAuth: liveAuth.hasAuth, launch };
    });
    return sendJson(res, 200, { ok: true, ...result, state: await buildState() });
  }

  // Start clean sign-in flow for an unbound (or re-auth) slot
  const freshLoginMatch = pathname.match(/^\/api\/desktop\/slots\/([^/]+)\/fresh-login$/);
  if (freshLoginMatch && method === 'POST') {
    const slotId = decodeURIComponent(freshLoginMatch[1]);
    const result = await withLock(async () => {
      const cfg = loadConfig();
      const slot = cfg.desktopSlots.find((s) => s.id === slotId);
      if (!slot) throw new Error('未找到该账号槽位');

      // 1) Auto-save current active slot before clearing disk state
      const liveAuth = inspectAppSupportAuthFiles(GEMINI_APP_SUPPORT);
      if (cfg.activeDesktopSlotId && cfg.activeDesktopSlotId !== slotId && liveAuth.hasAuth) {
        await snapshotLiveDesktopToDir(path.join(DESKTOP_VAULT_DIR, cfg.activeDesktopSlotId));
      } else if (liveAuth.hasAuth) {
        const backupDir = path.join(BACKUPS_DIR, `pre-fresh-${Date.now()}`);
        await snapshotLiveDesktopToDir(backupDir);
      }

      // 2) Clear disk auth state (NEVER touches Keychain!)
      await clearLiveDesktopAuthState({ preserveSettings: false });
      cfg.activeDesktopSlotId = slotId;
      saveConfig(cfg);

      // 3) Launch Gemini.app with proxy env injected so OAuth token exchange succeeds
      const launch = await launchGeminiWithProxy(cfg);
      return { launch };
    });
    return sendJson(res, 200, { ok: true, ...result, state: await buildState() });
  }

  // Switch active Gemini.app account to this slot
  const switchMatch = pathname.match(/^\/api\/desktop\/slots\/([^/]+)\/switch$/);
  if (switchMatch && method === 'POST') {
    const slotId = decodeURIComponent(switchMatch[1]);
    const result = await withLock(async () => {
      const cfg = loadConfig();
      const slot = cfg.desktopSlots.find((s) => s.id === slotId);
      if (!slot) throw new Error('未找到该账号槽位');

      const targetVault = path.join(DESKTOP_VAULT_DIR, slotId);
      const vaultMeta = getSlotVaultMeta(slotId);
      if (!vaultMeta.hasSnapshot) {
        throw new Error('该账号尚未保存客户端登录快照，请先点击「纯净登录」完成一次 Google 登录并保存快照');
      }

      // 1) Auto-sync outgoing active slot back to its vault so refreshed tokens aren't lost
      const liveAuth = inspectAppSupportAuthFiles(GEMINI_APP_SUPPORT);
      if (cfg.activeDesktopSlotId && cfg.activeDesktopSlotId !== slotId && liveAuth.hasAuth) {
        await snapshotLiveDesktopToDir(path.join(DESKTOP_VAULT_DIR, cfg.activeDesktopSlotId));
      } else if (!cfg.activeDesktopSlotId && liveAuth.hasAuth) {
        await snapshotLiveDesktopToDir(path.join(BACKUPS_DIR, `auto-backup-${Date.now()}`));
      }

      // 2) Restore selected slot into live Gemini.app paths
      await restoreDirToLiveDesktop(targetVault);
      cfg.activeDesktopSlotId = slotId;
      slot.lastUsedAt = new Date().toISOString();
      saveConfig(cfg);

      // 3) Relaunch Gemini.app with proxy injected
      const launch = await launchGeminiWithProxy(cfg);
      return { launch };
    });
    return sendJson(res, 200, { ok: true, ...result, state: await buildState() });
  }

  // --- Gemini CLI Account Endpoints ---
  if (method === 'POST' && pathname === '/api/cli/capture-current') {
    const body = await readJsonBody(req);
    const cfg = loadConfig();
    const live = inspectLiveCliAuth();
    if (!live.loggedIn) {
      return sendJson(res, 400, { ok: false, error: '当前未检测到已登录的 Gemini CLI 凭证 (~/.gemini/oauth_creds.json)' });
    }
    const email = (body.email || live.email || '').trim();
    let slot = cfg.cliSlots.find((s) => email && s.email && s.email.toLowerCase() === email.toLowerCase());
    if (!slot) {
      slot = {
        id: slugId('cli'),
        name: String(body.name || live.name || (email ? email.split('@')[0] : `CLI 账号 ${cfg.cliSlots.length + 1}`)).trim(),
        email,
        tier: String(body.tier || 'Google AI Pro').trim(),
        note: String(body.note || '').trim(),
        color: pickColor(cfg.cliSlots.length),
        createdAt: new Date().toISOString(),
        lastUsedAt: new Date().toISOString()
      };
      cfg.cliSlots.push(slot);
    } else {
      slot.lastUsedAt = new Date().toISOString();
      if (body.name) slot.name = String(body.name).trim();
    }
    const meta = snapshotLiveCliToSlot(slot.id);
    cfg.activeCliSlotId = slot.id;
    saveConfig(cfg);
    return sendJson(res, 200, { ok: true, slot, meta, state: await buildState() });
  }

  const cliSwitchMatch = pathname.match(/^\/api\/cli\/slots\/([^/]+)\/switch$/);
  if (cliSwitchMatch && method === 'POST') {
    const slotId = decodeURIComponent(cliSwitchMatch[1]);
    const cfg = loadConfig();
    const slot = cfg.cliSlots.find((s) => s.id === slotId);
    if (!slot) return sendJson(res, 404, { ok: false, error: '未找到该 CLI 账号' });
    // Auto-save active CLI slot first
    if (cfg.activeCliSlotId && cfg.activeCliSlotId !== slotId && fs.existsSync(GEMINI_CLI_OAUTH)) {
      try {
        snapshotLiveCliToSlot(cfg.activeCliSlotId);
      } catch {
        // ignore
      }
    }
    restoreCliSlotToLive(slotId);
    cfg.activeCliSlotId = slotId;
    slot.lastUsedAt = new Date().toISOString();
    saveConfig(cfg);
    return sendJson(res, 200, { ok: true, state: await buildState() });
  }

  const cliDelMatch = pathname.match(/^\/api\/cli\/slots\/([^/]+)$/);
  if (cliDelMatch && method === 'DELETE') {
    const slotId = decodeURIComponent(cliDelMatch[1]);
    const cfg = loadConfig();
    cfg.cliSlots = cfg.cliSlots.filter((s) => s.id !== slotId);
    if (cfg.activeCliSlotId === slotId) cfg.activeCliSlotId = null;
    safeRm(path.join(CLI_VAULT_DIR, slotId));
    saveConfig(cfg);
    return sendJson(res, 200, { ok: true, state: await buildState() });
  }

  if (method === 'POST' && pathname === '/api/cli/prepare-new-login') {
    const cfg = loadConfig();
    if (cfg.activeCliSlotId && fs.existsSync(GEMINI_CLI_OAUTH)) {
      try {
        snapshotLiveCliToSlot(cfg.activeCliSlotId);
      } catch {
        // ignore
      }
    } else if (fs.existsSync(GEMINI_CLI_OAUTH)) {
      const bk = path.join(BACKUPS_DIR, `cli-backup-${Date.now()}`);
      fs.mkdirSync(bk, { recursive: true, mode: 0o700 });
      fs.copyFileSync(GEMINI_CLI_OAUTH, path.join(bk, 'oauth_creds.json'));
      if (fs.existsSync(GEMINI_CLI_ACCOUNTS)) {
        fs.copyFileSync(GEMINI_CLI_ACCOUNTS, path.join(bk, 'google_accounts.json'));
      }
    }
    safeRm(GEMINI_CLI_OAUTH);
    safeRm(GEMINI_CLI_ACCOUNTS);
    cfg.activeCliSlotId = null;
    saveConfig(cfg);

    const eff = await resolveEffectiveProxy(cfg);
    const proxyPrefix = eff.enabled && eff.url
      ? `https_proxy=${eff.url} http_proxy=${eff.url} `
      : '';
    const cmd = `${proxyPrefix}gemini`;
    // Open Terminal so user can complete interactive Gemini CLI Google login
    await execSafe('/usr/bin/osascript', [
      '-e',
      `tell application "Terminal" to do script "${cmd.replace(/"/g, '\\"')}"`,
      '-e',
      'tell application "Terminal" to activate'
    ]);
    return sendJson(res, 200, { ok: true, command: cmd, state: await buildState() });
  }

  // --- Doctor Fix Actions (Explicit & Reversible) ---
  if (method === 'POST' && pathname === '/api/doctor/fix') {
    const body = await readJsonBody(req);
    const action = body.action;
    const cfg = loadConfig();

    if (action === 'enable_gemini_proxy_resolver') {
      await syncGeminiProxyResolver(true);
      const procs = await getGeminiProcesses();
      if (procs.mainPids.length > 0) {
        await launchGeminiWithProxy(cfg, { restartIfNeeded: true });
      }
      return sendJson(res, 200, {
        ok: true,
        message: '已写入 sys_preferences.json (EnableProxyResolver: true)，Gemini.app 原生系统代理解析已解锁！',
        doctor: await runNetworkDoctor(cfg)
      });
    }

    if (action === 'disable_gemini_proxy_resolver') {
      await syncGeminiProxyResolver(false);
      return sendJson(res, 200, {
        ok: true,
        message: '已恢复默认关闭 EnableProxyResolver',
        doctor: await runNetworkDoctor(cfg)
      });
    }

    if (action === 'disable_tailscale_dns') {
      const tsBin = findTailscaleBin();
      if (!tsBin) return sendJson(res, 404, { ok: false, error: '未检测到 Tailscale CLI' });
      const r = await execSafe(tsBin, ['set', '--accept-dns=false'], 6000);
      if (!r.ok) return sendJson(res, 500, { ok: false, error: r.stderr || '执行 tailscale set 失败' });
      await sleep(500);
      return sendJson(res, 200, {
        ok: true,
        message: '已关闭 Tailscale 全局 DNS 接管（Clash Verge Fake-IP 已重新生效，可随时一键恢复）',
        doctor: await runNetworkDoctor(cfg)
      });
    }

    if (action === 'enable_tailscale_dns') {
      const tsBin = findTailscaleBin();
      if (!tsBin) return sendJson(res, 404, { ok: false, error: '未检测到 Tailscale CLI' });
      const r = await execSafe(tsBin, ['set', '--accept-dns=true'], 6000);
      if (!r.ok) return sendJson(res, 500, { ok: false, error: r.stderr || '执行 tailscale set 失败' });
      await sleep(500);
      return sendJson(res, 200, {
        ok: true,
        message: '已恢复 Tailscale DNS 接管',
        doctor: await runNetworkDoctor(cfg)
      });
    }

    if (action === 'set_launchctl_proxy') {
      const eff = await resolveEffectiveProxy(cfg);
      if (!eff.enabled || !eff.url) {
        return sendJson(res, 400, { ok: false, error: '当前未配置代理地址，请先在代理设置中指定代理地址' });
      }
      await execSafe('/bin/launchctl', ['setenv', 'HTTPS_PROXY', eff.url], 3000);
      await execSafe('/bin/launchctl', ['setenv', 'HTTP_PROXY', eff.url], 3000);
      await execSafe('/bin/launchctl', ['setenv', 'https_proxy', eff.url], 3000);
      await execSafe('/bin/launchctl', ['setenv', 'http_proxy', eff.url], 3000);
      await execSafe('/bin/launchctl', ['setenv', 'NO_PROXY', eff.noProxy], 3000);
      return sendJson(res, 200, {
        ok: true,
        message: `已将 ${eff.url} 写入当前 macOS 会话 launchctl 环境（从 Dock / 聚焦搜索启动的 Gemini 也会自动走代理）`,
        doctor: await runNetworkDoctor(cfg)
      });
    }

    if (action === 'unset_launchctl_proxy') {
      for (const k of ['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy', 'NO_PROXY']) {
        await execSafe('/bin/launchctl', ['unsetenv', k], 2000);
      }
      return sendJson(res, 200, {
        ok: true,
        message: '已清除当前会话的 launchctl 代理环境变量',
        doctor: await runNetworkDoctor(cfg)
      });
    }

    return sendJson(res, 400, { ok: false, error: `未知修复动作：${action}` });
  }

  return sendJson(res, 404, { ok: false, error: 'API endpoint not found' });
}

export function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', `http://${HOST}:${PORT}`);
      const pathname = urlObj.pathname;
      if (pathname.startsWith('/api/')) {
        await handleApi(req, res, pathname);
      } else {
        serveStatic(req, res, pathname);
      }
    } catch (err) {
      const status = err?.statusCode || 500;
      sendJson(res, status, { ok: false, error: err?.message || 'Internal error' });
    }
  });
}

// Start HTTP server only when executed directly
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensureDirs();
  const server = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`[Gemini Tools] listening on http://${HOST}:${PORT}`);
  });
}
