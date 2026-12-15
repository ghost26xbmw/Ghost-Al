import React, { useState } from 'react';
import { Check, Copy, ExternalLink, AlertTriangle } from 'lucide-react';
import type { AuthErrorDiagnosis } from '../utils/authErrors';

interface SignInDiagnosticsProps {
  diagnosis: AuthErrorDiagnosis | null;
  className?: string;
}

export const SignInDiagnostics: React.FC<SignInDiagnosticsProps> = ({
  diagnosis,
  className = '',
}) => {
  const [copiedDomain, setCopiedDomain] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (!diagnosis) return null;

  const copyHostname = async () => {
    if (!diagnosis.unauthorizedHostname) return;
    try {
      await navigator.clipboard.writeText(diagnosis.unauthorizedHostname);
      setCopiedDomain(true);
      setTimeout(() => setCopiedDomain(false), 2000);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const copyPageUrl = async () => {
    if (typeof window === 'undefined') return;
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const pageHref = typeof window !== 'undefined' ? window.location.href : '/';

  return (
    <div
      role="alert"
      data-testid="auth-diagnostics-alert"
      className={`rounded-2xl border border-rose-500/40 bg-rose-950/35 p-4 text-left text-xs text-rose-100 space-y-2.5 ${className}`}
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
        <div className="space-y-1">
          <div className="font-semibold text-white">{diagnosis.title}</div>
          <p className="leading-relaxed text-rose-200/90">{diagnosis.message}</p>
        </div>
      </div>

      {diagnosis.showCopyDomain && diagnosis.unauthorizedHostname && (
        <div className="space-y-2 rounded-xl border border-rose-400/30 bg-[#0A0A0F]/80 p-3">
          <div className="flex items-center justify-between gap-2">
            <code
              data-testid="unauthorized-hostname"
              className="truncate font-mono text-[11px] text-cyan-300"
            >
              {diagnosis.unauthorizedHostname}
            </code>
            <button
              type="button"
              onClick={() => void copyHostname()}
              className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-lg border border-[#24242F] bg-[#14141C] px-2.5 text-[11px] font-medium text-[#EDEDF5] hover:border-cyan-400/50"
            >
              {copiedDomain ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy hostname</span>
                </>
              )}
            </button>
          </div>
          {diagnosis.domainHelpText && (
            <p className="text-[11px] leading-relaxed text-[#9A9AB0]">
              {diagnosis.domainHelpText}
            </p>
          )}
        </div>
      )}

      {diagnosis.suggestExternalBrowser && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <a
            href={pageHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-cyan-400/40 bg-[#14141C] px-3 text-[11px] font-semibold text-cyan-200 hover:border-cyan-300"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>
              {diagnosis.isEmbeddedIframe && !diagnosis.inAppBrowserName
                ? 'Open in new tab'
                : 'Open in Safari or Chrome'}
            </span>
          </a>
          <button
            type="button"
            onClick={() => void copyPageUrl()}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-[11px] font-medium text-[#EDEDF5]"
          >
            <Copy className="h-3.5 w-3.5" />
            <span>{copiedUrl ? 'Link Copied' : 'Copy Link'}</span>
          </button>
        </div>
      )}
    </div>
  );
};
