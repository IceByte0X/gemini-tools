(() => {
  'use strict';

  const PALETTE = ['#4285f4', '#34a853', '#fbbc05', '#ea4335', '#1a73e8', '#0f9d58', '#f59e0b', '#0891b2'];
  const STORAGE_KEY = 'gemini_tools_arcade_prefs_v1';

  const ui = {
    theme: 'light',
    font: 'pixel',
    motion: 'full',
    sound: true,
    combo: 1,
    qHits: 0,
    filter: 'all',
    activeTab: 'desktop',
    mascotMin: false,
    tipIdx: 0,
    starTimer: null,
    autoRefreshSec: 5,
    autoRefreshTimer: null
  };

  let appState = null;
  let doctorData = null;
  let pendingLoginSlotId = null;
  let selectedColor = PALETTE[0];

  // Add-Account Modal & Relay state
  const oauthUi = {
    addTab: 'oauth',
    accountType: 'personal',
    rtAccountType: 'personal',
    target: 'cli_and_desktop',
    strictProxy: true,
    sessionId: null,
    authUrl: '',
    pollTimer: null
  };
  let relayModelsCache = [];
  let relayActiveKeyId = null;
  let latestUpdateInfo = null;
  let updateInstalling = false;

  const $ = (id) => document.getElementById(id);

  function pxIcon(name, size = 15) {
    return `<svg class="px-ico" width="${size}" height="${size}" aria-hidden="true"><use href="#px-${name}"/></svg>`;
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtBytes(bytes) {
    if (!bytes) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function fmtTime(iso) {
    if (!iso) return '从未';
    try {
      return new Date(iso).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    } catch {
      return iso;
    }
  }

  // =========================================================================
  // 1. Persisted Arcade Prefs (Theme / Font / Motion / Sound / Mascot)
  // =========================================================================
  function loadPrefs() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      if (saved.theme === 'dark' || saved.theme === 'light') ui.theme = saved.theme;
      if (saved.font === 'clean' || saved.font === 'pixel') ui.font = saved.font;
      if (saved.motion === 'reduced' || saved.motion === 'full') ui.motion = saved.motion;
      if (typeof saved.sound === 'boolean') ui.sound = saved.sound;
      if (typeof saved.mascotMin === 'boolean') ui.mascotMin = saved.mascotMin;
      if ([0, 5, 15, 30].includes(saved.autoRefreshSec)) ui.autoRefreshSec = saved.autoRefreshSec;
    } catch {
      // ignore
    }
    applyPrefs();
  }

  function savePrefs() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          theme: ui.theme,
          font: ui.font,
          motion: ui.motion,
          sound: ui.sound,
          mascotMin: ui.mascotMin,
          autoRefreshSec: ui.autoRefreshSec
        })
      );
    } catch {
      // ignore
    }
  }

  function applyPrefs() {
    const root = document.documentElement;
    root.setAttribute('data-theme', ui.theme);
    root.setAttribute('data-font', ui.font);
    root.setAttribute('data-motion', ui.motion);

    $('themeIcon').innerHTML = pxIcon(ui.theme === 'dark' ? 'moon' : 'sun', 16);
    $('fontToggleLabel').textContent = ui.font === 'pixel' ? '像素字' : '清晰体';
    $('soundIcon').innerHTML = pxIcon(ui.sound ? 'sound-on' : 'sound-off', 16);
    $('btnSound').classList.toggle('is-off', !ui.sound);
    $('btnMotion').classList.toggle('is-off', ui.motion === 'reduced');
    $('hudStarImg').src = ui.theme === 'dark' ? '/assets/star-neon.gif' : '/assets/star-gold.gif';
    $('mascotBuddy').classList.toggle('minimized', ui.mascotMin);
    if ($('autoRefreshBadge')) {
      $('autoRefreshBadge').textContent = ui.autoRefreshSec ? `${ui.autoRefreshSec}s` : '关闭';
    }
    restartAutoRefreshTimer();
  }

  function restartAutoRefreshTimer() {
    if (ui.autoRefreshTimer) {
      clearInterval(ui.autoRefreshTimer);
      ui.autoRefreshTimer = null;
    }
    if (!ui.autoRefreshSec || ui.autoRefreshSec <= 0) return;
    ui.autoRefreshTimer = setInterval(() => {
      const anyModalOpen = ['slotModal', 'settingsModal', 'addAccountModal', 'sponsorModal'].some(
        (id) => $(id) && !$(id).classList.contains('hidden')
      );
      if (!document.hidden && !anyModalOpen) {
        refreshState().catch(() => {});
      }
    }, ui.autoRefreshSec * 1000);
  }

  // =========================================================================
  // 2. Pure Web Audio 8-bit Chiptune SFX Engine (Zero External Files)
  // =========================================================================
  const soundFX = (() => {
    let ctx = null;
    function getCtx() {
      if (!ui.sound) return null;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!ctx) {
        try { ctx = new AC(); } catch { return null; }
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    }
    function playTone(freq, offset, dur, type = 'square', peak = 0.065, slideTo = null) {
      const ac = getCtx();
      if (!ac) return;
      const now = ac.currentTime + offset;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), now + dur);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }
    return {
      coin() {
        playTone(987.77, 0, 0.08, 'square', 0.06);
        playTone(1318.51, 0.075, 0.22, 'square', 0.065);
        playTone(1318.51, 0.075, 0.20, 'triangle', 0.04);
      },
      powerup() {
        [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98].forEach((f, i) => {
          playTone(f, i * 0.052, 0.1, 'square', 0.05);
          playTone(f * 0.5, i * 0.052, 0.1, 'triangle', 0.03);
        });
      },
      pipe() {
        [440, 349.23, 277.18, 220].forEach((f, i) => playTone(f, i * 0.036, 0.06, 'square', 0.048, f * 0.88));
      },
      bump() {
        playTone(150, 0, 0.12, 'triangle', 0.085, 62);
        playTone(95, 0.03, 0.09, 'square', 0.035, 52);
      },
      click() {
        playTone(680, 0, 0.03, 'triangle', 0.05, 860);
      },
      stageClear() {
        [
          [523.25, 0.0, 0.09],
          [659.25, 0.085, 0.09],
          [783.99, 0.17, 0.09],
          [1046.5, 0.26, 0.15],
          [783.99, 0.42, 0.09],
          [1046.5, 0.52, 0.26]
        ].forEach(([f, t, d]) => {
          playTone(f, t, d, 'square', 0.055);
          playTone(f * 0.5, t, d, 'triangle', 0.035);
        });
      },
      starPower() {
        [1046.5, 1046.5, 1046.5, 880, 1046.5, 1318.51, 1567.98, 2093.0].forEach((f, i) => {
          playTone(f, i * 0.055, 0.08, 'square', 0.05);
        });
      }
    };
  })();

  // =========================================================================
  // 3. Particle FX Canvas (Coin Showers & Switch Bursts)
  // =========================================================================
  const fxEngine = (() => {
    let canvas = null;
    let ctx = null;
    let particles = [];
    let rafId = null;

    function ensure() {
      if (!canvas) {
        canvas = $('fxCanvas');
        if (!canvas) return false;
        ctx = canvas.getContext('2d');
        resize();
        window.addEventListener('resize', resize);
      }
      return Boolean(ctx);
    }
    function resize() {
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function spawnBurst(x, y, count = 20, kind = 'coins') {
      if (!ensure()) return;
      const n = ui.motion === 'reduced' ? Math.min(6, count) : count;
      const colors = kind === 'clear'
        ? ['#4285f4', '#ea4335', '#fbbc05', '#34a853']
        : ['#fbbc05', '#4285f4', '#34a853', '#ea4335'];
      for (let i = 0; i < n; i++) {
        const a = -Math.PI * 0.9 + Math.random() * Math.PI * 0.8;
        const spd = 3 + Math.random() * 5.2;
        particles.push({
          x, y,
          vx: Math.cos(a) * spd + (Math.random() - 0.5) * 2,
          vy: Math.sin(a) * spd - 2,
          size: 5 + Math.random() * 5,
          color: colors[i % colors.length],
          shape: i % 3 === 0 ? 'gemini' : i % 3 === 1 ? 'coin' : 'star',
          spin: Math.random() * Math.PI * 2,
          vSpin: (Math.random() - 0.5) * 0.28,
          life: 1,
          decay: 0.015 + Math.random() * 0.012
        });
      }
      start();
    }
    function coinShower() {
      if (!ensure()) return;
      const w = window.innerWidth;
      const total = ui.motion === 'reduced' ? 20 : 64;
      const colors = ['#4285f4', '#ea4335', '#fbbc05', '#34a853'];
      for (let i = 0; i < total; i++) {
        particles.push({
          x: Math.random() * w,
          y: -14 - Math.random() * 140,
          vx: (Math.random() - 0.5) * 2.4,
          vy: 2.6 + Math.random() * 4.4,
          size: 6 + Math.random() * 5,
          color: colors[i % colors.length],
          shape: i % 3 === 0 ? 'gemini' : i % 3 === 1 ? 'coin' : 'star',
          spin: Math.random() * Math.PI * 2,
          vSpin: 0.14 + Math.random() * 0.18,
          life: 1,
          decay: 0.008 + Math.random() * 0.006
        });
      }
      start();
    }
    function drawGeminiSparkle(c, x, y, r) {
      c.beginPath();
      c.moveTo(x, y - r);
      c.quadraticCurveTo(x, y, x + r, y);
      c.quadraticCurveTo(x, y, x, y + r);
      c.quadraticCurveTo(x, y, x - r, y);
      c.quadraticCurveTo(x, y, x, y - r);
      c.closePath();
      c.fill();
    }
    function drawStar(c, x, y, r) {
      c.beginPath();
      for (let i = 0; i < 5; i++) {
        const a1 = (i * 2 * Math.PI) / 5 - Math.PI / 2;
        const a2 = a1 + Math.PI / 5;
        c.lineTo(x + Math.cos(a1) * r, y + Math.sin(a1) * r);
        c.lineTo(x + Math.cos(a2) * r * 0.45, y + Math.sin(a2) * r * 0.45);
      }
      c.closePath();
      c.fill();
    }
    function tick() {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.18;
        p.spin += p.vSpin;
        p.life -= p.decay;
        if (p.life <= 0 || p.y > window.innerHeight + 40) {
          particles.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.translate(p.x, p.y);
        ctx.fillStyle = p.color;
        if (p.shape === 'gemini') {
          ctx.rotate(p.spin * 0.5);
          drawGeminiSparkle(ctx, 0, 0, p.size * 1.15);
        } else if (p.shape === 'star') {
          ctx.rotate(p.spin);
          drawStar(ctx, 0, 0, p.size);
        } else {
          ctx.scale(Math.max(0.25, Math.abs(Math.cos(p.spin))), 1);
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.72, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#92400e';
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
        ctx.restore();
      }
      if (particles.length) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      }
    }
    function start() {
      if (!rafId) rafId = requestAnimationFrame(tick);
    }
    return { spawnBurst, coinShower };
  })();

  function triggerRainbow(ms = 3000) {
    document.body.classList.add('star-rainbow-active');
    clearTimeout(ui.starTimer);
    ui.starTimer = setTimeout(() => document.body.classList.remove('star-rainbow-active'), ms);
  }

  function bumpCombo(delta = 1) {
    ui.combo += delta;
    $('hudComboCount').textContent = `x${ui.combo}`;
    const pill = $('hudComboPill');
    pill.classList.add('combo-hot');
    setTimeout(() => pill.classList.remove('combo-hot'), 900);
  }

  function setRouteProgress(pct) {
    const bar = $('routeProgress');
    if (pct <= 0) {
      bar.style.width = '0%';
      bar.classList.remove('active');
    } else if (pct >= 100) {
      bar.style.width = '100%';
      setTimeout(() => {
        bar.classList.remove('active');
        setTimeout(() => { bar.style.width = '0%'; }, 220);
      }, 220);
    } else {
      bar.classList.add('active');
      bar.style.width = `${pct}%`;
    }
  }

  function toast(msg, kind = 'ok', icon = null) {
    const stack = $('toastStack');
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    const ico = icon || (kind === 'err' ? 'goomba' : kind === 'gold' ? 'coin' : 'check');
    el.innerHTML = `${pxIcon(ico, 16)}<span>${esc(msg)}</span>`;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 3600);
  }

  async function api(url, opts = {}) {
    setRouteProgress(45);
    try {
      const res = await fetch(url, {
        headers: { 'Content-Type': 'application/json' },
        ...opts
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `请求失败 (${res.status})`);
      }
      setRouteProgress(100);
      return data;
    } catch (err) {
      setRouteProgress(100);
      throw err;
    }
  }

  // =========================================================================
  // 4. Startup Coin Splash
  // =========================================================================
  function runStartupSplash(readyPromise) {
    const splash = $('coinSplash');
    const fill = $('splashBarFill');
    const pct = $('splashPct');
    const copy = $('splashCopy');
    const steps = [
      [42, '正在连接本地账号保险库…'],
      [74, '正在巡检 Clash 7897 代理与 Tailscale DNS…'],
      [100, 'READY! 欢迎进入 Gemini Tools 街机切换台']
    ];
    let stepIdx = 0;
    const timer = setInterval(() => {
      if (stepIdx < steps.length - 1) {
        fill.style.width = `${steps[stepIdx][0]}%`;
        pct.textContent = `${steps[stepIdx][0]}%`;
        copy.textContent = steps[stepIdx][1];
        stepIdx += 1;
      }
    }, 180);

    Promise.all([readyPromise, new Promise((r) => setTimeout(r, 520))]).finally(() => {
      clearInterval(timer);
      fill.style.width = '100%';
      pct.textContent = '100%';
      copy.textContent = steps[2][1];
      setTimeout(() => splash.classList.add('fade-out'), 240);
    });
  }

  // =========================================================================
  // 5. Navigation & Rendering
  // =========================================================================
  function switchTab(tab) {
    ui.activeTab = tab;
    soundFX.click();
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    document.querySelectorAll('.tab-panel').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `tab-${tab}`);
    });
    if (tab === 'doctor' && !doctorData) loadDoctor();
    if (tab === 'logs') loadLogs();
  }

  function renderState(st) {
    appState = st;
    const totalDesktop = st.desktopSlots.length;
    const boundDesktop = st.desktopSlots.filter((s) => s.vault?.hasSnapshot && s.vault?.hasAuth).length;
    const activeSlot = st.desktopSlots.find((s) => s.active);

    $('portBadge').textContent = `127.0.0.1:${st.port}`;
    if (!latestUpdateInfo && st.version && $('updateBtnLabel')) {
      $('updateBtnLabel').textContent = `v${st.version}`;
    }
    $('badgeDesktop').textContent = String(totalDesktop);
    $('badgeCli').textContent = String(st.geminiCli.slots.length);
    $('hudVaultRatio').textContent = `${boundDesktop}/${totalDesktop}`;
    $('hudCliCount').textContent = `CLI:${st.geminiCli.slots.length}`;

    // World proxy pill + Guard toggle
    const proxyOn = st.effectiveProxy.enabled;
    const portMatch = (st.effectiveProxy.url || '').match(/:(\d+)/);
    const portLabel = portMatch ? portMatch[1] : 'PROXY';
    const worldBtn = $('btnWorldProxy');
    worldBtn.classList.toggle('world-strict', proxyOn);
    $('worldProxyText').textContent = proxyOn
      ? `WORLD ${portLabel} · 代理护航`
      : 'WORLD DIRECT · 直连模式';

    $('toggleProxyGuard').checked = proxyOn;
    $('proxyGuardBox').classList.toggle('strict-on', proxyOn);
    const resolverOn = Boolean(st.geminiApp?.proxyResolver?.enabled);
    $('proxyGuardDesc').textContent = proxyOn
      ? `开启中：自动写入 Gemini 原生 sys_preferences.json (EnableProxyResolver: true${resolverOn ? ' · 已就绪' : ''})，解锁 macOS 系统代理 ${st.effectiveProxy.url}，根治 curl 35。`
      : '已关闭：Gemini 默认对 libcurl 设 NOPROXY="*"，可能触发 curl 35 登录无反应。';

    // Hero Vault Card
    const running = st.geminiApp.running;
    $('heroPulseDot').classList.toggle('off', !running);
    if (activeSlot) {
      $('heroPrimaryTitle').innerHTML = `${esc(activeSlot.name)}<span class="accent-unit">${running ? 'ONLINE' : 'READY'}</span>`;
    } else if (totalDesktop > 0) {
      $('heroPrimaryTitle').innerHTML = `${totalDesktop} PRO<span class="accent-unit">${running ? 'RUNNING' : 'STANDBY'}</span>`;
    } else {
      $('heroPrimaryTitle').innerHTML = `READY<span class="accent-unit">0 SLOTS</span>`;
    }

    const verStr = st.geminiApp.latestLog?.updateAvailable
      ? `v${st.geminiApp.version} (新版 ${st.geminiApp.latestLog.updateAvailable})`
      : `v${st.geminiApp.version}`;
    $('heroSecondaryLine').innerHTML = `
      <span>Gemini.app ${esc(verStr)}</span>
      <span class="divider">·</span>
      <span>${running ? `运行中 (PID ${st.geminiApp.mainPids[0]})` : '客户端未运行'}</span>
      <span class="divider">·</span>
      <span>${activeSlot?.email ? esc(activeSlot.email) : '未绑定激活槽位'}</span>
    `;

    $('statBoundCount').textContent = `${boundDesktop} / ${totalDesktop}`;
    $('statLiveAuth').textContent = st.geminiApp.liveAuth.hasAuth
      ? `已登录 (${st.geminiApp.liveAuth.authFiles.length} 文件)`
      : '未登录';
    $('statProxyShort').textContent = proxyOn ? st.effectiveProxy.url.replace(/^https?:\/\//, '') : '直连';

    // Antigravity import button
    const agyCount = st.antigravityDirectory?.count || 0;
    if (agyCount > 0) {
      $('btnImportAgy').style.display = 'inline-flex';
      $('agyCount').textContent = String(agyCount);
      $('btnEmptyImport').style.display = 'inline-flex';
    }

    renderDesktopBanner(st);
    renderComputerUseCard(st);
    renderDesktopCards(st);
    renderCliTab(st);
    renderRelayTab(st);
    renderProxySettingsForm(st);
    updateMascotContext(st);
  }

  function renderComputerUseCard(st) {
    const cu = st.computerUse || {};
    const lang = cu.language || st.geminiApp?.language || { mode: 'system', isEnglishOverride: false };
    const isEn = Boolean(lang.isEnglishOverride);
    const proxyOk = Boolean(cu.proxyResolverReady ?? st.geminiApp?.proxyResolver?.enabled);
    const bound = cu.boundAccounts ?? st.desktopSlots.filter((s) => s.vault?.hasSnapshot && s.vault?.hasAuth).length;
    const total = cu.totalAccounts ?? st.desktopSlots.length;

    const badge = $('cuReadyBadge');
    if (badge) {
      if (isEn && proxyOk) {
        badge.textContent = '已就绪 · 英文 + 代理护航';
        badge.className = 'badge badge-green';
      } else if (isEn) {
        badge.textContent = '英文已解锁 · 待开代理';
        badge.className = 'badge badge-blue';
      } else {
        badge.textContent = '待切英文解锁开关';
        badge.className = 'badge badge-orange';
      }
    }

    const langChip = $('cuLangChip');
    if (langChip) {
      langChip.classList.toggle('is-ok', isEn);
      langChip.classList.toggle('is-warn', !isEn);
    }
    if ($('cuLangVal')) {
      $('cuLangVal').textContent = isEn ? 'en（英文已解锁）' : '跟随系统（中文隐藏）';
    }

    const proxyChip = $('cuProxyChip');
    if (proxyChip) {
      proxyChip.classList.toggle('is-ok', proxyOk);
      proxyChip.classList.toggle('is-warn', !proxyOk);
    }
    if ($('cuProxyVal')) {
      $('cuProxyVal').textContent = proxyOk ? 'ProxyResolver 已开启' : '未开启（可能 curl 35）';
    }

    const regChip = $('cuRegionChip');
    if (regChip) regChip.classList.toggle('is-ok', bound > 0);
    if ($('cuRegionVal')) {
      const act = cu.activeAccountName ? ` · 当前 ${cu.activeAccountName}` : '';
      $('cuRegionVal').textContent = `${bound}/${total} 已绑定${act}`;
    }

    const btnEn = $('btnCuSetEnglish');
    const btnEnLbl = $('btnCuSetEnglishLabel');
    const btnRestore = $('btnCuRestoreSystem');
    if (btnEn && btnEnLbl && btnRestore) {
      if (isEn) {
        btnEn.classList.add('hidden');
        btnRestore.classList.remove('hidden');
      } else {
        btnEn.classList.remove('hidden');
        btnEnLbl.textContent = '一键切英文解锁';
        btnRestore.classList.add('hidden');
      }
    }

    const step1 = $('cuStep1');
    if (step1) {
      step1.classList.toggle('is-done', isEn);
      const n1 = step1.querySelector('.cu-step-num');
      if (n1) n1.textContent = isEn ? '✓' : '1';
    }
  }

  async function setComputerUseLanguage(mode, ev) {
    try {
      soundFX.click();
      const label = mode === 'en' ? '英文 (en)' : '跟随系统语言';
      toast(`正在将 Gemini.app 语言切换为${label}...`, 'gold', 'bolt');
      const r = await api('/api/computer-use/language', {
        method: 'POST',
        body: JSON.stringify({ mode, restart: false })
      });
      if (r.state) renderState(r.state);
      soundFX.powerup();
      bumpCombo();
      if (ev?.clientX) fxEngine.spawnBurst(ev.clientX, ev.clientY, 18, 'clear');
      toast(
        mode === 'en'
          ? '已单独将 Gemini.app 设为英文 (en)！点右侧「一键重启 Gemini.app」即可在设置里看到 Computer use 开关'
          : '已还原 Gemini.app 跟随系统语言，重启后生效',
        'ok',
        'oneup'
      );
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  }

  async function restartGeminiForComputerUse(ev) {
    try {
      soundFX.click();
      toast('正在关闭旧进程并带代理护航重启 Gemini.app...', 'gold', 'pipe');
      const r = await api('/api/computer-use/restart-gemini', { method: 'POST', body: '{}' });
      if (r.state) renderState(r.state);
      soundFX.stageClear();
      bumpCombo();
      if (ev?.clientX) fxEngine.spawnBurst(ev.clientX, ev.clientY, 20, 'coins');
      toast('Gemini.app 已重启！打开设置查看 Computer use 开关，或在对话框输入 @ 呼出', 'ok', 'check');
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  }

  async function openMacPrivacyPane(pane) {
    try {
      soundFX.click();
      await api('/api/computer-use/open-privacy', {
        method: 'POST',
        body: JSON.stringify({ pane })
      });
      toast(
        pane === 'screen'
          ? '已打开「系统设置 → 隐私与安全性 → 录屏与系统录音」，请勾选 Gemini'
          : '已打开「系统设置 → 隐私与安全性 → 辅助功能」，请勾选 Gemini',
        'ok',
        'check'
      );
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  }

  function renderDesktopBanner(st) {
    const slot = $('desktopBannerSlot');
    const pending = pendingLoginSlotId ? st.desktopSlots.find((s) => s.id === pendingLoginSlotId) : null;

    if (pending) {
      const ready = st.geminiApp.liveAuth.hasAuth;
      slot.innerHTML = `
        <div class="catch-banner ${ready ? 'is-ok' : ''}">
          <div class="catch-left">
            ${pxIcon(ready ? 'oneup' : 'sparkle', 22)}
            <div>
              <div class="catch-title">
                ${ready ? `STAGE CLEAR! 已检测到「${esc(pending.name)}」登录凭证落盘` : `正在等待「${esc(pending.name)}」完成 Chrome Google 授权...`}
              </div>
              <div class="catch-desc">
                ${
                  ready
                    ? `点击右侧按钮立刻把「${esc(pending.name)}」(${esc(pending.email || '未填邮箱')}) 的加密登录态存入保险库，以后随时秒切！`
                    : `Gemini.app 已挂载 ${esc(st.effectiveProxy.url || '直连')} 启动。请在 Chrome 选择 ${esc(pending.email || '目标 Google Pro 账号')} 完成登录，进入 Gemini 主界面后点右侧「保存当前登录态」。`
                }
              </div>
            </div>
          </div>
          <div class="catch-actions">
            <button class="btn ${ready ? 'btn-pipe' : 'btn-gold'} sweep-shine" onclick="captureSlot('${esc(pending.id)}')">
              ${pxIcon('save', 15)}
              <span>保存当前登录态</span>
            </button>
            <button class="btn btn-ghost btn-sm" onclick="clearPendingLogin()">稍后再说</button>
          </div>
        </div>
      `;
      return;
    }

    if (st.geminiApp.latestLog?.curlCode35Detected && !st.geminiApp.liveAuth.hasAuth && !st.geminiApp.proxyResolver?.enabled) {
      slot.innerHTML = `
        <div class="catch-banner is-danger">
          <div class="catch-left">
            ${pxIcon('goomba', 22)}
            <div>
              <div class="catch-title">抓到 35 号 TLS 怪兽！Gemini 默认关闭系统代理解析导致换取 Token 被阻断</div>
              <div class="catch-desc">
                原因：Gemini.app 默认关闭 <code>EnableProxyResolver</code> 并给 libcurl 设 <code>NOPROXY="*"</code>（无视环境变量），导致直连 IPv6 报 <code>curl code 35</code>。点卡片「纯净登录绑定」或「代理启动 Gemini」会自动写入 <code>sys_preferences.json</code> 解锁原生系统代理！
              </div>
            </div>
          </div>
          <div class="catch-actions">
            <button class="btn btn-gold btn-sm sweep-shine" onclick="switchTab('doctor')">
              ${pxIcon('radar', 14)}
              <span>查看管道体检 &amp; 一键根治</span>
            </button>
          </div>
        </div>
      `;
      return;
    }

    slot.innerHTML = '';
  }

  function fmtResetCountdown(iso) {
    if (!iso) return '';
    const diffMs = new Date(iso).getTime() - Date.now();
    if (!Number.isFinite(diffMs)) return '';
    if (diffMs <= 60_000) return '即将重置';
    const totalMin = Math.round(diffMs / 60_000);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    if (h >= 24) {
      const d = Math.floor(h / 24);
      const rh = h % 24;
      return rh ? `${d}d${rh}h后` : `${d}d后`;
    }
    if (h > 0) return m ? `${h}h${m}m后` : `${h}h后`;
    return `${m}m后`;
  }

  function renderSlotQuotaHtml(slot) {
    const q = slot?.quota;
    if (!q) return '';
    const buckets = Array.isArray(q.buckets) ? q.buckets : [];
    if (buckets.length > 0) {
      const rows = buckets
        .slice(0, 4)
        .map((b) => {
          const pct = Math.max(0, Math.min(100, Number(b.remainingPct ?? Math.round((b.remainingFraction || 0) * 100))));
          const cls = pct >= 50 ? 'q-high' : pct >= 20 ? 'q-mid' : 'q-low';
          const resetStr = fmtResetCountdown(b.resetTime);
          return `
            <div class="quota-row" title="${esc(b.modelId)} · 剩余 ${pct}%${b.resetTime ? ` · 重置：${fmtTime(b.resetTime)}` : ''}">
              <span class="quota-model">${esc(b.label || b.modelId)}</span>
              <div class="quota-bar-track"><div class="quota-bar-fill ${cls}" style="width:${pct}%"></div></div>
              <span class="quota-metrics">
                <span class="quota-pct tabular-nums ${cls}">${pct}%</span>
                ${resetStr ? `<span class="quota-reset">${esc(resetStr)}</span>` : ''}
              </span>
            </div>
          `;
        })
        .join('');
      return `
        <div class="quota-block">
          <div class="quota-head">
            <span>模型配额 · ${esc(q.tierName || slot.tier || 'Code Assist')}</span>
            <span>${fmtTime(q.updatedAt)}</span>
          </div>
          <div class="quota-list">${rows}</div>
        </div>
      `;
    }
    if (q.needsOAuth) {
      return `
        <div class="quota-block">
          <div class="quota-hint">
            <span>${esc(q.note || '需关联 OAuth 授权以拉取模型剩余配额')}</span>
            <button type="button" class="quota-link-btn" onclick="openAddAccountModal('oauth')">OAuth 授权 →</button>
          </div>
        </div>
      `;
    }
    if (q.note) {
      return `
        <div class="quota-block">
          <div class="quota-hint">
            <span>${esc(q.note)}</span>
            <span class="quota-reset">${fmtTime(q.updatedAt)}</span>
          </div>
        </div>
      `;
    }
    return '';
  }

  function renderDesktopCards(st) {
    const grid = $('desktopCardsGrid');
    const empty = $('desktopEmpty');

    if (!st.desktopSlots.length) {
      grid.innerHTML = '';
      empty.style.display = 'block';
      return;
    }
    empty.style.display = 'none';

    const filtered = st.desktopSlots.filter((s) => {
      const bound = Boolean(s.vault?.hasSnapshot && s.vault?.hasAuth);
      if (ui.filter === 'bound') return bound;
      if (ui.filter === 'unbound') return !bound;
      return true;
    });

    if (!filtered.length) {
      grid.innerHTML = `<div class="card" style="grid-column:1/-1;text-align:center;color:var(--text-muted);">当前筛选条件下没有账号槽位，切换上方「全部」查看。</div>`;
      return;
    }

    grid.innerHTML = filtered
      .map((slot) => {
        const initial = (slot.name || slot.email || 'G').trim().charAt(0).toUpperCase();
        const hasSnap = Boolean(slot.vault?.hasSnapshot);
        const hasAuth = Boolean(slot.vault?.hasAuth);
        const isBound = hasSnap && hasAuth;
        const isProOrUltra = /ultra|pro/i.test(slot.tier);
        const tierBadgeClass = /ultra/i.test(slot.tier)
          ? 'badge-gold'
          : /pro/i.test(slot.tier)
          ? 'badge-gem'
          : 'badge-neutral';

        const stateBadge = slot.active
          ? `<span class="badge badge-green">${pxIcon('flag', 12)} 当前激活</span>`
          : isBound
          ? `<span class="badge badge-blue">${pxIcon('check', 12)} 已绑定</span>`
          : `<span class="badge badge-orange">${pxIcon('brick', 12)} 待绑定</span>`;

        const hpPct = slot.active && isBound ? 100 : isBound ? 80 : hasSnap ? 35 : 12;
        const hpCls = slot.active && isBound ? 'hp-gem' : isBound ? 'hp-green' : 'hp-muted';

        const primaryBtn = isBound
          ? `<button class="btn ${slot.active ? 'btn-gemini' : 'btn-pipe'} btn-sm btn-grow sweep-shine" onclick="switchDesktopSlot('${esc(slot.id)}', event)">
               ${pxIcon(slot.active ? 'gemini' : 'pipe', 14)}
               <span>${slot.active ? '代理重新启动' : '一键秒切并启动'}</span>
             </button>`
          : `<button class="btn btn-gemini btn-sm btn-grow sweep-shine" onclick="freshLoginSlot('${esc(slot.id)}', event)">
               ${pxIcon('gemini', 14)}
               <span>纯净登录绑定</span>
             </button>`;

        return `
          <div class="account-card ${slot.active ? 'stage-clear-glow' : ''}">
            <div class="acc-top">
              <div class="acc-medallion" style="background:${esc(slot.color || '#4285f4')}">
                ${esc(initial)}
                ${slot.active ? `<span class="acc-medallion-star">${pxIcon('gemini', 14)}</span>` : ''}
              </div>
              <div class="acc-head-info">
                <div class="acc-name-line">
                  <span class="acc-name" title="${esc(slot.name)}">${esc(slot.name)}</span>
                  <span class="badge ${tierBadgeClass}">${isProOrUltra ? `${pxIcon('gemini', 11)} ` : ''}${esc(slot.tier || 'Pro')}</span>
                </div>
                <div class="acc-email" title="${esc(slot.email || '')}">${esc(slot.email || '未填写邮箱')}</div>
              </div>
              ${stateBadge}
            </div>

            <div class="acc-vault-box">
              <div class="acc-vault-row">
                <span>${isBound ? `加密快照 · ${fmtBytes(slot.vault.bytes)} (${slot.vault.files} 文件)` : '尚未捕获 Gemini.app 凭证快照'}</span>
                <span>${hasSnap ? fmtTime(slot.vault.capturedAt) : '点击绑定'}</span>
              </div>
              <div class="hp-bar-track">
                <div class="hp-bar-fill ${hpCls}" style="width:${hpPct}%"></div>
              </div>
              ${renderSlotQuotaHtml(slot)}
            </div>

            ${slot.note ? `<div class="acc-note">${esc(slot.note)}</div>` : ''}

            <div class="acc-actions">
              ${primaryBtn}
              <button class="btn btn-glass btn-sm btn-quota-refresh" title="单独刷新该账号模型额度与订阅状态" onclick="refreshDesktopQuota('${esc(slot.id)}', this, event)">
                <svg class="q-refresh-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>
                <span>刷额度</span>
              </button>
              <button class="btn btn-glass btn-sm" title="保存当前正在运行的 Gemini.app 登录态到这个槽位" onclick="captureSlot('${esc(slot.id)}', event)">
                ${pxIcon('save', 13)}
                <span>保存当前</span>
              </button>
              <button class="btn btn-ghost btn-sm" onclick="openEditModal('${esc(slot.id)}')">编辑</button>
              <button class="btn btn-danger btn-sm" onclick="deleteDesktopSlot('${esc(slot.id)}', '${esc(slot.name)}')">删</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderCliTab(st) {
    const cli = st.geminiCli;
    const live = cli.live;
    $('cliHeroEmail').textContent = live.loggedIn ? live.email || 'SIGNED IN' : 'NOT LOGGED IN';
    $('cliHeroMeta').textContent = live.loggedIn
      ? `${live.name ? `用户：${live.name} · ` : ''}访问令牌过期时间：${fmtTime(live.expiryDate)}${live.expired ? '（将在下次调用自动刷新）' : ''}`
      : '未找到 ~/.gemini/oauth_creds.json';

    const grid = $('cliCardsGrid');
    const empty = $('cliEmpty');
    if (!cli.slots.length) {
      grid.innerHTML = '';
      empty.style.display = 'block';
      return;
    }
    empty.style.display = 'none';

    grid.innerHTML = cli.slots
      .map((slot) => {
        const initial = (slot.name || slot.email || 'C').trim().charAt(0).toUpperCase();
        return `
          <div class="account-card ${slot.active ? 'stage-clear-glow' : ''}">
            <div class="acc-top">
              <div class="acc-medallion" style="background:${esc(slot.color || '#4285f4')}">
                ${esc(initial)}
                ${slot.active ? `<span class="acc-medallion-star">${pxIcon('gemini', 14)}</span>` : ''}
              </div>
              <div class="acc-head-info">
                <div class="acc-name-line">
                  <span class="acc-name">${esc(slot.name)}</span>
                  <span class="badge badge-gem">${pxIcon('gemini', 11)} CLI</span>
                </div>
                <div class="acc-email">${esc(slot.email || '未记录邮箱')}</div>
              </div>
              ${slot.active ? `<span class="badge badge-green">${pxIcon('flag', 12)} 终端生效</span>` : `<span class="badge badge-blue">可秒切</span>`}
            </div>
            <div class="acc-vault-box">
              <div class="acc-vault-row">
                <span>快照于：${fmtTime(slot.vault?.capturedAt)}</span>
                <span>上次使用：${fmtTime(slot.lastUsedAt)}</span>
              </div>
              <div class="hp-bar-track">
                <div class="hp-bar-fill ${slot.active ? 'hp-gem' : 'hp-gold'}" style="width:100%"></div>
              </div>
              ${renderSlotQuotaHtml(slot)}
            </div>
            <div class="acc-actions">
              <button class="btn ${slot.active ? 'btn-gemini' : 'btn-pipe'} btn-sm btn-grow" onclick="switchCliSlot('${esc(slot.id)}', event)">
                ${pxIcon('bolt', 14)}
                <span>${slot.active ? '当前已生效（点此覆写）' : '一键秒切 CLI 账号'}</span>
              </button>
              <button class="btn btn-glass btn-sm btn-quota-refresh" title="单独刷新该 CLI 账号模型配额" onclick="refreshCliQuota('${esc(slot.id)}', this, event)">
                <svg class="q-refresh-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>
                <span>刷额度</span>
              </button>
              <button class="btn btn-danger btn-sm" onclick="deleteCliSlot('${esc(slot.id)}', '${esc(slot.name)}')">删</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderDoctor(doc) {
    doctorData = doc;
    const crit = doc.issues.filter((i) => i.severity === 'critical').length;
    const badge = $('badgeDoctor');
    badge.textContent = crit > 0 ? `${crit} 异常` : 'OK';
    badge.className = `tab-count ${crit > 0 ? 'is-danger' : 'is-ok'}`;

    const oauthProxyOk = Boolean(doc.probes.oauthProxy?.ok);
    const geminiProxyOk = Boolean(doc.probes.geminiProxy?.ok);
    const ipv6Broken = !doc.probes.oauthDirectV6?.ok;
    const resolverEnabled = Boolean(doc.geminiProxyResolver?.enabled);
    const allClear = resolverEnabled && oauthProxyOk && geminiProxyOk;

    const pipeColorOauth = oauthProxyOk ? 'blue' : 'red';
    const pipeColorGemini = geminiProxyOk ? 'green' : 'red';
    const pipeColorV6 = ipv6Broken ? 'red' : 'green';

    const issuesHtml = doc.issues.length
      ? doc.issues
          .map(
            (i) => `
          <div class="catch-banner ${i.severity === 'critical' ? 'is-danger' : ''}" style="margin-bottom:12px;">
            <div class="catch-left">
              ${pxIcon(i.severity === 'critical' ? 'goomba' : 'sparkle', 20)}
              <div>
                <div class="catch-title">${esc(i.title)}</div>
                <div class="catch-desc">${esc(i.detail)}</div>
              </div>
            </div>
          </div>
        `
          )
          .join('')
      : `
        <div class="catch-banner is-ok" style="margin-bottom:14px;">
          <div class="catch-left">
            ${pxIcon('oneup', 22)}
            <div>
              <div class="catch-title">STAGE CLEAR! 所有登录与网络管道均畅通无阻</div>
              <div class="catch-desc">代理隧道、OAuth 换取 Token 与 Gemini 主站 TLS 握手均已通过验证。</div>
            </div>
          </div>
        </div>
      `;

    const fmtP = (p) => {
      if (!p) return '未启用代理';
      return p.ok ? `HTTP ${p.httpCode} · ${p.totalMs}ms` : `FAIL exit=${p.exitCode} · ${p.totalMs}ms`;
    };

    $('doctorContent').innerHTML = `
      <!-- 3-Stage Mario Boss Probe Tracker -->
      <div class="boss-probe-track">
        <span class="boss-stage ${doc.effectiveProxy.enabled ? 'pass' : 'fail'}">
          ${pxIcon(doc.effectiveProxy.enabled ? 'star' : 'cross', 14)}
          <span>Stage 1 · 代理隧道 ${esc(doc.effectiveProxy.url || '未开启')}</span>
        </span>
        <span class="boss-arrow">➜</span>
        <span class="boss-stage ${oauthProxyOk ? 'pass' : 'fail'}">
          ${pxIcon(oauthProxyOk ? 'star' : 'cross', 14)}
          <span>Stage 2 · OAuth Token (${fmtP(doc.probes.oauthProxy)})</span>
        </span>
        <span class="boss-arrow">➜</span>
        <span class="boss-stage ${geminiProxyOk ? 'pass' : 'fail'}">
          ${pxIcon(geminiProxyOk ? 'star' : 'cross', 14)}
          <span>Stage 3 · gemini.google.com (${fmtP(doc.probes.geminiProxy)})</span>
        </span>
        ${
          oauthProxyOk && geminiProxyOk
            ? `<span class="stage-clear-badge">${pxIcon('flag', 13)} PROXY CLEAR!</span>`
            : ''
        }
      </div>

      <!-- Animated Mario Warp-Pipe Live Flow Visualizer -->
      <div class="warp-pipe-stage">
        <div class="pipe-grid">
          <div class="pipe-col">
            <div class="pipe-entry-card">
              <div class="pipe-lip pipe-lip-green"></div>
              <div class="pipe-entry-body">
                <div class="pipe-entry-head">
                  <span class="pipe-entry-name">${pxIcon('check', 14)} Chrome OAuth 回调</span>
                  <span class="badge badge-green">127.0.0.1</span>
                </div>
                <div class="pipe-entry-sub">授权码通过 NO_PROXY 直达 Gemini 本地回调端口，不走代理。</div>
              </div>
            </div>

            <div class="pipe-entry-card">
              <div class="pipe-lip ${resolverEnabled ? 'pipe-lip-blue' : 'pipe-lip-red'}"></div>
              <div class="pipe-entry-body">
                <div class="pipe-entry-head">
                  <span class="pipe-entry-name">${pxIcon('plug', 14)} Gemini.app 原生代理</span>
                  <span class="badge ${resolverEnabled ? 'badge-green' : 'badge-red'}">${resolverEnabled ? 'EnableProxyResolver=true' : 'NOPROXY=* (未解锁)'}</span>
                </div>
                <div class="pipe-entry-sub">${resolverEnabled ? '已解锁 CFNetwork 系统代理解析（直接从 Dock 打开也生效）' : '默认忽略 HTTPS_PROXY 环境变量，需写入 sys_preferences.json'}</div>
              </div>
            </div>
          </div>

          <div class="pipe-col-center">
            <svg class="warp-svg" viewBox="0 0 360 220" preserveAspectRatio="none" aria-hidden="true">
              <path id="pIn1" d="M 0 58 C 75 58, 95 110, 155 110" class="svg-pipe-shell"/>
              <path d="M 0 58 C 75 58, 95 110, 155 110" class="svg-pipe-inner green"/>
              <path id="pIn2" d="M 0 162 C 75 162, 95 110, 155 110" class="svg-pipe-shell"/>
              <path d="M 0 162 C 75 162, 95 110, 155 110" class="svg-pipe-inner blue"/>

              <path id="pOut1" d="M 205 110 C 265 110, 285 40, 360 40" class="svg-pipe-shell"/>
              <path d="M 205 110 C 265 110, 285 40, 360 40" class="svg-pipe-inner ${pipeColorOauth}"/>
              <path id="pOut2" d="M 205 110 C 265 110, 285 110, 360 110" class="svg-pipe-shell"/>
              <path d="M 205 110 C 265 110, 285 110, 360 110" class="svg-pipe-inner ${pipeColorGemini}"/>
              <path id="pOut3" d="M 205 110 C 265 110, 285 180, 360 180" class="svg-pipe-shell"/>
              <path d="M 205 110 C 265 110, 285 180, 360 180" class="svg-pipe-inner ${pipeColorV6}"/>

              <g class="pipe-orbs">
                <circle r="5" class="pipe-orb orb-green"><animateMotion dur="2.2s" repeatCount="indefinite"><mpath href="#pIn1"/></animateMotion></circle>
                <circle r="5" class="pipe-orb orb-blue"><animateMotion dur="2.3s" repeatCount="indefinite" begin="0.6s"><mpath href="#pIn2"/></animateMotion></circle>
                <circle r="5" class="pipe-orb orb-blue"><animateMotion dur="2.1s" repeatCount="indefinite" begin="0.4s"><mpath href="#pOut1"/></animateMotion></circle>
                <circle r="5" class="pipe-orb orb-gold"><animateMotion dur="2.4s" repeatCount="indefinite" begin="0.9s"><mpath href="#pOut2"/></animateMotion></circle>
                <circle r="4.5" class="pipe-orb ${ipv6Broken ? 'orb-red' : 'orb-green'}"><animateMotion dur="2.6s" repeatCount="indefinite" begin="0.2s"><mpath href="#pOut3"/></animateMotion></circle>
              </g>
            </svg>

            <div class="hub-core-node">
              <div class="hub-core-ring">
                <svg width="32" height="32" viewBox="0 0 64 64" fill="none" aria-hidden="true">
                  <defs>
                    <clipPath id="gemDocClip">
                      <path d="M30.8 4.4 Q32 1.8 33.2 4.4 C37 22.8 41.2 27 59.6 30.8 Q62.2 32 59.6 33.2 C41.2 37 37 41.2 33.2 59.6 Q32 62.2 30.8 59.6 C27 41.2 22.8 37 4.4 33.2 Q1.8 32 4.4 30.8 C22.8 27 27 22.8 30.8 4.4 Z"/>
                    </clipPath>
                    <radialGradient id="gDocRed" cx="30" cy="6" r="29" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stop-color="#fa3d33"/><stop offset="48%" stop-color="#f44336" stop-opacity="0.96"/><stop offset="100%" stop-color="#f44336" stop-opacity="0"/>
                    </radialGradient>
                    <radialGradient id="gDocOrg" cx="17" cy="21" r="17" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stop-color="#ff7a0f" stop-opacity="0.92"/><stop offset="100%" stop-color="#ff7a0f" stop-opacity="0"/>
                    </radialGradient>
                    <radialGradient id="gDocLime" cx="17" cy="43" r="17" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stop-color="#89db24" stop-opacity="0.92"/><stop offset="100%" stop-color="#89db24" stop-opacity="0"/>
                    </radialGradient>
                    <radialGradient id="gDocYellow" cx="5" cy="32" r="25" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stop-color="#ffd600"/><stop offset="48%" stop-color="#ffcc00" stop-opacity="0.96"/><stop offset="100%" stop-color="#ffcc00" stop-opacity="0"/>
                    </radialGradient>
                    <radialGradient id="gDocGreen" cx="30" cy="58" r="30" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stop-color="#12b854"/><stop offset="48%" stop-color="#2ec257" stop-opacity="0.96"/><stop offset="100%" stop-color="#2ec257" stop-opacity="0"/>
                    </radialGradient>
                    <radialGradient id="gDocBlue" cx="46" cy="32" r="27" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stop-color="#2e85ff"/><stop offset="52%" stop-color="#3d8eff" stop-opacity="0.88"/><stop offset="100%" stop-color="#3d8eff" stop-opacity="0"/>
                    </radialGradient>
                  </defs>
                  <g clip-path="url(#gemDocClip)">
                    <rect width="64" height="64" fill="#2b7dff"/>
                    <rect width="64" height="64" fill="url(#gDocGreen)"/>
                    <rect width="64" height="64" fill="url(#gDocRed)"/>
                    <rect width="64" height="64" fill="url(#gDocOrg)"/>
                    <rect width="64" height="64" fill="url(#gDocLime)"/>
                    <rect width="64" height="64" fill="url(#gDocYellow)"/>
                    <rect width="64" height="64" fill="url(#gDocBlue)"/>
                  </g>
                </svg>
              </div>
              <div class="hub-core-title">Gemini 代理主机</div>
              <div class="hub-core-port">${esc((doc.effectiveProxy.url || 'DIRECT').replace(/^https?:\/\//, ''))}</div>
            </div>
          </div>

          <div class="pipe-col">
            <div class="powerup-block tier-t1-block">
              <div class="powerup-icon-box star-aura">
                <img src="/assets/star-gold.gif" alt="OAuth" class="powerup-gif" />
              </div>
              <div class="powerup-info">
                <div class="powerup-top">
                  <span class="powerup-name">OAuth 换取 Token</span>
                  <span class="badge ${oauthProxyOk ? 'badge-green' : 'badge-red'}">${oauthProxyOk ? 'PASS' : 'FAIL'}</span>
                </div>
                <div class="powerup-sub">${fmtP(doc.probes.oauthProxy)}</div>
              </div>
            </div>

            <div class="powerup-block tier-t2-block">
              <div class="powerup-icon-box pipe-aura">${pxIcon('gemini', 22)}</div>
              <div class="powerup-info">
                <div class="powerup-top">
                  <span class="powerup-name">gemini.google.com</span>
                  <span class="badge ${geminiProxyOk ? 'badge-green' : 'badge-red'}">${geminiProxyOk ? 'PASS' : 'FAIL'}</span>
                </div>
                <div class="powerup-sub">${fmtP(doc.probes.geminiProxy)}</div>
              </div>
            </div>

            <div class="powerup-block tier-t3-block">
              <div class="powerup-icon-box goomba-aura">${pxIcon(ipv6Broken ? 'goomba' : 'oneup', 22)}</div>
              <div class="powerup-info">
                <div class="powerup-top">
                  <span class="powerup-name">直连 IPv6 探测</span>
                  <span class="badge ${ipv6Broken ? 'badge-red' : 'badge-green'}">${ipv6Broken ? 'curl 35' : 'OK'}</span>
                </div>
                <div class="powerup-sub">${fmtP(doc.probes.oauthDirectV6)}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      ${issuesHtml}

      <div class="fix-grid">
        <div class="fix-card">
          <h4>${pxIcon('gemini', 16)} 方案 A：解锁 Gemini 原生系统代理（根治推荐）</h4>
          <p>写入官方 <code>sys_preferences.json</code> 开启 <code>EnableProxyResolver: true</code>，让 Gemini.app 原生读取 Clash Verge 系统代理 <code>${esc((doc.effectiveProxy.url || '127.0.0.1:7897').replace(/^https?:\/\//, ''))}</code>，从 Dock 直接启动也永久生效。</p>
          <div class="fix-card-actions">
            ${
              resolverEnabled
                ? `<button class="btn btn-gemini btn-sm sweep-shine" onclick="launchGeminiNow(event)">${pxIcon('gemini', 14)} 已解锁 · 重启 Gemini</button>
                   <button class="btn btn-ghost btn-sm" onclick="applyDoctorFix('disable_gemini_proxy_resolver', event)">还原默认</button>`
                : `<button class="btn btn-gemini btn-sm sweep-shine" onclick="applyDoctorFix('enable_gemini_proxy_resolver', event)">${pxIcon('check', 14)} 一键解锁原生代理</button>`
            }
          </div>
        </div>

        <div class="fix-card">
          <h4>${pxIcon('wrench', 16)} 方案 B：关闭 Tailscale DNS 接管（根治）</h4>
          <p>执行 <code>tailscale set --accept-dns=false</code> 让 Clash Verge Fake-IP 重新接管 DNS，保留 Tailscale 100.x 内网互通，随时可一键恢复。</p>
          <div class="fix-card-actions">
            ${
              doc.tailscaleDnsEnabled
                ? `<button class="btn btn-pipe btn-sm" onclick="applyDoctorFix('disable_tailscale_dns', event)">${pxIcon('check', 14)} 一键关闭 Tailscale DNS</button>`
                : `<button class="btn btn-ghost btn-sm" onclick="applyDoctorFix('enable_tailscale_dns', event)">恢复 Tailscale DNS</button>`
            }
          </div>
        </div>

        <div class="fix-card">
          <h4>${pxIcon('gate', 16)} 方案 C：写入当前会话 launchctl 代理</h4>
          <p>当前状态：<code>${esc(doc.launchctlHttpsProxy || '未设置')}</code>。写入后从 Dock / 聚焦搜索直接打开 Gemini.app 也会自动走代理。</p>
          <div class="fix-card-actions">
            <button class="btn btn-glass btn-sm" onclick="applyDoctorFix('set_launchctl_proxy', event)">写入会话代理</button>
            ${
              doc.launchctlHttpsProxy
                ? `<button class="btn btn-ghost btn-sm" onclick="applyDoctorFix('unset_launchctl_proxy', event)">清除</button>`
                : ''
            }
          </div>
        </div>
      </div>
    `;

    if (allClear) {
      soundFX.stageClear();
    }
  }

  function renderProxySettingsForm(st) {
    document.querySelectorAll('input[name="proxyMode"]').forEach((r) => {
      r.checked = r.value === st.proxy.mode;
    });
    if (document.activeElement !== $('inputCustomProxy')) {
      $('inputCustomProxy').value = st.proxy.customUrl || '';
    }
    if (document.activeElement !== $('inputNoProxy')) {
      $('inputNoProxy').value = st.proxy.noProxy || '';
    }
    $('effectiveProxyHint').textContent = st.effectiveProxy.enabled
      ? `当前生效代理：${st.effectiveProxy.url}（来源：${st.effectiveProxy.source === 'system_auto' ? 'macOS 系统代理' : '自定义'}）`
      : '当前为直连模式（不注入代理环境变量）';
  }

  function updateMascotContext(st) {
    const tips = [];
    if (st.desktopSlots.length === 0 && st.antigravityDirectory?.count > 0) {
      tips.push(`检测到 Antigravity Tools 里有 ${st.antigravityDirectory.count} 个 Google 账号！点右上角金色按钮一键导入名录~`);
    }
    if (st.geminiApp.latestLog?.curlCode35Detected && !st.geminiApp.liveAuth.hasAuth) {
      tips.push('上次登录撞上了 35 号 TLS 怪兽！点「纯净登录绑定」我自动挂 7897 代理护送你通关~');
    }
    tips.push('关掉窗口后我会缩到顶部菜单栏 ✦ 图标里，点一下就能秒切 Google Pro 账号！');
    tips.push('所有快照都在 ~/.gemini_tools/ 独立保存，绝不碰 macOS Keychain 主密钥，切回来免重登！');
    tips.push('顶 5 次左上角金色 ? 问号砖块试试，有 Google 四色星光金币雨彩蛋！');
    $('mascotText').textContent = tips[ui.tipIdx % tips.length];
  }

  // =========================================================================
  // 6. Actions & Interactions
  // =========================================================================
  async function refreshState() {
    const st = await api('/api/state');
    renderState(st);
    return st;
  }

  async function loadDoctor() {
    $('doctorContent').innerHTML = '<div class="card" style="text-align:center;padding:34px;">正在发射探测管道… 体检 OAuth Token、DNS 与 Clash 7897 连通性...</div>';
    try {
      const doc = await api('/api/doctor');
      renderDoctor(doc);
    } catch (err) {
      soundFX.bump();
      $('doctorContent').innerHTML = `<div class="catch-banner is-danger"><div class="catch-left">${pxIcon('goomba', 20)}<div><div class="catch-title">体检失败</div><div class="catch-desc">${esc(err.message)}</div></div></div></div>`;
    }
  }

  async function loadLogs() {
    try {
      const log = await api('/api/logs');
      $('logFileName').textContent = log.exists ? `${log.fileName} (${fmtTime(log.updatedAt)})` : '无日志';
      $('logViewer').textContent = log.exists ? log.tail || '(空日志)' : '未找到 ~/Library/Caches/com.google.GeminiMacOS/Logs/diagnostic*.log';
    } catch (err) {
      $('logViewer').textContent = `读取失败：${err.message}`;
    }
  }

  window.launchGeminiNow = async (ev) => {
    try {
      soundFX.pipe();
      if (ev?.clientX) fxEngine.spawnBurst(ev.clientX, ev.clientY, 16, 'coins');
      toast('正在注入代理环境变量启动 Gemini.app ...', 'gold', 'sparkle');
      const r = await api('/api/desktop/launch', { method: 'POST' });
      renderState(r.state);
      bumpCombo();
      toast(r.proxyUsed ? `Gemini 已启动！（代理：${r.proxyUsed}）` : 'Gemini 已启动（直连）', 'ok');
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  };

  async function stopGeminiNow() {
    try {
      soundFX.bump();
      const r = await api('/api/desktop/stop', { method: 'POST' });
      renderState(r.state);
      toast('已优雅关闭 Gemini 客户端', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  async function importFromAntigravity(ev) {
    try {
      const r = await api('/api/desktop/import-antigravity', { method: 'POST' });
      renderState(r.state);
      if (r.added > 0) {
        soundFX.powerup();
        if (ev?.clientX) fxEngine.spawnBurst(ev.clientX, ev.clientY, 26, 'clear');
        bumpCombo();
        toast(`成功导入 ${r.added} 个 Antigravity Google 账号槽位！`, 'gold', 'coin');
      } else {
        soundFX.click();
        toast('名录中的账号均已导入，无需重复操作', 'ok');
      }
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  }

  window.freshLoginSlot = async (slotId, ev) => {
    try {
      soundFX.pipe();
      if (ev?.clientX) fxEngine.spawnBurst(ev.clientX, ev.clientY, 18, 'coins');
      toast('正在备份当前状态并清理登录态，随后挂代理启动 Gemini.app ...', 'gold', 'bolt');
      const r = await api(`/api/desktop/slots/${encodeURIComponent(slotId)}/fresh-login`, { method: 'POST' });
      pendingLoginSlotId = slotId;
      renderState(r.state);
      toast('请在 Chrome 中完成目标账号登录，进入聊天界面后点「保存当前登录态」', 'ok', 'sparkle');
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  };

  window.captureSlot = async (slotId, ev) => {
    try {
      toast('正在优雅退出 Gemini 让凭证落盘并保存加密快照...', 'gold', 'save');
      const r = await api(`/api/desktop/slots/${encodeURIComponent(slotId)}/capture`, {
        method: 'POST',
        body: JSON.stringify({ relaunch: true })
      });
      pendingLoginSlotId = null;
      renderState(r.state);
      if (r.meta?.hasAuth) {
        soundFX.stageClear();
        bumpCombo();
        if (ev?.clientX) fxEngine.spawnBurst(ev.clientX, ev.clientY, 30, 'clear');
        else fxEngine.coinShower();
        toast('STAGE CLEAR! 已保存该账号登录快照，并自动带代理重启 Gemini！', 'ok', 'oneup');
      } else {
        soundFX.bump();
        toast('已保存目录快照，但暂未检测到 account_config 凭证文件（请确认已完成 Chrome 登录）', 'err');
      }
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  };

  window.switchDesktopSlot = async (slotId, ev) => {
    try {
      soundFX.pipe();
      toast('正在同步当前号并切入目标 Google Pro 账号...', 'gold', 'pipe');
      const r = await api(`/api/desktop/slots/${encodeURIComponent(slotId)}/switch`, { method: 'POST' });
      pendingLoginSlotId = null;
      renderState(r.state);
      soundFX.powerup();
      bumpCombo();
      if (ev?.clientX) fxEngine.spawnBurst(ev.clientX, ev.clientY, 26, 'clear');
      toast('账号秒切完成！已自动携带代理重启 Gemini.app', 'ok', 'flag');
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  };

  window.deleteDesktopSlot = async (slotId, name) => {
    if (!confirm(`确定删除账号槽位「${name}」及其本地快照吗？（不会影响 Google 账号本身或 Keychain）`)) return;
    try {
      soundFX.bump();
      const r = await api(`/api/desktop/slots/${encodeURIComponent(slotId)}`, { method: 'DELETE' });
      if (pendingLoginSlotId === slotId) pendingLoginSlotId = null;
      renderState(r.state);
      toast(`已删除槽位「${name}」`, 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  };

  window.clearPendingLogin = () => {
    pendingLoginSlotId = null;
    if (appState) renderDesktopBanner(appState);
  };

  // CLI actions
  async function captureCliCurrent(ev) {
    try {
      const r = await api('/api/cli/capture-current', { method: 'POST', body: '{}' });
      renderState(r.state);
      soundFX.coin();
      bumpCombo();
      if (ev?.clientX) fxEngine.spawnBurst(ev.clientX, ev.clientY, 20, 'coins');
      toast(`已保存 CLI 账号快照：${r.slot.email || r.slot.name}`, 'gold', 'coin');
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  }

  async function prepareNewCliLogin() {
    if (!confirm('将自动备份当前 CLI 凭证并清空 ~/.gemini 登录态，随后打开终端带代理运行 gemini 登录新账号，继续吗？')) return;
    try {
      soundFX.pipe();
      const r = await api('/api/cli/prepare-new-login', { method: 'POST' });
      renderState(r.state);
      toast('已在终端打开带代理的 gemini 登录，完成后回到这里点「保存当前 CLI 登录态」', 'gold', 'bolt');
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  }

  window.switchCliSlot = async (slotId, ev) => {
    try {
      const r = await api(`/api/cli/slots/${encodeURIComponent(slotId)}/switch`, { method: 'POST' });
      renderState(r.state);
      soundFX.coin();
      bumpCombo();
      if (ev?.clientX) fxEngine.spawnBurst(ev.clientX, ev.clientY, 20, 'clear');
      toast('Gemini CLI 账号已秒切生效！无需重启终端', 'ok', 'oneup');
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  };

  window.deleteCliSlot = async (slotId, name) => {
    if (!confirm(`确定删除 CLI 快照「${name}」吗？`)) return;
    try {
      soundFX.bump();
      const r = await api(`/api/cli/slots/${encodeURIComponent(slotId)}`, { method: 'DELETE' });
      renderState(r.state);
      toast(`已删除 CLI 快照「${name}」`, 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  };

  window.applyDoctorFix = async (action, ev) => {
    try {
      soundFX.click();
      toast('正在执行修复并重新体检...', 'gold', 'wrench');
      const r = await api('/api/doctor/fix', {
        method: 'POST',
        body: JSON.stringify({ action })
      });
      if (r.doctor) renderDoctor(r.doctor);
      soundFX.powerup();
      if (ev?.clientX) fxEngine.spawnBurst(ev.clientX, ev.clientY, 24, 'clear');
      toast(r.message || '修复完成', 'ok', 'check');
      refreshState();
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  };

  async function toggleProxyQuick(enableAuto) {
    try {
      const nextMode = enableAuto ? 'auto' : 'direct';
      const r = await api('/api/settings/proxy', {
        method: 'POST',
        body: JSON.stringify({ mode: nextMode })
      });
      renderState(r.state);
      soundFX.coin();
      toast(enableAuto ? '已开启代理护航模式（自动跟随系统代理）' : '已切换为直连模式', 'gold', 'gate');
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  }

  // Question Block Easter Egg!
  function handleQuestionBlockHit() {
    const btn = $('btnQuestionBlock');
    btn.classList.remove('bump');
    void btn.offsetWidth;
    btn.classList.add('bump');

    ui.qHits = (ui.qHits + 1) % 5;
    const pips = $('qBlockPips').querySelectorAll('.pip');
    const litCount = ui.qHits === 0 ? 5 : ui.qHits;
    pips.forEach((p, idx) => p.classList.toggle('lit', idx < litCount));

    const host = $('qBlockPopHost');
    const pop = document.createElement('span');
    pop.className = 'coin-pop-float';
    pop.innerHTML = ui.qHits === 0 ? `${pxIcon('gemini', 14)} 4-COLOR!` : `${pxIcon('coin', 12)} +1`;
    host.appendChild(pop);
    setTimeout(() => pop.remove(), 800);

    bumpCombo();
    if (ui.qHits === 0) {
      soundFX.starPower();
      fxEngine.coinShower();
      triggerRainbow(3200);
      toast('SUPER GEMINI! 触发 Google 四色星光金币雨与彩虹边框！', 'gold', 'gemini');
      setTimeout(() => pips.forEach((p) => p.classList.remove('lit')), 1200);
    } else {
      soundFX.coin();
      const rect = btn.getBoundingClientRect();
      fxEngine.spawnBurst(rect.left + rect.width / 2, rect.top, 10, 'coins');
    }
  }

  // Modals
  function renderColorPicker() {
    $('colorPicker').innerHTML = PALETTE.map(
      (c) => `<span class="color-swatch ${c === selectedColor ? 'selected' : ''}" style="background:${c}" onclick="pickModalColor('${c}')"></span>`
    ).join('');
  }
  window.pickModalColor = (c) => {
    selectedColor = c;
    renderColorPicker();
  };

  function openAddModal() {
    soundFX.click();
    $('slotModalTitle').textContent = '新建空白账号槽位';
    $('fieldSlotId').value = '';
    $('fieldName').value = '';
    $('fieldEmail').value = '';
    $('fieldTier').value = 'Google AI Pro';
    $('fieldNote').value = '';
    selectedColor = PALETTE[(appState?.desktopSlots?.length || 0) % PALETTE.length];
    renderColorPicker();
    $('slotModal').classList.remove('hidden');
    setTimeout(() => $('fieldName').focus(), 40);
  }

  // =========================================================================
  // 6b. Upgraded 3-Tab Add Account Modal (OAuth / Refresh Token / DB Import)
  // =========================================================================
  function setAddTab(tab) {
    oauthUi.addTab = tab;
    $('addModalTabs').querySelectorAll('.seg-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.addTab === tab);
    });
    document.querySelectorAll('.add-pane').forEach((p) => {
      p.classList.toggle('active', p.id === `addPane-${tab}`);
    });
    if (tab === 'database' && appState) renderDatabaseImportPane(appState);
  }

  function openAddAccountModal(defaultTab = 'oauth') {
    soundFX.click();
    stopOAuthPolling();
    oauthUi.sessionId = null;
    oauthUi.authUrl = '';
    oauthUi.strictProxy = appState?.proxy?.strictMode !== false;

    updateOAuthStrictUi();
    $('oauthLinkPreview').textContent = '点击上方「开始 OAuth 授权」生成 Google 授权链接...';
    $('btnCopyOAuthLink').disabled = true;
    $('oauthStatusBanner').classList.add('hidden');
    $('rtTokensInput').value = '';

    // Refresh default proxy label in dropdown
    const proxyDesc = appState?.effectiveProxy?.enabled
      ? `默认（跟随系统代理 ${appState.effectiveProxy.url.replace(/^https?:\/\//, '')}）`
      : '默认（当前为直连模式）';
    $('oauthProxySelect').options[0].textContent = proxyDesc;
    $('rtProxySelect').options[0].textContent = proxyDesc;

    if (appState) renderDatabaseImportPane(appState);
    setAddTab(defaultTab);
    $('addAccountModal').classList.remove('hidden');
  }

  function updateOAuthStrictUi() {
    const pill = $('btnOAuthStrictToggle');
    pill.classList.toggle('on', oauthUi.strictProxy);
    $('oauthStrictText').textContent = oauthUi.strictProxy
      ? '严格代理模式 · 已开启'
      : '严格代理模式 · 未开启（允许回退）';
  }

  function showOAuthStatus(msg, kind = 'info') {
    const el = $('oauthStatusBanner');
    el.textContent = msg;
    el.className = `oauth-status-banner ${kind === 'ok' ? 'ok' : kind === 'err' ? 'err' : ''}`;
    el.classList.remove('hidden');
  }

  function stopOAuthPolling() {
    if (oauthUi.pollTimer) {
      clearInterval(oauthUi.pollTimer);
      oauthUi.pollTimer = null;
    }
  }

  async function startOAuthFlow(ev) {
    const btn = $('btnStartOAuth');
    btn.disabled = true;
    try {
      soundFX.pipe();
      const proxyMode = $('oauthProxySelect').value;
      const customProxyUrl = $('oauthCustomProxyUrl').value.trim();
      showOAuthStatus('正在启动本地 OAuth 回调服务并生成 Google 授权链接...', 'info');
      const r = await api('/api/oauth/start', {
        method: 'POST',
        body: JSON.stringify({
          accountType: oauthUi.accountType,
          target: oauthUi.target,
          proxyMode,
          customProxyUrl,
          strictProxy: oauthUi.strictProxy,
          openBrowser: true
        })
      });
      oauthUi.sessionId = r.sessionId;
      oauthUi.authUrl = r.authUrl || '';
      $('oauthLinkPreview').textContent = oauthUi.authUrl || '已启动授权';
      $('btnCopyOAuthLink').disabled = !oauthUi.authUrl;

      if (ev?.clientX) fxEngine.spawnBurst(ev.clientX, ev.clientY, 16, 'coins');

      if (r.mode === 'desktop_only') {
        showOAuthStatus(`已挂载 ${r.proxyLabel || '系统代理'} 启动 Gemini.app！请在浏览器完成 Google 登录，看到桌面端进入对话页后点下方「我已授权，继续」。`, 'info');
      } else {
        showOAuthStatus(`已打开默认浏览器前往 Google 登录（代理：${r.proxyLabel || '直连'}），完成授权后将自动回传 Token。也可复制上方链接到指定 Chrome 窗口打开。`, 'info');
      }

      stopOAuthPolling();
      oauthUi.pollTimer = setInterval(pollOAuthSession, 1300);
    } catch (err) {
      soundFX.bump();
      showOAuthStatus(err.message, 'err');
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  }

  async function pollOAuthSession() {
    if (!oauthUi.sessionId) return;
    try {
      const r = await fetch(`/api/oauth/status/${encodeURIComponent(oauthUi.sessionId)}`).then((x) => x.json());
      if (!r || !r.ok) return;
      if (r.mode === 'desktop_only' && r.desktopAuthReady) {
        showOAuthStatus('已检测到 Gemini.app 登录凭证落盘！点击下方「我已授权，继续」立刻存入账号保险库。', 'ok');
      } else if (r.status === 'exchanging') {
        showOAuthStatus('收到 Google 授权回调！正在通过代理节点换取 Token 与用户信息...', 'info');
      } else if (r.status === 'completed') {
        stopOAuthPolling();
        if (r.state) renderState(r.state);
        soundFX.stageClear();
        bumpCombo();
        fxEngine.coinShower();
        const who = r.result?.email || r.result?.name || '新账号';
        showOAuthStatus(`STAGE CLEAR! 已自动保存「${who}」的 OAuth Token 与账号槽位！`, 'ok');
        toast(`授权成功！已自动导入「${who}」`, 'ok', 'oneup');
        setTimeout(() => closeModals(), 1200);
      } else if (r.status === 'error') {
        stopOAuthPolling();
        soundFX.bump();
        showOAuthStatus(r.error || 'OAuth 授权失败', 'err');
      }
    } catch {
      // ignore transient poll errors
    }
  }

  async function continueOAuthFlow(ev) {
    try {
      const r = await api('/api/oauth/complete', {
        method: 'POST',
        body: JSON.stringify({ sessionId: oauthUi.sessionId })
      });
      stopOAuthPolling();
      if (r.state) renderState(r.state);
      soundFX.stageClear();
      bumpCombo();
      if (ev?.clientX) fxEngine.spawnBurst(ev.clientX, ev.clientY, 26, 'clear');
      const who = r.result?.email || r.result?.slot?.name || '账号';
      toast(`STAGE CLEAR! 已完成授权并保存「${who}」`, 'ok', 'oneup');
      closeModals();
    } catch (err) {
      soundFX.bump();
      showOAuthStatus(err.message, 'err');
      toast(err.message, 'err');
    }
  }

  async function submitRefreshTokenImport(ev) {
    const btn = $('btnImportRefreshToken');
    const tokens = $('rtTokensInput').value.trim();
    if (!tokens) {
      toast('请先粘贴 Refresh Token', 'err');
      return;
    }
    btn.disabled = true;
    try {
      soundFX.pipe();
      toast('正在通过所选代理验证 Refresh Token 并拉取账号信息...', 'gold', 'bolt');
      const r = await api('/api/accounts/import-refresh-token', {
        method: 'POST',
        body: JSON.stringify({
          tokens,
          accountType: oauthUi.rtAccountType,
          tier: $('rtTierSelect').value,
          target: $('rtTargetSelect').value,
          proxyMode: $('rtProxySelect').value,
          customProxyUrl: $('rtCustomProxyUrl').value.trim(),
          strictProxy: oauthUi.strictProxy
        })
      });
      if (r.state) renderState(r.state);
      soundFX.stageClear();
      bumpCombo();
      if (ev?.clientX) fxEngine.spawnBurst(ev.clientX, ev.clientY, 26, 'clear');
      const failNote = r.failed?.length ? `（另有 ${r.failed.length} 条失败）` : '';
      toast(`成功导入 ${r.imported.length} 个账号${failNote}`, 'ok', 'oneup');
      closeModals();
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  }

  function renderDatabaseImportPane(st) {
    const liveOk = Boolean(st.geminiApp?.liveAuth?.hasAuth);
    const liveBadge = $('dbLiveGeminiBadge');
    liveBadge.textContent = liveOk ? `已检测到登录凭证 (${st.geminiApp.liveAuth.authFiles.length} 文件)` : '当前未登录';
    liveBadge.className = `badge ${liveOk ? 'badge-green' : 'badge-neutral'}`;
    $('btnDbCaptureLiveDesktop').disabled = !liveOk;

    const agy = st.antigravityDirectory;
    const existingEmails = new Set(st.desktopSlots.map((s) => (s.email || '').toLowerCase()).filter(Boolean));
    $('dbAgyCountBadge').textContent = agy?.available ? `${agy.count} 个账号` : '未检测到';
    if (!agy?.available || !agy.accounts?.length) {
      $('dbAgyChecklist').innerHTML = '<div class="muted small">本机未找到 ~/.antigravity_tools/accounts.json</div>';
      $('btnDbImportAgySelected').disabled = true;
    } else {
      $('btnDbImportAgySelected').disabled = false;
      $('dbAgyChecklist').innerHTML = agy.accounts
        .map((a) => {
          const exists = existingEmails.has((a.email || '').toLowerCase());
          return `
            <label class="agy-check-row">
              <span class="agy-check-left">
                <input type="checkbox" class="agy-item-cb" value="${esc(a.email)}" ${exists ? 'disabled' : 'checked'} />
                <strong>${esc(a.name || a.email)}</strong>
                <span class="agy-check-email">${esc(a.email)}</span>
              </span>
              <span class="badge ${exists ? 'badge-green' : 'badge-gem'}">${exists ? '已导入' : esc(a.tier || 'Pro')}</span>
            </label>
          `;
        })
        .join('');
    }
  }

  // =========================================================================
  // 6c. Split "Refresh All" Button Actions
  // =========================================================================
  async function runRefreshAll(ev, { refreshCliTokens = true } = {}) {
    const icon = $('refreshAllIcon');
    if (icon) icon.classList.add('spin-anim');
    $('refreshDropdownMenu')?.classList.add('hidden');
    try {
      soundFX.click();
      const r = await api('/api/accounts/refresh-all', {
        method: 'POST',
        body: JSON.stringify({ refreshCliTokens })
      });
      if (r.state) renderState(r.state);
      soundFX.coin();
      bumpCombo();
      if (ev?.clientX) fxEngine.spawnBurst(ev.clientX, ev.clientY, 16, 'coins');
      const s = r.summary;
      toast(
        `全部刷新完成：桌面端 ${s.desktopBound}/${s.desktopTotal} 已绑定 · CLI ${s.cliTotal} 个${s.quotaRefreshed ? ` · 已刷新 ${s.quotaRefreshed} 个账号配额` : ''}`,
        'ok',
        'check'
      );
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    } finally {
      if (icon) icon.classList.remove('spin-anim');
    }
  }

  // =========================================================================
  // 6c-2. Per-Account Single Quota Refresh & GitHub Releases Auto-Updater
  // =========================================================================
  async function handleSingleQuotaRefresh(url, btn, ev) {
    const ico = btn?.querySelector('.q-refresh-ico');
    if (ico) ico.classList.add('spin-anim');
    if (btn) btn.disabled = true;
    try {
      soundFX.click();
      const r = await api(url, { method: 'POST', body: '{}' });
      if (r.state) renderState(r.state);
      if (r.needsOAuth) {
        soundFX.coin();
        toast(r.quota?.note || '该槽位尚未关联 OAuth Token，可通过「OAuth 授权」查询实时配额', 'gold', 'sparkle');
      } else {
        soundFX.coin();
        bumpCombo();
        if (ev?.clientX) fxEngine.spawnBurst(ev.clientX, ev.clientY, 14, 'coins');
        const topBuckets = (r.quota?.buckets || [])
          .slice(0, 2)
          .map((b) => `${b.label} ${b.remainingPct}%`)
          .join(' · ');
        toast(
          topBuckets
            ? `额度已刷新：${topBuckets}`
            : r.quota?.note || '账号 Token 有效，额度状态已更新',
          'ok',
          'check'
        );
      }
    } catch (err) {
      soundFX.bump();
      toast(`刷新额度失败：${err.message}`, 'err');
    } finally {
      if (ico) ico.classList.remove('spin-anim');
      if (btn) btn.disabled = false;
    }
  }

  window.refreshDesktopQuota = (slotId, btn, ev) =>
    handleSingleQuotaRefresh(`/api/desktop/slots/${encodeURIComponent(slotId)}/refresh-quota`, btn, ev);

  window.refreshCliQuota = (slotId, btn, ev) =>
    handleSingleQuotaRefresh(`/api/cli/slots/${encodeURIComponent(slotId)}/refresh-quota`, btn, ev);

  function renderUpdateModal(info) {
    const curVer = info?.currentVersion || appState?.version || '1.2.0';
    $('updCurrentVer').textContent = `v${curVer}`;
    const btn = $('btnCheckUpdate');
    const lbl = $('updateBtnLabel');
    const badge = $('updStatusBadge');
    const installBtn = $('btnInstallUpdate');

    if (!info || !info.ok) {
      $('updLatestVer').textContent = '检测失败';
      badge.textContent = '网络异常';
      badge.className = 'badge badge-orange';
      $('updMeta').textContent = info?.error || '无法连接 GitHub Releases API';
      $('updNotes').textContent = '请确认代理设置正常，或点击下方按钮前往 GitHub Releases 页面手动下载最新版本。';
      installBtn.classList.add('hidden');
      btn?.classList.remove('has-update');
      if (lbl) lbl.textContent = `v${curVer}`;
      return;
    }

    $('updLatestVer').textContent = `v${info.latestVersion}`;
    if (info.hasUpdate) {
      badge.textContent = '有新版本';
      badge.className = 'badge badge-green';
      btn?.classList.add('has-update');
      if (lbl) lbl.textContent = `⬆ v${info.latestVersion}`;
      const sizeStr = info.zipAsset?.size ? ` · 安装包 ${fmtBytes(info.zipAsset.size)}` : '';
      $('updMeta').textContent = `${info.releaseName || `v${info.latestVersion}`} · 发布于 ${fmtTime(info.publishedAt)}${sizeStr}`;
      $('updNotes').textContent = info.releaseNotes || '包含功能更新与体验优化。';
      if (info.canAutoInstall) {
        installBtn.classList.remove('hidden');
        installBtn.disabled = updateInstalling;
        $('btnInstallUpdateText').textContent = updateInstalling ? '正在下载校验并更新...' : `一键升级到 v${info.latestVersion}`;
      } else {
        installBtn.classList.add('hidden');
      }
    } else {
      badge.textContent = '已是最新';
      badge.className = 'badge badge-blue';
      btn?.classList.remove('has-update');
      if (lbl) lbl.textContent = `v${curVer}`;
      $('updMeta').textContent = `当前已是 GitHub 最新正式版 · 检测于 ${fmtTime(info.checkedAt)}`;
      $('updNotes').textContent = info.releaseNotes || '暂无更多发布说明。';
      installBtn.classList.add('hidden');
    }
  }

  window.checkUpdatesNow = async (force = false) => {
    if (force) {
      soundFX.click();
      $('updateModal').classList.remove('hidden');
      $('updStatusBadge').textContent = '检测中...';
      $('updStatusBadge').className = 'badge badge-neutral';
      $('updMeta').textContent = '正在向 GitHub Releases 查询最新版本...';
    }
    try {
      const info = await api(`/api/update/check${force ? '?force=1' : ''}`);
      latestUpdateInfo = info;
      renderUpdateModal(info);
      if (force) {
        if (info.ok && info.hasUpdate) {
          soundFX.powerup();
          toast(`发现新版本 v${info.latestVersion}，支持一键热更新！`, 'gold', 'star');
        } else if (info.ok) {
          soundFX.coin();
          toast(`当前 v${info.currentVersion} 已是最新版本`, 'ok', 'check');
        }
      } else if (info.ok && info.hasUpdate) {
        toast(`发现 Gemini Tools 新版本 v${info.latestVersion}，点击顶部「⬆ v${info.latestVersion}」一键升级`, 'gold', 'star');
      }
    } catch (err) {
      if (force) {
        renderUpdateModal({ ok: false, error: err.message, currentVersion: appState?.version });
        soundFX.bump();
        toast(`检查更新失败：${err.message}`, 'err');
      }
    }
  };

  async function installUpdateNow() {
    if (updateInstalling) return;
    updateInstalling = true;
    const installBtn = $('btnInstallUpdate');
    installBtn.disabled = true;
    $('btnInstallUpdateText').textContent = '下载校验中，请稍候...';
    $('updStatusBadge').textContent = '升级中';
    $('updStatusBadge').className = 'badge badge-gold';
    try {
      soundFX.click();
      toast('正在下载更新包并校验 SHA-256 与签名...', 'gold', 'bolt');
      const r = await api('/api/update/install', { method: 'POST', body: '{}' });
      soundFX.stageClear();
      $('btnInstallUpdateText').textContent = `已就绪，正在重启至 v${r.targetVersion}...`;
      $('updMeta').textContent = `下载与签名校验均已通过！应用将在 2 秒后自动退出并启动 v${r.targetVersion}。`;
      toast(`STAGE CLEAR! 正在热更新到 v${r.targetVersion} 并自动重启...`, 'ok', 'oneup');
    } catch (err) {
      updateInstalling = false;
      installBtn.disabled = false;
      $('btnInstallUpdateText').textContent = '重试一键热更新';
      $('updStatusBadge').textContent = '升级失败';
      $('updStatusBadge').className = 'badge badge-orange';
      soundFX.bump();
      toast(err.message, 'err');
    }
  }

  // =========================================================================
  // 6d. Relay / Partner Promotion & Reserved Ad Slots Tab
  // =========================================================================
  function maskKey(k) {
    const s = String(k || '');
    if (s.length <= 12) return 'sk-••••';
    return `${s.slice(0, 7)}••••${s.slice(-4)}`;
  }

  function fmtUsd(v, unlimited = false) {
    if (unlimited) return '无限';
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '--';
    return `$${Number(v).toFixed(2)}`;
  }

  function fmtNum(v) {
    if (v === null || v === undefined) return '--';
    const n = Number(v);
    if (!Number.isFinite(n)) return '--';
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
    return String(n);
  }

  function renderRelayTab(st) {
    const relay = st.relay;
    if (!relay) return;
    const sp = relay.sponsor || {};

    // 1) Main Partner Sponsor / Reserved Ad Hero Banner
    const heroMount = $('sponsorHeroMount');
    if (sp.enabled !== false) {
      heroMount.innerHTML = `
        <div class="sponsor-hero sweep-shine">
          <div class="sponsor-left">
            <div class="sponsor-logo-box" style="background:${esc(sp.logoColor || '#4285f4')}">${esc(sp.logoText || '{GT}')}</div>
            <div>
              <div class="sponsor-title-row">
                <span class="sponsor-title">${esc(sp.name || '合作中转站')}</span>
                <span class="badge badge-blue">${esc(sp.badge || '中转站')}</span>
              </div>
              <div class="sponsor-desc">${esc(sp.description || '')}</div>
              ${
                sp.promoCode
                  ? `<span class="sponsor-promo-code" onclick="copyText('${esc(sp.promoCode)}', '专属优惠码')" title="点击复制优惠码">${pxIcon('coin', 12)} 优惠码：${esc(sp.promoCode)}（点击复制）</span>`
                  : ''
              }
            </div>
          </div>
          <div class="sponsor-actions">
            ${
              sp.ctaUrl
                ? `<button class="btn btn-gemini sweep-shine" onclick="openExternalUrl('${esc(sp.ctaUrl)}')" type="button">
                     <span>↗ ${esc(sp.ctaText || '立即查看')}</span>
                   </button>`
                : ''
            }
            <button class="btn btn-ghost btn-sm" onclick="openSponsorModal()" type="button">
              ${pxIcon('gear', 13)}
              <span>编辑广告位</span>
            </button>
          </div>
        </div>
      `;
    } else {
      heroMount.innerHTML = '';
    }

    // 2) Secondary Reserved Ad Slots
    const extras = (relay.extraAds || []).filter((a) => a.enabled !== false);
    $('sponsorExtraMount').innerHTML = extras
      .map(
        (ad) => `
        <div class="ad-slot-card">
          <div class="ad-slot-dot" style="background:${esc(ad.color || '#34a853')}"></div>
          <div class="ad-slot-body">
            <div class="ad-slot-head">
              <span class="badge badge-gold">${esc(ad.tag || '广告位')}</span>
              <span class="ad-slot-title">${esc(ad.title || '预留推广位')}</span>
            </div>
            <div class="ad-slot-desc">${esc(ad.desc || '')}</div>
          </div>
          <button class="btn btn-glass btn-sm" type="button" onclick="${ad.url ? `openExternalUrl('${esc(ad.url)}')` : 'openSponsorModal()'}">
            ${ad.url ? '↗ 访问' : '配置'}
          </button>
        </div>
      `
      )
      .join('');

    // 3) Keyring List
    const keys = relay.keys || [];
    if (!relayActiveKeyId && relay.activeKeyId) relayActiveKeyId = relay.activeKeyId;
    const activeKeyObj = keys.find((k) => k.id === relayActiveKeyId) || keys[0] || null;

    if (!$('relayBaseUrl').value.trim()) {
      $('relayBaseUrl').value = activeKeyObj?.baseUrl || sp.defaultBaseUrl || '';
    }
    if (!$('relayApiKey').value.trim() && activeKeyObj?.apiKey) {
      $('relayApiKey').value = activeKeyObj.apiKey;
      $('relayKeyAlias').value = activeKeyObj.name || '';
      if (activeKeyObj.lastStats) updateRelayKpis(activeKeyObj.lastStats);
    }

    if (!keys.length) {
      $('relayKeyringList').innerHTML = `
        <div style="text-align:center;padding:24px 10px;" class="muted small">
          暂无保存的密钥<br/>在右侧填写中转地址与 API Key 后点「保存」即可常驻管理
        </div>
      `;
    } else {
      $('relayKeyringList').innerHTML = keys
        .map((k) => {
          const isAct = k.id === relayActiveKeyId;
          const bal = k.lastStats ? fmtUsd(k.lastStats.remainingUsd, k.lastStats.unlimited) : '未查';
          return `
            <div class="keyring-item ${isAct ? 'active' : ''}" onclick="selectRelayKey('${esc(k.id)}')">
              <div class="keyring-info">
                <div class="keyring-name">${esc(k.name)}</div>
                <div class="keyring-sub">${esc(maskKey(k.apiKey))} · ${esc(k.baseUrl.replace(/^https?:\/\//, ''))}</div>
              </div>
              <span class="badge ${k.lastStats ? 'badge-green' : 'badge-neutral'}">${esc(bal)}</span>
              <button class="btn btn-danger btn-sm" style="padding:3px 7px;" onclick="deleteRelayKey('${esc(k.id)}', event)" title="删除密钥">删</button>
            </div>
          `;
        })
        .join('');
    }
  }

  function updateRelayKpis(stats) {
    if (!stats) return;
    $('kpiRemaining').textContent = fmtUsd(stats.remainingUsd, stats.unlimited);
    $('kpiUsed').textContent = fmtUsd(stats.usedUsd, false);
    $('kpiTodayReq').textContent = fmtNum(stats.todayRequests);
    $('kpiTodayTok').textContent = fmtNum(stats.todayTokens);
    $('kpiTotalReq').textContent = fmtNum(stats.totalRequests);
    $('kpiTotalTok').textContent = fmtNum(stats.totalTokens);
  }

  function renderRelayModels() {
    const q = ($('relayModelFilter').value || '').trim().toLowerCase();
    const list = q ? relayModelsCache.filter((m) => m.toLowerCase().includes(q)) : relayModelsCache;
    $('relayModelsCount').textContent = String(relayModelsCache.length);
    if (!relayModelsCache.length) {
      $('relayModelsGrid').innerHTML = '<span class="muted small">输入 API Key 并点击「刷新」即可查询中转站可用模型列表。</span>';
      return;
    }
    if (!list.length) {
      $('relayModelsGrid').innerHTML = '<span class="muted small">没有匹配的模型名。</span>';
      return;
    }
    $('relayModelsGrid').innerHTML = list
      .map((m) => `<button class="model-chip" type="button" onclick="copyText('${esc(m)}', '模型 ID')">${esc(m)}</button>`)
      .join('');
  }

  window.copyText = async (text, label = '内容') => {
    try {
      await navigator.clipboard.writeText(text);
      soundFX.coin();
      toast(`已复制${label}：${text.length > 42 ? `${text.slice(0, 42)}...` : text}`, 'ok', 'check');
    } catch {
      toast('复制失败，请手动选中复制', 'err');
    }
  };

  window.openExternalUrl = async (url) => {
    try {
      soundFX.click();
      await api('/api/open-url', { method: 'POST', body: JSON.stringify({ url }) });
    } catch (err) {
      toast(err.message, 'err');
    }
  };

  window.selectRelayKey = (keyId) => {
    const k = appState?.relay?.keys?.find((x) => x.id === keyId);
    if (!k) return;
    relayActiveKeyId = k.id;
    $('relayBaseUrl').value = k.baseUrl;
    $('relayApiKey').value = k.apiKey;
    $('relayKeyAlias').value = k.name;
    if (k.lastStats) updateRelayKpis(k.lastStats);
    renderRelayTab(appState);
    queryRelayNow();
  };

  window.deleteRelayKey = async (keyId, ev) => {
    if (ev) ev.stopPropagation();
    if (!confirm('确定从本地密钥管理中删除该 API Key 吗？')) return;
    try {
      const r = await api(`/api/relay/keys/${encodeURIComponent(keyId)}`, { method: 'DELETE' });
      if (relayActiveKeyId === keyId) relayActiveKeyId = null;
      renderState(r.state);
      soundFX.bump();
      toast('已删除保存的密钥', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  };

  async function saveRelayKeyNow() {
    const baseUrl = $('relayBaseUrl').value.trim();
    const apiKey = $('relayApiKey').value.trim();
    const name = $('relayKeyAlias').value.trim();
    try {
      const r = await api('/api/relay/keys', {
        method: 'POST',
        body: JSON.stringify({ baseUrl, apiKey, name })
      });
      relayActiveKeyId = r.key.id;
      renderState(r.state);
      soundFX.coin();
      toast(`已保存密钥「${r.key.name}」`, 'gold', 'save');
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  }

  async function queryRelayNow(ev) {
    const btn = $('btnQueryRelay');
    btn.disabled = true;
    try {
      soundFX.click();
      const r = await api('/api/relay/query', {
        method: 'POST',
        body: JSON.stringify({
          baseUrl: $('relayBaseUrl').value.trim(),
          apiKey: $('relayApiKey').value.trim(),
          keyId: relayActiveKeyId,
          useProxy: $('relayUseProxy').checked
        })
      });
      updateRelayKpis(r.stats);
      relayModelsCache = Array.isArray(r.models) ? r.models : [];
      renderRelayModels();
      if (r.state) renderState(r.state);
      soundFX.coin();
      if (ev?.clientX) fxEngine.spawnBurst(ev.clientX, ev.clientY, 16, 'coins');
      toast(`查询成功！剩余额度 ${fmtUsd(r.stats.remainingUsd, r.stats.unlimited)} · 共 ${relayModelsCache.length} 个可用模型`, 'ok', 'check');
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  }

  window.configureDevEnv = async (tool) => {
    const baseUrl = $('relayBaseUrl').value.trim();
    const apiKey = $('relayApiKey').value.trim();
    if (!baseUrl || !apiKey) {
      toast('请先填写中转站 Base URL 和 API Key', 'err');
      return;
    }
    const labels = {
      gemini: 'Gemini CLI (~/.gemini/.env)',
      claude: 'Claude Code (~/.claude/settings.json)',
      codex: 'Codex (~/.codex/config.toml & auth.json)'
    };
    if (!confirm(`确定将当前中转站地址与 API Key 一键写入 ${labels[tool]} 吗？（写入前会自动备份原配置文件到 ~/.gemini_tools/backups/）`)) {
      return;
    }
    try {
      const r = await api('/api/relay/configure-env', {
        method: 'POST',
        body: JSON.stringify({ tool, baseUrl, apiKey })
      });
      soundFX.powerup();
      toast(`已同步配置到 ${labels[tool]}！原文件已自动备份`, 'ok', 'oneup');
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  };

  window.openSponsorModal = () => {
    soundFX.click();
    const sp = appState?.relay?.sponsor || {};
    const ads = appState?.relay?.extraAds || [];
    $('spEnabled').checked = sp.enabled !== false;
    $('spName').value = sp.name || '';
    $('spBadge').value = sp.badge || '';
    $('spLogoText').value = sp.logoText || '{GT}';
    $('spPromoCode').value = sp.promoCode || '';
    $('spDesc').value = sp.description || '';
    $('spCtaUrl').value = sp.ctaUrl || '';
    $('spBaseUrl').value = sp.defaultBaseUrl || '';
    $('ad1Title').value = ads[0]?.title || '';
    $('ad1Url').value = ads[0]?.url || '';
    $('ad2Title').value = ads[1]?.title || '';
    $('ad2Url').value = ads[1]?.url || '';
    $('sponsorModal').classList.remove('hidden');
  };

  window.openEditModal = (slotId) => {
    const slot = appState?.desktopSlots?.find((s) => s.id === slotId);
    if (!slot) return;
    soundFX.click();
    $('slotModalTitle').textContent = '编辑账号槽位信息';
    $('fieldSlotId').value = slot.id;
    $('fieldName').value = slot.name || '';
    $('fieldEmail').value = slot.email || '';
    $('fieldTier').value = slot.tier || 'Google AI Pro';
    $('fieldNote').value = slot.note || '';
    selectedColor = slot.color || PALETTE[0];
    renderColorPicker();
    $('slotModal').classList.remove('hidden');
    setTimeout(() => $('fieldName').focus(), 40);
  };

  function closeModals() {
    $('slotModal').classList.add('hidden');
    $('settingsModal').classList.add('hidden');
    $('addAccountModal').classList.add('hidden');
    $('sponsorModal').classList.add('hidden');
    $('updateModal')?.classList.add('hidden');
    stopOAuthPolling();
    if (oauthUi.sessionId) {
      fetch('/api/oauth/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: oauthUi.sessionId })
      }).catch(() => {});
      oauthUi.sessionId = null;
    }
  }
  window.closeModals = closeModals;

  window.switchTab = switchTab;

  // =========================================================================
  // 7. Wire Up Events & Boot
  // =========================================================================
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('slotFilterPills').querySelectorAll('.pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      soundFX.click();
      ui.filter = btn.dataset.filter;
      $('slotFilterPills').querySelectorAll('.pill').forEach((p) => p.classList.toggle('active', p === btn));
      if (appState) renderDesktopCards(appState);
    });
  });

  $('btnQuestionBlock').addEventListener('click', handleQuestionBlockHit);

  $('btnWorldProxy').addEventListener('click', () => {
    const currentlyEnabled = Boolean(appState?.effectiveProxy?.enabled);
    toggleProxyQuick(!currentlyEnabled);
  });

  $('toggleProxyGuard').addEventListener('change', (e) => {
    toggleProxyQuick(e.target.checked);
  });

  $('btnTheme').addEventListener('click', () => {
    ui.theme = ui.theme === 'dark' ? 'light' : 'dark';
    applyPrefs();
    savePrefs();
    soundFX.click();
    toast(ui.theme === 'dark' ? '已切换至「暗夜城堡模式」' : '已切换至「晴空王国日光模式」', 'gold', ui.theme === 'dark' ? 'moon' : 'sun');
  });

  $('btnFontToggle').addEventListener('click', () => {
    ui.font = ui.font === 'pixel' ? 'clean' : 'pixel';
    applyPrefs();
    savePrefs();
    soundFX.click();
  });

  $('btnSound').addEventListener('click', () => {
    ui.sound = !ui.sound;
    applyPrefs();
    savePrefs();
    if (ui.sound) soundFX.coin();
  });

  $('btnMotion').addEventListener('click', () => {
    ui.motion = ui.motion === 'full' ? 'reduced' : 'full';
    applyPrefs();
    savePrefs();
    soundFX.click();
    toast(ui.motion === 'reduced' ? '已切换轻量动效模式' : '已恢复满血街机动效', 'ok', 'sparkle');
  });

  $('btnOpenSettings').addEventListener('click', () => {
    soundFX.click();
    if (appState) renderProxySettingsForm(appState);
    $('settingsModal').classList.remove('hidden');
  });

  $('btnCheckUpdate').addEventListener('click', () => {
    if (latestUpdateInfo) {
      soundFX.click();
      renderUpdateModal(latestUpdateInfo);
      $('updateModal').classList.remove('hidden');
    } else {
      window.checkUpdatesNow(true);
    }
  });
  $('btnCloseUpdateModal').addEventListener('click', closeModals);
  $('btnRecheckUpdate').addEventListener('click', () => window.checkUpdatesNow(true));
  $('btnOpenReleasePage').addEventListener('click', () => {
    const url = latestUpdateInfo?.releaseUrl || 'https://github.com/IceByte0X/gemini-tools/releases';
    window.openExternalUrl(url);
  });
  $('btnInstallUpdate').addEventListener('click', installUpdateNow);

  $('btnCloseSettings').addEventListener('click', closeModals);
  $('btnCancelSettings').addEventListener('click', closeModals);
  $('btnCloseModal').addEventListener('click', closeModals);
  $('btnCancelModal').addEventListener('click', closeModals);
  $('btnCloseAddModal').addEventListener('click', closeModals);
  $('btnCloseSponsorModal').addEventListener('click', closeModals);

  $('slotModal').addEventListener('click', (e) => { if (e.target === $('slotModal')) closeModals(); });
  $('settingsModal').addEventListener('click', (e) => { if (e.target === $('settingsModal')) closeModals(); });
  $('addAccountModal').addEventListener('click', (e) => { if (e.target === $('addAccountModal')) closeModals(); });
  $('sponsorModal').addEventListener('click', (e) => { if (e.target === $('sponsorModal')) closeModals(); });
  $('updateModal').addEventListener('click', (e) => { if (e.target === $('updateModal')) closeModals(); });

  $('btnHeroLaunch').addEventListener('click', (e) => window.launchGeminiNow(e));
  $('btnCuSetEnglish')?.addEventListener('click', (e) => setComputerUseLanguage('en', e));
  $('btnCuRestoreSystem')?.addEventListener('click', (e) => setComputerUseLanguage('system', e));
  $('btnCuRestartGemini')?.addEventListener('click', (e) => restartGeminiForComputerUse(e));
  $('btnCuOpenScreen')?.addEventListener('click', () => openMacPrivacyPane('screen'));
  $('btnCuOpenAccess')?.addEventListener('click', () => openMacPrivacyPane('accessibility'));
  $('btnCuOpenDoctor')?.addEventListener('click', () => switchTab('doctor'));
  $('btnStopGemini').addEventListener('click', stopGeminiNow);
  $('btnAddDesktopSlot').addEventListener('click', () => openAddAccountModal('oauth'));
  $('btnEmptyAdd').addEventListener('click', () => openAddAccountModal('oauth'));
  $('btnQuickAddPlus').addEventListener('click', () => openAddAccountModal('oauth'));
  $('btnImportAgy').addEventListener('click', () => openAddAccountModal('database'));
  $('btnEmptyImport').addEventListener('click', () => openAddAccountModal('database'));
  $('btnCliCapture').addEventListener('click', captureCliCurrent);
  $('btnCliNewLogin').addEventListener('click', () => openAddAccountModal('oauth'));
  $('btnRunDoctor').addEventListener('click', () => { soundFX.click(); loadDoctor(); });
  $('btnRefreshLogs').addEventListener('click', () => { soundFX.click(); loadLogs(); });

  // Split "Refresh All" button + dropdown
  $('btnRefreshAll').addEventListener('click', (e) => runRefreshAll(e, { refreshCliTokens: true }));
  $('btnRefreshMenuToggle').addEventListener('click', (e) => {
    e.stopPropagation();
    soundFX.click();
    $('refreshDropdownMenu').classList.toggle('hidden');
  });
  $('btnMenuRefreshNow').addEventListener('click', (e) => runRefreshAll(e, { refreshCliTokens: true }));
  $('btnMenuAutoRefresh').addEventListener('click', () => {
    const cycle = [5, 15, 30, 0];
    const next = cycle[(cycle.indexOf(ui.autoRefreshSec) + 1) % cycle.length];
    ui.autoRefreshSec = next;
    applyPrefs();
    savePrefs();
    soundFX.click();
    toast(next ? `后台自动刷新已设为每 ${next} 秒` : '已关闭后台自动刷新', 'gold', 'radar');
  });
  document.addEventListener('click', (e) => {
    if (!$('refreshSplitWrap')?.contains(e.target)) {
      $('refreshDropdownMenu')?.classList.add('hidden');
    }
  });

  // 3-Tab Add Account Modal Events
  $('addModalTabs').querySelectorAll('.seg-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      soundFX.click();
      setAddTab(btn.dataset.addTab);
    });
  });
  $('oauthAccountTypeTabs').querySelectorAll('.sub-seg-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      soundFX.click();
      oauthUi.accountType = btn.dataset.acctType;
      $('oauthAccountTypeTabs').querySelectorAll('.sub-seg-tab').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });
  $('rtAccountTypeTabs').querySelectorAll('.sub-seg-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      soundFX.click();
      oauthUi.rtAccountType = btn.dataset.rtType;
      $('rtAccountTypeTabs').querySelectorAll('.sub-seg-tab').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });
  $('oauthTargetChips').querySelectorAll('.oauth-target-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      soundFX.click();
      oauthUi.target = btn.dataset.oauthTarget;
      $('oauthTargetChips').querySelectorAll('.oauth-target-chip').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });
  $('btnOAuthStrictToggle').addEventListener('click', () => {
    soundFX.click();
    oauthUi.strictProxy = !oauthUi.strictProxy;
    updateOAuthStrictUi();
  });
  $('oauthProxySelect').addEventListener('change', (e) => {
    $('oauthCustomProxyUrl').classList.toggle('hidden', e.target.value !== 'custom');
  });
  $('rtProxySelect').addEventListener('change', (e) => {
    $('rtCustomProxyUrl').classList.toggle('hidden', e.target.value !== 'custom');
  });
  $('btnStartOAuth').addEventListener('click', startOAuthFlow);
  $('btnCopyOAuthLink').addEventListener('click', () => {
    if (oauthUi.authUrl) window.copyText(oauthUi.authUrl, 'Google 授权链接');
  });
  $('btnOAuthContinue').addEventListener('click', continueOAuthFlow);
  $('btnImportRefreshToken').addEventListener('click', submitRefreshTokenImport);

  // Database import pane events
  $('btnDbCaptureLiveDesktop').addEventListener('click', async (e) => {
    try {
      toast('正在优雅退出 Gemini 让凭证落盘并捕获快照...', 'gold', 'save');
      const r = await api('/api/accounts/import-live-desktop', {
        method: 'POST',
        body: JSON.stringify({
          name: $('dbLiveName').value.trim(),
          email: $('dbLiveEmail').value.trim()
        })
      });
      renderState(r.state);
      soundFX.stageClear();
      bumpCombo();
      if (e?.clientX) fxEngine.spawnBurst(e.clientX, e.clientY, 26, 'clear');
      toast(`STAGE CLEAR! 已捕获当前 Gemini.app 登录态到「${r.slot.name}」`, 'ok', 'oneup');
      closeModals();
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  });
  $('btnDbSelectAllAgy').addEventListener('click', () => {
    document.querySelectorAll('.agy-item-cb:not(:disabled)').forEach((cb) => { cb.checked = true; });
  });
  $('btnDbImportAgySelected').addEventListener('click', async (e) => {
    const emails = [...document.querySelectorAll('.agy-item-cb:checked:not(:disabled)')].map((cb) => cb.value);
    if (!emails.length) {
      toast('没有勾选待导入的新账号', 'err');
      return;
    }
    try {
      const r = await api('/api/accounts/import-antigravity-selected', {
        method: 'POST',
        body: JSON.stringify({ emails })
      });
      renderState(r.state);
      soundFX.powerup();
      bumpCombo();
      if (e?.clientX) fxEngine.spawnBurst(e.clientX, e.clientY, 24, 'clear');
      toast(`已批量导入 ${r.added} 个 Antigravity 账号名录！`, 'gold', 'coin');
      closeModals();
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  });
  $('btnDbCaptureCli').addEventListener('click', async (e) => {
    await captureCliCurrent(e);
    closeModals();
  });
  $('btnDbExportJson').addEventListener('click', async () => {
    try {
      const data = await api('/api/accounts/export-json');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `gemini-tools-accounts-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      soundFX.coin();
      toast('已导出账号名录 JSON 备份', 'ok', 'save');
    } catch (err) {
      toast(err.message, 'err');
    }
  });
  $('btnDbImportJsonTrigger').addEventListener('click', () => $('dbJsonFileInput').click());
  $('dbJsonFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const r = await api('/api/accounts/import-json', { method: 'POST', body: JSON.stringify(parsed) });
      renderState(r.state);
      soundFX.powerup();
      toast(`已从 JSON 文件导入 ${r.added} 个账号槽位`, 'ok', 'oneup');
      closeModals();
    } catch (err) {
      soundFX.bump();
      toast(`JSON 导入失败：${err.message}`, 'err');
    } finally {
      e.target.value = '';
    }
  });
  $('btnOpenManualSlotForm').addEventListener('click', () => {
    $('addAccountModal').classList.add('hidden');
    openAddModal();
  });

  // Relay Tab & Sponsor Config Events
  $('btnOpenSponsorModal').addEventListener('click', () => window.openSponsorModal());
  $('btnToggleKeyEye').addEventListener('click', () => {
    const inp = $('relayApiKey');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });
  $('btnCopyRelayKey').addEventListener('click', () => {
    const k = $('relayApiKey').value.trim();
    if (k) window.copyText(k, 'API Key');
  });
  $('btnSaveRelayKey').addEventListener('click', saveRelayKeyNow);
  $('btnQueryRelay').addEventListener('click', queryRelayNow);
  $('relayModelFilter').addEventListener('input', renderRelayModels);

  $('sponsorForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const curAds = appState?.relay?.extraAds || [];
    const extraAds = [
      {
        id: curAds[0]?.id || 'ad-slot-1',
        enabled: Boolean($('ad1Title').value.trim()),
        tag: curAds[0]?.tag || '预留广告位 #1',
        title: $('ad1Title').value.trim() || '预留推广位 #1',
        desc: curAds[0]?.desc || '支持自定义标题与推广链接',
        url: $('ad1Url').value.trim(),
        color: curAds[0]?.color || '#34a853'
      },
      {
        id: curAds[1]?.id || 'ad-slot-2',
        enabled: Boolean($('ad2Title').value.trim()),
        tag: curAds[1]?.tag || '预留广告位 #2',
        title: $('ad2Title').value.trim() || '预留推广位 #2',
        desc: curAds[1]?.desc || '支持自定义标题与推广链接',
        url: $('ad2Url').value.trim(),
        color: curAds[1]?.color || '#fbbc05'
      }
    ];
    try {
      const r = await api('/api/relay/sponsor', {
        method: 'POST',
        body: JSON.stringify({
          sponsor: {
            enabled: $('spEnabled').checked,
            name: $('spName').value.trim(),
            badge: $('spBadge').value.trim(),
            logoText: $('spLogoText').value.trim() || '{GT}',
            promoCode: $('spPromoCode').value.trim(),
            description: $('spDesc').value.trim(),
            ctaUrl: $('spCtaUrl').value.trim(),
            defaultBaseUrl: $('spBaseUrl').value.trim()
          },
          extraAds
        })
      });
      renderState(r.state);
      closeModals();
      soundFX.coin();
      toast('推广位与广告位配置已更新！', 'gold', 'check');
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  });

  $('btnMascotMin').addEventListener('click', () => {
    ui.mascotMin = true;
    applyPrefs();
    savePrefs();
  });

  $('btnMascotAvatar').addEventListener('click', (e) => {
    if (ui.mascotMin) {
      ui.mascotMin = false;
      applyPrefs();
      savePrefs();
    }
    const btn = $('btnMascotAvatar');
    btn.classList.remove('hop');
    void btn.offsetWidth;
    btn.classList.add('hop');
    ui.tipIdx += 1;
    if (appState) updateMascotContext(appState);
    soundFX.coin();
    fxEngine.spawnBurst(e.clientX, e.clientY - 12, 10, 'coins');
  });

  $('slotForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('fieldSlotId').value;
    const payload = {
      name: $('fieldName').value.trim(),
      email: $('fieldEmail').value.trim(),
      tier: $('fieldTier').value,
      note: $('fieldNote').value.trim(),
      color: selectedColor
    };
    try {
      const r = id
        ? await api(`/api/desktop/slots/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) })
        : await api('/api/desktop/slots', { method: 'POST', body: JSON.stringify(payload) });
      renderState(r.state);
      closeModals();
      soundFX.coin();
      toast(id ? '账号信息已更新' : `已添加 Pro 槽位「${payload.name}」`, 'gold', 'coin');
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  });

  $('btnSaveProxy').addEventListener('click', async () => {
    const mode = document.querySelector('input[name="proxyMode"]:checked')?.value || 'auto';
    try {
      const r = await api('/api/settings/proxy', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          customUrl: $('inputCustomProxy').value.trim(),
          noProxy: $('inputNoProxy').value.trim()
        })
      });
      renderState(r.state);
      closeModals();
      soundFX.coin();
      toast('代理护航设置已保存！', 'gold', 'check');
    } catch (err) {
      soundFX.bump();
      toast(err.message, 'err');
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModals();
  });

  // Boot!
  loadPrefs();
  const bootPromise = refreshState().catch((err) => toast(err.message, 'err'));
  runStartupSplash(bootPromise);
  loadDoctor();
  setTimeout(() => window.checkUpdatesNow(false), 2600);
})();
