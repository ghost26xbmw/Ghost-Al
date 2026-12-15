import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  FileAudio,
  ImagePlus,
  Music,
  Play,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AuthRequiredError, authorizedFetch } from '../lib/apiClient';
import { compressImageFile, triggerHaptic } from '../lib/clientUtils';
import {
  clampComposition,
  renderCompositionToWavBytes,
  type MusicComposition,
} from '../utils/musicSynth';

interface MusicStudioProps {
  isSignedIn: boolean;
  onRequireAuth?: () => void;
}

interface SavedTrack {
  id: string;
  title: string;
  composition: MusicComposition;
  createdAt: number;
}

const GENRES = [
  'Synthwave',
  'Ambient Chill',
  'Lo-Fi Beats',
  'Cinematic Score',
  'Cyberpunk Bass',
  'Minimal Techno',
];

const MOODS = [
  'Mysterious Nocturne',
  'Euphoric Sunrise',
  'Focused Flow',
  'High-Energy Pursuit',
  'Deep Space Drift',
];

export const MusicStudio: React.FC<MusicStudioProps> = ({ isSignedIn, onRequireAuth }) => {
  const [prompt, setPrompt] = useState('');
  const [genre, setGenre] = useState(GENRES[0]);
  const [mood, setMood] = useState(MOODS[0]);
  const [bpm, setBpm] = useState(112);
  const [durationSec, setDurationSec] = useState(16);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [refImagePreview, setRefImagePreview] = useState<string | null>(null);
  const [refImageMime, setRefImageMime] = useState<string>('image/jpeg');

  const [composition, setComposition] = useState<MusicComposition | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [savedTracks, setSavedTracks] = useState<SavedTrack[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  // Clean up object URLs on change/unmount
  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  // Load saved music compositions from SQL workspace when signed in
  useEffect(() => {
    if (!isSignedIn) return;
    let cancelled = false;
    authorizedFetch('/api/sql/creations?kind=music')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { creations?: Array<{ id: string; title: string; payload?: unknown; createdAt?: string }> } | null) => {
        if (cancelled || !data?.creations) return;
        const parsed: SavedTrack[] = data.creations
          .filter((c) => c.payload && typeof c.payload === 'object')
          .map((c) => ({
            id: c.id,
            title: c.title,
            composition: clampComposition(c.payload as Partial<MusicComposition>),
            createdAt: c.createdAt ? new Date(c.createdAt).getTime() : Date.now(),
          }));
        setSavedTracks(parsed);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isSignedIn]);

  const buildAudioUrlFromComp = (comp: MusicComposition, durSec: number) => {
    const wavBytes = renderCompositionToWavBytes(comp, durSec);
    const wavCopy = new Uint8Array(wavBytes.length);
    wavCopy.set(wavBytes);
    const blob = new Blob([wavCopy], { type: 'audio/wav' });
    return URL.createObjectURL(blob);
  };

  const handleUploadInspirationImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      setRefImagePreview(compressed.previewUrl);
      setRefImageMime(compressed.mimeType);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to read inspiration image.');
    }
  };

  const handleCompose = async () => {
    if (!prompt.trim() && !refImagePreview) {
      setErrorMsg('Describe the mood, instruments, or upload a cover image to compose.');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    triggerHaptic(12);

    try {
      const res = await authorizedFetch('/api/studio/music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: prompt.trim() || 'Atmospheric nocturnal synth arrangement inspired by this visual',
          genre,
          mood,
          bpm,
          referenceImageBase64: refImagePreview || '',
          referenceMime: refImageMime,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Music composition failed.');
      }

      const comp = clampComposition(data.composition || data);
      const nextUrl = buildAudioUrlFromComp(comp, durationSec);
      setComposition(comp);
      setAudioUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });

      const localEntry: SavedTrack = {
        id: `mus_${Date.now()}`,
        title: comp.title,
        composition: comp,
        createdAt: Date.now(),
      };
      setSavedTracks((prev) => [localEntry, ...prev.slice(0, 11)]);

      if (isSignedIn) {
        void authorizedFetch('/api/sql/creations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind: 'music',
            title: comp.title,
            prompt: prompt.trim() || `${genre} · ${mood}`,
            payload: comp,
          }),
        }).catch(() => {});
      }
    } catch (err) {
      if (err instanceof AuthRequiredError) onRequireAuth?.();
      setErrorMsg(err instanceof Error ? err.message : 'Unable to synthesize composition.');
    } finally {
      setLoading(false);
    }
  };

  const handleLoadTrack = (track: SavedTrack) => {
    const nextUrl = buildAudioUrlFromComp(track.composition, durationSec);
    setComposition(track.composition);
    setAudioUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return nextUrl;
    });
  };

  const handleDeleteTrack = async (id: string) => {
    setSavedTracks((prev) => prev.filter((t) => t.id !== id));
    if (isSignedIn) {
      await authorizedFetch(`/api/sql/creations/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }
  };

  const handleDownloadWav = () => {
    if (!audioUrl || !composition) return;
    const a = document.createElement('a');
    a.href = audioUrl;
    a.download = `${composition.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.wav`;
    a.click();
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 overflow-y-auto px-4 py-6 md:px-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#EDEDF5]">Music Studio</h1>
        <p className="mt-1 text-sm text-[#9A9AB0]">
          Compose original arrangements, chord progressions, lyrics, and stereo WAV tracks with AI synthesis.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Controls Column */}
        <div className="space-y-4 rounded-3xl border border-[#24242F] bg-[#14141C] p-5 lg:col-span-5">
          <div>
            <label htmlFor="music-prompt" className="text-xs font-medium text-[#9A9AB0]">
              Track Concept & Instrumentation
            </label>
            <textarea
              id="music-prompt"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Warm analog synth arpeggios, crisp electronic drums, hypnotic minor baseline..."
              className="mt-1.5 w-full rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3 text-sm text-[#EDEDF5] placeholder-[#9A9AB0] focus:border-cyan-400 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="music-genre" className="text-xs font-medium text-[#9A9AB0]">
                Genre
              </label>
              <select
                id="music-genre"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5]"
              >
                {GENRES.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="music-mood" className="text-xs font-medium text-[#9A9AB0]">
                Mood
              </label>
              <select
                id="music-mood"
                value={mood}
                onChange={(e) => setMood(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5]"
              >
                {MOODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="flex justify-between text-xs text-[#9A9AB0]">
                <label htmlFor="music-bpm">Tempo</label>
                <span className="font-mono text-cyan-300 tabular-nums">{bpm} BPM</span>
              </div>
              <input
                id="music-bpm"
                type="range"
                min={65}
                max={165}
                value={bpm}
                onChange={(e) => setBpm(Number(e.target.value))}
                className="mt-2 w-full accent-cyan-400"
              />
            </div>
            <div>
              <label htmlFor="music-dur" className="text-xs text-[#9A9AB0]">
                Duration
              </label>
              <select
                id="music-dur"
                value={durationSec}
                onChange={(e) => setDurationSec(Number(e.target.value))}
                className="mt-1 min-h-[40px] w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5]"
              >
                <option value={12}>12 seconds</option>
                <option value={16}>16 seconds</option>
                <option value={24}>24 seconds</option>
              </select>
            </div>
          </div>

          {/* Optional Image-to-Music Reference */}
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#9A9AB0]">
                Cover Art Inspiration (Optional)
              </span>
              {refImagePreview && (
                <button
                  type="button"
                  onClick={() => setRefImagePreview(null)}
                  className="text-xs text-rose-300 hover:underline"
                >
                  Clear
                </button>
              )}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleUploadInspirationImage}
              className="hidden"
            />
            {refImagePreview ? (
              <img
                src={refImagePreview}
                alt="Music inspiration preview"
                className="mt-2 h-24 w-full rounded-2xl border border-[#24242F] object-cover"
              />
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-1.5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-[#24242F] bg-[#0A0A0F] text-xs font-medium text-[#9A9AB0] hover:border-cyan-400/50 hover:text-[#EDEDF5]"
              >
                <ImagePlus className="h-4 w-4" />
                <span>Compose from image mood</span>
              </button>
            )}
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200"
            >
              {errorMsg}
            </div>
          )}

          <button
            type="button"
            disabled={loading}
            onClick={() => void handleCompose()}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl ghost-gradient px-5 text-sm font-semibold text-white ghost-glow transition-transform active:scale-[0.98] disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4" />
            <span>{loading ? 'Composing & Synthesizing...' : 'Compose Track'}</span>
          </button>
        </div>

        {/* Player & Score Column */}
        <div className="space-y-4 rounded-3xl border border-[#24242F] bg-[#14141C] p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#EDEDF5]">
                {composition ? composition.title : 'Audio Synthesizer Deck'}
              </h2>
              {composition && (
                <div className="mt-0.5 text-xs text-[#9A9AB0]">
                  {composition.genre} · {composition.musicalKey} · {composition.bpm} BPM · {composition.mood}
                </div>
              )}
            </div>
            {audioUrl && (
              <button
                type="button"
                onClick={handleDownloadWav}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#24242F] bg-[#1A1A24] px-3.5 text-xs font-medium text-cyan-300 hover:border-cyan-400/50"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download WAV</span>
              </button>
            )}
          </div>

          {audioUrl && composition ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-4">
                <audio
                  ref={audioRef}
                  controls
                  src={audioUrl}
                  data-testid="music-audio-player"
                  className="w-full"
                />
              </div>

              {/* Chord Progression */}
              <div>
                <div className="mb-2 text-xs font-medium text-[#9A9AB0]">Chord Progression</div>
                <div className="grid grid-cols-4 gap-2">
                  {composition.chords.map((chord, idx) => (
                    <div
                      key={`${chord}-${idx}`}
                      className="rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 py-2.5 text-center font-mono text-sm font-semibold text-cyan-300"
                    >
                      {chord}
                    </div>
                  ))}
                </div>
              </div>

              {/* Melody Piano-Roll Bars */}
              <div>
                <div className="mb-2 text-xs font-medium text-[#9A9AB0]">
                  Lead Synth Pattern ({composition.drumStyle} kit)
                </div>
                <div className="flex h-24 items-end gap-1.5 rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3">
                  {composition.melodyMidi.map((midi, idx) => {
                    const pct = Math.min(100, Math.max(18, ((midi - 48) / 42) * 100));
                    return (
                      <div
                        key={idx}
                        style={{ height: `${pct}%` }}
                        title={`MIDI ${midi}`}
                        className="flex-1 rounded-t-md bg-gradient-to-t from-violet-600 to-cyan-400"
                      />
                    );
                  })}
                </div>
              </div>

              {/* Lyrics */}
              <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-4">
                <div className="mb-1.5 text-xs font-medium text-[#9A9AB0]">
                  Lyrics & Arrangement Notes
                </div>
                <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#EDEDF5]">
                  {composition.lyrics}
                </pre>
              </div>
            </div>
          ) : (
            <div className="flex aspect-video flex-col items-center justify-center rounded-2xl border border-dashed border-[#24242F] bg-[#0A0A0F] p-6 text-center">
              <FileAudio className="h-9 w-9 text-[#9A9AB0]" />
              <p className="mt-3 text-sm text-[#EDEDF5]">
                Enter a track concept and click Compose Track
              </p>
              <p className="mt-1 text-xs text-[#9A9AB0]">
                Generates a stereo 16-bit WAV audio file ready to play and download offline.
              </p>
            </div>
          )}

          {savedTracks.length > 0 && (
            <div className="border-t border-[#24242F] pt-4">
              <h3 className="text-xs font-medium text-[#9A9AB0]">Recent Compositions</h3>
              <div className="mt-2 space-y-2">
                {savedTracks.map((tr) => (
                  <div
                    key={tr.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 py-2"
                  >
                    <button
                      type="button"
                      onClick={() => handleLoadTrack(tr)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <Play className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-[#EDEDF5]">
                          {tr.title}
                        </div>
                        <div className="text-[11px] text-[#9A9AB0]">
                          {tr.composition.genre} · {tr.composition.bpm} BPM
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete composition ${tr.title}`}
                      onClick={() => void handleDeleteTrack(tr.id)}
                      className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg text-[#9A9AB0] hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Subtle footer attribution for synthesizer capability */}
      <div className="flex items-center gap-2 text-xs text-[#9A9AB0]">
        <Music className="h-3.5 w-3.5 text-violet-400" />
        <span>Deterministic stereo PCM audio engine with zero external asset dependencies.</span>
      </div>
    </div>
  );
};
