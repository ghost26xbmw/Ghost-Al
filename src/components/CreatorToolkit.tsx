import React, { useState } from 'react';
import { Check, Copy, ExternalLink, ImagePlus, Search, Sparkles } from 'lucide-react';
import type { CreatorAnalysisResult } from '../types/ghost';
import { buildYoutubeTagList, evaluateYoutubeTitle } from '../utils/seoScoring';
import { isSafeHttpUrl } from '../utils/markdown';
import { AuthRequiredError, authorizedFetch } from '../lib/apiClient';
import { triggerHaptic } from '../lib/clientUtils';

interface CreatorToolkitProps {
  onSendToImageStudio: (prompt: string) => void;
  onRequireAuth?: () => void;
}

export const CreatorToolkit: React.FC<CreatorToolkitProps> = ({
  onSendToImageStudio,
  onRequireAuth,
}) => {
  const [topic, setTopic] = useState('');
  const [niche, setNiche] = useState('AI & Developer Tools');
  const [competitorNotes, setCompetitorNotes] = useState('');
  const [useTrends, setUseTrends] = useState(true);
  const [draftTitle, setDraftTitle] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<CreatorAnalysisResult | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const liveDiag = evaluateYoutubeTitle(draftTitle || topic);

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim() || loading) return;
    setLoading(true);
    setErrorMsg(null);
    triggerHaptic(10);

    try {
      const res = await authorizedFetch('/api/creator/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic, niche, competitorNotes, useTrends }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Creator analysis failed.');
      setResult(data as CreatorAnalysisResult);
      if (data.titles?.[0]?.text) {
        setDraftTitle(data.titles[0].text);
      }
    } catch (err) {
      if (err instanceof AuthRequiredError) onRequireAuth?.();
      setErrorMsg(err instanceof Error ? err.message : 'Unable to analyze topic.');
    } finally {
      setLoading(false);
    }
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      triggerHaptic(8);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Ignore
    }
  };

  const mergedTags = result ? buildYoutubeTagList(topic, result.tags ?? []) : [];

  return (
    <div className="mx-auto max-w-5xl space-y-6 overflow-y-auto px-4 py-6 md:px-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#EDEDF5]">Creator Toolkit</h1>
        <p className="mt-1 text-sm text-[#9A9AB0]">
          YouTube SEO packaging, keyword scoring, thumbnail concepts, retention hooks, and live trend research via Search Grounding.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Input Column */}
        <form
          onSubmit={handleAnalyze}
          className="space-y-4 rounded-3xl border border-[#24242F] bg-[#14141C] p-5 lg:col-span-5"
        >
          <div>
            <label htmlFor="creator-topic" className="text-xs font-medium text-[#9A9AB0]">
              Video Topic or Working Idea
            </label>
            <input
              id="creator-topic"
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g., Building an offline-first AI app in 2026"
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3.5 text-sm text-[#EDEDF5] focus:border-violet-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="creator-niche" className="text-xs font-medium text-[#9A9AB0]">
              Channel Niche
            </label>
            <input
              id="creator-niche"
              type="text"
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3.5 text-sm text-[#EDEDF5] focus:border-violet-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="creator-competitors" className="text-xs font-medium text-[#9A9AB0]">
              Competitor / Channel Data (Paste metrics, links, or titles)
            </label>
            <textarea
              id="creator-competitors"
              rows={3}
              value={competitorNotes}
              onChange={(e) => setCompetitorNotes(e.target.value)}
              placeholder="Paste competitor video titles, view counts, or channel notes..."
              className="mt-1.5 w-full rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3 text-xs text-[#EDEDF5] focus:border-violet-500 focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => setUseTrends((t) => !t)}
            aria-pressed={useTrends}
            className={`flex min-h-[42px] w-full items-center justify-between rounded-xl border px-3.5 text-xs font-medium ${
              useTrends
                ? 'border-cyan-500/40 bg-cyan-950/30 text-cyan-200'
                : 'border-[#24242F] bg-[#0A0A0F] text-[#9A9AB0]'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <Search className="h-3.5 w-3.5" />
              <span>Live Trend Research (Google Search)</span>
            </span>
            <span>{useTrends ? 'On' : 'Off'}</span>
          </button>

          {/* Instant Title SEO Evaluator */}
          <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="title-tester" className="font-medium text-[#9A9AB0]">
                Live Title SEO Checker
              </label>
              <span className="font-mono font-semibold text-cyan-300">
                {liveDiag.score}/100
              </span>
            </div>
            <input
              id="title-tester"
              type="text"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              placeholder="Test a YouTube title..."
              className="mt-2 min-h-[40px] w-full rounded-xl border border-[#24242F] bg-[#14141C] px-3 text-xs text-[#EDEDF5]"
            />
            <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-[#9A9AB0]">
              <span>{liveDiag.length} chars</span>
              <span aria-hidden="true">·</span>
              <span>{liveDiag.optimalLength ? 'Optimal length' : 'Aim 35–65 chars'}</span>
              <span aria-hidden="true">·</span>
              <span>{liveDiag.hasTriggerWord ? 'Strong hook word' : 'Add curiosity trigger'}</span>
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

          <button
            type="submit"
            disabled={loading || !topic.trim()}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl ghost-gradient px-5 text-sm font-semibold text-white ghost-glow disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4" />
            <span>{loading ? 'Analyzing Trends & SEO...' : 'Generate Creator Blueprint'}</span>
          </button>
        </form>

        {/* Results Column */}
        <div className="space-y-4 lg:col-span-7">
          {!result && !loading && (
            <div className="flex h-full min-h-[320px] flex-col items-center justify-center rounded-3xl border border-dashed border-[#24242F] bg-[#14141C] p-6 text-center">
              <Sparkles className="h-8 w-8 text-[#9A9AB0]" />
              <p className="mt-3 text-sm text-[#EDEDF5]">
                Enter a video topic to generate titles, SEO tags, thumbnails, scripts, and a content calendar
              </p>
            </div>
          )}

          {loading && (
            <div className="space-y-3 rounded-3xl border border-[#24242F] bg-[#14141C] p-5">
              <div className="h-4 w-1/2 animate-pulse rounded bg-[#24242F]" />
              <div className="h-20 w-full animate-pulse rounded-2xl bg-[#24242F]" />
              <div className="h-20 w-full animate-pulse rounded-2xl bg-[#24242F]" />
            </div>
          )}

          {result && (
            <>
              {/* Titles */}
              <section className="rounded-3xl border border-[#24242F] bg-[#14141C] p-5">
                <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                  Title Options
                </h2>
                <div className="mt-3 space-y-2.5">
                  {result.titles?.map((t, idx) => (
                    <div
                      key={idx}
                      className="flex items-start justify-between gap-3 rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5"
                    >
                      <div>
                        <div className="text-sm font-medium text-[#EDEDF5]">{t.text}</div>
                        <div className="mt-1 text-xs text-[#9A9AB0]">
                          {t.hookAngle} · Score {t.score}/100
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setDraftTitle(t.text);
                          void copyText(`title-${idx}`, t.text);
                        }}
                        aria-label={`Copy title ${idx + 1}`}
                        className="inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-xl border border-[#24242F] bg-[#14141C] text-[#9A9AB0] hover:text-white"
                      >
                        {copiedKey === `title-${idx}` ? (
                          <Check className="h-4 w-4 text-cyan-400" />
                        ) : (
                          <Copy className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              </section>

              {/* Thumbnail Concepts */}
              <section className="rounded-3xl border border-[#24242F] bg-[#14141C] p-5">
                <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                  Thumbnail Concepts
                </h2>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  {result.thumbnailConcepts?.map((th, idx) => (
                    <div
                      key={idx}
                      className="flex flex-col justify-between rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5"
                    >
                      <div>
                        <div className="text-xs font-semibold text-cyan-300">{th.headline}</div>
                        <p className="mt-1.5 text-xs text-[#EDEDF5]">{th.visualComposition}</p>
                        <p className="mt-1 text-[11px] text-[#9A9AB0]">{th.colorContrast}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onSendToImageStudio(
                            `YouTube thumbnail (16:9), bold visual: ${th.visualComposition}. Text overlay concept: "${th.headline}". ${th.colorContrast}`
                          )
                        }
                        className="mt-3 inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-[#24242F] bg-[#14141C] px-2.5 text-xs font-medium text-[#EDEDF5] hover:border-violet-500/50"
                      >
                        <ImagePlus className="h-3.5 w-3.5 text-violet-400" />
                        <span>Open in Studio</span>
                      </button>
                    </div>
                  ))}
                </div>
              </section>

              {/* Keyword Metrics & Tags */}
              <section className="rounded-3xl border border-[#24242F] bg-[#14141C] p-5">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                    Keyword & SEO Matrix
                  </h2>
                  <button
                    type="button"
                    onClick={() => copyText('tags', mergedTags.join(', '))}
                    className="inline-flex min-h-[34px] items-center gap-1 text-xs text-cyan-300"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    <span>{copiedKey === 'tags' ? 'Copied Tags' : 'Copy Tags'}</span>
                  </button>
                </div>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#24242F] text-[#9A9AB0]">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Keyword</th>
                        <th className="py-2 pr-3 font-medium">Intent</th>
                        <th className="py-2 pr-3 font-medium">Competition</th>
                        <th className="py-2 font-medium text-right">SEO</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#24242F]">
                      {result.keywordMetrics?.map((kw, idx) => (
                        <tr key={idx}>
                          <td className="py-2.5 pr-3 text-[#EDEDF5]">{kw.keyword}</td>
                          <td className="py-2.5 pr-3 text-[#9A9AB0]">{kw.searchIntent}</td>
                          <td className="py-2.5 pr-3 text-[#9A9AB0]">{kw.competitionLevel}</td>
                          <td className="py-2.5 text-right font-mono text-cyan-300">
                            {kw.seoScore}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="mt-3 border-t border-[#24242F] pt-3 text-xs text-[#9A9AB0]">
                  <span className="font-medium text-[#EDEDF5]">Tags: </span>
                  {mergedTags.join(' · ')}
                </div>
              </section>

              {/* Script Hook & Content Calendar */}
              <section className="rounded-3xl border border-[#24242F] bg-[#14141C] p-5 space-y-4">
                <div>
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                      30s Retention Hook & Outline
                    </h2>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          'desc',
                          `${result.description}\n\nHook:\n${result.scriptHook}`
                        )
                      }
                      className="text-xs text-cyan-300"
                    >
                      {copiedKey === 'desc' ? 'Copied' : 'Copy Script + Desc'}
                    </button>
                  </div>
                  <p className="mt-2 rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5 text-xs leading-relaxed text-[#EDEDF5]">
                    {result.scriptHook}
                  </p>
                  <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-xs text-[#D9D9E8]">
                    {result.scriptOutline?.map((beat, idx) => (
                      <li key={idx}>{beat}</li>
                    ))}
                  </ol>
                </div>

                <div className="border-t border-[#24242F] pt-4">
                  <h3 className="font-display text-sm font-semibold text-[#EDEDF5]">
                    5-Day Content Calendar
                  </h3>
                  <div className="mt-2.5 space-y-2">
                    {result.contentCalendar?.map((item, idx) => (
                      <div
                        key={idx}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3.5 py-2.5 text-xs"
                      >
                        <div>
                          <span className="font-mono text-cyan-300">{item.day}</span>
                          <span className="mx-2 text-[#9A9AB0]">·</span>
                          <span className="font-medium text-[#EDEDF5]">{item.topic}</span>
                        </div>
                        <span className="text-[#9A9AB0]">
                          {item.format} · {item.goal}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {result.citations && result.citations.length > 0 && (
                  <div className="border-t border-[#24242F] pt-3">
                    <div className="mb-2 text-xs font-medium text-[#9A9AB0]">
                      Trend Sources
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {result.citations
                        .filter((c) => isSafeHttpUrl(c.uri))
                        .map((cite, idx) => (
                          <a
                            key={idx}
                            href={cite.uri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[34px] max-w-[240px] items-center gap-1.5 rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5] hover:border-cyan-500/40"
                          >
                            <span className="truncate">{cite.title}</span>
                            <ExternalLink className="h-3 w-3 shrink-0 text-[#9A9AB0]" />
                          </a>
                        ))}
                    </div>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
