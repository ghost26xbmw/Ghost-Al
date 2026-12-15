import React, { useEffect, useState } from 'react';
import { ArrowRight, Lock, Shield, Sparkles, Zap } from 'lucide-react';
import { GhostLogo } from './GhostLogo';
import { triggerHaptic } from '../lib/clientUtils';
import { BRAND_DESCRIPTION } from '../lib/brandConfig';

interface OnboardingFlowProps {
  onGoogleSignIn: () => Promise<void>;
  onContinueAsGuest: () => void;
  authError: string | null;
  authLoading: boolean;
}

const SLIDES = [
  {
    key: 'fast',
    icon: Zap,
    title: 'Fast by default',
    description:
      'Token-by-token streaming with instant Flash speed for everyday tasks, escalating to deep reasoning only when a problem demands it.',
  },
  {
    key: 'private',
    icon: Shield,
    title: 'Private on demand',
    description:
      'One-tap Ghost Mode keeps sensitive chats strictly out of history and wipes memory on close, backed by isolated per-user rules.',
  },
  {
    key: 'powerful',
    icon: Sparkles,
    title: 'Limitless studios',
    description:
      'Real-time voice, live web research, image & storyboard video studios, Python code execution, CSV charts, and YouTube creator tools.',
  },
];

export const OnboardingFlow: React.FC<OnboardingFlowProps> = ({
  onGoogleSignIn,
  onContinueAsGuest,
  authError,
  authLoading,
}) => {
  const [phase, setPhase] = useState<'splash' | 'slides' | 'signin'>('splash');
  const [slideIdx, setSlideIdx] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => {
      setPhase((prev) => (prev === 'splash' ? 'slides' : prev));
    }, 900);
    return () => clearTimeout(timer);
  }, []);

  if (phase === 'splash') {
    return (
      <div
        data-testid="splash-screen"
        className="flex min-h-screen flex-col items-center justify-center bg-[#0A0A0F] px-6 text-center"
      >
        <GhostLogo size={88} animate glow />
        <h1 className="mt-6 font-display text-3xl font-bold tracking-tight text-[#EDEDF5]">
          @GHOST AI
        </h1>
        <p className="mt-2 max-w-md text-sm text-[#9A9AB0]">{BRAND_DESCRIPTION}</p>
        <button
          type="button"
          onClick={() => setPhase('slides')}
          className="mt-8 min-h-[44px] rounded-2xl border border-[#24242F] bg-[#14141C] px-6 py-2.5 text-sm font-medium text-[#EDEDF5] transition-colors hover:border-violet-500/50"
        >
          Continue
        </button>
      </div>
    );
  }

  if (phase === 'slides') {
    const active = SLIDES[slideIdx];
    const Icon = active.icon;
    const isLast = slideIdx === SLIDES.length - 1;

    return (
      <div
        data-testid="onboarding-screen"
        className="flex min-h-screen flex-col items-center justify-between bg-[#0A0A0F] px-6 py-8 md:justify-center"
      >
        <div className="flex w-full max-w-md flex-1 flex-col justify-between md:flex-initial md:gap-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <GhostLogo size={32} />
              <span className="font-display text-lg font-semibold text-[#EDEDF5]">@GHOST AI</span>
            </div>
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setPhase('signin');
              }}
              className="min-h-[44px] px-3 text-sm font-medium text-[#9A9AB0] transition-colors hover:text-[#EDEDF5]"
            >
              Skip
            </button>
          </div>

          <div className="my-auto py-6 md:my-0 md:py-0">
            <div className="rounded-3xl border border-[#24242F] bg-[#14141C] p-7">
              <div className="mb-6 flex h-14 w-14 items-center justify-center rounded-2xl ghost-gradient ghost-glow">
                <Icon className="h-7 w-7 text-white" />
              </div>
              <div className="text-xs font-medium text-[#9A9AB0]">
                0{slideIdx + 1} / 0{SLIDES.length}
              </div>
              <h2 className="mt-2 font-display text-2xl font-bold text-[#EDEDF5]">
                {active.title}
              </h2>
              <p className="mt-3 text-[15px] leading-relaxed text-[#9A9AB0]">
                {active.description}
              </p>

              <div className="mt-7 flex items-center gap-2">
                {SLIDES.map((s, idx) => (
                  <button
                    key={s.key}
                    type="button"
                    aria-label={`Slide ${idx + 1}: ${s.title}`}
                    onClick={() => setSlideIdx(idx)}
                    className={`h-2 rounded-full transition-all ${
                      idx === slideIdx ? 'w-8 ghost-gradient' : 'w-2 bg-[#24242F]'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                if (isLast) {
                  setPhase('signin');
                } else {
                  setSlideIdx((i) => i + 1);
                }
              }}
              className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl ghost-gradient px-6 py-3 text-sm font-semibold text-white ghost-glow transition-transform active:scale-[0.98]"
            >
              <span>{isLast ? 'Get Started' : 'Next'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="signin-screen"
      className="flex min-h-screen flex-col items-center justify-center bg-[#0A0A0F] px-6 py-10"
    >
      <div className="w-full max-w-md rounded-3xl border border-[#24242F] bg-[#14141C] p-7">
        <div className="flex flex-col items-center text-center">
          <GhostLogo size={64} animate glow />
          <h1 className="mt-5 font-display text-2xl font-bold text-[#EDEDF5]">
            Sign in to @GHOST AI
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#9A9AB0]">
            Sync your chats, projects, memories, and studio assets privately with your Google account, or start immediately in a local session.
          </p>
        </div>

        {authError && (
          <div
            role="alert"
            className="mt-5 rounded-2xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200"
          >
            {authError}
          </div>
        )}

        <div className="mt-7 space-y-3">
          <button
            type="button"
            disabled={authLoading}
            onClick={() => {
              triggerHaptic();
              void onGoogleSignIn();
            }}
            className="flex min-h-[50px] w-full items-center justify-center gap-2.5 rounded-2xl ghost-gradient px-5 py-3 text-sm font-semibold text-white ghost-glow transition-transform active:scale-[0.98] disabled:opacity-60"
          >
            <span>{authLoading ? 'Connecting...' : 'Sign in with Google'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic();
              onContinueAsGuest();
            }}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-[#24242F] bg-[#1A1A24] px-5 py-3 text-sm font-medium text-[#EDEDF5] transition-colors hover:border-violet-500/40"
          >
            <Lock className="h-4 w-4 text-[#9A9AB0]" />
            <span>Continue without signing in</span>
          </button>
        </div>

        <p className="mt-5 text-center text-xs text-[#9A9AB0]">
          Local preview stores data on this device. Ghost Mode chats are never saved anywhere.
        </p>
      </div>
    </div>
  );
};
