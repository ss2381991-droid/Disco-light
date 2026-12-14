/**
 * HardwareBridge: one interface over Capacitor native plugins and Web APIs.
 */
import { Capacitor, SystemBars } from '@capacitor/core';
import { App } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { ScreenOrientation } from '@capacitor/screen-orientation';
import { CapacitorFlash } from '@capgo/capacitor-flash';
import { KeepAwake } from '@capgo/capacitor-keep-awake';

const ignore = () => {};
const attempt = async (fn) => {
  try {
    return await fn();
  } catch {
    return undefined;
  }
};

export class HardwareBridge {
  constructor() {
    this.isNative = Capacitor.isNativePlatform();

    /** Called with 'native' | 'browser' | 'unsupported'. */
    this.onTorchCapability = ignore;
    /** Called with a user-readable message. */
    this.onTorchError = ignore;
    /** Called with 'active' | 'off' | 'unavailable'. */
    this.onWakeChange = ignore;
    /** Called when the user leaves browser fullscreen with the system gesture or Esc. */
    this.onFullscreenExit = ignore;

    // Torch state. Only the newest request is applied, so fast strobes never queue up.
    this.torchWanted = { on: false, intensity: 1, release: false };
    this.torchApplied = '';
    this.torchBusy = false;
    this.torchFailed = false;
    this.stream = null;
    this.track = null;

    this.wakeWanted = false;
    this.wakeLock = null;
    this.wakeHeld = false;
    this.wakeQueue = Promise.resolve();

    this.immersive = false;
    this.inFullscreen = false;

    const onFullscreenChange = () => {
      const element = document.fullscreenElement || document.webkitFullscreenElement;
      if (!element && this.inFullscreen) {
        this.inFullscreen = false;
        this.onFullscreenExit();
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
  }

  async init() {
    if (this.isNative) {
      await attempt(() => StatusBar.setStyle({ style: Style.Dark }));
    }
    this.onTorchCapability(await this.detectTorch());
  }

  /* ---------------- Torch ---------------- */

  async detectTorch() {
    if (this.isNative) {
      const result = await attempt(() => CapacitorFlash.isAvailable());
      return result?.value ? 'native' : 'unsupported';
    }
    if (!navigator.mediaDevices?.getUserMedia) return 'unsupported';
    const devices = await attempt(() => navigator.mediaDevices.enumerateDevices());
    if (devices && !devices.some((d) => d.kind === 'videoinput')) return 'unsupported';
    return 'browser';
  }

  /** Allow another attempt after the user changes a permission and tries again. */
  resetTorchFailure() {
    this.torchFailed = false;
  }

  setTorch(on, intensity = 1) {
    this.torchWanted = { on: Boolean(on), intensity, release: false };
    this.#pumpTorch();
  }

  /** Turn the LED off and release the camera (web). */
  releaseTorch() {
    this.torchWanted = { on: false, intensity: this.torchWanted.intensity, release: true };
    this.#pumpTorch();
  }

  /** Re-apply the wanted state after the app returns to the foreground. */
  recoverTorch() {
    if (this.track && this.track.readyState !== 'live') this.#dropStream();
    this.torchApplied = '';
    this.#pumpTorch();
  }

  async #pumpTorch() {
    if (this.torchBusy) return;
    this.torchBusy = true;
    try {
      for (;;) {
        const next = { ...this.torchWanted };
        const key = `${next.on}|${next.on ? next.intensity : ''}|${next.release}`;
        if (key === this.torchApplied) break;
        if (this.isNative) await this.#applyNative(next);
        else await this.#applyWeb(next);
        this.torchApplied = key;
      }
    } catch (error) {
      this.torchApplied = '';
      this.#failTorch(error);
    } finally {
      this.torchBusy = false;
    }
  }

  async #applyNative({ on, intensity }) {
    if (!on) {
      await CapacitorFlash.switchOff();
      return;
    }
    try {
      await CapacitorFlash.switchOn({ intensity });
    } catch {
      // Some devices reject strength control: fall back to plain on.
      await CapacitorFlash.switchOn({});
    }
  }

