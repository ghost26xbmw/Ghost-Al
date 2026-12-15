import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Code2,
  Copy,
  Download,
  ExternalLink,
  Film,
  Image as ImageIcon,
  LogIn,
  MessageSquare,
  Mic,
  PlusSquare,
  Share,
  ShieldCheck,
  Smartphone,
  TrendingUp,
  X,
} from 'lucide-react';
import { GhostLogo } from './GhostLogo';
import { SignInDiagnostics } from './SignInDiagnostics';
import type { AuthErrorDiagnosis } from '../utils/authErrors';
import type { InstallStatus } from '../hooks/usePWAInstall';
import { triggerHaptic } from '../lib/clientUtils';
import { BRAND_DESCRIPTION, BRAND_DOMAIN, SUPPORT_EMAIL, SUPPORT_MAILTO } from '../lib/brandConfig';

interface LandingPageProps {
  installStatus: InstallStatus;
  isInstallable: boolean;
  isIOS: boolean;
  isInAppBrowser: boolean;
  inAppBrowserName: string;
  onInstallClick: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  onOpenInBrowser: () => void;
  onGoogleSignIn: () => Promise<void>;
  onNavigateLegal: (page: 'privacy' | 'terms') => void;
  authLoading: boolean;
  authError: AuthErrorDiagnosis | null;
}

const FEATURES = [
  {
    icon: MessageSquare,
    title: 'Chat',
    desc: 'Instant streaming, Fast/Deep/Auto modes, live web search, and Ghost Mode.',
  },
  {
    icon: Mic,
    title: 'Voice',
    desc: 'Real-time, interruptible spoken conversations with live waveform visualizer.',
  },
  {
    icon: ImageIcon,
    title: 'Image',
    desc: 'Generate vector concepts, thumbnails, and edit uploaded reference photos.',
  },
  {
    icon: Film,
    title: 'Video',
    desc: 'Flow-style multi-clip storyboards with background rendering & WebM export.',
  },
  {
    icon: Code2,
    title: 'Code',
    desc: 'Run Python directly with code execution and turn CSV files into charts.',
  },
  {
    icon: TrendingUp,
    title: 'Creator',
    desc: 'YouTube SEO title scoring, keyword matrices, hooks, and content calendars.',
  },
];

