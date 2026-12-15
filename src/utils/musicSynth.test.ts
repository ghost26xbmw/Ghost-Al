import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampComposition,
  midiToFrequency,
  renderCompositionToWavBytes,
} from './musicSynth.ts';

test('midiToFrequency and clampComposition produce valid bounded audio synthesis values', () => {
  assert.ok(Math.abs(midiToFrequency(69) - 440) < 0.001);
  assert.ok(Math.abs(midiToFrequency(57) - 220) < 0.001);

  const clamped = clampComposition({
    bpm: 999,
    melodyMidi: [10, 120, 64, 67],
    bassMidi: [5, 80, 40, 43],
    drumStyle: 'cyber',
  });
  assert.equal(clamped.bpm, 176);
  assert.ok(clamped.melodyMidi.every((n) => n >= 48 && n <= 96));
  assert.ok(clamped.bassMidi.every((n) => n >= 28 && n <= 60));
});

test('renderCompositionToWavBytes emits a valid RIFF WAVE stereo 16-bit buffer', () => {
  const wav = renderCompositionToWavBytes(
    {
      title: 'Midnight Velocity',
      bpm: 120,
      melodyMidi: [69, 72, 76, 79],
      bassMidi: [45, 45, 48, 43],
    },
    2,
    11025
  );

  assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), 'RIFF');
  assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), 'WAVE');
  assert.equal(wav.byteLength, 44 + 2 * 11025 * 2 * 2);
});
