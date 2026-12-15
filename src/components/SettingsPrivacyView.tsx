import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Download,
  Globe,
  Lock,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import {
  CLAUDE_MODEL_OPTIONS,
  type AiEngine,
  type ClaudeModelOption,
  type MemoryItem,
  type SpeedMode,
} from '../types/ghost';
import type { InstallStatus } from '../hooks/usePWAInstall';
import type { AuthErrorDiagnosis } from '../utils/authErrors';
import { authorizedFetch } from '../lib/apiClient';
import { IOSSafariGuideCard } from './LandingPage';
import { SignInDiagnostics } from './SignInDiagnostics';
import { hashPin, triggerHaptic } from '../lib/clientUtils';
import { BRAND_DOMAIN, SUPPORT_EMAIL, SUPPORT_MAILTO } from '../lib/brandConfig';
import { validateDomainInput } from '../utils/domainValidator';

type UsageBucketKey = 'chat' | 'image' | 'video' | 'voice' | 'code' | 'creator';

interface UsageEntry {
  used: number;
  limit: number;
  remaining: number;
}

interface UsageApiResponse {
  quotas: Record<UsageBucketKey, UsageEntry>;
  isOwner?: boolean;
  videoEnabled?: boolean;
  killSwitches?: {
    global?: boolean;
    image?: boolean;
    video?: boolean;
    voice?: boolean;
  };
}

const USAGE_LABELS: Array<{ key: UsageBucketKey; label: string }> = [
  { key: 'chat', label: 'Chat' },
  { key: 'image', label: 'Image Studio' },
  { key: 'video', label: 'Video Studio' },
  { key: 'voice', label: 'Voice Mode' },
  { key: 'code', label: 'Code & Data' },
  { key: 'creator', label: 'Creator Toolkit' },
];

interface SettingsPrivacyViewProps {
  user: { uid: string; email: string | null; displayName: string | null } | null;
  guestModeActive?: boolean;
  onEnableGuestMode?: () => Promise<void> | void;
  onExitGuestMode?: () => void;
  onGoogleSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  authLoading?: boolean;
  authError?: AuthErrorDiagnosis | null;
  videoEnabled?: boolean;
  defaultSpeedMode: SpeedMode;
  onChangeDefaultSpeedMode: (mode: SpeedMode) => void;
  preferredEngine: AiEngine;
  onChangePreferredEngine: (engine: AiEngine) => void;
  claudeModel: ClaudeModelOption;
  onChangeClaudeModel: (model: ClaudeModelOption) => void;
  anthropicConfigured?: boolean;
  memories: MemoryItem[];
  onAddMemory: (item: { category: string; content: string }) => void;
  onDeleteMemory: (id: string) => void;
  pinEnabled: boolean;
  onConfigurePin: (enabled: boolean, pinHash: string) => void;
  onExportAllData: () => void;
  onDeleteAllData: () => Promise<void>;
  installStatus: InstallStatus;
  onInstallApp: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  onNavigateLegal: (page: 'privacy' | 'terms') => void;
  onNavigateAdminLaunch?: () => void;
}

