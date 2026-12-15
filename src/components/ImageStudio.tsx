import React, { useRef, useState } from 'react';
import { Download, ImagePlus, Sparkles, Upload, Wand2 } from 'lucide-react';
import { compressImageFile, downloadTextFile, sanitizeSvg, triggerHaptic } from '../lib/clientUtils';
import { AuthRequiredError, authorizedFetch } from '../lib/apiClient';
import type { StudioAsset } from '../types/ghost';
import archShowcaseImg from '../assets/images/studio_architectural_concept_1794761642988.jpg';
import audioShowcaseImg from '../assets/images/studio_industrial_audio_1794761643901.jpg';
import deskShowcaseImg from '../assets/images/creator_thumbnail_concept_1794761644513.jpg';

interface ImageStudioProps {
  initialPrompt?: string;
  savedAssets: StudioAsset[];
  onSaveAsset: (asset: StudioAsset) => void;
  onRequireAuth?: () => void;
}

const ASPECT_RATIOS = ['1:1', '4:3', '16:9', '3:4', '9:16'] as const;
const STYLE_PRESETS = [
  'Editorial Minimal',
  'Architectural Obsidian',
  'Studio Product',
  'Analog Leica 35mm',
  'Geometric Vector',
  'Cinematic Twilight',
];

const CURATED_SHOWCASE = [
  {
    id: 'showcase-arch',
    title: 'Twilight Brutalist Pavilion',
    aspect: '16:9',
    style: 'Architectural Obsidian',
    src: archShowcaseImg,
    prompt: 'Minimalist brutalist architectural pavilion over calm obsidian water at twilight',
  },
  {
    id: 'showcase-audio',
    title: 'Anodized Studio Monitor',
    aspect: '1:1',
    style: 'Studio Product',
    src: audioShowcaseImg,
    prompt: 'Matte anodized aluminum studio monitor speaker with violet-cyan OLED ring',
  },
  {
    id: 'showcase-desk',
    title: 'Night Creator Desk',
    aspect: '16:9',
    style: 'Analog Leica 35mm',
    src: deskShowcaseImg,
    prompt: 'High-contrast editorial tech desk at night with waveform monitor and warm key light',
  },
];