  async #applyWeb({ on, release }) {
    if (release) {
      if (this.track) await attempt(() => this.track.applyConstraints({ advanced: [{ torch: false }] }));
      this.#dropStream();
      return;
    }
    if (on && (!this.track || this.track.readyState !== 'live')) {
      if (this.torchFailed) return;
      await this.#openCamera();
    }
    if (this.track) await this.track.applyConstraints({ advanced: [{ torch: on }] });
  }

  async #openCamera() {
    this.#dropStream();
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } }
    });
    this.track = this.stream.getVideoTracks()[0] ?? null;
    let capabilities = this.track?.getCapabilities?.();
    if (capabilities && !capabilities.torch) {
      // Some Android browsers report the torch a moment after the camera opens.
      await new Promise((resolve) => setTimeout(resolve, 400));
      capabilities = this.track.getCapabilities();
    }
    if (!this.track || (capabilities && !capabilities.torch)) throw new Error('unsupported');
  }

  #dropStream() {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.track = null;
  }

  #failTorch(error) {
    if (this.torchFailed) return;
    this.torchFailed = true;
    this.#dropStream();
    if (error?.name === 'NotAllowedError') {
      this.onTorchCapability('browser');
      this.onTorchError('Camera permission was blocked. Allow camera access to use the torch.');
    } else {
      this.onTorchCapability('unsupported');
      this.onTorchError('This device or browser cannot control a torch. The screen light still works.');
    }
  }

  /* ---------------- Keep awake ---------------- */

  setKeepAwake(wanted) {
    this.wakeWanted = Boolean(wanted);
    this.wakeQueue = this.wakeQueue.then(() => this.#applyWake(false));
    return this.wakeQueue;
  }

  /** The OS can drop the lock in the background: take it again. */
  reacquireKeepAwake() {
    this.wakeQueue = this.wakeQueue.then(() => this.#applyWake(true));
    return this.wakeQueue;
  }

  async #applyWake(force) {
    const wanted = this.wakeWanted;
    let status = 'off';
    try {
      if (this.isNative) {
        if (wanted && (!this.wakeHeld || force)) await KeepAwake.keepAwake();
        else if (!wanted && this.wakeHeld) await KeepAwake.allowSleep();
        this.wakeHeld = wanted;
        status = wanted ? 'active' : 'off';
      } else if (!('wakeLock' in navigator)) {
        status = wanted ? 'unavailable' : 'off';
      } else if (wanted) {
        if (!this.wakeLock && document.visibilityState === 'visible') {
          const lock = await navigator.wakeLock.request('screen');
          this.wakeLock = lock;
          lock.addEventListener('release', () => {
            if (this.wakeLock === lock) {
              this.wakeLock = null;
              this.onWakeChange('off');
            }
          });
        }
        status = this.wakeLock ? 'active' : 'off';
      } else if (this.wakeLock) {
        const lock = this.wakeLock;
        this.wakeLock = null;
        await lock.release();
      }
    } catch {
      status = wanted ? 'unavailable' : 'off';
    }
    this.onWakeChange(status);
  }

  /* ---------------- Immersive mode & orientation ---------------- */

  /** Must be called synchronously from a tap so browser fullscreen is allowed. */
  setImmersive(on) {
    if (on === this.immersive) return;
    this.immersive = on;
    document.body.classList.toggle('immersive', on);

    if (this.isNative) {
      if (on) {
        attempt(() => StatusBar.hide());
        attempt(() => SystemBars.hide());
      } else {
        attempt(() => SystemBars.show());
        attempt(() => StatusBar.show());
      }
      return;
    }

    const root = document.documentElement;
    if (on) {
      const request = root.requestFullscreen || root.webkitRequestFullscreen;
      if (!request) return; // iPhone Safari: the fixed overlay is the fallback.
      attempt(async () => {
        await request.call(root);
        this.inFullscreen = true;
        if (!this.immersive) this.#exitFullscreen();
      });
    } else {
      this.#exitFullscreen();
    }
  }

  #exitFullscreen() {
    if (!this.inFullscreen) return;
    this.inFullscreen = false;
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (exit) attempt(() => exit.call(document));
  }

  async lockLandscape(on) {
    if (this.isNative) {
      await attempt(() => (on ? ScreenOrientation.lock({ orientation: 'landscape' }) : ScreenOrientation.unlock()));
    } else if (on) {
      await attempt(() => screen.orientation.lock('landscape'));
    } else {
      await attempt(() => screen.orientation.unlock());
    }
  }

  /* ---------------- Lifecycle ---------------- */

  onActiveChange(callback) {
    document.addEventListener('visibilitychange', () => callback(document.visibilityState === 'visible'));
    if (this.isNative) App.addListener('appStateChange', ({ isActive }) => callback(isActive));
  }

  onBackButton(callback) {
    if (this.isNative) App.addListener('backButton', callback);
  }

  exitApp() {
    if (this.isNative) attempt(() => App.exitApp());
  }
}
