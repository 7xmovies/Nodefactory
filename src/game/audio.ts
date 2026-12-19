/**
 * audio.ts — Web Audio synthesized SFX + simple adaptive music + mute toggle (remembered in localStorage).
 * No audio asset files at all — everything is synthesized at runtime.
 */

export type SfxId =
  | "place"
  | "sell"
  | "error"
  | "upgrade"
  | "objective"
  | "ui"
  | "win"
  | "remove";

const MUTE_KEY = "game.muted";

// localStorage can throw (storage disabled, private mode, third-party storage blocked
// inside a preview iframe) — a game must never fail to start because of that.
function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}
function writeMuted(v: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, v ? "1" : "0");
  } catch {
    // not persisted this session; the in-memory flag still works
  }
}

interface ToneSpec {
  type: OscillatorType;
  f0: number;
  f1: number;
  dur: number;
  gain: number;
  delay?: number;
}

export class AudioSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicNodes: AudioNode[] = [];
  private disposed = false;
  muted = false;

  // browsers require a first user interaction before the AudioContext can start
  private readonly unlock = () => {
    this.ensureCtx();
    this.detachUnlock();
  };

  constructor() {
    this.muted = readMuted();
    window.addEventListener("pointerdown", this.unlock);
    window.addEventListener("keydown", this.unlock);
  }

  private detachUnlock(): void {
    window.removeEventListener("pointerdown", this.unlock);
    window.removeEventListener("keydown", this.unlock);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detachUnlock();
    this.stopMusic();
    this.master?.disconnect();
    this.master = null;
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== "closed") void ctx.close();
  }

  private ensureCtx(): AudioContext | null {
    if (this.disposed) return null;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.5;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    writeMuted(this.muted);
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }

  private tone(ctx: AudioContext, spec: ToneSpec): void {
    if (!this.master) return;
    const t = ctx.currentTime + (spec.delay ?? 0);
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = spec.type;
    osc.frequency.setValueAtTime(spec.f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, spec.f1), t + spec.dur);
    env.gain.setValueAtTime(spec.gain, t);
    env.gain.exponentialRampToValueAtTime(0.001, t + spec.dur);
    osc.connect(env).connect(this.master);
    osc.start(t);
    osc.stop(t + spec.dur + 0.05);
  }

  sfx(id: SfxId): void {
    if (this.disposed || this.muted) return; // muted: no context is created either
    const ctx = this.ensureCtx();
    if (!ctx) return;
    switch (id) {
      case "place":
        this.tone(ctx, { type: "triangle", f0: 320, f1: 520, dur: 0.09, gain: 0.2 });
        this.tone(ctx, { type: "sine", f0: 700, f1: 900, dur: 0.06, gain: 0.1, delay: 0.04 });
        break;
      case "remove":
        this.tone(ctx, { type: "triangle", f0: 420, f1: 180, dur: 0.12, gain: 0.18 });
        break;
      case "sell":
        this.tone(ctx, { type: "sine", f0: 880, f1: 1320, dur: 0.1, gain: 0.16 });
        this.tone(ctx, { type: "sine", f0: 1320, f1: 1760, dur: 0.12, gain: 0.1, delay: 0.05 });
        break;
      case "upgrade":
        this.tone(ctx, { type: "square", f0: 440, f1: 660, dur: 0.1, gain: 0.12 });
        this.tone(ctx, { type: "square", f0: 660, f1: 990, dur: 0.14, gain: 0.12, delay: 0.08 });
        break;
      case "objective":
        this.tone(ctx, { type: "sine", f0: 523, f1: 523, dur: 0.1, gain: 0.18 });
        this.tone(ctx, { type: "sine", f0: 659, f1: 659, dur: 0.1, gain: 0.18, delay: 0.09 });
        this.tone(ctx, { type: "sine", f0: 784, f1: 784, dur: 0.16, gain: 0.2, delay: 0.18 });
        break;
      case "error":
        this.tone(ctx, { type: "sawtooth", f0: 160, f1: 90, dur: 0.16, gain: 0.16 });
        break;
      case "ui":
        this.tone(ctx, { type: "sine", f0: 440, f1: 520, dur: 0.05, gain: 0.12 });
        break;
      case "win":
        this.tone(ctx, { type: "sine", f0: 523, f1: 523, dur: 0.14, gain: 0.2 });
        this.tone(ctx, { type: "sine", f0: 659, f1: 659, dur: 0.14, gain: 0.2, delay: 0.12 });
        this.tone(ctx, { type: "sine", f0: 784, f1: 784, dur: 0.14, gain: 0.2, delay: 0.24 });
        this.tone(ctx, { type: "sine", f0: 1046, f1: 1046, dur: 0.3, gain: 0.22, delay: 0.36 });
        break;
    }
  }

  /** Slow lo-fi factory pulse: bass + soft arpeggio, all synthesized. */
  startMusic(): void {
    if (this.disposed) return;
    const ctx = this.ensureCtx();
    if (!ctx || this.musicNodes.length > 0) return;

    const bass = ctx.createOscillator();
    const bassGain = ctx.createGain();
    bass.type = "sine";
    bass.frequency.value = 55; // A1
    bassGain.gain.value = 0.05;
    bass.connect(bassGain).connect(this.master!);
    bass.start();

    const arp = ctx.createOscillator();
    const arpGain = ctx.createGain();
    arp.type = "triangle";
    arp.frequency.value = 220;
    arpGain.gain.value = 0.018;
    // slow tremolo so the arp breathes
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.type = "sine";
    lfo.frequency.value = 0.22;
    lfoGain.gain.value = 0.01;
    lfo.connect(lfoGain).connect(arpGain.gain);
    arp.connect(arpGain).connect(this.master!);
    arp.start();
    lfo.start();

    this.musicNodes = [bass, bassGain, arp, arpGain, lfo, lfoGain];
  }

  stopMusic(): void {
    for (const n of this.musicNodes) {
      if (n instanceof OscillatorNode) {
        try {
          n.stop();
        } catch {
          // already stopped
        }
      }
      n.disconnect();
    }
    this.musicNodes = [];
  }
}
