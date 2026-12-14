/**
 * LightEngine: a throttle-resistant timer, six light patterns and a mic beat detector.
 * It touches no UI and no hardware; it only emits frames.
 */

export const MODES = ['disco', 'strobe', 'rainbow', 'siren', 'sos', 'music'];

const DISCO = ['#ff2bd6', '#22e6ff', '#ffe600', '#39ff14', '#a855f7', '#ff5a1f', '#2f5bff', '#ff1f6b'];
const TICK_MS = 10;

// ... --- ...  in Morse units (1 = lit): dot 1, dash 3, letter gap 3, word gap 7.
const SOS = [
  '10101', '000',
  '11101110111', '000',
  '10101', '0000000'
].join('');

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function hslToHex(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const channel = (n) => {
    const k = (n + h / 30) % 12;
    const value = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

/** Inline Blob Web Worker interval with an automatic setTimeout fallback. */
export function createTicker(callback, interval = TICK_MS) {
  let worker = null;
  let url = null;
  let timeout = null;
  let watchdog = null;
  let stopped = false;

  const dropWorker = () => {
    clearTimeout(watchdog);
    worker?.terminate();
    worker = null;
    if (url) URL.revokeObjectURL(url);
    url = null;
  };

  const fallback = () => {
    dropWorker();
    if (stopped || timeout !== null) return;
    const loop = () => {
      if (stopped) return;
      timeout = setTimeout(loop, interval);
      callback();
    };
    timeout = setTimeout(loop, interval);
  };

  try {
    const source = `let id = setInterval(() => postMessage(0), ${interval});`;
    url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    worker = new Worker(url);
    worker.onmessage = () => {
      clearTimeout(watchdog);
      if (!stopped) callback();
    };
    worker.onerror = fallback;
    // A blocked worker can fail silently: fall back if it never reports.
    watchdog = setTimeout(fallback, 500);
  } catch {
    fallback();
  }

  return {
    stop() {
      stopped = true;
      dropWorker();
      clearTimeout(timeout);
      timeout = null;
    }
  };
}

export class LightEngine {
  constructor({ onFrame, onMicError, onMicReady } = {}) {
    this.onFrame = onFrame || (() => {});
    this.onMicError = onMicError || (() => {});
    this.onMicReady = onMicReady || (() => {});

    this.mode = 'disco';
    this.hz = 1.5;
    this.color = '#ff2bd6';
    this.sensitivity = 60;

    this.running = false;
    this.ticker = null;
    this.mic = null;
    this.micRequest = 0;
    this.#resetClock();
  }

  setMode(mode) {
    if (!MODES.includes(mode)) return;
    this.mode = mode;
    this.#resetClock();
    if (mode === 'music' && this.running) this.#openMic();
    if (mode !== 'music') this.#closeMic();
  }

  setSpeed(hz) {
    this.hz = clamp(Number(hz) || 1.5, 0.5, 12);
  }

  setColor(color) {
    this.color = color;
  }

  setSensitivity(value) {
    this.sensitivity = clamp(Number(value), 15, 95);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.#resetClock();
    if (this.mode === 'music') this.#openMic();
    this.ticker = createTicker(() => this.#tick());
    this.#tick();
  }

  stop() {
    this.running = false;
    this.ticker?.stop();
    this.ticker = null;
    this.#closeMic();
  }

  resumeAudio() {
    if (this.mic?.context.state === 'suspended') this.mic.context.resume().catch(() => {});
  }

  #resetClock() {
    this.last = performance.now();
    this.phase = 0; // completed flash cycles
    this.sosPosition = 0; // Morse units
    this.beatUntil = 0;
    this.lastBeat = 0;
    this.beatCount = 0;
  }

  #tick() {
    if (!this.running) return;
    const now = performance.now();
    const delta = Math.max(0, now - this.last) / 1000;
    this.last = now;
    this.phase += delta * this.hz;
    this.sosPosition += delta / clamp(0.8 / this.hz, 0.08, 0.6);
    this.onFrame(this.#frame(now));
  }

  #frame(now) {
    const step = Math.floor(this.phase);
    const fraction = this.phase - step;
    const frame = {
      running: true,
      mode: this.mode,
      color: this.color,
      lit: false,
      torch: false,
      level: 0,
      step,
      time: now / 1000,
      hz: this.hz
    };

    switch (this.mode) {
      case 'disco':
        frame.color = DISCO[(step * 3) % DISCO.length];
        frame.lit = fraction < 0.7;
        frame.torch = fraction < 0.5;
        break;
      case 'strobe':
        frame.lit = fraction < 0.5;
        frame.torch = frame.lit;
        break;
      case 'rainbow':
        frame.color = hslToHex((this.phase * 40) % 360, 1, 0.55);
        frame.lit = true;
        frame.torch = fraction < 0.5;
        break;
      case 'siren':
        frame.color = step % 2 === 0 ? '#ff0022' : '#0033ff';
        frame.lit = fraction < 0.8;
        frame.torch = fraction < 0.5;
        break;
      case 'sos': {
        const unit = Math.floor(this.sosPosition) % SOS.length;
        frame.color = '#ffffff';
        frame.lit = SOS[unit] === '1';
        frame.torch = frame.lit;
        frame.step = unit;
        break;
      }
      case 'music': {
        frame.level = this.#listen(now);
        frame.lit = now < this.beatUntil;
        frame.torch = frame.lit;
        frame.step = this.beatCount;
        frame.color = DISCO[(this.beatCount * 3) % DISCO.length];
        break;
      }
    }
    return frame;
  }

  /** Returns the bass/low-mid level (0..1) and flags beats. */
  #listen(now) {
    const mic = this.mic;
    if (!mic) return 0;
    mic.analyser.getByteFrequencyData(mic.bins);

    let sum = 0;
    for (let i = mic.lowBin; i <= mic.highBin; i += 1) sum += mic.bins[i];
    const energy = sum / ((mic.highBin - mic.lowBin + 1) * 255);

    // Slow moving average (about half a second) as the noise floor to beat.
    mic.average += (energy - mic.average) * 0.02;

    const sensitivity = this.sensitivity / 100;
    const floor = 0.5 - sensitivity * 0.45;
    const ratio = 1.5 - sensitivity * 0.45;
    if (energy > floor && energy > mic.average * ratio && now - this.lastBeat > 160) {
      this.lastBeat = now;
      this.beatUntil = now + 110;
      this.beatCount += 1;
    }
    return energy;
  }

  async #openMic() {
    if (this.mic) return;
    const request = ++this.micRequest;
    let stream = null;
    let context = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
      const Context = window.AudioContext || window.webkitAudioContext;
      context = new Context(); // created during the tap, before the permission prompt
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      });
      if (request !== this.micRequest) {
        stream.getTracks().forEach((track) => track.stop());
        await context.close();
        return;
      }
      await context.resume();
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.4;
      context.createMediaStreamSource(stream).connect(analyser);
      const binWidth = context.sampleRate / analyser.fftSize;
      this.mic = {
        stream,
        context,
        analyser,
        bins: new Uint8Array(analyser.frequencyBinCount),
        lowBin: Math.max(1, Math.floor(40 / binWidth)),
        highBin: Math.ceil(400 / binWidth),
        average: 0
      };
      this.onMicReady();
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      context?.close().catch(() => {});
      if (request !== this.micRequest) return;
      const messages = {
        NotAllowedError: 'Microphone permission was blocked. Allow it in your settings, then tap Music Sync again.',
        NotFoundError: 'No microphone was found on this device.',
        NotReadableError: 'The microphone is in use by another app. Close it, then tap Music Sync again.'
      };
      this.onMicError(messages[error?.name] || 'Music Sync needs a microphone and a secure (https) page.');
    }
  }

  #closeMic() {
    this.micRequest += 1;
    if (!this.mic) return;
    this.mic.stream.getTracks().forEach((track) => track.stop());
    this.mic.context.close().catch(() => {});
    this.mic = null;
  }
}
