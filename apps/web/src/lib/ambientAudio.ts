export type AmbientSoundMode = 'off' | 'rain' | 'cafe' | 'pencil';

export function isValidAmbientMode(value: unknown): value is AmbientSoundMode {
  return value === 'off' || value === 'rain' || value === 'cafe' || value === 'pencil';
}

interface ActiveGraph {
  mode: Exclude<AmbientSoundMode, 'off'>;
  sources: AudioScheduledSourceNode[];
  nodes: AudioNode[];
  masterGain: GainNode;
}

class AmbientSoundEngine {
  private ctx: AudioContext | null = null;
  private active: ActiveGraph | null = null;
  private mode: AmbientSoundMode = 'off';
  private volume = 0.35;
  private stopTimer: number | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this.ctx) return this.ctx;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
      return this.ctx;
    } catch {
      return null;
    }
  }

  private createNoiseBuffer(
    ctx: AudioContext,
    kind: 'pink' | 'brown' | 'white',
    durationSec: number,
  ): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    if (kind === 'white') {
      for (let i = 0; i < length; i += 1) {
        data[i] = Math.random() * 2 - 1;
      }
      return buffer;
    }

    if (kind === 'pink') {
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let i = 0; i < length; i += 1) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      }
      return buffer;
    }

    // Warm brown noise
    let lastOut = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.02 * white) / 1.02;
      data[i] = Math.max(-1, Math.min(1, lastOut * 3.4));
    }
    return buffer;
  }

  private teardownGraph(graph: ActiveGraph | null): void {
    if (!graph) return;
    for (const src of graph.sources) {
      try {
        src.stop();
      } catch {
        // Already stopped
      }
      try {
        src.disconnect();
      } catch {
        // Ignore
      }
    }
    for (const node of graph.nodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore
      }
    }
    try {
      graph.masterGain.disconnect();
    } catch {
      // Ignore
    }
  }

  private buildGraph(
    ctx: AudioContext,
    mode: Exclude<AmbientSoundMode, 'off'>,
  ): ActiveGraph {
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    masterGain.connect(ctx.destination);

    const sources: AudioScheduledSourceNode[] = [];
    const nodes: AudioNode[] = [];

    if (mode === 'rain') {
      const src = ctx.createBufferSource();
      src.buffer = this.createNoiseBuffer(ctx, 'pink', 3.5);
      src.loop = true;

      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.setValueAtTime(1650, ctx.currentTime);
      lowpass.Q.setValueAtTime(0.7, ctx.currentTime);

      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.setValueAtTime(220, ctx.currentTime);

      const modGain = ctx.createGain();
      modGain.gain.setValueAtTime(0.78, ctx.currentTime);

      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(0.18, ctx.currentTime);
      const lfoDepth = ctx.createGain();
      lfoDepth.gain.setValueAtTime(0.14, ctx.currentTime);

      lfo.connect(lfoDepth);
      lfoDepth.connect(modGain.gain);

      src.connect(highpass);
      highpass.connect(lowpass);
      lowpass.connect(modGain);
      modGain.connect(masterGain);

      src.start();
      lfo.start();
      sources.push(src, lfo);
      nodes.push(highpass, lowpass, modGain, lfoDepth);
    } else if (mode === 'cafe') {
      const src = ctx.createBufferSource();
      src.buffer = this.createNoiseBuffer(ctx, 'brown', 4.0);
      src.loop = true;

      const warmLow = ctx.createBiquadFilter();
      warmLow.type = 'lowpass';
      warmLow.frequency.setValueAtTime(420, ctx.currentTime);
      warmLow.Q.setValueAtTime(0.6, ctx.currentTime);

      const roomMid = ctx.createBiquadFilter();
      roomMid.type = 'peaking';
      roomMid.frequency.setValueAtTime(260, ctx.currentTime);
      roomMid.gain.setValueAtTime(3.2, ctx.currentTime);

      const driftGain = ctx.createGain();
      driftGain.gain.setValueAtTime(0.85, ctx.currentTime);

      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(0.12, ctx.currentTime);
      const lfoDepth = ctx.createGain();
      lfoDepth.gain.setValueAtTime(0.08, ctx.currentTime);

      lfo.connect(lfoDepth);
      lfoDepth.connect(driftGain.gain);

      src.connect(warmLow);
      warmLow.connect(roomMid);
      roomMid.connect(driftGain);
      driftGain.connect(masterGain);

      src.start();
      lfo.start();
      sources.push(src, lfo);
      nodes.push(warmLow, roomMid, driftGain, lfoDepth);
    } else {
      // Soft rhythmic sketch-pencil strokes on warm paper
      const src = ctx.createBufferSource();
      src.buffer = this.createNoiseBuffer(ctx, 'white', 2.5);
      src.loop = true;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2550, ctx.currentTime);
      bp.Q.setValueAtTime(2.1, ctx.currentTime);

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(900, ctx.currentTime);

      const strokeGain = ctx.createGain();
      strokeGain.gain.setValueAtTime(0.22, ctx.currentTime);

      const strokeLfo = ctx.createOscillator();
      strokeLfo.type = 'triangle';
      strokeLfo.frequency.setValueAtTime(1.75, ctx.currentTime);
      const strokeDepth = ctx.createGain();
      strokeDepth.gain.setValueAtTime(0.16, ctx.currentTime);

      const phraseLfo = ctx.createOscillator();
      phraseLfo.type = 'sine';
      phraseLfo.frequency.setValueAtTime(0.35, ctx.currentTime);
      const phraseDepth = ctx.createGain();
      phraseDepth.gain.setValueAtTime(0.09, ctx.currentTime);

      strokeLfo.connect(strokeDepth);
      strokeDepth.connect(strokeGain.gain);
      phraseLfo.connect(phraseDepth);
      phraseDepth.connect(strokeGain.gain);

      src.connect(hp);
      hp.connect(bp);
      bp.connect(strokeGain);
      strokeGain.connect(masterGain);

      src.start();
      strokeLfo.start();
      phraseLfo.start();
      sources.push(src, strokeLfo, phraseLfo);
      nodes.push(hp, bp, strokeGain, strokeDepth, phraseDepth);
    }

    return { mode, sources, nodes, masterGain };
  }

  public setState(mode: AmbientSoundMode, volume: number): void {
    const safeVol = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 0.35;
    this.mode = mode;
    this.volume = safeVol;

    if (this.stopTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }

    if (mode === 'off' || safeVol <= 0.001) {
      if (this.active && this.ctx) {
        const dying = this.active;
        this.active = null;
        try {
          const now = this.ctx.currentTime;
          dying.masterGain.gain.cancelScheduledValues(now);
          dying.masterGain.gain.setValueAtTime(dying.masterGain.gain.value, now);
          dying.masterGain.gain.linearRampToValueAtTime(0.0001, now + 0.16);
        } catch {
          // Ignore ramp errors
        }
        if (typeof window !== 'undefined') {
          this.stopTimer = window.setTimeout(() => {
            this.stopTimer = null;
            this.teardownGraph(dying);
          }, 190);
        } else {
          this.teardownGraph(dying);
        }
      }
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }

    // Scale master gain gently so even 100% stays pleasant & non-fatiguing
    const targetGain = mode === 'pencil' ? safeVol * 0.24 : safeVol * 0.36;

    if (this.active && this.active.mode === mode) {
      try {
        const now = ctx.currentTime;
        this.active.masterGain.gain.cancelScheduledValues(now);
        this.active.masterGain.gain.setValueAtTime(this.active.masterGain.gain.value, now);
        this.active.masterGain.gain.linearRampToValueAtTime(targetGain, now + 0.12);
      } catch {
        // Ignore ramp errors
      }
      return;
    }

    if (this.active) {
      this.teardownGraph(this.active);
      this.active = null;
    }

    try {
      const nextGraph = this.buildGraph(ctx, mode);
      const now = ctx.currentTime;
      nextGraph.masterGain.gain.setValueAtTime(0.0001, now);
      nextGraph.masterGain.gain.linearRampToValueAtTime(targetGain, now + 0.22);
      this.active = nextGraph;
    } catch {
      this.active = null;
    }
  }

  public getState(): { mode: AmbientSoundMode; volume: number } {
    return { mode: this.mode, volume: this.volume };
  }

  public dispose(): void {
    if (this.stopTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    this.teardownGraph(this.active);
    this.active = null;
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      void ctx.close().catch(() => undefined);
    }
  }
}

export const ambientAudio = new AmbientSoundEngine();
