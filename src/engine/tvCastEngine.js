/**
 * TVCastEngine: a pure 16:9 canvas renderer plus the ways of getting it onto a TV.
 * The canvas never contains text or controls.
 */

const WIDTH = 1280;
const HEIGHT = 720;
const CHANNEL = 'pulsetorch-tv';

export const TV_STYLES = ['flood', 'pulse', 'beams', 'laser'];

const IDLE_FRAME = { running: false, color: '#3b1d66', lit: true, step: 0, time: 0, hz: 1.5, level: 0 };

export class TVCastEngine {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    this.ctx = this.canvas.getContext('2d', { alpha: false });

    this.style = 'flood';
    this.frame = IDLE_FRAME;
    this.targets = new Set();
    this.streaming = false;
    this.stream = null;
    this.raf = null;
    this.lastDraw = 0;

    this.channel = null;
    this.receivers = new Map(); // id -> last seen
    this.connection = null; // Presentation API
    this.lastPublished = '';
    this.lastPublishTime = 0;

    this.onDualScreen = () => {};
    this.onDirectCast = () => {};
    this.draw();
  }

  /* ---------------- Rendering ---------------- */

  setStyle(style) {
    if (!TV_STYLES.includes(style)) return;
    this.style = style;
    this.publish(true);
  }

  setFrame(frame) {
    this.frame = frame || IDLE_FRAME;
    this.publish();
  }

  addTarget(canvas) {
    this.targets.add(canvas);
    this.#blit(canvas);
    this.#run();
  }

  removeTarget(canvas) {
    this.targets.delete(canvas);
  }

  #run() {
    if (this.raf !== null) return;
    const loop = (now) => {
      if (!this.targets.size && !this.streaming) {
        this.raf = null;
        return;
      }
      this.raf = requestAnimationFrame(loop);
      // The stream is 30 fps; on-screen targets may follow the display.
      if (this.streaming && !this.targets.size && now - this.lastDraw < 30) return;
      this.lastDraw = now;
      this.draw();
      this.targets.forEach((target) => this.#blit(target));
    };
    this.raf = requestAnimationFrame(loop);
  }

  #blit(target) {
    target.getContext('2d', { alpha: false }).drawImage(this.canvas, 0, 0, target.width, target.height);
  }

  draw() {
    const { ctx } = this;
    const frame = this.frame;
    const now = performance.now() / 1000;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    if (!frame.running) {
      // Powered off: a slow, non-flashing glow.
      this.#glow(WIDTH / 2, HEIGHT / 2, 720, frame.color, 0.45 + 0.12 * Math.sin(now * 0.8));
      return;
    }
    this[`draw_${this.style}`](ctx, frame, now);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  #glow(x, y, radius, color, alpha) {
    const { ctx } = this;
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = alpha;
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.globalAlpha = 1;
  }

  draw_flood(ctx, frame) {
    ctx.globalAlpha = frame.lit ? 1 : 0.06;
    ctx.fillStyle = frame.color;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  }

  draw_pulse(ctx, frame, now) {
    const energy = frame.lit ? 1 : 0.25;
    this.#glow(WIDTH / 2, HEIGHT / 2, 820, frame.color, energy);
    ctx.strokeStyle = frame.color;
    ctx.lineWidth = 18;
    for (let i = 0; i < 5; i += 1) {
      const progress = (now * Math.min(frame.hz, 4) * 0.25 + i / 5) % 1;
      ctx.globalAlpha = (1 - progress) * energy;
      ctx.beginPath();
      ctx.arc(WIDTH / 2, HEIGHT / 2, 40 + progress * 760, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  draw_beams(ctx, frame, now) {
    this.#glow(WIDTH / 2, -120, 900, frame.color, frame.lit ? 0.5 : 0.15);
    ctx.globalCompositeOperation = 'lighter';
    const colors = [frame.color, '#22e6ff', '#ff2bd6', '#ffe600', '#a855f7', frame.color];
    colors.forEach((color, i) => {
      const originX = ((i + 0.5) / colors.length) * WIDTH;
      const sway = Math.sin(now * (0.7 + i * 0.13) + i * 1.7) * 0.6;
      const endX = originX + Math.tan(sway) * HEIGHT;
      const gradient = ctx.createLinearGradient(originX, 0, endX, HEIGHT);
      gradient.addColorStop(0, color);
      gradient.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = frame.lit ? 0.75 : 0.18;
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.moveTo(originX - 12, -10);
      ctx.lineTo(originX + 12, -10);
      ctx.lineTo(endX + 130, HEIGHT);
      ctx.lineTo(endX - 130, HEIGHT);
      ctx.closePath();
      ctx.fill();
    });
  }

  draw_laser(ctx, frame, now) {
    const horizon = HEIGHT * 0.52;
    const energy = frame.lit ? 1 : 0.3;
    this.#glow(WIDTH / 2, horizon, 640, frame.color, 0.55 * energy);
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = frame.color;
    ctx.globalAlpha = energy;
    ctx.lineWidth = 3;

    ctx.beginPath();
    for (let i = -10; i <= 10; i += 1) {
      ctx.moveTo(WIDTH / 2 + i * 18, horizon);
      ctx.lineTo(WIDTH / 2 + i * 190, HEIGHT);
    }
    const scroll = (now * 0.6) % 1;
    for (let i = 0; i < 10; i += 1) {
      const depth = ((i + scroll) / 10) ** 2;
      const y = horizon + depth * (HEIGHT - horizon);
      ctx.moveTo(0, y);
      ctx.lineTo(WIDTH, y);
    }
    ctx.stroke();

    ctx.lineWidth = 5;
    for (let side = 0; side < 2; side += 1) {
      const originX = side ? WIDTH : 0;
      for (let i = 0; i < 4; i += 1) {
        const x = WIDTH / 2 + Math.sin(now * (0.9 + i * 0.21) + i + side * 3) * WIDTH * 0.55;
        ctx.strokeStyle = i % 2 ? '#22e6ff' : frame.color;
        ctx.beginPath();
        ctx.moveTo(originX, 0);
        ctx.lineTo(x, horizon);
        ctx.stroke();
      }
    }
  }

  /* ---------------- Direct wireless cast ---------------- */

  /** AirPlay, then W3C Remote Playback, then the Presentation API. Call from a tap. */
  async startDirectCast(video, { isNative }) {
    const unavailable = {
      ok: false,
      message:
        'Direct casting is not available here. Use your phone’s Screen Mirroring / Screen Cast, then tap Launch Clean TV Stage.'
    };

    if (typeof this.canvas.captureStream === 'function') {
      this.stream ||= this.canvas.captureStream(30);
      this.streaming = true;
      this.#run();
      video.muted = true;
      video.srcObject = this.stream;
      video.play().catch(() => {});

      if (window.WebKitPlaybackTargetAvailabilityEvent && video.webkitShowPlaybackTargetPicker) {
        video.onwebkitcurrentplaybacktargetiswirelesschanged = () =>
          this.onDirectCast(Boolean(video.webkitCurrentPlaybackTargetIsWireless));
        try {
          video.webkitShowPlaybackTargetPicker();
          return {
            ok: true,
            message:
              'Pick your TV. AirPlay often cannot carry a live canvas: if the TV stays black, use Screen Mirroring and Launch Clean TV Stage.'
          };
        } catch {
          /* fall through to the next method */
        }
      }

      if (video.remote?.prompt) {
        try {
          video.remote.onconnect = () => this.onDirectCast(true);
          video.remote.ondisconnect = () => this.onDirectCast(false);
          await video.remote.prompt();
          return { ok: true, message: 'If the TV stays black, use Screen Mirroring and Launch Clean TV Stage.' };
        } catch (error) {
          if (error?.name === 'NotAllowedError') return this.#cancelled(video);
        }
      }
    }

    // A TV can only open the receiver page if it is served from a public https address.
    if (!isNative && window.PresentationRequest && location.protocol === 'https:') {
      try {
        const request = new window.PresentationRequest([this.receiverUrl()]);
        this.#attachConnection(await request.start());
        return { ok: true, message: '' };
      } catch (error) {
        if (error?.name === 'NotAllowedError' || error?.name === 'AbortError') return this.#cancelled(video);
      }
    }

    this.stopDirectCast(video);
    return unavailable;
  }

  #cancelled(video) {
    this.stopDirectCast(video);
    return {
      ok: false,
      message:
        'Casting was cancelled or is blocked here. You can use Screen Mirroring / Screen Cast, then tap Launch Clean TV Stage.'
    };
  }

  stopDirectCast(video) {
    this.streaming = false;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    video.srcObject = null;
    this.connection?.terminate?.();
    this.connection = null;
    this.onDirectCast(false);
  }

  #attachConnection(connection) {
    this.connection = connection;
    const connected = () => {
      this.onDirectCast(true);
      this.publish(true);
    };
    connection.onconnect = connected;
    connection.onclose = connection.onterminate = () => {
      this.connection = null;
      this.onDirectCast(false);
    };
    if (connection.state === 'connected') connected();
  }

  /* ---------------- Pop-out window & state sync ---------------- */

  receiverUrl() {
    const url = new URL(location.href);
    url.search = '?tv=1';
    url.hash = '';
    return url.href;
  }

  /** Controller side: listen for receiver windows. */
  startController() {
    if (this.channel || !('BroadcastChannel' in window)) return;
    this.channel = new BroadcastChannel(CHANNEL);
    this.channel.onmessage = ({ data }) => {
      if (data?.type === 'bye') this.receivers.delete(data.id);
      else if (data?.type === 'hello' || data?.type === 'alive') {
        const isNew = !this.receivers.has(data.id);
        this.receivers.set(data.id, Date.now());
        if (isNew) this.publish(true);
      } else return;
      this.onDualScreen(this.receivers.size > 0);
    };
    setInterval(() => {
      const before = this.receivers.size;
      this.receivers.forEach((seen, id) => {
        if (Date.now() - seen > 5000) this.receivers.delete(id);
      });
      if (before !== this.receivers.size) this.onDualScreen(this.receivers.size > 0);
      this.publish(true);
    }, 1000);
  }

  openPopout() {
    this.startController();
    return window.open(this.receiverUrl(), 'pulsetorch-tv', 'popup,width=1280,height=720');
  }

  publish(force = false) {
    if (!this.receivers.size && !this.connection) return;
    const { frame } = this;
    const key = `${this.style}|${frame.running}|${frame.color}|${frame.lit}|${frame.step}`;
    const now = performance.now();
    if (!force && (key === this.lastPublished || now - this.lastPublishTime < 25)) return;
    this.lastPublished = key;
    this.lastPublishTime = now;
    const message = { type: 'state', style: this.style, frame };
    this.channel?.postMessage(message);
    if (this.connection?.state === 'connected') this.connection.send(JSON.stringify(message));
  }

  /** Receiver side (?tv=1): render whatever the controller sends. */
  startReceiver(canvas) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let lastState = 0;
    const apply = (data) => {
      if (data?.type !== 'state') return;
      lastState = Date.now();
      if (TV_STYLES.includes(data.style)) this.style = data.style;
      this.frame = data.frame || IDLE_FRAME;
    };

    if ('BroadcastChannel' in window) {
      const channel = new BroadcastChannel(CHANNEL);
      channel.onmessage = ({ data }) => apply(data);
      channel.postMessage({ type: 'hello', id });
      setInterval(() => channel.postMessage({ type: 'alive', id }), 1000);
      window.addEventListener('pagehide', () => channel.postMessage({ type: 'bye', id }));
    }

    navigator.presentation?.receiver?.connectionList.then((list) => {
      const listen = (connection) => {
        connection.onmessage = ({ data }) => {
          try {
            apply(JSON.parse(data));
          } catch {
            /* ignore malformed messages */
          }
        };
      };
      list.connections.forEach(listen);
      list.onconnectionavailable = (event) => listen(event.connection);
    });

    // If the controller disappears, stop flashing.
    setInterval(() => {
      if (lastState && Date.now() - lastState > 4000) this.frame = IDLE_FRAME;
    }, 1000);

    this.addTarget(canvas);
  }
}