export const ImageStudio: React.FC<ImageStudioProps> = ({
  initialPrompt = '',
  savedAssets,
  onSaveAsset,
  onRequireAuth,
}) => {
  const [prompt, setPrompt] = useState(initialPrompt);
  const [editInstruction, setEditInstruction] = useState('');
  const [aspectRatio, setAspectRatio] = useState<(typeof ASPECT_RATIOS)[number]>('16:9');
  const [style, setStyle] = useState(STYLE_PRESETS[0]);
  const [referencePreview, setReferencePreview] = useState<string | null>(null);
  const [referenceMime, setReferenceMime] = useState<string>('image/jpeg');
  const [loading, setLoading] = useState(false);
  const [enhancing, setEnhancing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeResult, setActiveResult] = useState<{
    title: string;
    artDirection: string;
    svgMarkup?: string;
    imageDataUrl?: string;
    palette?: string[];
  } | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);

  const handleUploadRef = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      setReferencePreview(compressed.previewUrl);
      setReferenceMime(compressed.mimeType);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load reference image.');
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
        body: JSON.stringify({ prompt, medium: 'image', style }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Prompt enhancement failed.');
      setPrompt(data.enhancedPrompt);
      triggerHaptic(8);
    } catch (err) {
      if (err instanceof AuthRequiredError) onRequireAuth?.();
      setErrorMsg(err instanceof Error ? err.message : 'Failed to enhance prompt.');
    } finally {
      setEnhancing(false);
    }
  };

  const handleGenerate = async (mode: 'concept' | 'imagen') => {
    if (!prompt.trim() && !editInstruction.trim()) {
      setErrorMsg('Describe the image you want to create or edit.');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    triggerHaptic(12);

    try {
      const res = await authorizedFetch('/api/studio/image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          editInstruction,
          aspectRatio,
          style,
          mode,
          referenceImageBase64: referencePreview || '',
          referenceMime,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Image generation failed.');
      }

      const safeSvg = data.svgMarkup ? sanitizeSvg(data.svgMarkup) : undefined;
      const resultObj = {
        title: data.title || 'Generated Visual',
        artDirection: data.artDirection || prompt,
        svgMarkup: safeSvg,
        imageDataUrl: data.imageDataUrl,
        palette: Array.isArray(data.palette) ? data.palette : undefined,
      };
      setActiveResult(resultObj);

      onSaveAsset({
        id: `img_${Date.now()}`,
        kind: 'image',
        title: resultObj.title,
        prompt: prompt || editInstruction,
        aspectRatio,
        style,
        summary: resultObj.artDirection,
        svgMarkup: safeSvg,
        mediaDataUrl: data.imageDataUrl,
        createdAt: Date.now(),
      });
    } catch (err) {
      if (err instanceof AuthRequiredError) onRequireAuth?.();
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate image.');
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadResult = () => {
    if (!activeResult) return;
    if (activeResult.imageDataUrl) {
      const a = document.createElement('a');
      a.href = activeResult.imageDataUrl;
      a.download = `${activeResult.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
      a.click();
    } else if (activeResult.svgMarkup) {
      downloadTextFile(
        `${activeResult.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.svg`,
        activeResult.svgMarkup,
        'image/svg+xml'
      );
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 overflow-y-auto px-4 py-6 md:px-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#EDEDF5]">Image Studio</h1>
        <p className="mt-1 text-sm text-[#9A9AB0]">
          Create artwork, design YouTube thumbnails, or upload a reference image to direct edits.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Controls Column */}
        <div className="space-y-4 rounded-3xl border border-[#24242F] bg-[#14141C] p-5 lg:col-span-5">
          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="image-prompt" className="text-xs font-medium text-[#9A9AB0]">
                Visual Prompt
              </label>
              <button
                type="button"
                disabled={enhancing || !prompt.trim()}
                onClick={handleEnhance}
                className="inline-flex min-h-[34px] items-center gap-1 text-xs font-medium text-cyan-300 hover:text-cyan-200 disabled:opacity-40"
              >
                <Wand2 className="h-3.5 w-3.5" />
                <span>{enhancing ? 'Enhancing...' : 'Enhance Prompt'}</span>
              </button>
            </div>
            <textarea
              id="image-prompt"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Describe subject, lighting, materials, and composition..."
              className="mt-1.5 w-full rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3 text-sm text-[#EDEDF5] placeholder-[#9A9AB0] focus:border-violet-500 focus:outline-none"
            />
          </div>

          {/* Reference Image Upload for Editing */}
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#9A9AB0]">
                Reference Image (Optional Edit)
              </span>
              {referencePreview && (
                <button
                  type="button"
                  onClick={() => setReferencePreview(null)}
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
              onChange={handleUploadRef}
              className="hidden"
            />
            {referencePreview ? (
              <div className="mt-2 space-y-2">
                <img
                  src={referencePreview}
                  alt="Uploaded reference"
                  className="h-28 w-full rounded-2xl border border-[#24242F] object-cover"
                />
                <input
                  type="text"
                  value={editInstruction}
                  onChange={(e) => setEditInstruction(e.target.value)}
                  placeholder="Describe what to change in this image..."
                  className="min-h-[42px] w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5]"
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="mt-1.5 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-[#24242F] bg-[#0A0A0F] text-xs font-medium text-[#9A9AB0] hover:border-violet-500/50 hover:text-[#EDEDF5]"
              >
                <Upload className="h-4 w-4" />
                <span>Upload photo to edit</span>
              </button>
            )}
          </div>

          {/* Style Presets */}
          <div>
            <span className="text-xs font-medium text-[#9A9AB0]">Style Preset</span>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {STYLE_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setStyle(preset)}
                  className={`min-h-[40px] rounded-xl border px-3 text-left text-xs font-medium transition-colors ${
                    style === preset
                      ? 'border-violet-500 bg-violet-950/40 text-white'
                      : 'border-[#24242F] bg-[#0A0A0F] text-[#9A9AB0] hover:text-[#EDEDF5]'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {/* Aspect Ratio Picker */}
          <div>
            <span className="text-xs font-medium text-[#9A9AB0]">Aspect Ratio</span>
            <div className="mt-2 grid grid-cols-5 gap-1.5">
              {ASPECT_RATIOS.map((ar) => (
                <button
                  key={ar}
                  type="button"
                  onClick={() => setAspectRatio(ar)}
                  className={`min-h-[40px] rounded-xl border font-mono text-xs transition-colors ${
                    aspectRatio === ar
                      ? 'ghost-gradient border-transparent font-semibold text-white'
                      : 'border-[#24242F] bg-[#0A0A0F] text-[#9A9AB0] hover:text-[#EDEDF5]'
                  }`}
                >
                  {ar}
                </button>
              ))}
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

          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={loading}
              onClick={() => handleGenerate('imagen')}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl ghost-gradient px-5 text-sm font-semibold text-white ghost-glow transition-transform active:scale-[0.98] disabled:opacity-50"
            >
              <ImagePlus className="h-4 w-4" />
              <span>{loading ? 'Generating Image...' : referencePreview ? 'Edit Photo with AI' : 'Generate Image'}</span>
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => handleGenerate('concept')}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-[#24242F] bg-[#1A1A24] px-4 text-xs font-medium text-[#EDEDF5] hover:border-cyan-500/40 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4 text-cyan-400" />
              <span>Generate Crisp Vector SVG</span>
            </button>
          </div>
        </div>

        {/* Canvas Preview Column */}
        <div className="space-y-4 rounded-3xl border border-[#24242F] bg-[#14141C] p-5 lg:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
              {activeResult ? activeResult.title : 'Studio Output Canvas'}
            </h2>
            {activeResult && (
              <button
                type="button"
                onClick={handleDownloadResult}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#24242F] bg-[#1A1A24] px-3 text-xs font-medium text-[#EDEDF5] hover:border-cyan-500/40"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download</span>
              </button>
            )}
          </div>

          {loading ? (
            <div className="flex aspect-video w-full animate-pulse items-center justify-center rounded-2xl border border-[#24242F] bg-[#0A0A0F] text-sm text-[#9A9AB0]">
              Composing visual geometry & lighting...
            </div>
          ) : activeResult?.imageDataUrl ? (
            <img
              src={activeResult.imageDataUrl}
              alt={activeResult.title}
              className="w-full rounded-2xl border border-[#24242F] object-contain"
            />
          ) : activeResult?.svgMarkup ? (
            <div
              data-testid="generated-svg-preview"
              className="overflow-hidden rounded-2xl border border-[#24242F] bg-[#0A0A0F]"
              dangerouslySetInnerHTML={{ __html: activeResult.svgMarkup }}
            />
          ) : (
            <div className="flex aspect-video w-full flex-col items-center justify-center rounded-2xl border border-dashed border-[#24242F] bg-[#0A0A0F] p-6 text-center">
              <ImagePlus className="h-9 w-9 text-[#9A9AB0]" />
              <p className="mt-3 text-sm text-[#EDEDF5]">Your generated artwork appears here</p>
              <p className="mt-1 text-xs text-[#9A9AB0]">
                Generate raster images or crisp scalable vectors — both work right away with zero extra setup.
              </p>
            </div>
          )}

          {activeResult && (
            <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5 text-xs leading-relaxed text-[#9A9AB0]">
              <span className="font-medium text-[#EDEDF5]">Art Direction: </span>
              {activeResult.artDirection}
            </div>
          )}
        </div>
      </div>

      {/* Curated Showcase & Saved Gallery */}
      <div>
        <h2 className="font-display text-lg font-semibold text-[#EDEDF5]">
          Studio Showcase & Saved Concepts
        </h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {savedAssets
            .filter((a) => a.kind === 'image')
            .slice(0, 6)
            .map((asset) => (
              <div
                key={asset.id}
                className="overflow-hidden rounded-2xl border border-[#24242F] bg-[#14141C]"
              >
                {asset.mediaDataUrl ? (
                  <img
                    src={asset.mediaDataUrl}
                    alt={asset.title}
                    referrerPolicy="no-referrer"
                    className="aspect-video w-full object-cover"
                  />
                ) : asset.svgMarkup ? (
                  <div
                    className="aspect-video w-full overflow-hidden bg-[#0A0A0F]"
                    dangerouslySetInnerHTML={{ __html: sanitizeSvg(asset.svgMarkup) }}
                  />
                ) : null}
                <div className="p-3.5">
                  <div className="text-sm font-medium text-[#EDEDF5]">{asset.title}</div>
                  <div className="mt-1 text-xs text-[#9A9AB0]">
                    {asset.style || 'Concept'} · {asset.aspectRatio || '16:9'}
                  </div>
                </div>
              </div>
            ))}

          {CURATED_SHOWCASE.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setPrompt(item.prompt);
                setStyle(item.style);
              }}
              className="group overflow-hidden rounded-2xl border border-[#24242F] bg-[#14141C] text-left transition-colors hover:border-violet-500/50"
            >
              <img
                src={item.src}
                alt={item.title}
                referrerPolicy="no-referrer"
                className="aspect-video w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
              />
              <div className="p-3.5">
                <div className="text-sm font-medium text-[#EDEDF5]">{item.title}</div>
                <div className="mt-1 text-xs text-[#9A9AB0]">
                  {item.style} · {item.aspect} · Tap to load prompt
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
