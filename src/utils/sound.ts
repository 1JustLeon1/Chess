// Tactile, punchy physical-modeled wooden chess audio using Web Audio API
// (Zero external audio files; uses DynamicsCompressor + multi-band wooden transient synthesis)

type SoundKind =
  | 'move'
  | 'capture'
  | 'castle'
  | 'check'
  | 'promote'
  | 'premove'
  | 'gameOver'
  | 'brilliant'
  | 'illegal';

class ChessSoundEngine {
  private ctx: AudioContext | null = null;
  private masterOut: AudioNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled = true;

  public setEnabled(enabled: boolean) {
    this.enabled = enabled;
  }

  private getAudio(): { ctx: AudioContext; out: AudioNode } | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();

      // Master compressor + output gain gives every wood transient crisp, punchy pop without clipping
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.setValueAtTime(-12, this.ctx.currentTime);
      comp.knee.setValueAtTime(10, this.ctx.currentTime);
      comp.ratio.setValueAtTime(5, this.ctx.currentTime);
      comp.attack.setValueAtTime(0.002, this.ctx.currentTime);
      comp.release.setValueAtTime(0.06, this.ctx.currentTime);

      const masterGain = this.ctx.createGain();
      masterGain.gain.setValueAtTime(1.18, this.ctx.currentTime);

      comp.connect(masterGain);
      masterGain.connect(this.ctx.destination);
      this.masterOut = comp;
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    if (!this.noiseBuffer && this.ctx) {
      const len = Math.floor(this.ctx.sampleRate * 0.12);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        ch[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;
    }

    return this.masterOut ? { ctx: this.ctx, out: this.masterOut } : null;
  }

  /**
   * Synthesizes a crisp, tactile hardwood chess piece impact ("CLACK / TOK"):
   * - Layer 1: Ultra-fast bright hardwood surface strike (filtered noise impulse at ~2.6kHz)
   * - Layer 2: Resonant wooden piece crack (high-Q bandpass impulse at ~1.15kHz)
   * - Layer 3: Punchy mahogany board body thump (rapidly damped pitch-drop modal sine/triangle)
   */
  private playHardwoodClack(
    ctx: AudioContext,
    out: AudioNode,
    startTime: number,
    opts: {
      bodyFreq?: number;
      woodFreq?: number;
      snapFreq?: number;
      volume?: number;
      bodyDur?: number;
      crispness?: number;
    } = {},
  ) {
    // Micro-humanization (±3.5% pitch) so rapid moves sound alive and natural
    const jitter = 0.965 + Math.random() * 0.07;
    const bodyFreq = (opts.bodyFreq ?? 285) * jitter;
    const woodFreq = (opts.woodFreq ?? 1180) * jitter;
    const snapFreq = (opts.snapFreq ?? 2850) * jitter;
    const volume = opts.volume ?? 0.55;
    const bodyDur = opts.bodyDur ?? 0.052;
    const crispness = opts.crispness ?? 1.0;

    // Layer 1: Tight hardwood table body resonance
    const bodyOsc = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    bodyOsc.type = 'sine';
    bodyOsc.frequency.setValueAtTime(bodyFreq, startTime);
    bodyOsc.frequency.exponentialRampToValueAtTime(Math.max(55, bodyFreq * 0.36), startTime + bodyDur);

    bodyGain.gain.setValueAtTime(0.0001, startTime);
    bodyGain.gain.linearRampToValueAtTime(volume * 0.85, startTime + 0.0018);
    bodyGain.gain.exponentialRampToValueAtTime(0.0008, startTime + bodyDur);

    bodyOsc.connect(bodyGain);
    bodyGain.connect(out);
    bodyOsc.start(startTime);
    bodyOsc.stop(startTime + bodyDur + 0.008);

    // Layer 2: Short wooden hollow knock (gives the unmistakable Staunton wood-block character)
    const knockOsc = ctx.createOscillator();
    const knockGain = ctx.createGain();
    knockOsc.type = 'triangle';
    knockOsc.frequency.setValueAtTime(woodFreq, startTime);
    knockOsc.frequency.exponentialRampToValueAtTime(woodFreq * 0.58, startTime + 0.022);

    knockGain.gain.setValueAtTime(0.0001, startTime);
    knockGain.gain.linearRampToValueAtTime(volume * 0.38 * crispness, startTime + 0.001);
    knockGain.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.024);