export const IOSSafariGuideCard: React.FC<{ onClose?: () => void }> = ({ onClose }) => (
  <div
    data-testid="ios-install-guide"
    className="rounded-3xl border border-violet-500/35 bg-[#14141C] p-5 text-left"
  >
    <div className="flex items-start justify-between gap-3">
      <div>
        <h3 className="font-display text-base font-semibold text-[#EDEDF5]">
          Install on iPhone / iPad
        </h3>
        <p className="mt-1 text-xs text-[#9A9AB0]">
          Add @GHOST AI to your home screen for full-screen launch without Safari bars.
        </p>
      </div>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close iOS install guide"
          className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl text-[#9A9AB0] hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>

    <div className="mt-4 grid gap-3 sm:grid-cols-3">
      <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-cyan-500/15 font-mono text-[11px]">
            1
          </span>
          <span>Tap Share</span>
        </div>
        <div className="mt-2.5 flex items-center gap-2.5 text-xs text-[#9A9AB0]">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#24242F] bg-[#14141C] text-cyan-400">
            <Share className="h-4 w-4" />
          </div>
          <span>Tap the Share icon in Safari&apos;s toolbar.</span>
        </div>
      </div>

      <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-cyan-500/15 font-mono text-[11px]">
            2
          </span>
          <span>Add to Home Screen</span>
        </div>
        <div className="mt-2.5 flex items-center gap-2.5 text-xs text-[#9A9AB0]">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#24242F] bg-[#14141C] text-violet-400">
            <PlusSquare className="h-4 w-4" />
          </div>
          <span>Scroll down and select &ldquo;Add to Home Screen&rdquo;.</span>
        </div>
      </div>

      <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-cyan-500/15 font-mono text-[11px]">
            3
          </span>
          <span>Tap Add</span>
        </div>
        <div className="mt-2.5 flex items-center gap-2.5 text-xs text-[#9A9AB0]">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#24242F] bg-[#14141C] text-emerald-400">
            <Smartphone className="h-4 w-4" />
          </div>
          <span>Confirm &ldquo;Add&rdquo; to launch @GHOST AI full-screen.</span>
        </div>
      </div>
    </div>
  </div>
);

export const LandingPage: React.FC<LandingPageProps> = ({
  installStatus,
  isInstallable,
  isIOS,
  isInAppBrowser,
  inAppBrowserName,
  onInstallClick,
  onOpenInBrowser,
  onGoogleSignIn,
  onNavigateLegal,
  authLoading,
  authError,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const siteUrl = typeof window !== 'undefined' ? window.location.origin : '';

  useEffect(() => {
    if (!siteUrl) return;
    QRCode.toDataURL(siteUrl, {
      width: 220,
      margin: 2,
      color: {
        dark: '#EDEDF5',
        light: '#14141C',
      },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [siteUrl]);

  const handlePrimaryInstall = async () => {
    triggerHaptic(12);
    if (isInstallable) {
      const outcome = await onInstallClick();
      if (outcome === 'unavailable') {
        setShowInstallHelp(true);
      }
    } else {
      setShowInstallHelp((prev) => !prev);
    }
  };

  const handleCopyUrl = async () => {
    if (!siteUrl) return;
    try {
      await navigator.clipboard.writeText(siteUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Ignore clipboard restriction
    }
  };

  return (
    <div
      data-testid="landing-page"
      className="min-h-dvh bg-[#0A0A0F] text-[#EDEDF5] flex flex-col"
    >
      {/* In-App Browser Warning Banner */}
      {isInAppBrowser && (
        <div
          role="status"
          data-testid="in-app-browser-banner"
          className="border-b border-amber-500/40 bg-amber-950/40 px-4 py-2.5 text-center text-xs text-amber-100"
        >
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-center gap-2">
            <span>
              {inAppBrowserName
                ? `Opened inside ${inAppBrowserName}. `
                : ''}
              Open in Safari or Chrome to install @GHOST AI and sign in with Google.
            </span>
            <a
              href={siteUrl || '/'}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-black/30 px-2.5 py-1 text-[11px] font-semibold text-amber-100 hover:border-amber-300"
            >
              <ExternalLink className="h-3 w-3" />
              <span>Open in Safari or Chrome</span>
            </a>
            <button
              type="button"
              onClick={handleCopyUrl}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-black/30 px-2.5 py-1 text-[11px] font-semibold text-amber-100"
            >
              <Copy className="h-3 w-3" />
              <span>{copiedUrl ? 'Link Copied' : 'Copy Link'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Top Bar */}
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 pt-safe py-4">
        <div className="flex items-center gap-2.5">
          <GhostLogo size={34} />
          <span className="font-display text-lg font-bold tracking-tight text-[#EDEDF5]">
            @GHOST AI
          </span>
        </div>
        <button
          type="button"
          disabled={authLoading}
          onClick={() => void onGoogleSignIn()}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#24242F] bg-[#14141C] px-3.5 text-xs font-medium text-[#EDEDF5] transition-colors hover:border-violet-500/50 disabled:opacity-50"
        >
          <LogIn className="h-3.5 w-3.5 text-cyan-400" />
          <span>{authLoading ? 'Connecting...' : 'Sign in'}</span>
        </button>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-5 py-6 md:py-10">
        <div className="grid items-center gap-8 lg:grid-cols-12">
          {/* Hero Left */}
          <div className="lg:col-span-8 space-y-6">
            <div className="inline-flex items-center gap-3 rounded-2xl border border-[#24242F] bg-[#14141C] px-4 py-2 text-xs text-[#9A9AB0]">
              <ShieldCheck className="h-4 w-4 text-cyan-400" />
              <span>Full-screen installable PWA · Zero-history Ghost Mode</span>
            </div>

            <div className="flex items-center gap-4">
              <GhostLogo size={68} animate glow />
              <div>
                <h1 className="font-display text-4xl font-bold tracking-tight text-[#EDEDF5] sm:text-5xl">
                  @GHOST AI
                </h1>
                <p className="mt-1 font-display text-lg font-medium ghost-gradient-text sm:text-xl">
                  Fast. Private. Limitless.
                </p>
              </div>
            </div>

            <p className="max-w-2xl text-sm leading-relaxed text-[#9A9AB0] sm:text-base">
              {BRAND_DESCRIPTION}
            </p>

            <SignInDiagnostics diagnosis={authError} className="max-w-xl" />

            {/* Primary & Secondary CTAs */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <button
                type="button"
                data-testid="landing-install-btn"
                onClick={handlePrimaryInstall}
                className="inline-flex min-h-[52px] items-center justify-center gap-2.5 rounded-2xl ghost-gradient px-6 text-sm font-semibold text-white ghost-glow transition-transform active:scale-[0.98]"
              >
                <Download className="h-4 w-4" />
                <span>
                  {installStatus === 'ios'
                    ? 'Install @GHOST AI on iPhone'
                    : 'Install @GHOST AI'}
                </span>
              </button>

              <button
                type="button"
                data-testid="landing-open-browser-btn"
                onClick={() => {
                  triggerHaptic(8);
                  onOpenInBrowser();
                }}
                className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border border-[#24242F] bg-[#14141C] px-6 text-sm font-medium text-[#EDEDF5] transition-colors hover:border-violet-500/50"
              >
                <ExternalLink className="h-4 w-4 text-[#9A9AB0]" />
                <span>Open in browser</span>
              </button>
            </div>

            {/* Automatic iOS Safari Guide OR Desktop Browser Install Guide */}
            {(isIOS || showInstallHelp) && (
              isIOS ? (
                <IOSSafariGuideCard
                  onClose={!isIOS ? () => setShowInstallHelp(false) : undefined}
                />
              ) : (
                <div
                  data-testid="desktop-install-guide"
                  className="rounded-3xl border border-[#24242F] bg-[#14141C] p-5 text-xs leading-relaxed text-[#9A9AB0]"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-display text-sm font-semibold text-[#EDEDF5]">
                      How to install @GHOST AI
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowInstallHelp(false)}
                      className="text-[#9A9AB0] hover:text-white"
                    >
                      Close
                    </button>
                  </div>
                  <p className="mt-2">
                    In Chrome, Edge, or Android, tap the install icon in the address bar or browser menu (&ldquo;Install app&rdquo; / &ldquo;Add to Home screen&rdquo;). On iPhone/iPad Safari, tap Share and select &ldquo;Add to Home Screen&rdquo;.
                  </p>
                </div>
              )
            )}
          </div>

          {/* Desktop QR Code Card */}
          <div className="hidden lg:col-span-4 lg:flex lg:justify-end">
            <div
              data-testid="desktop-qr-card"
              className="w-full max-w-[280px] rounded-3xl border border-[#24242F] bg-[#14141C] p-5 text-center"
            >
              <div className="mx-auto inline-flex overflow-hidden rounded-2xl border border-[#24242F] bg-[#14141C] p-2">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt="QR code to open and install @GHOST AI on your phone"
                    className="h-44 w-44 rounded-xl"
                  />
                ) : (
                  <div className="flex h-44 w-44 items-center justify-center rounded-xl bg-[#0A0A0F] text-xs text-[#9A9AB0]">
                    Generating QR...
                  </div>
                )}
              </div>
              <h2 className="mt-4 font-display text-sm font-semibold text-[#EDEDF5]">
                Scan to install on your phone
              </h2>
              <p className="mt-1 text-xs text-[#9A9AB0]">
                Point your iPhone or Android camera to open and add @GHOST AI to your home screen.
              </p>
            </div>
          </div>
        </div>

        {/* 6 Feature Highlights Row */}
        <section aria-label="Core Features" className="mt-10 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {FEATURES.map((feat) => {
            const Icon = feat.icon;
            return (
              <div
                key={feat.title}
                className="rounded-2xl border border-[#24242F] bg-[#14141C] p-4"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#1A1A24] text-cyan-400">
                  <Icon className="h-4 w-4" />
                </div>
                <h2 className="mt-3 font-display text-sm font-semibold text-[#EDEDF5]">
                  {feat.title}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#9A9AB0]">
                  {feat.desc}
                </p>
              </div>
            );
          })}
        </section>
      </main>

      {/* Footer */}
      <footer className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 border-t border-[#24242F] px-5 py-5 pb-safe text-xs text-[#9A9AB0]">
        <div>@GHOST AI · {BRAND_DOMAIN} · Fast. Private. Limitless.</div>
        <div className="flex items-center gap-5">
          <a
            href={SUPPORT_MAILTO}
            className="hover:text-[#EDEDF5] underline-offset-4 hover:underline"
          >
            {SUPPORT_EMAIL}
          </a>
          <a
            href="/privacy"
            onClick={(e) => {
              e.preventDefault();
              onNavigateLegal('privacy');
            }}
            className="hover:text-[#EDEDF5] underline-offset-4 hover:underline"
          >
            Privacy
          </a>
          <a
            href="/terms"
            onClick={(e) => {
              e.preventDefault();
              onNavigateLegal('terms');
            }}
            className="hover:text-[#EDEDF5] underline-offset-4 hover:underline"
          >
            Terms
          </a>
        </div>
      </footer>
    </div>
  );
};
