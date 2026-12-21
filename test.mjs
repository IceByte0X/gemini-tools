#!/usr/bin/env node
/**
 * Isolated test suite for Gemini Tools server & vault operations.
 * Runs against a temporary GEMINI_TOOLS_TEST_HOME so real user data is never touched.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const testHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-tools-test-'));
process.env.GEMINI_TOOLS_TEST_HOME = testHome;
process.env.GEMINI_TOOLS_PORT = '18469';

const mod = await import('./server.mjs');

async function req(serverPort, urlPath, opts = {}) {
  const res = await fetch(`http://127.0.0.1:${serverPort}${urlPath}`, {
    headers: { 'Content-Type': 'application/json' },
    ...opts
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function main() {
  // 1. Unit tests: scutil --proxy parser
  const parsedProxy = mod.parseScutilProxy(`
<dictionary> {
  HTTPEnable : 1
  HTTPPort : 7897
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7897
  HTTPSProxy : 127.0.0.1
  SOCKSEnable : 1
  SOCKSPort : 7897
  SOCKSProxy : 127.0.0.1
}
  `);
  assert.equal(parsedProxy.recommendedHttpProxy, 'http://127.0.0.1:7897');

  // HTTPS-only proxy must still normalize to http:// (CONNECT tunnel, not TLS-to-proxy)
  const httpsOnly = mod.parseScutilProxy(`
  HTTPEnable : 0
  HTTPSEnable : 1
  HTTPSPort : 7897
  HTTPSProxy : 127.0.0.1
  `);
  assert.equal(httpsOnly.recommendedHttpProxy, 'http://127.0.0.1:7897');

  // 2. Unit test: diagnostic log parser detects curl code 35
  const parsedLog = mod.parseGeminiDiagnosticLog(`
20261219-213007.628 [LoggerConfigurationTask.swift] App launched: version=1.153.4.1690 (1.153.4.1690) channel=PROD
20261219-213010.997 [OmahaService.swift] Update available: 1.159.4.1815
20261219-213020.748 [oauth_http_server.cc :192] Accepted client-26
20261219-213020.760 [oauth_credential.cc :801] Exchanging authorization code
20261219-213021.215 [curl_api.cc :180] Unsupported curl code 35, mapping to NETWORK_TRANSPORT_ERROR: [REDACTED]
20261219-213021.230 [oauth_credential.cc :816] Failed to exchange auth code. Transport error: 58
  `);
  assert.equal(parsedLog.version, '1.153.4.1690');
  assert.equal(parsedLog.updateAvailable, '1.159.4.1815');
  assert.equal(parsedLog.callbackReceived, true);
  assert.equal(parsedLog.curlCode35Detected, true);
  assert.equal(parsedLog.oauthSucceeded, false);
  assert.equal(parsedLog.proxyResolverEnabled, false);

  const parsedEnabledLog = mod.parseGeminiDiagnosticLog(`
20261219-230306.835 [argo_lib.cc :94] ArgoLib::Initialize: SysConfig{release_channel=PROD, enable_proxy_resolver=1}, Params{}
20261219-230306.837 [argo_lib.cc :150] Enabling proxy resolver
  `);
  assert.equal(parsedEnabledLog.proxyResolverEnabled, true);

  // 2b. Unit test: sys_preferences.json read/write (isolated in testHome)
  const spBefore = mod.readGeminiSysPreferences();
  assert.equal(spBefore.enableProxyResolver, false);
  const spAfter = await mod.syncGeminiProxyResolver(true);
  assert.equal(spAfter.exists, true);
  assert.equal(spAfter.enableProxyResolver, true);
  const spOff = await mod.syncGeminiProxyResolver(false);
  assert.equal(spOff.enableProxyResolver, false);

  // 3. Unit test: JWT payload decoder
  const fakePayload = Buffer.from(JSON.stringify({ email: 'pro1@gmail.com', name: 'Pro One' })).toString('base64url');
  const claims = mod.decodeJwtPayload(`eyJhbGciOiJSUzI1NiJ9.${fakePayload}.sig`);
  assert.equal(claims.email, 'pro1@gmail.com');
  assert.equal(claims.name, 'Pro One');

  // 3b. Unit tests: semver comparator & quota bucket parser
  assert.equal(mod.compareSemver('1.2.0', '1.1.0'), 1);
  assert.equal(mod.compareSemver('v1.2.0', '1.2.0'), 0);
  assert.equal(mod.compareSemver('1.1.9', '1.2.0'), -1);
  const parsedBuckets = mod.parseQuotaBuckets({
    buckets: [
      { modelId: 'gemini-2.5-flash', remainingFraction: 0.92, resetTime: '2026-12-22T00:00:00Z' },
      { modelId: 'gemini-2.5-pro', remainingFraction: 0.65, resetTime: '2026-12-22T01:00:00Z' },
      { modelId: 'gemini-2.5-pro', remainingFraction: 0.40, resetTime: '2026-12-22T01:00:00Z' }
    ]
  });
  assert.equal(parsedBuckets.length, 2);
  assert.equal(parsedBuckets[0].modelId, 'gemini-2.5-pro');
  assert.equal(parsedBuckets[0].remainingPct, 40);
  assert.equal(parsedBuckets[1].modelId, 'gemini-2.5-flash');
  assert.equal(parsedBuckets[1].remainingPct, 92);

  // 4. Setup mock Antigravity Tools directory (metadata only) + mock Gemini CLI creds
  const agyDir = path.join(testHome, '.antigravity_tools');
  fs.mkdirSync(path.join(agyDir, 'accounts'), { recursive: true });
  fs.writeFileSync(
    path.join(agyDir, 'accounts.json'),
    JSON.stringify({
      accounts: [
        { id: 'id-1', email: 'pro1@gmail.com', name: 'Pro One', disabled: false },
        { id: 'id-2', email: 'pro2@gmail.com', name: 'Pro Two', disabled: false }
      ]
    })
  );
  fs.writeFileSync(
    path.join(agyDir, 'accounts', 'id-1.json'),
    JSON.stringify({ id: 'id-1', email: 'pro1@gmail.com', quota: { subscription_tier: 'g1-pro-tier' } })
  );

  const cliDir = path.join(testHome, '.gemini');
  fs.mkdirSync(cliDir, { recursive: true });
  fs.writeFileSync(path.join(cliDir, 'google_accounts.json'), JSON.stringify({ active: 'pro1@gmail.com', old: [] }));
  fs.writeFileSync(
    path.join(cliDir, 'oauth_creds.json'),
    JSON.stringify({ access_token: 'tok-1', refresh_token: 'ref-1', id_token: `a.${fakePayload}.c`, expiry_date: Date.now() + 3600_000 })
  );

  // 5. Start test HTTP server on ephemeral port
  const server = mod.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    // GET /api/state
    const st1 = await req(port, '/api/state');
    assert.equal(st1.status, 200);
    assert.equal(st1.data.antigravityDirectory.count, 2);
    assert.equal(st1.data.geminiCli.live.email, 'pro1@gmail.com');

    // Import from Antigravity directory
    const imp = await req(port, '/api/desktop/import-antigravity', { method: 'POST' });
    assert.equal(imp.status, 200);
    assert.equal(imp.data.added, 2);
    assert.equal(imp.data.state.desktopSlots.length, 2);
    assert.equal(imp.data.state.desktopSlots[0].tier, 'Google AI Pro');

    // Duplicate import adds 0
    const imp2 = await req(port, '/api/desktop/import-antigravity', { method: 'POST' });
    assert.equal(imp2.data.added, 0);

    // Add + Edit + Delete manual slot
    const added = await req(port, '/api/desktop/slots', {
      method: 'POST',
      body: JSON.stringify({ name: 'Ultra 测试号', email: 'ultra@gmail.com', tier: 'Google AI Ultra' })
    });
    assert.equal(added.status, 200);
    const slotId = added.data.slot.id;
    const edited = await req(port, `/api/desktop/slots/${slotId}`, {
      method: 'PATCH',
      body: JSON.stringify({ note: '已备注' })
    });
    assert.equal(edited.data.slot.note, '已备注');
    const del = await req(port, `/api/desktop/slots/${slotId}`, { method: 'DELETE' });
    assert.equal(del.data.state.desktopSlots.length, 2);

    // CLI capture + second account + instant switch test
    const cap1 = await req(port, '/api/cli/capture-current', { method: 'POST', body: '{}' });
    assert.equal(cap1.status, 200);
    assert.equal(cap1.data.slot.email, 'pro1@gmail.com');

    // Simulate logging into pro2 in CLI
    const fakePayload2 = Buffer.from(JSON.stringify({ email: 'pro2@gmail.com', name: 'Pro Two' })).toString('base64url');
    fs.writeFileSync(path.join(cliDir, 'google_accounts.json'), JSON.stringify({ active: 'pro2@gmail.com', old: ['pro1@gmail.com'] }));
    fs.writeFileSync(
      path.join(cliDir, 'oauth_creds.json'),
      JSON.stringify({ access_token: 'tok-2', refresh_token: 'ref-2', id_token: `a.${fakePayload2}.c`, expiry_date: Date.now() + 3600_000 })
    );
    const cap2 = await req(port, '/api/cli/capture-current', { method: 'POST', body: '{}' });
    assert.equal(cap2.data.slot.email, 'pro2@gmail.com');
    assert.equal(cap2.data.state.geminiCli.slots.length, 2);

    // Switch back to pro1
    const sw = await req(port, `/api/cli/slots/${cap1.data.slot.id}/switch`, { method: 'POST' });
    assert.equal(sw.status, 200);
    assert.equal(sw.data.state.geminiCli.live.email, 'pro1@gmail.com');
    const restoredOauth = JSON.parse(fs.readFileSync(path.join(cliDir, 'oauth_creds.json'), 'utf8'));
    assert.equal(restoredOauth.refresh_token, 'ref-1');

    // Auth files inspector
    const mockAppSup = path.join(testHome, 'Library/Application Support/com.google.GeminiMacOS');
    fs.mkdirSync(mockAppSup, { recursive: true });
    fs.writeFileSync(path.join(mockAppSup, 'account_config'), 'encrypted-blob');
    fs.writeFileSync(path.join(mockAppSup, 'auth_user1'), 'encrypted-token');
    const authInfo = mod.inspectAppSupportAuthFiles(mockAppSup);
    assert.equal(authInfo.hasAuth, true);
    assert.equal(authInfo.hasAccountConfig, true);
    assert.deepEqual(authInfo.authFiles, ['account_config', 'auth_user1']);

    // Proxy settings update
    const proxyRes = await req(port, '/api/settings/proxy', {
      method: 'POST',
      body: JSON.stringify({ mode: 'custom', customUrl: 'http://127.0.0.1:7897', strictMode: true })
    });
    assert.equal(proxyRes.data.state.proxy.mode, 'custom');
    assert.equal(proxyRes.data.state.proxy.strictMode, true);

    // Refresh-all endpoint
    const refAll = await req(port, '/api/accounts/refresh-all', {
      method: 'POST',
      body: JSON.stringify({ refreshCliTokens: false })
    });
    assert.equal(refAll.status, 200);
    assert.equal(refAll.data.ok, true);
    assert.equal(refAll.data.summary.cliTotal, 2);

    // Export / Import JSON directory
    const exp = await req(port, '/api/accounts/export-json');
    assert.equal(exp.status, 200);
    const impJson = await req(port, '/api/accounts/import-json', {
      method: 'POST',
      body: JSON.stringify({ accounts: [{ name: 'Imported Pro', email: 'imp3@gmail.com', tier: 'Google AI Ultra' }] })
    });
    assert.equal(impJson.status, 200);
    assert.equal(impJson.data.added, 1);

    // Relay sponsor & ad slots update + keyring CRUD
    const spRes = await req(port, '/api/relay/sponsor', {
      method: 'POST',
      body: JSON.stringify({
        sponsor: { name: 'MY-RELAY.FUN', badge: '官方中转', promoCode: 'VIP95', defaultBaseUrl: 'https://api.my-relay.fun' }
      })
    });
    assert.equal(spRes.status, 200);
    assert.equal(spRes.data.state.relay.sponsor.name, 'MY-RELAY.FUN');

    const keyAdd = await req(port, '/api/relay/keys', {
      method: 'POST',
      body: JSON.stringify({ name: '主力 Key', baseUrl: 'https://api.my-relay.fun/v1', apiKey: 'sk-test-1234567890abcdef' })
    });
    assert.equal(keyAdd.status, 200);
    assert.equal(keyAdd.data.key.baseUrl, 'https://api.my-relay.fun');
    assert.equal(keyAdd.data.state.relay.keys.length, 1);

    // Local dev env configuration (isolated inside testHome!)
    const envGem = mod.configureLocalDevEnv({ tool: 'gemini', baseUrl: 'https://api.my-relay.fun', apiKey: 'sk-test-key' });
    assert.equal(fs.readFileSync(envGem.writtenFiles[0], 'utf8').includes('GOOGLE_GEMINI_BASE_URL=https://api.my-relay.fun'), true);
    const envClaude = mod.configureLocalDevEnv({ tool: 'claude', baseUrl: 'https://api.my-relay.fun', apiKey: 'sk-test-key' });
    const claudeJson = JSON.parse(fs.readFileSync(envClaude.writtenFiles[0], 'utf8'));
    assert.equal(claudeJson.env.ANTHROPIC_BASE_URL, 'https://api.my-relay.fun');
    const envCodex = mod.configureLocalDevEnv({ tool: 'codex', baseUrl: 'https://api.my-relay.fun', apiKey: 'sk-test-key' });
    assert.equal(envCodex.writtenFiles.length, 2);

    const keyDel = await req(port, `/api/relay/keys/${keyAdd.data.key.id}`, { method: 'DELETE' });
    assert.equal(keyDel.data.state.relay.keys.length, 0);

    // Per-account single quota refresh on an unbound desktop slot returns needsOAuth cleanly
    const unboundSlot = impJson.data.state.desktopSlots.find((s) => s.email === 'imp3@gmail.com');
    assert.ok(unboundSlot);
    const singleQuota = await req(port, `/api/desktop/slots/${unboundSlot.id}/refresh-quota`, {
      method: 'POST',
      body: '{}'
    });
    assert.equal(singleQuota.status, 200);
    assert.equal(singleQuota.data.ok, true);
    assert.equal(singleQuota.data.needsOAuth, true);
    assert.equal(singleQuota.data.quota.source, 'desktop_snapshot_only');

    // Update check endpoint always returns structured metadata
    const updCheck = await req(port, '/api/update/check');
    assert.equal(updCheck.status, 200);
    assert.equal(updCheck.data.currentVersion, '1.3.0');
    assert.ok(updCheck.data.releaseUrl.includes('IceByte0X/gemini-tools'));

    // Computer Use language parser + isolated AppleLanguages toggle + privacy deep link dry-run
    assert.deepEqual(mod.parseAppleLanguagesOutput('(\n    en\n)\n'), ['en']);
    assert.deepEqual(mod.parseAppleLanguagesOutput('(\n    "en-US",\n    "zh-Hans"\n)'), ['en-US', 'zh-Hans']);
    const langEn = await req(port, '/api/computer-use/language', {
      method: 'POST',
      body: JSON.stringify({ mode: 'en', restart: false })
    });
    assert.equal(langEn.status, 200);
    assert.equal(langEn.data.language.isEnglishOverride, true);
    assert.equal(langEn.data.state.computerUse.language.isEnglishOverride, true);

    const langSys = await req(port, '/api/computer-use/language', {
      method: 'POST',
      body: JSON.stringify({ mode: 'system', restart: false })
    });
    assert.equal(langSys.status, 200);
    assert.equal(langSys.data.language.isEnglishOverride, false);
    assert.equal(langSys.data.state.computerUse.language.mode, 'system');

    const privScreen = await req(port, '/api/computer-use/open-privacy', {
      method: 'POST',
      body: JSON.stringify({ pane: 'screen' })
    });
    assert.equal(privScreen.status, 200);
    assert.equal(privScreen.data.dryRun, true);
    assert.ok(privScreen.data.url.includes('Privacy_ScreenCapture'));

    const privAccess = await req(port, '/api/computer-use/open-privacy', {
      method: 'POST',
      body: JSON.stringify({ pane: 'accessibility' })
    });
    assert.equal(privAccess.status, 200);
    assert.ok(privAccess.data.url.includes('Privacy_Accessibility'));

    const privBad = await req(port, '/api/computer-use/open-privacy', {
      method: 'POST',
      body: JSON.stringify({ pane: 'invalid' })
    });
    assert.equal(privBad.status, 400);

    console.log('ALL TESTS PASSED (scutil proxy, log parser, sys_preferences, JWT decode, semver & quota parser, Computer Use language/privacy, Antigravity import, Desktop CRUD, CLI vault switch, per-account quota refresh, update check, Refresh All, Relay/Ad Slots & Dev Env Sync)');
  } finally {
    server.close();
    fs.rmSync(testHome, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  fs.rmSync(testHome, { recursive: true, force: true });
  process.exit(1);
});