    knockOsc.connect(knockGain);
    knockGain.connect(out);
    knockOsc.start(startTime);
    knockOsc.stop(startTime + 0.028);

    // Layer 3: Crisp tactile surface-click transient (bandpass-filtered noise impulse)
    if (this.noiseBuffer) {
      const snapSrc = ctx.createBufferSource();
      snapSrc.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(snapFreq, startTime);
      bp.Q.setValueAtTime(2.2, startTime);

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(650, startTime);

      const snapGain = ctx.createGain();
      snapGain.gain.setValueAtTime(0.0001, startTime);
      snapGain.gain.linearRampToValueAtTime(volume * 0.92 * crispness, startTime + 0.0008);
      snapGain.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.016);

      snapSrc.connect(bp);
      bp.connect(hp);
      hp.connect(snapGain);
      snapGain.connect(out);
      snapSrc.start(startTime);
      snapSrc.stop(startTime + 0.022);
    }
  }

  public play(kind: SoundKind) {
    const audio = this.getAudio();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    switch (kind) {
      case 'move':
        // Snappy, tactile Staunton wood "TOK-CLACK"
        this.playHardwoodClack(ctx, out, now, {
          bodyFreq: 300,
          woodFreq: 1240,
          snapFreq: 2900,
          volume: 0.56,
          bodyDur: 0.05,
          crispness: 1.08,
        });
        break;

      case 'capture':
        // Weighty piece-on-piece collision CRACK followed 17ms later by solid board SLAM
        this.playHardwoodClack(ctx, out, now, {
          bodyFreq: 420,
          woodFreq: 1680,
          snapFreq: 3800,
          volume: 0.52,
          bodyDur: 0.032,
          crispness: 1.35,
        });
        this.playHardwoodClack(ctx, out, now + 0.017, {
          bodyFreq: 205,
          woodFreq: 960,
          snapFreq: 2300,
          volume: 0.74,
          bodyDur: 0.072,
          crispness: 1.2,
        });
        break;

      case 'castle':
        // Crisp double-clack: King lands, then Rook glides in 82ms later
        this.playHardwoodClack(ctx, out, now, {
          bodyFreq: 270,
          woodFreq: 1120,
          snapFreq: 2650,
          volume: 0.54,
          bodyDur: 0.052,
          crispness: 1.05,
        });
        this.playHardwoodClack(ctx, out, now + 0.082, {
          bodyFreq: 335,
          woodFreq: 1380,
          snapFreq: 3150,
          volume: 0.5,
          bodyDur: 0.048,
          crispness: 1.12,
        });
        break;

      case 'check': {
        // Punchy wood slam + crisp urgent harmonic alert ping
        this.playHardwoodClack(ctx, out, now, {
          bodyFreq: 260,
          woodFreq: 1320,
          snapFreq: 3200,
          volume: 0.62,
          bodyDur: 0.058,
          crispness: 1.25,
        });

        const freqs = [880, 1318.5];
        freqs.forEach((f, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = idx === 0 ? 'triangle' : 'sine';
          osc.frequency.setValueAtTime(f, now + 0.012);
          osc.frequency.exponentialRampToValueAtTime(f * 0.94, now + 0.16);
          gain.gain.setValueAtTime(0.0001, now + 0.012);
          gain.gain.linearRampToValueAtTime(idx === 0 ? 0.15 : 0.09, now + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.17);
          osc.connect(gain);
          gain.connect(out);
          osc.start(now + 0.012);
          osc.stop(now + 0.185);
        });
        break;
      }

      case 'promote': {
        this.playHardwoodClack(ctx, out, now, {
          bodyFreq: 310,
          woodFreq: 1360,
          snapFreq: 3200,
          volume: 0.52,
          bodyDur: 0.048,
          crispness: 1.15,
        });
        const notes = [523.25, 659.25, 783.99, 1046.5];
        notes.forEach((f, idx) => {
          const t = now + 0.018 + idx * 0.046;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = idx < 2 ? 'triangle' : 'sine';
          osc.frequency.setValueAtTime(f, t);
          gain.gain.setValueAtTime(0.0001, t);
          gain.gain.linearRampToValueAtTime(0.14, t + 0.008);
          gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.22);
          osc.connect(gain);
          gain.connect(out);
          osc.start(t);
          osc.stop(t + 0.24);
        });
        break;
      }

      case 'premove':
        // Ultra-crisp light wooden "tik" for premove queueing
        this.playHardwoodClack(ctx, out, now, {
          bodyFreq: 480,
          woodFreq: 1850,
          snapFreq: 3900,
          volume: 0.3,
          bodyDur: 0.026,
          crispness: 1.25,
        });
        break;

      case 'brilliant': {
        // Subtle anticipation swell while piece hovers (0ms -> 520ms)
        const riseOsc = ctx.createOscillator();
        const riseGain = ctx.createGain();
        riseOsc.type = 'sine';
        riseOsc.frequency.setValueAtTime(293.66, now);
        riseOsc.frequency.exponentialRampToValueAtTime(587.33, now + 0.51);
        riseGain.gain.setValueAtTime(0.001, now);
        riseGain.gain.linearRampToValueAtTime(0.055, now + 0.44);
        riseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.53);
        riseOsc.connect(riseGain);
        riseGain.connect(out);
        riseOsc.start(now);
        riseOsc.stop(now + 0.54);

        // Deep bass impact + massive hardwood slam right at piece landing (530ms)
        const impact = now + 0.53;
        this.playHardwoodClack(ctx, out, impact, {
          bodyFreq: 195,
          woodFreq: 1120,
          snapFreq: 3100,
          volume: 0.78,
          bodyDur: 0.09,
          crispness: 1.3,
        });

        const sub = ctx.createOscillator();
        const subGain = ctx.createGain();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(124, impact);
        sub.frequency.exponentialRampToValueAtTime(42, impact + 0.36);
        subGain.gain.setValueAtTime(0.001, impact);
        subGain.gain.linearRampToValueAtTime(0.32, impact + 0.01);
        subGain.gain.exponentialRampToValueAtTime(0.001, impact + 0.42);
        sub.connect(subGain);
        subGain.connect(out);
        sub.start(impact);
        sub.stop(impact + 0.44);

        // Shimmering Brilliant crystalline chord bursting with the teal wave
        const chord = [587.33, 739.99, 880, 1174.66, 1318.51];
        chord.forEach((f, idx) => {
          const t = impact + idx * 0.03;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = idx < 2 ? 'triangle' : 'sine';
          osc.frequency.setValueAtTime(f, t);
          gain.gain.setValueAtTime(0.001, t);
          gain.gain.linearRampToValueAtTime(0.09, t + 0.012);
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
          osc.connect(gain);
          gain.connect(out);
          osc.start(t);
          osc.stop(t + 0.52);
        });
        break;
      }

      case 'gameOver': {
        this.playHardwoodClack(ctx, out, now, {
          bodyFreq: 215,
          woodFreq: 980,
          snapFreq: 2400,
          volume: 0.55,
          bodyDur: 0.07,
          crispness: 1.0,
        });
        const notes = [261.63, 329.63, 392.0, 523.25];
        notes.forEach((f, idx) => {
          const t = now + 0.03 + idx * 0.068;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(f, t);
          gain.gain.setValueAtTime(0.001, t);
          gain.gain.linearRampToValueAtTime(0.13, t + 0.016);
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.46);
          osc.connect(gain);
          gain.connect(out);
          osc.start(t);
          osc.stop(t + 0.49);
        });
        break;
      }

      case 'illegal':
        this.playHardwoodClack(ctx, out, now, {
          bodyFreq: 135,
          woodFreq: 520,
          snapFreq: 1400,
          volume: 0.34,
          bodyDur: 0.05,
          crispness: 0.65,
        });
        this.playHardwoodClack(ctx, out, now + 0.055, {
          bodyFreq: 112,
          woodFreq: 440,
          snapFreq: 1200,
          volume: 0.28,
          bodyDur: 0.055,
          crispness: 0.55,
        });
        break;
    }
  }
}

export const soundEngine = new ChessSoundEngine();
