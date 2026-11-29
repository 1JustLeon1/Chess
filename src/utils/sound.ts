// Synthesized wooden chess audio using Web Audio API (zero external audio asset dependencies)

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
  private enabled = true;

  public setEnabled(enabled: boolean) {
    this.enabled = enabled;
  }

  private getContext(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playWoodTap(ctx: AudioContext, startTime: number, freq: number, gainPeak: number, duration = 0.07) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.42, startTime + duration);

    gain.gain.setValueAtTime(0.001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.01);

    // Subtle percussive click transient
    const bufferSize = Math.floor(ctx.sampleRate * 0.02);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.25));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(freq * 4.5, startTime);
    filter.Q.setValueAtTime(1.8, startTime);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(gainPeak * 0.55, startTime);
    nGain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.02);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(ctx.destination);
    noise.start(startTime);
  }

  public play(kind: SoundKind) {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    switch (kind) {
      case 'move':
        this.playWoodTap(ctx, now, 210, 0.22, 0.065);
        break;
      case 'capture':
        this.playWoodTap(ctx, now, 280, 0.3, 0.075);
        this.playWoodTap(ctx, now + 0.022, 155, 0.2, 0.06);
        break;
      case 'castle':
        this.playWoodTap(ctx, now, 200, 0.22, 0.06);
        this.playWoodTap(ctx, now + 0.095, 240, 0.2, 0.065);
        break;
      case 'check': {
        this.playWoodTap(ctx, now, 250, 0.24, 0.07);
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(660, now + 0.02);
        osc.frequency.exponentialRampToValueAtTime(520, now + 0.18);
        gain.gain.setValueAtTime(0.001, now + 0.02);
        gain.gain.linearRampToValueAtTime(0.14, now + 0.035);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + 0.02);
        osc.stop(now + 0.22);
        break;
      }
      case 'promote': {
        const notes = [440, 554.37, 659.25];
        notes.forEach((f, idx) => {
          const t = now + idx * 0.055;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(f, t);
          gain.gain.setValueAtTime(0.001, t);
          gain.gain.linearRampToValueAtTime(0.13, t + 0.01);
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t);
          osc.stop(t + 0.18);
        });
        break;
      }
      case 'premove':
        this.playWoodTap(ctx, now, 340, 0.12, 0.04);
        break;
      case 'brilliant': {
        // Subtle anticipation swell while piece hovers (0ms -> 520ms)
        const riseOsc = ctx.createOscillator();
        const riseGain = ctx.createGain();
        riseOsc.type = 'sine';
        riseOsc.frequency.setValueAtTime(293.66, now);
        riseOsc.frequency.exponentialRampToValueAtTime(587.33, now + 0.51);
        riseGain.gain.setValueAtTime(0.001, now);
        riseGain.gain.linearRampToValueAtTime(0.045, now + 0.44);
        riseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.53);
        riseOsc.connect(riseGain);
        riseGain.connect(ctx.destination);
        riseOsc.start(now);
        riseOsc.stop(now + 0.54);

        // Deep bass impact + wood slam right at piece landing (530ms)
        const impact = now + 0.53;
        this.playWoodTap(ctx, impact, 190, 0.34, 0.09);

        const sub = ctx.createOscillator();
        const subGain = ctx.createGain();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(118, impact);
        sub.frequency.exponentialRampToValueAtTime(42, impact + 0.36);
        subGain.gain.setValueAtTime(0.001, impact);
        subGain.gain.linearRampToValueAtTime(0.26, impact + 0.012);
        subGain.gain.exponentialRampToValueAtTime(0.001, impact + 0.42);
        sub.connect(subGain);
        subGain.connect(ctx.destination);
        sub.start(impact);
        sub.stop(impact + 0.44);

        // Shimmering Brilliant crystalline chord bursting with the teal wave
        const chord = [587.33, 739.99, 880, 1174.66, 1318.51];
        chord.forEach((f, idx) => {
          const t = impact + idx * 0.032;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = idx < 2 ? 'triangle' : 'sine';
          osc.frequency.setValueAtTime(f, t);
          gain.gain.setValueAtTime(0.001, t);
          gain.gain.linearRampToValueAtTime(0.075, t + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.48);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t);
          osc.stop(t + 0.5);
        });
        break;
      }
      case 'gameOver': {
        const notes = [261.63, 329.63, 392.0, 523.25];
        notes.forEach((f, idx) => {
          const t = now + idx * 0.07;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(f, t);
          gain.gain.setValueAtTime(0.001, t);
          gain.gain.linearRampToValueAtTime(0.11, t + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t);
          osc.stop(t + 0.48);
        });
        break;
      }
      case 'illegal':
        this.playWoodTap(ctx, now, 110, 0.14, 0.08);
        break;
    }
  }
}

export const soundEngine = new ChessSoundEngine();
