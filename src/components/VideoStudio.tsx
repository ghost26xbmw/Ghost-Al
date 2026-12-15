import React, { useEffect, useRef, useState } from 'react';
import { Bell, Download, Film, ImagePlus, Play, Plus, Square, Trash2, Wand2 } from 'lucide-react';
import type { StoryboardScene, VideoJob } from '../types/ghost';
import { AuthRequiredError, authorizedFetch } from '../lib/apiClient';
import { compressImageFile, triggerHaptic } from '../lib/clientUtils';

export const VideoStudio: React.FC<{
  onRequireAuth?: () => void;
  videoEnabled?: boolean;
}> = ({ onRequireAuth, videoEnabled = false }) => {
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16'>('16:9');
  const [duration, setDuration] = useState('10s');
  const [clipsCount, setClipsCount] = useState(3);
  const [customBeats, setCustomBeats] = useState<string[]>([
    'Opening establishing shot',
    'Subject action close-up',
  ]);
  const [refImagePreview, setRefImagePreview] = useState<string | null>(null);
  const [jobs, setJobs] = useState<VideoJob[]>([]);
  const [activeJob, setActiveJob] = useState<VideoJob | null>(null);
  const [notification, setNotification] = useState<string | null>(null);
  const [enhancing, setEnhancing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [playingPreview, setPlayingPreview] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const refImgElementRef = useRef<HTMLImageElement | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    if (!refImagePreview) {
      refImgElementRef.current = null;
      return;
    }
    const img = new Image();
    img.src = refImagePreview;
    img.onload = () => {
      refImgElementRef.current = img;
    };
  }, [refImagePreview]);

  const handleUploadFrameImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      setRefImagePreview(compressed.previewUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load reference frame.');
    }
  };

  const handleEnhance = async () => {
    if (!prompt.trim() || enhancing) return;
    setEnhancing(true);
    setErrorMsg(null);
    try {
      const res = await authorizedFetch('/api/studio/enhance-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, medium: 'video', style: 'Flow Cinematic' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Enhancement failed.');
      setPrompt(data.enhancedPrompt);
      triggerHaptic(8);
    } catch (err) {
      if (err instanceof AuthRequiredError) onRequireAuth?.();
      setErrorMsg(err instanceof Error ? err.message : 'Unable to enhance prompt.');
    } finally {
      setEnhancing(false);
    }
  };

  const startBackgroundJob = async (mode: 'storyboard' | 'veo') => {
    if (!prompt.trim()) {
      setErrorMsg('Enter a scene prompt to generate a motion storyboard.');
      return;
    }
    setErrorMsg(null);
    triggerHaptic(12);

    const jobId = `vid_${Date.now()}`;
    const chainedPrompt =
      customBeats.filter((b) => b.trim()).length > 0
        ? `${prompt.trim()}\nStoryboard Beats: ${customBeats.filter((b) => b.trim()).join(' -> ')}`
        : prompt.trim();

    const newJob: VideoJob = {
      id: jobId,
      prompt: prompt.trim(),
      aspectRatio,
      duration,
      status: 'processing',
      progress: 25,
      mode,
      createdAt: Date.now(),
    };
    setJobs((prev) => [newJob, ...prev]);
    setActiveJob(newJob);

    try {
      // Storyboard mode runs on free-tier /api/studio/storyboard without requiring paid billing
      const endpoint = mode === 'storyboard' ? '/api/studio/storyboard' : '/api/studio/video';
      const res = await authorizedFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: chainedPrompt,
          aspectRatio,
          duration,
          clipsCount,
          mode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Motion job failed.');
      }

      const completedJob: VideoJob = {
        ...newJob,
        status: 'completed',
        progress: 100,
        storyboard: Array.isArray(data.storyboard) ? data.storyboard : undefined,
      };
      setJobs((prev) => prev.map((j) => (j.id === jobId ? completedJob : j)));
      setActiveJob(completedJob);
      setNotification(`Motion Storyboard ready: "${newJob.prompt.slice(0, 42)}..."`);
      setPlayingPreview(true);
    } catch (err) {
      if (err instanceof AuthRequiredError) onRequireAuth?.();
      const msg = err instanceof Error ? err.message : 'Motion job failed.';
      const failedJob: VideoJob = { ...newJob, status: 'failed', progress: 0, error: msg };
      setJobs((prev) => prev.map((j) => (j.id === jobId ? failedJob : j)));
      setActiveJob(failedJob);
      setErrorMsg(msg);
    }
  };

  // Animate Storyboard Scenes & Uploaded Keyframe Image on HTML5 Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    const scenes: StoryboardScene[] = activeJob?.storyboard ?? [];
    if (!canvas || scenes.length === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const startMs = performance.now();
    const totalSec = scenes.reduce((acc, s) => acc + (s.durationSec || 3), 0);

    const drawFrame = (now: number) => {
      const elapsedSec = playingPreview ? ((now - startMs) / 1000) % totalSec : 0;
      let acc = 0;
      let activeScene = scenes[0];
      let sceneProgress = 0;

      for (const scene of scenes) {
        const dur = scene.durationSec || 3;
        if (elapsedSec <= acc + dur) {
          activeScene = scene;
          sceneProgress = (elapsedSec - acc) / dur;
          break;
        }
        acc += dur;
      }

      const w = canvas.width;
      const h = canvas.height;
      const [c1, c2] = activeScene.palette?.length >= 2 ? activeScene.palette : ['#1E1B4B', '#083344'];

      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, c1);
      grad.addColorStop(1, c2);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Animate uploaded keyframe with Ken-Burns zoom + parallax if present
      const refImg = refImgElementRef.current;
      if (refImg && refImg.complete && refImg.naturalWidth > 0) {
        const zoom = 1.06 + sceneProgress * 0.14;
        const panX = Math.sin(sceneProgress * Math.PI + activeScene.sceneNumber) * 26;
        const panY = Math.cos(sceneProgress * Math.PI) * 14;
        ctx.save();
        ctx.translate(w / 2 + panX, h / 2 + panY);
        ctx.scale(zoom, zoom);
        ctx.globalAlpha = 0.86;
        const scaleFit = Math.max(w / refImg.naturalWidth, h / refImg.naturalHeight);
        const dw = refImg.naturalWidth * scaleFit;
        const dh = refImg.naturalHeight * scaleFit;
        ctx.drawImage(refImg, -dw / 2, -dh / 2, dw, dh);
        ctx.restore();
      } else {
        // Animated vector camera motion framing
        const panX = Math.sin(sceneProgress * Math.PI * 2) * 35;
        const zoom = 1 + sceneProgress * 0.14;
        ctx.save();
        ctx.translate(w / 2 + panX, h / 2);
        ctx.scale(zoom, zoom);
        ctx.strokeStyle = 'rgba(237, 237, 245, 0.24)';
        ctx.lineWidth = 2;
        ctx.strokeRect(-140, -80, 280, 160);
        ctx.beginPath();
        ctx.arc(0, 0, 54, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Contrast scrim at bottom for scene caption
      const scrim = ctx.createLinearGradient(0, h - 120, 0, h);
      scrim.addColorStop(0, 'rgba(10,10,15,0)');
      scrim.addColorStop(1, 'rgba(10,10,15,0.88)');
      ctx.fillStyle = scrim;
      ctx.fillRect(0, h - 120, w, 120);

      ctx.fillStyle = '#22D3EE';
      ctx.font = '600 13px "JetBrains Mono", monospace';
      ctx.fillText(
        `SCENE 0${activeScene.sceneNumber} · ${activeScene.cameraMotion.toUpperCase()}`,
        22,
        h - 58
      );

      ctx.fillStyle = '#EDEDF5';
      ctx.font = '500 16px "Plus Jakarta Sans", sans-serif';
      const line = activeScene.visualPrompt.slice(0, 76);
      ctx.fillText(line, 22, h - 30);

      if (playingPreview) {
        rafRef.current = requestAnimationFrame(drawFrame);
      }
    };

    rafRef.current = requestAnimationFrame(drawFrame);
    return () => cancelAnimationFrame(rafRef.current);
  }, [activeJob, playingPreview]);

  const handleExportWebm = () => {
    const canvas = canvasRef.current;
    if (!canvas || typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
      setErrorMsg('WebM canvas recording is unsupported in this browser.');
      return;
    }
    setPlayingPreview(true);
    const stream = canvas.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'ghost-motion-storyboard.webm';
      a.click();
      URL.revokeObjectURL(url);
    };
    recorder.start();
    setTimeout(() => recorder.stop(), 4000);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 overflow-y-auto px-4 py-6 md:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold text-[#EDEDF5]">Motion & Video Studio</h1>
            {!videoEnabled && (
              <span
                data-testid="video-coming-soon-badge"
                className="rounded-lg border border-amber-500/40 bg-amber-950/40 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200"
              >
                Veo Cloud Coming soon
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-[#9A9AB0]">
            Build multi-scene motion storyboards, animate keyframe photos with camera pans, and export WebM reels.
          </p>
        </div>
      </div>

      {!videoEnabled && (
        <div
          role="status"
          data-testid="video-coming-soon-banner"
          className="rounded-2xl border border-amber-500/35 bg-amber-950/25 p-4 text-xs leading-relaxed text-amber-100"
        >
          <strong className="font-semibold text-white">Cloud Veo rendering is coming soon.</strong>{' '}
          Motion Storyboard &amp; Photo Animator below are fully active right now with WebM video export.
        </div>
      )}

      {notification && (
        <div
          role="status"
          className="flex items-center justify-between rounded-2xl border border-cyan-500/40 bg-cyan-950/30 px-4 py-3 text-xs text-cyan-200"
        >
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-cyan-300" />
            <span>{notification}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotification(null)}
            className="font-medium text-[#EDEDF5] hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Builder Form */}
        <div className="space-y-4 rounded-3xl border border-[#24242F] bg-[#14141C] p-5 lg:col-span-5">
          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="video-prompt" className="text-xs font-medium text-[#9A9AB0]">
                Master Scene Prompt
              </label>
              <button
                type="button"
                disabled={enhancing || !prompt.trim()}
                onClick={handleEnhance}
                className="inline-flex min-h-[34px] items-center gap-1 text-xs font-medium text-cyan-300 disabled:opacity-40"
              >
                <Wand2 className="h-3.5 w-3.5" />
                <span>{enhancing ? 'Enhancing...' : 'Enhance'}</span>
              </button>
            </div>
            <textarea
              id="video-prompt"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="A drone glides over misty obsidian peaks into a glowing glass studio..."
              className="mt-1.5 w-full rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3 text-sm text-[#EDEDF5] placeholder-[#9A9AB0] focus:border-violet-500 focus:outline-none"
            />
          </div>

          {/* Optional Keyframe Image to Animate */}
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#9A9AB0]">
                Keyframe Image to Animate (Optional)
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
              ref={fileRef}
              type="file"
              accept="image/*"
              onChange={handleUploadFrameImage}
              className="hidden"
            />
            {refImagePreview ? (
              <img
                src={refImagePreview}
                alt="Keyframe preview"
                className="mt-2 h-24 w-full rounded-2xl border border-[#24242F] object-cover"
              />
            ) : (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="mt-1.5 flex min-h-[42px] w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-[#24242F] bg-[#0A0A0F] text-xs font-medium text-[#9A9AB0] hover:border-cyan-400/50 hover:text-[#EDEDF5]"
              >
                <ImagePlus className="h-4 w-4" />
                <span>Upload photo to animate</span>
              </button>
            )}
          </div>

          {/* Storyboard Beat Chainer */}
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#9A9AB0]">
                Motion Beats ({customBeats.length})
              </span>
              {customBeats.length < 6 && (
                <button
                  type="button"
                  onClick={() => setCustomBeats((b) => [...b, 'Next camera transition'])}
                  className="inline-flex min-h-[32px] items-center gap-1 text-xs text-cyan-300"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Beat</span>
                </button>
              )}
            </div>
            <div className="mt-2 space-y-2">
              {customBeats.map((beat, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <span className="font-mono text-xs text-[#9A9AB0]">0{idx + 1}</span>
                  <input
                    type="text"
                    value={beat}
                    onChange={(e) => {
                      const next = [...customBeats];
                      next[idx] = e.target.value;
                      setCustomBeats(next);
                    }}
                    className="min-h-[40px] flex-1 rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5]"
                  />
                  {customBeats.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Remove beat ${idx + 1}`}
                      onClick={() =>
                        setCustomBeats((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-[#9A9AB0] hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label htmlFor="video-ar" className="text-xs text-[#9A9AB0]">
                Aspect
              </label>
              <select
                id="video-ar"
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value as '16:9' | '9:16')}
                className="mt-1 min-h-[40px] w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] px-2.5 text-xs text-[#EDEDF5]"
              >
                <option value="16:9">16:9</option>
                <option value="9:16">9:16</option>
              </select>
            </div>
            <div>
              <label htmlFor="video-dur" className="text-xs text-[#9A9AB0]">
                Length
              </label>
              <select
                id="video-dur"
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] px-2.5 text-xs text-[#EDEDF5]"
              >
                <option value="5s">5s</option>
                <option value="10s">10s</option>
                <option value="15s">15s</option>
              </select>
            </div>
            <div>
              <label htmlFor="video-clips" className="text-xs text-[#9A9AB0]">
                Scenes
              </label>
              <select
                id="video-clips"
                value={clipsCount}
                onChange={(e) => setClipsCount(Number(e.target.value))}
                className="mt-1 min-h-[40px] w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] px-2.5 text-xs text-[#EDEDF5]"
              >
                <option value={2}>2 Clips</option>
                <option value={3}>3 Clips</option>
                <option value={4}>4 Clips</option>
                <option value={6}>6 Clips</option>
              </select>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200"
            >
              {errorMsg}
            </div>
          )}

          <div className="space-y-2">
            <button
              type="button"
              onClick={() => startBackgroundJob('storyboard')}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl ghost-gradient px-5 text-sm font-semibold text-white ghost-glow transition-transform active:scale-[0.98]"
            >
              <Film className="h-4 w-4" />
              <span>Generate Motion Storyboard</span>
            </button>
            <button
              type="button"
              disabled={!videoEnabled}
              onClick={() => startBackgroundJob('veo')}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-[#24242F] bg-[#1A1A24] px-4 text-xs font-medium text-[#EDEDF5] hover:border-cyan-500/40 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span>
                {videoEnabled
                  ? 'Render Cloud Veo Video'
                  : 'Veo Cloud Video · Coming soon'}
              </span>
            </button>
          </div>
        </div>

        {/* Preview & Background Jobs Column */}
        <div className="space-y-4 rounded-3xl border border-[#24242F] bg-[#14141C] p-5 lg:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
              Storyboard Preview Player
            </h2>
            {activeJob?.storyboard && activeJob.storyboard.length > 0 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPlayingPreview((p) => !p)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#24242F] bg-[#1A1A24] px-3 text-xs text-[#EDEDF5]"
                >
                  {playingPreview ? (
                    <>
                      <Square className="h-3.5 w-3.5" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" />
                      <span>Play</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleExportWebm}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#24242F] bg-[#1A1A24] px-3 text-xs text-cyan-300"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export WebM</span>
                </button>
              </div>
            )}
          </div>

          {activeJob?.storyboard && activeJob.storyboard.length > 0 ? (
            <>
              <canvas
                ref={canvasRef}
                width={aspectRatio === '9:16' ? 360 : 640}
                height={aspectRatio === '9:16' ? 640 : 360}
                className="mx-auto max-h-[360px] w-full rounded-2xl border border-[#24242F] object-contain"
              />
              <div className="space-y-2">
                {activeJob.storyboard.map((sc) => (
                  <div
                    key={sc.sceneNumber}
                    className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3 text-xs"
                  >
                    <div className="flex items-center justify-between text-cyan-300">
                      <span className="font-mono font-semibold">
                        Scene 0{sc.sceneNumber} · {sc.durationSec}s
                      </span>
                      <span>
                        {sc.cameraMotion} · {sc.transition}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[#EDEDF5]">{sc.visualPrompt}</p>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="flex aspect-video flex-col items-center justify-center rounded-2xl border border-dashed border-[#24242F] bg-[#0A0A0F] p-6 text-center">
              <Film className="h-9 w-9 text-[#9A9AB0]" />
              <p className="mt-3 text-sm text-[#EDEDF5]">
                Chain scenes and preview your animated Flow storyboard
              </p>
              <p className="mt-1 text-xs text-[#9A9AB0]">
                Jobs run asynchronously in the background so you can keep browsing other screens.
              </p>
            </div>
          )}

          {jobs.length > 0 && (
            <div className="border-t border-[#24242F] pt-4">
              <h3 className="text-xs font-medium text-[#9A9AB0]">Background Queue</h3>
              <div className="mt-2 space-y-2">
                {jobs.map((job) => (
                  <button
                    key={job.id}
                    type="button"
                    onClick={() => setActiveJob(job)}
                    className="flex min-h-[48px] w-full items-center justify-between rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3.5 py-2 text-left text-xs hover:border-violet-500/40"
                  >
                    <span className="truncate font-medium text-[#EDEDF5]">{job.prompt}</span>
                    <span className="ml-3 shrink-0 font-mono text-cyan-300">
                      {job.status === 'processing' ? `${job.progress}%` : job.status}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
