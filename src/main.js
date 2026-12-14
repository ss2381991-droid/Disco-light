import { HardwareBridge } from './native/bridge.js';
import { LightEngine } from './engine/lightEngine.js';
import { TVCastEngine } from './engine/tvCastEngine.js';

const $ = (id) => document.getElementById(id);

if (new URLSearchParams(location.search).get('tv') === '1') startReceiver();
else startApp();

/* ------------------------------------------------------------------ */
/* ?tv=1 receiver: canvas only                                         */
/* ------------------------------------------------------------------ */
function startReceiver() {
  document.body.classList.add('tv-receiver');
  const root = $('tvReceiver');
  root.classList.remove('hidden');
  new TVCastEngine().startReceiver($('tvReceiverCanvas'));
  // No visible UI: double-click toggles fullscreen on the TV / second monitor.
  root.addEventListener('dblclick', () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  });
}

/* ------------------------------------------------------------------ */
/* Controller app                                                      */
/* ------------------------------------------------------------------ */
function startApp() {
  const bridge = new HardwareBridge();
  const tv = new TVCastEngine();

  // Safety first: everything starts OFF. Nothing about "running" is ever persisted.
  const state = {
    running: false,
    torchEnabled: true,
    screenEnabled: true,
    preventLock: false,
    brightness: 1,
    active: true,
    fullscreen: false,
    blackout: false,
    stage: false,
    modal: false,
    directCast: false,
    dualScreen: false,
    landscape: true
  };

  // What to restore when Blackout or TV Stage closes.
  let beforeBlackout = null;
  let startedForStage = false;
  let painted = '';
  let toastTimer = null;

  const engine = new LightEngine({
    onFrame: handleFrame,
    onMicError: (message) => {
      $('micMessage').textContent = message;
      $('micMessage').classList.remove('hidden');
    },
    onMicReady: () => $('micMessage').classList.add('hidden')
  });

  /* ---------- rendering ---------- */

  function handleFrame(frame) {
    if (state.torchEnabled && state.active) bridge.setTorch(frame.torch, state.brightness);
    paint(frame);
    tv.setFrame(frame);
    if (frame.mode === 'music') $('meterFill').style.width = `${Math.round(frame.level * 100)}%`;
  }

  function paint(frame) {
    const showBackground = state.screenEnabled && !state.blackout && !state.stage && !state.fullscreen;
    const key = `${frame.color}|${frame.lit}|${showBackground}|${state.fullscreen}`;
    if (key === painted) return;
    painted = key;

    const background = $('screenLight');
    background.style.backgroundColor = frame.color;
    background.style.opacity = showBackground && frame.lit ? '0.85' : '0';

    if (state.fullscreen) $('fullscreenLight').style.backgroundColor = frame.lit ? frame.color : '#000';
  }

  function clearLight() {
    painted = '';
    $('screenLight').style.opacity = '0';
    $('meterFill').style.width = '0%';
    if (state.fullscreen) $('fullscreenLight').style.backgroundColor = '#fff';
  }

  function toast(message) {
    const element = $('toast');
    element.textContent = message;
    element.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.add('hidden'), 4500);
  }

  function syncKeepAwake() {
    const needed =
      state.preventLock ||
      state.blackout ||
      state.stage ||
      state.fullscreen ||
      (state.running && (state.screenEnabled || state.directCast || state.dualScreen));
    bridge.setKeepAwake(state.active && needed);
  }

  function syncImmersive() {
    bridge.setImmersive(state.fullscreen || state.blackout || state.stage);
  }

  function updatePowerUI() {
    $('powerBtn').setAttribute('aria-pressed', String(state.running));
    $('powerLabel').textContent = state.running ? 'ON' : 'OFF';
  }

  function updateCastStatus() {
    let text = 'Idle';
    if (state.stage) text = 'TV Stage Active';
    else if (state.dualScreen) text = 'Dual Screen Active';
    else if (state.directCast) text = 'Direct Cast';
    document.querySelectorAll('.cast-status').forEach((badge) => {
      badge.textContent = text;
      badge.classList.toggle('live', text !== 'Idle');
    });
    $('directCastBtn').textContent = state.directCast ? 'Stop Direct Cast' : 'Direct Wireless Cast';
  }

  /* ---------- power ---------- */

  function start() {
    if (state.running) return;
    state.running = true;
    bridge.resetTorchFailure();
    engine.start();
    updatePowerUI();
    syncKeepAwake();
  }

  function stop() {
    state.running = false;
    engine.stop();
    bridge.releaseTorch();
    tv.setFrame(null);
    clearLight();
    updatePowerUI();
    syncKeepAwake();
  }

  /* ---------- fullscreen light ---------- */

  function openFullscreen() {
    state.fullscreen = true;
    painted = '';
    $('fullscreenLight').style.backgroundColor = '#fff';
    $('fullscreenLight').classList.remove('hidden');
    syncImmersive();
    syncKeepAwake();
  }

  function closeFullscreen() {
    if (!state.fullscreen) return;
    state.fullscreen = false;
    painted = '';
    $('fullscreenLight').classList.add('hidden');
    syncImmersive();
    syncKeepAwake();
  }

  /* ---------- blackout ---------- */

  function openBlackout() {
    if (state.blackout) return;
    beforeBlackout = { running: state.running, torch: state.torchEnabled };
    state.blackout = true;
    state.torchEnabled = true;
    $('torchToggle').checked = true;
    bridge.resetTorchFailure();
    $('blackout').classList.remove('hidden');
    syncImmersive();
    painted = '';
    $('screenLight').style.opacity = '0';
    start();
    syncKeepAwake();
  }

  function closeBlackout() {
    if (!state.blackout) return;
    state.blackout = false;
    painted = '';
    $('blackout').classList.add('hidden');
    syncImmersive();
    state.torchEnabled = beforeBlackout.torch;
    $('torchToggle').checked = state.torchEnabled;
    if (!beforeBlackout.running) stop();
    else if (!state.torchEnabled) bridge.releaseTorch();
    syncKeepAwake();
  }

  /* ---------- TV stage ---------- */

  function openStage() {
    if (state.stage) return;
    state.stage = true;
    $('tvStage').classList.remove('hidden');
    syncImmersive(); // first, while the tap still counts for browser fullscreen
    if (state.landscape) setTimeout(() => state.stage && bridge.lockLandscape(true), 200);
    startedForStage = !state.running;
    start();
    tv.addTarget($('tvStageCanvas'));
    syncKeepAwake();
    updateCastStatus();
  }

  function closeStage() {
    if (!state.stage) return;
    state.stage = false;
    painted = '';
    $('tvStage').classList.add('hidden');
    tv.removeTarget($('tvStageCanvas'));
    if (state.landscape) bridge.lockLandscape(false);
    syncImmersive();
    if (startedForStage) stop();
    syncKeepAwake();
    updateCastStatus();
  }

  /* ---------- cast studio ---------- */

  function openModal() {
    state.modal = true;
    $('castNotice').classList.add('hidden');
    $('castModal').classList.remove('hidden');
    tv.addTarget($('tvPreview'));
  }

  function closeModal() {
    state.modal = false;
    $('castModal').classList.add('hidden');
    tv.removeTarget($('tvPreview'));
  }

  function castNotice(message) {
    $('castNotice').textContent = message;
    $('castNotice').classList.toggle('hidden', !message);
  }

  /** Close the top-most layer. Returns false if nothing was open. */
  function goBack() {
    if (state.stage) closeStage();
    else if (state.blackout) closeBlackout();
    else if (state.fullscreen) closeFullscreen();
    else if (state.modal) closeModal();
    else return false;
    return true;
  }

  /* ---------- controls ---------- */

  $('powerBtn').addEventListener('click', () => (state.running ? stop() : start()));

  $('torchToggle').addEventListener('change', (event) => {
    state.torchEnabled = event.target.checked;
    bridge.resetTorchFailure();
    if (!state.torchEnabled) bridge.releaseTorch();
  });

  $('screenToggle').addEventListener('change', (event) => {
    state.screenEnabled = event.target.checked;
    painted = '';
    if (!state.screenEnabled) $('screenLight').style.opacity = '0';
    syncKeepAwake();
  });

  $('lockToggle').addEventListener('change', (event) => {
    state.preventLock = event.target.checked;
    syncKeepAwake();
  });

  $('brightness').addEventListener('input', (event) => {
    state.brightness = Number(event.target.value) / 100;
    $('brightnessOut').textContent = `${event.target.value}%`;
  });

  $('fullscreenBtn').addEventListener('click', openFullscreen);
  $('fullscreenLight').addEventListener('click', closeFullscreen);
  $('blackoutBtn').addEventListener('click', openBlackout);
  $('unlockBtn').addEventListener('click', closeBlackout);
  onTaps($('blackout'), 2, 450, closeBlackout, $('unlockBtn'));
  onTaps($('tvStage'), 3, 500, closeStage);

  /* modes and colour */

  function selectOne(container, attribute, value) {
    container.querySelectorAll(`[${attribute}]`).forEach((button) => {
      button.setAttribute('aria-pressed', String(button.getAttribute(attribute) === value));
    });
  }

  $('modeGrid').addEventListener('click', (event) => {
    const mode = event.target.closest('[data-mode]')?.dataset.mode;
    if (!mode) return;
    selectOne($('modeGrid'), 'data-mode', mode);
    $('strobeOptions').classList.toggle('hidden', mode !== 'strobe');
    $('musicOptions').classList.toggle('hidden', mode !== 'music');
    $('micMessage').classList.add('hidden');
    engine.setMode(mode);
  });

  function setColor(color) {
    engine.setColor(color);
    $('colorPicker').value = color;
    selectOne($('swatches'), 'data-color', color);
  }
  $('colorPicker').addEventListener('input', (event) => setColor(event.target.value));
  $('swatches').addEventListener('click', (event) => {
    const color = event.target.closest('[data-color]')?.dataset.color;
    if (color) setColor(color);
  });
  setColor($('colorPicker').value);

  $('sensitivity').addEventListener('input', (event) => {
    engine.setSensitivity(event.target.value);
    $('sensitivityOut').textContent = `${event.target.value}%`;
  });

  /* speed */

  function setSpeed(hz) {
    engine.setSpeed(hz);
    $('speed').value = String(engine.hz);
    $('speedOut').textContent = `${engine.hz.toFixed(1)} Hz · ${Math.round(engine.hz * 60)} BPM`;
    selectOne($('presets'), 'data-hz', String(engine.hz));
  }
  $('speed').addEventListener('input', (event) => setSpeed(event.target.value));
  $('presets').addEventListener('click', (event) => {
    const hz = event.target.closest('[data-hz]')?.dataset.hz;
    if (hz) setSpeed(hz);
  });

  let taps = [];
  $('tapBtn').addEventListener('click', () => {
    const now = performance.now();
    if (taps.length && now - taps.at(-1) > 2500) taps = [];
    taps = [...taps, now].slice(-6);
    if (taps.length < 2) {
      $('tapBtn').textContent = 'Tap again…';
    } else {
      const seconds = (taps.at(-1) - taps[0]) / (taps.length - 1) / 1000;
      setSpeed(Math.round((1 / seconds) * 2) / 2);
      $('tapBtn').textContent = 'Tap Tempo';
    }
  });

  /* casting */

  $('headerCastBtn').addEventListener('click', openModal);
  $('openCastBtn').addEventListener('click', openModal);
  $('closeCastBtn').addEventListener('click', closeModal);
  $('castModal').addEventListener('click', (event) => {
    if (event.target === $('castModal')) closeModal();
  });

  $('styleGrid').addEventListener('click', (event) => {
    const style = event.target.closest('[data-style]')?.dataset.style;
    if (!style) return;
    selectOne($('styleGrid'), 'data-style', style);
    tv.setStyle(style);
  });

  $('landscapeToggle').addEventListener('change', (event) => {
    state.landscape = event.target.checked;
  });

  $('directCastBtn').addEventListener('click', async () => {
    castNotice('');
    if (state.directCast) {
      tv.stopDirectCast($('castVideo'));
      return;
    }
    const wasRunning = state.running;
    const pending = tv.startDirectCast($('castVideo'), { isNative: bridge.isNative });
    start();
    const result = await pending;
    if (!result.ok && !wasRunning) stop();
    castNotice(result.message);
  });

  $('stageBtn').addEventListener('click', openStage);

  $('popoutBtn').addEventListener('click', () => {
    if (bridge.isNative) {
      castNotice('Pop-out windows work in the web version on a computer. In the app, use Screen Mirroring and Launch Clean TV Stage.');
      return;
    }
    if (!tv.openPopout()) {
      castNotice('The pop-up was blocked. Allow pop-ups for this site and try again.');
      return;
    }
    start();
    castNotice('Drag the new window to your TV or second screen, then double-click it for fullscreen.');
  });

  tv.onDirectCast = (connected) => {
    state.directCast = connected;
    updateCastStatus();
    syncKeepAwake();
  };
  tv.onDualScreen = (connected) => {
    state.dualScreen = connected;
    updateCastStatus();
    syncKeepAwake();
  };
  tv.startController();

  /* ---------- hardware and lifecycle ---------- */

  bridge.onTorchCapability = (capability) => {
    const labels = {
      native: ['Native LED Ready', 'ok'],
      browser: ['Browser Camera', 'ok'],
      unsupported: ['Unsupported (Screen Ready)', 'warn']
    };
    const [text, tone] = labels[capability];
    $('torchBadge').textContent = text;
    $('torchBadge').className = `badge ${tone}`;
    $('brightness').disabled = capability !== 'native';
    if (capability !== 'native') {
      $('brightnessNote').textContent = 'Brightness control is available in the Android and iPhone apps.';
    }
  };
  bridge.onTorchError = toast;
  bridge.onWakeChange = (status) => {
    const badge = $('awakeBadge');
    badge.textContent =
      status === 'active' ? 'Stay-On Active' : status === 'unavailable' ? 'Stay-On Unavailable' : 'Stay-On Off';
    badge.className = `badge ${status === 'active' ? 'ok' : status === 'unavailable' ? 'warn' : ''}`;
  };
  bridge.onFullscreenExit = () => {
    if (state.stage || state.blackout || state.fullscreen) goBack();
  };

  bridge.onActiveChange((active) => {
    const changed = state.active !== active;
    state.active = active;
    if (!active) {
      bridge.releaseTorch(); // never leave the LED stuck on in the background
      return;
    }
    if (!changed) return;
    bridge.resetTorchFailure();
    bridge.recoverTorch();
    engine.resumeAudio();
    syncKeepAwake();
    bridge.reacquireKeepAwake();
  });

  bridge.onBackButton(() => {
    if (goBack()) return;
    stop();
    bridge.exitApp();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') goBack();
  });
  window.addEventListener('pagehide', () => bridge.releaseTorch());

  bridge.init();
}

/**
 * Fire `action` after `count` quick taps (more reliable on iOS than dblclick).
 * Uses `click`, so hiding the overlay can never leak a ghost click to the UI below.
 */
function onTaps(element, count, gap, action, ignore) {
  let taps = 0;
  let last = 0;
  element.addEventListener('click', (event) => {
    if (ignore && ignore.contains(event.target)) return;
    const now = performance.now();
    taps = now - last <= gap ? taps + 1 : 1;
    last = now;
    if (taps >= count) {
      taps = 0;
      action();
    }
  });
}