export const SettingsPrivacyView: React.FC<SettingsPrivacyViewProps> = ({
  user,
  guestModeActive = false,
  onEnableGuestMode,
  onExitGuestMode,
  onGoogleSignIn,
  onSignOut,
  authLoading = false,
  authError = null,
  videoEnabled = false,
  defaultSpeedMode,
  onChangeDefaultSpeedMode,
  preferredEngine,
  onChangePreferredEngine,
  claudeModel,
  onChangeClaudeModel,
  anthropicConfigured = false,
  memories,
  onAddMemory,
  onDeleteMemory,
  pinEnabled,
  onConfigurePin,
  onExportAllData,
  onDeleteAllData,
  installStatus,
  onInstallApp,
  onNavigateLegal,
  onNavigateAdminLaunch,
}) => {
  const [memCategory, setMemCategory] = useState('Preference');
  const [memContent, setMemContent] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [wiping, setWiping] = useState(false);
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [usageData, setUsageData] = useState<UsageApiResponse | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [domainInput, setDomainInput] = useState(BRAND_DOMAIN);
  const domainValidation = validateDomainInput(domainInput);

  const canFetchUsage = Boolean(user || guestModeActive);

  const loadUsage = useCallback(async () => {
    if (!canFetchUsage) {
      setUsageData(null);
      setUsageError(null);
      return;
    }
    setUsageLoading(true);
    setUsageError(null);
    try {
      const res = await authorizedFetch('/api/usage', { method: 'GET' });
      const data = (await res.json()) as UsageApiResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Could not load usage right now.');
      }
      setUsageData(data);
    } catch (err) {
      setUsageError(err instanceof Error ? err.message : 'Unable to load usage.');
    } finally {
      setUsageLoading(false);
    }
  }, [canFetchUsage]);

  useEffect(() => {
    void loadUsage();
  }, [loadUsage]);

  const handleSavePin = async () => {
    if (!/^\d{4}$/.test(newPin)) return;
    const hashed = await hashPin(newPin);
    onConfigurePin(true, hashed);
    setNewPin('');
    triggerHaptic(12);
  };

  const installStatusLabel =
    installStatus === 'installed'
      ? 'Installed (Standalone App)'
      : installStatus === 'installable'
        ? 'Installable'
        : installStatus === 'ios'
          ? 'Installable via Safari Share Menu'
          : installStatus === 'in-app'
            ? 'In-App Browser (Open in Safari or Chrome)'
            : 'Not supported in this browser context';

  return (
    <div className="mx-auto max-w-4xl space-y-6 overflow-y-auto px-4 py-6 md:px-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#EDEDF5]">Settings & Privacy</h1>
        <p className="mt-1 text-sm text-[#9A9AB0]">
          Manage account sync, daily usage limits, app installation, app lock, long-term memory, and data ownership.
        </p>
      </div>

      {/* Account & Sync */}
      <section className="rounded-3xl border border-[#24242F] bg-[#14141C] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#EDEDF5]">Account</h2>
            <p className="mt-1 text-xs text-[#9A9AB0]">
              {user
                ? `Signed in as ${user.displayName || user.email} (${user.email})`
                : guestModeActive
                  ? 'Guest Mode active · Chat & AI tools work without Google Sign-In (saved locally on this device).'
                  : 'Not signed in · Use Guest Mode immediately or sign in with Google for cloud sync and higher quotas.'}
            </p>
          </div>
          {user ? (
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl border border-[#24242F] bg-[#1A1A24] px-4 text-xs font-medium text-[#EDEDF5] hover:border-rose-500/40"
            >
              <LogOut className="h-4 w-4" />
              <span>Sign Out</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {!guestModeActive && onEnableGuestMode && (
                <button
                  type="button"
                  onClick={() => void onEnableGuestMode()}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl ghost-gradient px-5 text-xs font-semibold text-white"
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>Continue without Google</span>
                </button>
              )}
              {guestModeActive && onExitGuestMode && (
                <button
                  type="button"
                  onClick={onExitGuestMode}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl border border-[#24242F] bg-[#1A1A24] px-4 text-xs font-medium text-[#EDEDF5] hover:border-rose-500/40"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Exit Guest Mode</span>
                </button>
              )}
              <button
                type="button"
                disabled={authLoading}
                onClick={() => void onGoogleSignIn()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl border border-[#24242F] bg-[#1A1A24] px-4 text-xs font-semibold text-[#EDEDF5] hover:border-violet-500/40 disabled:opacity-50"
              >
                <LogIn className="h-4 w-4 text-cyan-400" />
                <span>{authLoading ? 'Signing in...' : 'Sign in with Google'}</span>
              </button>
            </div>
          )}
        </div>

        <SignInDiagnostics diagnosis={authError} />
      </section>

      {/* Today's Usage Meter (Read-Only) */}
      <section
        data-testid="settings-usage-meter"
        className="rounded-3xl border border-[#24242F] bg-[#14141C] p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#1A1A24] text-cyan-400">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                Today&apos;s usage
              </h2>
              <p className="mt-0.5 text-xs text-[#9A9AB0]">
                Your remaining daily AI allowance (resets daily at 00:00 UTC).
              </p>
            </div>
          </div>

          {canFetchUsage && (
            <button
              type="button"
              disabled={usageLoading}
              onClick={() => void loadUsage()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#24242F] bg-[#1A1A24] px-3 text-xs font-medium text-[#EDEDF5] hover:border-cyan-500/40 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${usageLoading ? 'animate-spin' : ''}`} />
              <span>{usageLoading ? 'Refreshing...' : 'Refresh'}</span>
            </button>
          )}
        </div>

        {!canFetchUsage ? (
          <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-4 text-xs text-[#9A9AB0]">
            Enable Guest Mode or sign in with Google above to view your remaining daily quotas for Chat, Voice, Image, Code, and Creator tools.
          </div>
        ) : usageError ? (
          <div className="rounded-2xl border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200">
            {usageError}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {USAGE_LABELS.map(({ key, label }) => {
              const entry = usageData?.quotas?.[key];
              const isVideoPaused =
                key === 'video' &&
                (usageData?.videoEnabled === false ||
                  usageData?.killSwitches?.video === true ||
                  !videoEnabled);
              const limit = entry?.limit ?? 0;
              const remaining = entry?.remaining ?? 0;
              const pct = limit > 0 ? Math.min(100, Math.max(0, Math.round((remaining / limit) * 100))) : 0;

              return (
                <div
                  key={key}
                  className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[#EDEDF5]">{label}</span>
                    {isVideoPaused ? (
                      <span className="font-mono text-[11px] text-amber-300">Coming soon</span>
                    ) : entry ? (
                      <span className="font-mono text-[11px] text-cyan-300">
                        {remaining} / {limit} left
                      </span>
                    ) : (
                      <span className="font-mono text-[11px] text-[#9A9AB0]">Loading...</span>
                    )}
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1A1A24]">
                    <div
                      className="h-full rounded-full ghost-gradient transition-all duration-300"
                      style={{ width: isVideoPaused ? '0%' : `${entry ? pct : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* PWA Install Status */}
      <section
        data-testid="settings-install-status"
        className="rounded-3xl border border-[#24242F] bg-[#14141C] p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#1A1A24] text-cyan-400">
              {installStatus === 'installed' ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              ) : (
                <Smartphone className="h-5 w-5" />
              )}
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                Install status
              </h2>
              <p className="mt-0.5 text-xs text-[#9A9AB0]">{installStatusLabel}</p>
            </div>
          </div>

          {installStatus === 'installable' && (
            <button
              type="button"
              onClick={() => void onInstallApp()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl ghost-gradient px-5 text-xs font-semibold text-white"
            >
              <Download className="h-4 w-4" />
              <span>Install @GHOST AI</span>
            </button>
          )}

          {installStatus === 'ios' && (
            <button
              type="button"
              onClick={() => setShowIosGuide((v) => !v)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl border border-[#24242F] bg-[#1A1A24] px-4 text-xs font-semibold text-[#EDEDF5] hover:border-cyan-500/40"
            >
              <Download className="h-4 w-4 text-cyan-400" />
              <span>{showIosGuide ? 'Hide iOS Steps' : 'Install on iPhone'}</span>
            </button>
          )}
        </div>

        {showIosGuide && <IOSSafariGuideCard onClose={() => setShowIosGuide(false)} />}
      </section>

      {/* AI Engine & Claude Model Presets */}
      <section
        data-testid="settings-ai-engine"
        className="rounded-3xl border border-[#24242F] bg-[#14141C] p-5 space-y-4"
      >
        <div>
          <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
            AI Engine &amp; Model Selection
          </h2>
          <p className="mt-1 text-xs text-[#9A9AB0]">
            Choose Google Gemini or Anthropic Claude presets including claude-haiku-5-5, claude-Mythos 5.2, and Fable 5.2.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {(
            [
              { id: 'gemini' as AiEngine, title: 'Google Gemini', sub: 'Flash Lite / Hydrogen (Default)' },
              { id: 'claude' as AiEngine, title: 'Anthropic Claude', sub: 'Haiku 5.5 · Mythos 5.2 · Fable 5.2' },
            ] as const
          ).map((eng) => (
            <button
              key={eng.id}
              type="button"
              onClick={() => {
                triggerHaptic(8);
                onChangePreferredEngine(eng.id);
              }}
              className={`min-h-[54px] rounded-2xl border px-3.5 py-2.5 text-left transition-colors ${
                preferredEngine === eng.id
                  ? 'ghost-gradient border-transparent text-white'
                  : 'border-[#24242F] bg-[#0A0A0F] text-[#EDEDF5] hover:border-cyan-500/40'
              }`}
            >
              <div className="text-xs font-semibold">{eng.title}</div>
              <div
                className={`mt-0.5 text-[11px] ${
                  preferredEngine === eng.id ? 'text-white/85' : 'text-[#9A9AB0]'
                }`}
              >
                {eng.sub}
              </div>
            </button>
          ))}
        </div>

        {preferredEngine === 'claude' && (
          <div className="space-y-2.5 border-t border-[#24242F] pt-3">
            <div className="text-xs font-medium text-[#EDEDF5]">Claude Model Preset</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {CLAUDE_MODEL_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    triggerHaptic(6);
                    onChangeClaudeModel(opt.id);
                  }}
                  className={`rounded-2xl border px-3.5 py-2.5 text-left transition-colors ${
                    claudeModel === opt.id
                      ? 'border-cyan-400/70 bg-cyan-950/30 text-[#EDEDF5]'
                      : 'border-[#24242F] bg-[#0A0A0F] text-[#9A9AB0] hover:text-[#EDEDF5]'
                  }`}
                >
                  <div className="font-mono text-xs font-semibold text-[#EDEDF5]">{opt.label}</div>
                  <div className="mt-0.5 text-[11px] text-[#9A9AB0]">{opt.description}</div>
                </button>
              ))}
            </div>
            {!anthropicConfigured && (
              <p className="rounded-2xl border border-amber-500/30 bg-amber-950/20 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-200">
                Server notice: No valid <code className="font-mono">sk-ant-</code>{' '}
                <code className="font-mono">ANTHROPIC_API_KEY</code> is configured right now, so requests automatically fall back to Google Gemini until a valid Anthropic key is set in Secrets.
              </p>
            )}
          </div>
        )}
      </section>

      {/* Default Speed Mode & PIN App Lock */}
      <div className="grid gap-5 md:grid-cols-2">
        <section className="rounded-3xl border border-[#24242F] bg-[#14141C] p-5">
          <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
            Default Speed Mode
          </h2>
          <p className="mt-1 text-xs text-[#9A9AB0]">
            Fast uses low-latency Flash by default; Auto escalates complex tasks automatically.
          </p>
          <div className="mt-4 grid grid-cols-3 gap-2">
            {(['fast', 'deep', 'auto'] as SpeedMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onChangeDefaultSpeedMode(m)}
                className={`min-h-[44px] rounded-xl border text-xs font-medium capitalize ${
                  defaultSpeedMode === m
                    ? 'ghost-gradient border-transparent text-white'
                    : 'border-[#24242F] bg-[#0A0A0F] text-[#9A9AB0]'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </section>

        <section className="rounded-3xl border border-[#24242F] bg-[#14141C] p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-cyan-400" />
              <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                PIN App Lock
              </h2>
            </div>
            {pinEnabled && (
              <button
                type="button"
                onClick={() => onConfigurePin(false, '')}
                className="text-xs text-rose-300 hover:underline"
              >
                Disable PIN
              </button>
            )}
          </div>
          <p className="mt-1 text-xs text-[#9A9AB0]">
            {pinEnabled
              ? '4-digit SHA-256 PIN lock is active on startup.'
              : 'Require a 4-digit PIN before opening your workspace.'}
          </p>
          <div className="mt-3 flex gap-2">
            <label htmlFor="pin-setup-input" className="sr-only">
              4-digit PIN
            </label>
            <input
              id="pin-setup-input"
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={newPin}
              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="Enter 4 digits"
              className="min-h-[42px] flex-1 rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 font-mono text-sm text-[#EDEDF5]"
            />
            <button
              type="button"
              disabled={!/^\d{4}$/.test(newPin)}
              onClick={() => void handleSavePin()}
              className="min-h-[42px] rounded-xl border border-[#24242F] bg-[#1A1A24] px-4 text-xs font-semibold text-[#EDEDF5] hover:border-cyan-500/40 disabled:opacity-40"
            >
              {pinEnabled ? 'Update PIN' : 'Enable PIN'}
            </button>
          </div>
        </section>
      </div>

      {/* Long-Term Memory Manager */}
      <section className="rounded-3xl border border-[#24242F] bg-[#14141C] p-5">
        <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
          Long-Term Memory ({memories.length})
        </h2>
        <p className="mt-1 text-xs text-[#9A9AB0]">
          Optional context @GHOST AI uses to personalize responses. Not sent during Ghost Mode.
        </p>

        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={memCategory}
            onChange={(e) => setMemCategory(e.target.value)}
            placeholder="Category"
            className="min-h-[42px] rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5] sm:w-36"
          />
          <input
            type="text"
            value={memContent}
            onChange={(e) => setMemContent(e.target.value)}
            placeholder="Add a memory (e.g., I build full-stack TypeScript apps)"
            className="min-h-[42px] flex-1 rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5]"
          />
          <button
            type="button"
            disabled={!memContent.trim()}
            onClick={() => {
              onAddMemory({ category: memCategory.trim() || 'Note', content: memContent.trim() });
              setMemContent('');
              triggerHaptic(8);
            }}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl ghost-gradient px-4 text-xs font-semibold text-white disabled:opacity-40"
          >
            <Plus className="h-4 w-4" />
            <span>Add</span>
          </button>
        </div>

        <div className="mt-4 space-y-2">
          {memories.map((mem) => (
            <div
              key={mem.id}
              className="flex items-center justify-between gap-3 rounded-2xl border border-[#24242F] bg-[#0A0A0F] px-3.5 py-2.5 text-xs"
            >
              <div>
                <span className="font-medium text-cyan-300">{mem.category}</span>
                <span className="mx-2 text-[#9A9AB0]">·</span>
                <span className="text-[#EDEDF5]">{mem.content}</span>
              </div>
              <button
                type="button"
                onClick={() => onDeleteMemory(mem.id)}
                aria-label={`Delete memory ${mem.content}`}
                className="inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-xl text-[#9A9AB0] hover:text-rose-300"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Custom Domain Validator */}
      <section
        data-testid="settings-domain-validator"
        className="rounded-3xl border border-[#24242F] bg-[#14141C] p-5 space-y-3"
      >
        <div className="flex items-start gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#1A1A24] text-cyan-400">
            <Globe className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
              Custom Domain Validator
            </h2>
            <p className="mt-0.5 text-xs text-[#9A9AB0]">
              Verify domain formatting before mapping DNS in your domain registrar, Cloud Run, or Firebase Authorized Domains.
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor="custom-domain-input" className="sr-only">
            Custom domain name
          </label>
          <input
            id="custom-domain-input"
            type="text"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={domainInput}
            onChange={(e) => setDomainInput(e.target.value)}
            placeholder="e.g. ghost.ai"
            aria-invalid={domainValidation.status === 'invalid'}
            aria-describedby="domain-validation-feedback"
            className={`min-h-[44px] flex-1 rounded-xl border bg-[#0A0A0F] px-3.5 font-mono text-xs text-[#EDEDF5] focus:outline-none ${
              domainValidation.status === 'invalid'
                ? 'border-rose-500/70 focus:border-rose-400'
                : domainValidation.status === 'valid'
                  ? 'border-emerald-500/60 focus:border-emerald-400'
                  : 'border-[#24242F] focus:border-cyan-500/60'
            }`}
          />
          {domainInput !== BRAND_DOMAIN && (
            <button
              type="button"
              onClick={() => setDomainInput(BRAND_DOMAIN)}
              className="min-h-[44px] rounded-xl border border-[#24242F] bg-[#1A1A24] px-3.5 text-xs font-medium text-[#EDEDF5] hover:border-cyan-500/40"
            >
              Reset to {BRAND_DOMAIN}
            </button>
          )}
        </div>

        <div
          id="domain-validation-feedback"
          role="status"
          aria-live="polite"
          data-testid="domain-validation-feedback"
          className={`rounded-2xl border px-3.5 py-2.5 text-xs ${
            domainValidation.status === 'invalid'
              ? 'border-rose-500/40 bg-rose-950/30 text-rose-200'
              : domainValidation.status === 'valid'
                ? 'border-emerald-500/40 bg-emerald-950/25 text-emerald-200'
                : 'border-[#24242F] bg-[#0A0A0F] text-[#9A9AB0]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {domainValidation.status === 'invalid' ? (
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-300" />
              ) : domainValidation.status === 'valid' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              ) : null}
              <span>{domainValidation.message}</span>
            </div>

            {domainValidation.suggestion && (
              <button
                type="button"
                onClick={() => {
                  setDomainInput(domainValidation.suggestion ?? '');
                  triggerHaptic(8);
                }}
                className="rounded-lg border border-cyan-400/40 bg-[#14141C] px-2.5 py-1 font-mono text-[11px] font-semibold text-cyan-300 hover:border-cyan-300"
              >
                Use {domainValidation.suggestion}
              </button>
            )}
          </div>

          {domainValidation.valid && (
            <div className="mt-2 border-t border-emerald-500/20 pt-2 text-[11px] text-emerald-100/85">
              Expected <code className="font-mono">APP_URL</code>:{' '}
              <code className="font-mono text-white">https://{domainValidation.normalizedDomain}</code>
            </div>
          )}
        </div>
      </section>

      {/* Privacy Transparency & Data Controls */}
      <section className="rounded-3xl border border-[#24242F] bg-[#14141C] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-cyan-400" />
          <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
            Privacy Transparency & Data Controls
          </h2>
        </div>

        <div className="space-y-2 text-xs leading-relaxed text-[#9A9AB0]">
          <p>
            <strong className="text-[#EDEDF5]">What is sent to the AI provider:</strong> Only your active prompt, recent conversation turns (excluding Ghost Mode history), optional selected attachments, and enabled project/memory context are forwarded via our server-side Gemini API proxy. Your API key never leaves the server.
          </p>
          <p>
            <strong className="text-[#EDEDF5]">Ghost Mode guarantee:</strong> Ghost Mode threads live strictly in temporary browser memory, skip long-term memory injection, and are wiped immediately when toggled off or closed.
          </p>
          <p>
            <strong className="text-[#EDEDF5]">Zero content analytics:</strong> @GHOST AI never logs user message content or secrets to telemetry.
          </p>
          <p>
            <strong className="text-[#EDEDF5]">Domain &amp; Support:</strong>{' '}
            <span className="font-mono text-[#EDEDF5]">{BRAND_DOMAIN}</span> ·{' '}
            <a href={SUPPORT_MAILTO} className="font-mono text-cyan-300 hover:underline">
              {SUPPORT_EMAIL}
            </a>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-[#24242F] pt-4">
          <button
            type="button"
            onClick={onExportAllData}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl border border-[#24242F] bg-[#1A1A24] px-4 text-xs font-medium text-[#EDEDF5] hover:border-cyan-500/40"
          >
            <Download className="h-4 w-4 text-cyan-400" />
            <span>Export All Data (JSON)</span>
          </button>

          {!confirmWipe ? (
            <button
              type="button"
              onClick={() => setConfirmWipe(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl border border-rose-500/40 bg-rose-950/30 px-4 text-xs font-medium text-rose-200 hover:bg-rose-950/50"
            >
              <Trash2 className="h-4 w-4" />
              <span>Delete All Data</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={wiping}
                onClick={async () => {
                  setWiping(true);
                  await onDeleteAllData();
                  setWiping(false);
                  setConfirmWipe(false);
                }}
                className="min-h-[44px] rounded-2xl bg-rose-600 px-4 text-xs font-semibold text-white"
              >
                {wiping ? 'Wiping...' : 'Confirm Permanent Delete'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmWipe(false)}
                className="min-h-[44px] rounded-2xl border border-[#24242F] px-3 text-xs text-[#9A9AB0]"
              >
                Cancel
              </button>
            </div>
          )}

          <div className="ml-auto flex items-center gap-4 text-xs text-[#9A9AB0]">
            <button
              type="button"
              onClick={() => onNavigateLegal('privacy')}
              className="hover:text-[#EDEDF5] hover:underline"
            >
              Privacy Policy
            </button>
            <button
              type="button"
              onClick={() => onNavigateLegal('terms')}
              className="hover:text-[#EDEDF5] hover:underline"
            >
              Terms of Service
            </button>
          </div>
        </div>
      </section>

      {usageData?.isOwner && onNavigateAdminLaunch && (
        <section
          data-testid="settings-owner-launch-link"
          className="rounded-3xl border border-cyan-500/30 bg-[#14141C] p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#1A1A24] text-cyan-400">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                  Owner Launch Readiness
                </h2>
                <p className="mt-0.5 text-xs text-[#9A9AB0]">
                  Run live checks on Authorized Domains, Firestore rules & TTL policies, runtime IAM, and PWA assets.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onNavigateAdminLaunch}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl ghost-gradient px-5 text-xs font-semibold text-white"
            >
              <span>Open Launch Readiness</span>
            </button>
          </div>
        </section>
      )}
    </div>
  );
};
