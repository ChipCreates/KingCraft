// Lightweight Web Audio API synthesized chess sound cues (zero external audio files).

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export type ChessSound = 'move' | 'capture' | 'check' | 'castle' | 'game-end';

export function playChessSound(kind: ChessSound, enabled: boolean): void {
  if (!enabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;

  const tone = (freq: number, start: number, dur: number, gainPeak: number, type: OscillatorType = 'triangle') => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(gainPeak, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + dur + 0.01);
  };

  if (kind === 'move') {
    tone(240, now, 0.06, 0.09, 'triangle');
    tone(160, now + 0.01, 0.045, 0.05, 'sine');
  } else if (kind === 'capture') {
    tone(185, now, 0.085, 0.14, 'triangle');
    tone(110, now + 0.012, 0.075, 0.1, 'sine');
  } else if (kind === 'castle') {
    tone(240, now, 0.055, 0.08, 'triangle');
    tone(290, now + 0.075, 0.06, 0.08, 'triangle');
  } else if (kind === 'check') {
    tone(520, now, 0.11, 0.1, 'sine');
    tone(660, now + 0.065, 0.12, 0.08, 'sine');
  } else if (kind === 'game-end') {
    tone(392, now, 0.18, 0.08, 'sine');
    tone(493.88, now + 0.11, 0.2, 0.08, 'sine');
    tone(587.33, now + 0.22, 0.28, 0.09, 'sine');
  }
}
