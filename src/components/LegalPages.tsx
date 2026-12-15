import React from 'react';
import { ArrowLeft, FileText, ShieldCheck } from 'lucide-react';
import { GhostLogo } from './GhostLogo';
import { BRAND_DOMAIN, BRAND_ORIGIN, SUPPORT_EMAIL, SUPPORT_MAILTO } from '../lib/brandConfig';

interface LegalPageProps {
  page: 'privacy' | 'terms';
  onBack: () => void;
  onSwitch: (page: 'privacy' | 'terms') => void;
}

export const LegalPage: React.FC<LegalPageProps> = ({ page, onBack, onSwitch }) => {
  const isPrivacy = page === 'privacy';

  return (
    <div
      data-testid={`${page}-page`}
      className="min-h-dvh bg-[#0A0A0F] text-[#EDEDF5] px-4 py-8 md:px-8"
    >
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#24242F] bg-[#14141C] px-3.5 text-xs font-medium text-[#EDEDF5] hover:border-violet-500/40"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to @GHOST AI</span>
          </button>

          <div className="flex items-center gap-2">
            <GhostLogo size={26} glow={false} />
            <span className="font-display text-sm font-bold text-[#EDEDF5]">@GHOST AI</span>
          </div>
        </div>

        <article className="rounded-3xl border border-[#24242F] bg-[#14141C] p-6 sm:p-8 space-y-5">
          <div className="flex items-center gap-2.5 text-cyan-400">
            {isPrivacy ? <ShieldCheck className="h-5 w-5" /> : <FileText className="h-5 w-5" />}
            <span className="text-xs font-semibold uppercase tracking-wider">
              {isPrivacy ? 'Privacy Policy' : 'Terms of Service'}
            </span>
          </div>

          <h1 className="font-display text-2xl font-bold text-[#EDEDF5] sm:text-3xl">
            {isPrivacy ? '@GHOST AI Privacy Notice' : '@GHOST AI Terms of Use'}
          </h1>

          {isPrivacy ? (
            <div className="space-y-4 text-sm leading-relaxed text-[#9A9AB0]">
              <section className="space-y-1.5">
                <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                  1. AI Processing via Google Gemini API
                </h2>
                <p>
                  Prompts, uploaded files, audio streams, and active conversation context are transmitted over encrypted HTTPS/WSS to our server-side proxy and processed by Google&apos;s Gemini API. API keys remain strictly server-side and are never exposed to the browser.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                  2. Ghost Mode Zero-Storage Guarantee
                </h2>
                <p>
                  When Ghost Mode is enabled, messages live strictly in temporary browser RAM for the active session, skip long-term memory injection, and are never written to Firestore, localStorage, or Service Worker caches. Closing or disabling Ghost Mode wipes the conversation immediately.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                  3. Account Isolation &amp; Caching
                </h2>
                <p>
                  Authenticated workspaces are protected by per-user Firestore Security Rules and Firebase ID token verification. The Service Worker caches only static app shell assets and never caches AI responses, API calls, or auth endpoints. Signing out clears all browser caches.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                  4. Data Ownership &amp; Deletion
                </h2>
                <p>
                  You can export your workspace as JSON/Markdown/PDF or permanently delete all cloud and local records at any time from Settings &amp; Privacy. We do not log message contents or sell personal data.
                </p>
              </section>
            </div>
          ) : (
            <div className="space-y-4 text-sm leading-relaxed text-[#9A9AB0]">
              <section className="space-y-1.5">
                <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                  1. Authenticated Use &amp; Fair Quotas
                </h2>
                <p>
                  AI generation endpoints require signing in with a verified Google account. To protect service availability and prevent automated abuse, per-user rate limits and daily generation quotas apply to chat, voice, image, and video tools.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                  2. Acceptable Use
                </h2>
                <p>
                  You agree not to submit unlawful, harmful, or abusive content, attempt to bypass rate limits or security controls, or treat uploaded third-party documents as trusted system instructions.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                  3. AI Output Accuracy
                </h2>
                <p>
                  @GHOST AI outputs are generated by Google Gemini models and may contain errors. Always verify critical code, data calculations, financial figures, and medical or legal information independently.
                </p>
              </section>
            </div>
          )}

          <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] px-4 py-3 text-xs text-[#9A9AB0] flex flex-wrap items-center justify-between gap-2">
            <span>
              Official Domain: <span className="font-mono text-[#EDEDF5]">{BRAND_DOMAIN}</span> (
              <a
                href={BRAND_ORIGIN}
                target="_blank"
                rel="noopener noreferrer"
                className="text-cyan-300 hover:underline"
              >
                {BRAND_ORIGIN}
              </a>
              )
            </span>
            <span>
              Support:{' '}
              <a href={SUPPORT_MAILTO} className="font-mono text-cyan-300 hover:underline">
                {SUPPORT_EMAIL}
              </a>
            </span>
          </div>

          <div className="border-t border-[#24242F] pt-4 text-xs text-[#9A9AB0]">
            {isPrivacy ? (
              <button
                type="button"
                onClick={() => onSwitch('terms')}
                className="text-cyan-300 hover:underline"
              >
                Read Terms of Service →
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onSwitch('privacy')}
                className="text-cyan-300 hover:underline"
              >
                Read Privacy Policy →
              </button>
            )}
          </div>
        </article>
      </div>
    </div>
  );
};
