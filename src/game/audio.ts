class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted: boolean = false;
  private noiseBuffer: AudioBuffer | null = null;

  constructor() {
    try {
      this.muted = localStorage.getItem('soul_brawl_muted') === '1';
    } catch {
      this.muted = false;
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(val: boolean): void {
    this.muted = val;
    try {
      localStorage.setItem('soul_brawl_muted', val ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private getContext(): AudioContext | null {
    if (this.muted) return null;
    this.unlock();
    return this.ctx;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }
    const len = ctx.sampleRate * 0.5;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    delay = 0
  ): void {
    const ctx = this.getContext();
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t + duration);
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }

  private playNoise(
    duration: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    volume: number,
    delay = 0
  ): void {
    const ctx = this.getContext();
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freqStart, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(t);
    src.stop(t + duration + 0.02);
  }

  public playWhoosh(pitch = 1.0): void {
    this.playNoise(0.11, 'bandpass', 900 * pitch, 240 * pitch, 0.14);
  }

  public playJump(): void {
    this.playTone(170, 420, 0.13, 'triangle', 0.12);
  }

  public playLand(): void {
    this.playTone(110, 45, 0.09, 'sine', 0.16);
  }

  public playHitLight(): void {
    this.playTone(230, 68, 0.09, 'triangle', 0.25);
    this.playNoise(0.07, 'bandpass', 1400, 450, 0.22);
  }

  public playHitHeavy(): void {
    this.playTone(170, 38, 0.19, 'sawtooth', 0.28);
    this.playTone(95, 32, 0.22, 'sine', 0.32);
    this.playNoise(0.14, 'lowpass', 1800, 220, 0.28);
  }

  public playHitSlash(): void {
    this.playNoise(0.14, 'highpass', 2600, 900, 0.24);
    this.playTone(880, 240, 0.13, 'sawtooth', 0.18);
  }

  public playHitBat(): void {
    this.playTone(620, 190, 0.16, 'triangle', 0.28);
    this.playTone(1240, 410, 0.12, 'sine', 0.18);
    this.playNoise(0.1, 'bandpass', 2100, 600, 0.22);
  }

  public playBlock(): void {
    this.playTone(980, 520, 0.08, 'square', 0.12);
    this.playTone(1420, 740, 0.09, 'triangle', 0.12);
  }

  public playGuardBreak(): void {
    this.playNoise(0.28, 'highpass', 3200, 500, 0.3);
    this.playTone(720, 120, 0.26, 'sawtooth', 0.24);
    this.playTone(360, 75, 0.28, 'square', 0.18, 0.03);
  }

  public playWallBounce(): void {
    this.playTone(135, 36, 0.22, 'sine', 0.34);
    this.playNoise(0.16, 'lowpass', 900, 160, 0.28);
  }

  public playUkemi(): void {
    this.playTone(340, 720, 0.12, 'sine', 0.14);
    this.playNoise(0.1, 'bandpass', 1800, 700, 0.12);
  }

  public playPickup(): void {
    this.playTone(440, 680, 0.09, 'triangle', 0.14);
  }

  public playThrow(): void {
    this.playNoise(0.13, 'bandpass', 1200, 320, 0.18);
    this.playTone(310, 150, 0.11, 'triangle', 0.12);
  }

  public playDrink(): void {
    this.playTone(480, 760, 0.12, 'sine', 0.16, 0);
    this.playTone(640, 980, 0.14, 'sine', 0.16, 0.08);
  }

  public playSkill(element: 'blaze' | 'frost' | 'zephyr' | 'titan'): void {
    if (element === 'blaze') {
      this.playNoise(0.24, 'bandpass', 700, 180, 0.26);
      this.playTone(220, 90, 0.22, 'sawtooth', 0.18);
    } else if (element === 'frost') {
      this.playTone(1250, 580, 0.2, 'sine', 0.18);
      this.playTone(1860, 940, 0.16, 'triangle', 0.14, 0.03);
      this.playNoise(0.16, 'highpass', 3000, 1400, 0.14);
    } else if (element === 'zephyr') {
      this.playNoise(0.2, 'bandpass', 2400, 650, 0.24);
      this.playTone(760, 320, 0.18, 'triangle', 0.16);
    } else {
      this.playTone(130, 34, 0.28, 'sawtooth', 0.28);
      this.playNoise(0.22, 'lowpass', 720, 120, 0.28);
    }
  }

  public playKO(): void {
    this.playTone(160, 28, 0.55, 'sawtooth', 0.32);
    this.playTone(88, 24, 0.65, 'sine', 0.36);
    this.playNoise(0.38, 'lowpass', 1400, 140, 0.3);
  }

  public playWaveClear(): void {
    this.playTone(440, 440, 0.12, 'triangle', 0.16, 0);
    this.playTone(554.37, 554.37, 0.12, 'triangle', 0.16, 0.1);
    this.playTone(659.25, 659.25, 0.15, 'triangle', 0.18, 0.2);
    this.playTone(880, 880, 0.3, 'triangle', 0.2, 0.32);
  }

  public playUiClick(): void {
    this.playTone(580, 420, 0.05, 'triangle', 0.09);
  }
}

export const soundEngine = new SoundEngine();
