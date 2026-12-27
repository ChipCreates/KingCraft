// Hybrid physical-modeling Web Audio chess sound synthesis (zero external audio files).
// Layers bandpass-filtered noise impulses with damped woody body resonance for tactile piece placement.

let audioCtx: AudioContext | null = null;
let cachedNoiseBuffer: AudioBuffer | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
    cachedNoiseBuffer = null;
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (cachedNoiseBuffer && cachedNoiseBuffer.sampleRate === ctx.sampleRate) {
    return cachedNoiseBuffer;
  }
  const length = Math.max(1, Math.floor(ctx.sampleRate * 0.06));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  // Deterministic PRNG noise so audio synthesis stays pure and repeatable
  let seed = 0x12345678;
  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const raw = (seed / 0xffffffff) * 2 - 1;
    // Slight exponential decay baked into impulse buffer
    const env = Math.exp(-i / (ctx.sampleRate * 0.014));
    data[i] = raw * env;
  }
  cachedNoiseBuffer = buffer;
  return buffer;
}

interface WoodKnockSpec {
  noiseFreq: number;
  noiseQ: number;
  noiseGain: number;
  noiseDur: number;
  bodyFreqStart: number;
  bodyFreqEnd: number;
  bodyGain: number;
  bodyDur: number;
}

function playWoodKnock(ctx: AudioContext, start: number, spec: WoodKnockSpec): void {
  // 1. Crisp hardwood contact transient (bandpass-filtered noise impulse)
  const noiseSrc = ctx.createBufferSource();
  noiseSrc.buffer = getNoiseBuffer(ctx);

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(spec.noiseFreq, start);
  filter.Q.setValueAtTime(spec.noiseQ, start);

  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0.0001, start);
  noiseGain.gain.linearRampToValueAtTime(spec.noiseGain, start + 0.002);
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, start + spec.noiseDur);

  noiseSrc.connect(filter);
  filter.connect(noiseGain);
  noiseGain.connect(ctx.destination);
  noiseSrc.start(start);
  noiseSrc.stop(start + spec.noiseDur + 0.01);

  // 2. Damped low-mid board resonance (pitch-dropping sine/triangle body)
  const osc = ctx.createOscillator();
  const bodyGain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(spec.bodyFreqStart, start);
  osc.frequency.exponentialRampToValueAtTime(spec.bodyFreqEnd, start + spec.bodyDur);

  bodyGain.gain.setValueAtTime(0.0001, start);
  bodyGain.gain.linearRampToValueAtTime(spec.bodyGain, start + 0.003);
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, start + spec.bodyDur);

  osc.connect(bodyGain);
  bodyGain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + spec.bodyDur + 0.015);
}

function playChime(
  ctx: AudioContext,
  start: number,
  freq: number,
  dur: number,
  gainPeak: number,
  type: OscillatorType = 'sine'
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(gainPeak, start + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + dur + 0.015);
}

export type ChessSound = 'move' | 'capture' | 'check' | 'castle' | 'game-end';

export function playChessSound(kind: ChessSound, enabled: boolean): void {
  if (!enabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;

  if (kind === 'move') {
    playWoodKnock(ctx, now, {
      noiseFreq: 1180,
      noiseQ: 1.8,
      noiseGain: 0.22,
      noiseDur: 0.022,
      bodyFreqStart: 195,
      bodyFreqEnd: 105,
      bodyGain: 0.14,
      bodyDur: 0.052,
    });
  } else if (kind === 'capture') {
    // Crisp piece-on-piece clack followed 16ms later by firm landing thud
    playWoodKnock(ctx, now, {
      noiseFreq: 1750,
      noiseQ: 2.2,
      noiseGain: 0.26,
      noiseDur: 0.018,
      bodyFreqStart: 250,
      bodyFreqEnd: 145,
      bodyGain: 0.11,
      bodyDur: 0.038,
    });
    playWoodKnock(ctx, now + 0.016, {
      noiseFreq: 960,
      noiseQ: 1.5,
      noiseGain: 0.24,
      noiseDur: 0.026,
      bodyFreqStart: 165,
      bodyFreqEnd: 88,
      bodyGain: 0.17,
      bodyDur: 0.068,
    });
  } else if (kind === 'castle') {
    // Twin staggered wooden placements (king then rook)
    playWoodKnock(ctx, now, {
      noiseFreq: 1120,
      noiseQ: 1.8,
      noiseGain: 0.2,
      noiseDur: 0.022,
      bodyFreqStart: 185,
      bodyFreqEnd: 100,
      bodyGain: 0.13,
      bodyDur: 0.048,
    });
    playWoodKnock(ctx, now + 0.088, {
      noiseFreq: 1320,
      noiseQ: 1.9,
      noiseGain: 0.21,
      noiseDur: 0.022,
      bodyFreqStart: 215,
      bodyFreqEnd: 118,
      bodyGain: 0.13,
      bodyDur: 0.052,
    });
  } else if (kind === 'check') {
    // Crisp wooden placement + resonant alert chime
    playWoodKnock(ctx, now, {
      noiseFreq: 1350,
      noiseQ: 1.9,
      noiseGain: 0.22,
      noiseDur: 0.022,
      bodyFreqStart: 210,
      bodyFreqEnd: 115,
      bodyGain: 0.13,
      bodyDur: 0.05,
    });
    playChime(ctx, now + 0.015, 587.33, 0.15, 0.085, 'sine');
    playChime(ctx, now + 0.065, 880, 0.17, 0.065, 'sine');
  } else if (kind === 'game-end') {
    playWoodKnock(ctx, now, {
      noiseFreq: 1050,
      noiseQ: 1.6,
      noiseGain: 0.16,
      noiseDur: 0.024,
      bodyFreqStart: 175,
      bodyFreqEnd: 95,
      bodyGain: 0.11,
      bodyDur: 0.055,
    });
    playChime(ctx, now + 0.02, 392, 0.22, 0.075, 'sine');
    playChime(ctx, now + 0.13, 493.88, 0.24, 0.075, 'sine');
    playChime(ctx, now + 0.24, 587.33, 0.34, 0.085, 'sine');
  }
}
