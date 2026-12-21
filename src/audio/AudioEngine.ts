import type { GameSettings, VolcanoPhase } from '@/core/types';
import type { SoundClass } from '@/world/materials';

/**
 * Procedural Web Audio soundscape & tactile sound effects for survivoors.
 * - Starts strictly after an allowed user gesture (respects autoplay policies).
 * - Zero external network requests or unlicensed audio files.
 * - Balanced master/ambient/effects buses, mute support, pause fade, and voice throttling.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private effectsGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private windSource: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  private rumbleOsc: OscillatorNode | null = null;
  private rumbleGain: GainNode | null = null;

  private rainGain: GainNode | null = null;
  private unlocked = false;

  private settings: GameSettings;
  private lastImpactTime = 0;
  private lastSteamTime = 0;

  constructor(settings: GameSettings) {
    this.settings = { ...settings };
  }

  /** Unlock audio cleanly on first pointer/keyboard interaction */
  unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      this.masterGain = ctx.createGain();
      this.ambientGain = ctx.createGain();
      this.effectsGain = ctx.createGain();

      this.ambientGain.connect(this.masterGain);
      this.effectsGain.connect(this.masterGain);
      this.masterGain.connect(ctx.destination);

      // Build reusable 2-second filtered noise buffer
      const sampleRate = ctx.sampleRate;
      const len = sampleRate * 2;
      const buf = ctx.createBuffer(1, len, sampleRate);
      const data = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        // Soft pink-ish smoothing
        last = (last + 0.04 * white) / 1.04;
        data[i] = last * 3.0;
      }
      this.noiseBuffer = buf;

      // Ambient nature wind / flowing river bed
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = buf;
      windSrc.loop = true;

      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 340;
      windFilter.Q.value = 0.8;

      const windGain = ctx.createGain();
      windGain.gain.value = 0.14;

      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(this.ambientGain);
      windSrc.start();

      this.windSource = windSrc;
      this.windFilter = windFilter;
      this.windGain = windGain;

      // Volcano low-frequency atmospheric rumble layer (volume driven by volcano phase)
      const rumbleOsc = ctx.createOscillator();
      rumbleOsc.type = 'triangle';
      rumbleOsc.frequency.value = 44;

      const rumbleFilter = ctx.createBiquadFilter();
      rumbleFilter.type = 'lowpass';
      rumbleFilter.frequency.value = 95;

      const rumbleGain = ctx.createGain();
      rumbleGain.gain.value = 0.0;

      rumbleOsc.connect(rumbleFilter);
      rumbleFilter.connect(rumbleGain);
      rumbleGain.connect(this.ambientGain);
      rumbleOsc.start();

      this.rumbleOsc = rumbleOsc;
      this.rumbleGain = rumbleGain;

      // Rain bed layer (fades in only when rain tool is active)
      const rainSrc = ctx.createBufferSource();
      rainSrc.buffer = buf;
      rainSrc.loop = true;
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'highpass';
      rainFilter.frequency.value = 1400;
      const rainGain = ctx.createGain();
      rainGain.gain.value = 0;
      rainSrc.connect(rainFilter);
      rainFilter.connect(rainGain);
      rainGain.connect(this.ambientGain);
      rainSrc.start();
      this.rainGain = rainGain;

      this.unlocked = true;
      this.applyMix(false, 'DORMANT', false);
    } catch {
      // Ignore if audio context cannot initialize (e.g. headless test browser)
    }
  }

  updateSettings(settings: GameSettings): void {
    this.settings = { ...settings };
    this.applyMix(false, 'DORMANT', false);
  }

  applyMix(paused: boolean, volcanoPhase: VolcanoPhase, rainActive: boolean): void {
    if (!this.ctx || !this.masterGain || !this.ambientGain || !this.effectsGain) return;
    const now = this.ctx.currentTime;

    const master = this.settings.muted ? 0 : this.settings.masterVolume;
    this.masterGain.gain.setTargetAtTime(master, now, 0.08);
    this.ambientGain.gain.setTargetAtTime(paused ? this.settings.ambientVolume * 0.22 : this.settings.ambientVolume, now, 0.15);
    this.effectsGain.gain.setTargetAtTime(this.settings.effectsVolume, now, 0.06);

    if (this.rumbleGain && this.windFilter && this.windGain) {
      const targetRumble =
        paused
          ? 0
          : volcanoPhase === 'ERUPTING'
          ? 0.32
          : volcanoPhase === 'UNREST'
          ? 0.14
          : volcanoPhase === 'FLOWING'
          ? 0.08
          : 0;
      this.rumbleGain.gain.setTargetAtTime(targetRumble, now, 0.25);

      const targetWindFreq = volcanoPhase === 'ERUPTING' ? 520 : rainActive ? 600 : 320;
      this.windFilter.frequency.setTargetAtTime(targetWindFreq, now, 0.3);
      this.windGain.gain.setTargetAtTime(volcanoPhase === 'ERUPTING' ? 0.22 : 0.13, now, 0.25);
    }

    if (this.rainGain) {
      this.rainGain.gain.setTargetAtTime(rainActive && !paused ? 0.16 : 0, now, 0.14);
    }
  }

  playImpact(soundClass: SoundClass, intensity = 0.7): void {
    if (!this.ctx || !this.effectsGain || !this.noiseBuffer || this.settings.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastImpactTime < 0.06) return;
    this.lastImpactTime = now;

    // Noise burst filtered by material character
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    const vol = Math.min(0.42, 0.14 + intensity * 0.26);

    if (soundClass === 'rock') {
      filter.type = 'bandpass';
      filter.frequency.value = 260 + Math.random() * 140;
      filter.Q.value = 1.6;
    } else if (soundClass === 'wood') {
      filter.type = 'bandpass';
      filter.frequency.value = 440 + Math.random() * 180;
      filter.Q.value = 2.8;
    } else if (soundClass === 'foliage') {
      filter.type = 'highpass';
      filter.frequency.value = 1100 + Math.random() * 400;
    } else {
      filter.type = 'lowpass';
      filter.frequency.value = 380 + Math.random() * 120;
    }

    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (soundClass === 'foliage' ? 0.14 : 0.28));

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.effectsGain);
    src.start(now, Math.random() * 1.2, 0.32);

    // Subtle low body thud for rock/dirt/wood
    if (soundClass !== 'foliage') {
      const osc = this.ctx.createOscillator();
      const oGain = this.ctx.createGain();
      osc.type = 'sine';
      const baseF = soundClass === 'rock' ? 92 : soundClass === 'wood' ? 145 : 74;
      osc.frequency.setValueAtTime(baseF * (0.9 + Math.random() * 0.2), now);
      osc.frequency.exponentialRampToValueAtTime(32, now + 0.18);
      oGain.gain.setValueAtTime(vol * 0.7, now);
      oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.20);
      osc.connect(oGain);
      oGain.connect(this.effectsGain);
      osc.start(now);
      osc.stop(now + 0.22);
    }
  }

  playWaterPlop(): void {
    if (!this.ctx || !this.effectsGain || this.settings.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    const startF = 320 + Math.random() * 90;
    osc.frequency.setValueAtTime(startF, now);
    osc.frequency.exponentialRampToValueAtTime(startF * 1.65, now + 0.09);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(gain);
    gain.connect(this.effectsGain);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  playSteamHiss(): void {
    if (!this.ctx || !this.effectsGain || !this.noiseBuffer || this.settings.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastSteamTime < 0.22) return;
    this.lastSteamTime = now;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 1800;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.effectsGain);
    src.start(now, Math.random(), 0.38);
  }

  playQuake(intensity = 0.7): void {
    if (!this.ctx || !this.effectsGain || !this.noiseBuffer || this.settings.muted) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(48, now);
    osc.frequency.exponentialRampToValueAtTime(26, now + 1.1);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 110;

    gain.gain.setValueAtTime(0.01, now);
    gain.gain.linearRampToValueAtTime(0.28 * intensity, now + 0.12);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.25);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.effectsGain);
    osc.start(now);
    osc.stop(now + 1.3);
  }

  playUiTap(): void {
    if (!this.ctx || !this.effectsGain || this.settings.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.045);
    gain.gain.setValueAtTime(0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(gain);
    gain.connect(this.effectsGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  dispose(): void {
    try {
      this.windSource?.stop();
      this.rumbleOsc?.stop();
      void this.ctx?.close();
    } catch {
      // Ignore shutdown errors
    }
    this.ctx = null;
    this.unlocked = false;
  }
}
