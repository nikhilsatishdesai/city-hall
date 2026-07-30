/**
 * Audio.
 *
 * A small synthesised ambience layer built with the Web Audio API — no asset
 * downloads, and nothing the game requires you to hear. A filtered noise bed
 * stands in for city traffic and rain, a low oscillator for industrial hum, and
 * short tones for sirens and alerts.
 */
import type { Weather } from '@/simulation/types';

export interface AudioLevels {
  master: number;
  ambience: number;
  effects: number;
  muted: boolean;
}

interface Layer {
  gain: GainNode;
  source: AudioNode;
}

class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private ambienceGain: GainNode | null = null;
  private effectsGain: GainNode | null = null;
  private traffic: Layer | null = null;
  private rain: Layer | null = null;
  private hum: Layer | null = null;
  private levels: AudioLevels = { master: 0.7, ambience: 0.5, effects: 0.7, muted: true };
  private started = false;

  /** Web Audio needs a user gesture, so this is called from the first click. */
  start(): void {
    if (this.started || this.levels.muted) return;
    try {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.masterGain = this.ctx.createGain();
      this.masterGain.connect(this.ctx.destination);
      this.ambienceGain = this.ctx.createGain();
      this.ambienceGain.connect(this.masterGain);
      this.effectsGain = this.ctx.createGain();
      this.effectsGain.connect(this.masterGain);

      this.traffic = this.createNoiseLayer(420, 'lowpass', 0.05);
      this.rain = this.createNoiseLayer(2600, 'highpass', 0);
      this.hum = this.createHumLayer();
      this.started = true;
      this.applyLevels();
    } catch {
      // Audio is entirely optional; a failure here is silently ignored.
      this.started = false;
    }
  }

  private createNoiseLayer(frequency: number, type: BiquadFilterType, initialGain: number): Layer | null {
    if (!this.ctx || !this.ambienceGain) return null;
    // Two seconds of looping pink-ish noise.
    const length = this.ctx.sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    const gain = this.ctx.createGain();
    gain.gain.value = initialGain;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.ambienceGain);
    source.start();
    return { gain, source };
  }

  private createHumLayer(): Layer | null {
    if (!this.ctx || !this.ambienceGain) return null;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = 62;
    const gain = this.ctx.createGain();
    gain.gain.value = 0.012;
    osc.connect(gain);
    gain.connect(this.ambienceGain);
    osc.start();
    return { gain, source: osc };
  }

  setLevels(levels: AudioLevels): void {
    this.levels = levels;
    if (levels.muted) {
      this.suspend();
      return;
    }
    if (!this.started) this.start();
    void this.ctx?.resume();
    this.applyLevels();
  }

  private applyLevels(): void {
    if (!this.masterGain || !this.ambienceGain || !this.effectsGain) return;
    this.masterGain.gain.value = this.levels.muted ? 0 : this.levels.master;
    this.ambienceGain.gain.value = this.levels.ambience;
    this.effectsGain.gain.value = this.levels.effects;
  }

  private suspend(): void {
    if (this.masterGain) this.masterGain.gain.value = 0;
    void this.ctx?.suspend();
  }

  /** Ambience follows the weather and how busy the city is. */
  update(weather: Weather, activity: number, night: number): void {
    if (!this.started || !this.ctx || this.levels.muted) return;
    const now = this.ctx.currentTime;
    const ramp = 1.5;
    if (this.traffic) {
      // Quieter at night, louder when the city is busy.
      const target = 0.02 + activity * 0.05 * (1 - night * 0.55);
      this.traffic.gain.gain.linearRampToValueAtTime(target, now + ramp);
    }
    if (this.rain) {
      const wet = weather === 'heavy_rain' ? 0.06 : weather === 'storm' ? 0.09 : 0;
      this.rain.gain.gain.linearRampToValueAtTime(wet, now + ramp);
    }
    if (this.hum) {
      this.hum.gain.gain.linearRampToValueAtTime(0.008 + activity * 0.01, now + ramp);
    }
  }

  /** A short two-tone siren, used when emergency units are dispatched. */
  siren(): void {
    this.tone([740, 590, 740], 0.16, 'square', 0.055);
  }

  /** A soft alert for a new incident. */
  alert(urgent: boolean): void {
    if (urgent) this.tone([520, 400, 520, 400], 0.13, 'triangle', 0.07);
    else this.tone([660, 880], 0.11, 'sine', 0.05);
  }

  /** A pleasant confirmation for a completed repair or upgrade. */
  confirm(): void {
    this.tone([620, 780, 930], 0.1, 'sine', 0.045);
  }

  private tone(
    frequencies: number[],
    step: number,
    type: OscillatorType,
    volume: number,
  ): void {
    if (!this.started || !this.ctx || !this.effectsGain || this.levels.muted) return;
    const now = this.ctx.currentTime;
    frequencies.forEach((frequency, i) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = type;
      osc.frequency.value = frequency;
      const start = now + i * step;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(volume, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + step * 0.95);
      osc.connect(gain);
      gain.connect(this.effectsGain!);
      osc.start(start);
      osc.stop(start + step);
    });
  }
}

export const audio = new AudioEngine();
