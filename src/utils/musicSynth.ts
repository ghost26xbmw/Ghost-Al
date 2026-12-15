export interface MusicComposition {
  title: string;
  genre: string;
  mood: string;
  bpm: number;
  musicalKey: string;
  chords: string[];
  melodyMidi: number[];
  bassMidi: number[];
  drumStyle: 'cyber' | 'lofi' | 'ambient' | 'cinematic';
  lyrics: string;
}

export function midiToFrequency(midi: number): number {
  const clamped = Math.min(108, Math.max(24, midi));
  return 440 * Math.pow(2, (clamped - 69) / 12);
}

export function clampComposition(raw: Partial<MusicComposition>): MusicComposition {
  const bpm = Number.isFinite(raw.bpm)
    ? Math.min(176, Math.max(62, Math.round(raw.bpm!)))
    : 110;
  const chords =
    Array.isArray(raw.chords) && raw.chords.length > 0
      ? raw.chords.slice(0, 8).map((c) => String(c).slice(0, 16))
      : ['Am7', 'Fmaj7', 'C', 'G'];
  const melodyMidi =
    Array.isArray(raw.melodyMidi) && raw.melodyMidi.length >= 4
      ? raw.melodyMidi.slice(0, 16).map((n) => Math.min(96, Math.max(48, Math.round(Number(n) || 69))))
      : [69, 72, 76, 74, 72, 69, 67, 72];
  const bassMidi =
    Array.isArray(raw.bassMidi) && raw.bassMidi.length >= 4
      ? raw.bassMidi.slice(0, 8).map((n) => Math.min(60, Math.max(28, Math.round(Number(n) || 45))))
      : [45, 41, 48, 43];
  const drumStyle =
    raw.drumStyle === 'lofi' ||
    raw.drumStyle === 'ambient' ||
    raw.drumStyle === 'cinematic'
      ? raw.drumStyle
      : 'cyber';

  return {
    title: String(raw.title || 'Phantom Echoes').slice(0, 80),
    genre: String(raw.genre || 'Electronic Synth').slice(0, 50),
    mood: String(raw.mood || 'Atmospheric').slice(0, 50),
    bpm,
    musicalKey: String(raw.musicalKey || 'A Minor').slice(0, 32),
    chords,
    melodyMidi,
    bassMidi,
    drumStyle,
    lyrics: String(raw.lyrics || '[Instrumental]').slice(0, 4000),
  };
}

/**
 * Renders a stereo 16-bit PCM WAV buffer from an AI composition blueprint.
 * Runs deterministically in both Node (tests) and browser (Blob URL playback/download).
 */
export function renderCompositionToWavBytes(
  compInput: Partial<MusicComposition>,
  durationSec = 16,
  sampleRate = 22050
): Uint8Array {
  const comp = clampComposition(compInput);
  const totalSamples = Math.max(sampleRate, Math.floor(durationSec * sampleRate));
  const numChannels = 2;
  const bitsPerSample = 16;
  const dataByteLength = totalSamples * numChannels * (bitsPerSample / 8);
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  // Standard RIFF/WAVE header
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * (bitsPerSample / 8), true);
  view.setUint16(32, numChannels * (bitsPerSample / 8), true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataByteLength, true);

  const beatSec = 60 / comp.bpm;
  const eighthSec = beatSec / 2;
  const barSec = beatSec * 4;

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const stepIdx = Math.floor(t / eighthSec);
    const stepLocal = t - stepIdx * eighthSec;
    const barIdx = Math.floor(t / barSec);

    // Lead melody voice (soft warm synth)
    const melMidi = comp.melodyMidi[stepIdx % comp.melodyMidi.length];
    const melFreq = midiToFrequency(melMidi);
    const melEnv =
      Math.min(1, stepLocal / 0.018) * Math.exp(-stepLocal * (comp.drumStyle === 'ambient' ? 3.5 : 5.5));
    const melWave =
      (Math.sin(2 * Math.PI * melFreq * t) * 0.65 +
        Math.sin(2 * Math.PI * melFreq * 2 * t) * 0.22 +
        Math.sin(2 * Math.PI * melFreq * 0.5 * t) * 0.13) *
      melEnv *
      0.26;

    // Bass pulse voice
    const bassMidi = comp.bassMidi[barIdx % comp.bassMidi.length];
    const bassFreq = midiToFrequency(bassMidi);
    const beatLocal = t % beatSec;
    const bassEnv = Math.min(1, beatLocal / 0.015) * Math.exp(-beatLocal * 2.8);
    const bassWave =
      (Math.sin(2 * Math.PI * bassFreq * t) * 0.75 +
        Math.tanh(Math.sin(2 * Math.PI * bassFreq * t) * 1.8) * 0.25) *
      bassEnv *
      0.28;

    // Subtle fifth pad harmony
    const padFreq = midiToFrequency(bassMidi + 19);
    const padWave = Math.sin(2 * Math.PI * padFreq * t) * 0.07;

    // Rhythmic Kick & Hi-Hat percussion
    let drumSample = 0;
    if (comp.drumStyle !== 'ambient') {
      const kickEnv = Math.exp(-beatLocal * 22);
      const kickFreq = 46 + 90 * Math.exp(-beatLocal * 28);
      drumSample += Math.sin(2 * Math.PI * kickFreq * beatLocal) * kickEnv * 0.3;

      const hatLocal = stepLocal;
      if (stepIdx % 2 === 1) {
        const pseudoNoise = Math.sin(i * 12.9898) * 43758.5453;
        const white = (pseudoNoise - Math.floor(pseudoNoise)) * 2 - 1;
        drumSample += white * Math.exp(-hatLocal * 42) * 0.07;
      }
    }

    // Master fade-in/out to prevent clicks
    const masterFade =
      Math.min(1, t / 0.15) * Math.min(1, Math.max(0, (durationSec - t) / 0.45));
    const pan = 0.14 * Math.sin(t * 1.4);
    const left = Math.tanh((melWave * (1 - pan) + bassWave + padWave + drumSample) * masterFade);
    const right = Math.tanh((melWave * (1 + pan) + bassWave + padWave + drumSample) * masterFade);

    const sampleOffset = 44 + i * 4;
    view.setInt16(sampleOffset, Math.round(left * 32767), true);
    view.setInt16(sampleOffset + 2, Math.round(right * 32767), true);
  }

  return new Uint8Array(buffer);
}
