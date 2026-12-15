import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  HelpCircle,
  Lock,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { authorizedFetch, AuthRequiredError } from '../lib/apiClient';
import { SignInDiagnostics } from './SignInDiagnostics';
import type { AuthErrorDiagnosis } from '../utils/authErrors';
import {
  formatLaunchReadinessPlainText,
  statusLabelText,
  type LaunchReadinessReportDto,
  type ReadinessStatus,
} from '../utils/launchReport';

const MANUAL_CHECKLIST_STORAGE_KEY = 'ghost_admin_launch_checklist_v1';

function loadCompletedChecklist(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(MANUAL_CHECKLIST_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, boolean>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

interface LaunchReadinessPageProps {
  user: { uid: string; email: string | null; displayName: string | null } | null;
  onGoogleSignIn: () => Promise<void>;
  onSignOut?: () => Promise<void>;
  authLoading?: boolean;
  authError?: AuthErrorDiagnosis | null;
  onBackToApp: () => void;
}

function StatusBadge({ status }: { status: ReadinessStatus }) {
  const label = statusLabelText(status);
  if (status === 'ok') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-xs font-semibold text-emerald-400">
        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === 'warning') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-xs font-semibold text-amber-400">
        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-xs font-semibold text-rose-400">
        <XCircle className="h-4 w-4" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-xs font-semibold text-[#9A9AB0]">
      <HelpCircle className="h-4 w-4" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export const LaunchReadinessPage: React.FC<LaunchReadinessPageProps> = ({
  user,
  onGoogleSignIn,
  onSignOut,
  authLoading = false,
  authError = null,
  onBackToApp,
}) => {
  const [report, setReport] = useState<LaunchReadinessReportDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [deniedState, setDeniedState] = useState<{
    message: string;
    ownerConfigured: boolean;
    setupGuide?: string;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [completedManual, setCompletedManual] = useState<Record<string, boolean>>(() =>
    loadCompletedChecklist()
  );

  const handleCopy = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 2200);
    } catch {
      // Clipboard blocked in non-secure context; ignore cleanly
    }
  };

  const toggleManualItem = (id: string) => {
    setCompletedManual((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        window.localStorage.setItem(MANUAL_CHECKLIST_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const fetchReport = useCallback(async () => {
    if (!user) {
      setReport(null);
      setDeniedState(null);
      setErrorMessage(null);
      return;
    }

    setLoading(true);
    setErrorMessage(null);
    setDeniedState(null);

    try {
      const res = await authorizedFetch('/api/admin/launch-readiness', { method: 'GET' });
      const data = (await res.json()) as LaunchReadinessReportDto & {
        error?: string;
        ownerConfigured?: boolean;
        setupGuide?: string;
      };

      if (res.status === 403) {
        setDeniedState({
          message:
            data.error ||
            'Access denied. Only verified owner accounts listed in OWNER_EMAILS can view this page.',
          ownerConfigured: Boolean(data.ownerConfigured),
          setupGuide: data.setupGuide,
        });
        setReport(null);
        return;
      }

      if (!res.ok) {
        throw new Error(data.error || `Failed to load launch readiness (${res.status})`);
      }

      setReport(data);
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        setErrorMessage('Sign in with Google to access Launch Readiness.');
      } else {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to run launch readiness checks.'
        );
      }
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void fetchReport();
  }, [fetchReport]);

  const countByStatus = (status: ReadinessStatus) =>
    report?.checks.filter((c) => c.status === status).length ?? 0;

  return (
    <div className="min-h-screen bg-[#0A0A0F] text-[#EDEDF5]">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-[#24242F] bg-[#0A0A0F]/95 px-4 py-3 backdrop-blur-md md:px-6">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={onBackToApp}
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-[#24242F] bg-[#14141C] px-3 text-xs font-medium text-[#EDEDF5] hover:border-cyan-500/40"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Back to App</span>
            </button>
            <div className="min-w-0 truncate text-xs text-[#9A9AB0]">
              <span>@GHOST AI</span>
              <span className="mx-1.5">/</span>
              <span>Admin</span>
              <span className="mx-1.5">/</span>
              <span className="font-semibold text-[#EDEDF5]">Launch Readiness</span>
            </div>
          </div>

          {report && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void handleCopy(
                    'full-report',
                    formatLaunchReadinessPlainText(report, completedManual)
                  )
                }
                className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#24242F] bg-[#14141C] px-3.5 text-xs font-medium text-[#EDEDF5] hover:border-cyan-500/40"
              >
                {copiedId === 'full-report' ? (
                  <Check className="h-4 w-4 text-emerald-400" />
                ) : (
                  <ClipboardCopy className="h-4 w-4 text-cyan-400" />
                )}
                <span>{copiedId === 'full-report' ? 'Report copied' : 'Copy report'}</span>
              </button>

              <button
                type="button"
                disabled={loading}
                onClick={() => void fetchReport()}
                className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl ghost-gradient px-4 text-xs font-semibold text-white disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                <span>{loading ? 'Checking...' : 'Re-run checks'}</span>
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 md:px-6">
        {/* Unauthenticated State */}
        {!user && (
          <section
            data-testid="launch-auth-required"
            className="rounded-2xl border border-[#24242F] bg-[#14141C] p-6 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1A1A24] text-cyan-400">
                <Lock className="h-5 w-5" />
              </div>
              <div>
                <h1 className="font-display text-lg font-bold text-[#EDEDF5]">
                  Owner Sign-In Required
                </h1>
                <p className="mt-1 text-sm text-[#9A9AB0]">
                  Sign in with a verified Google account listed in <code className="font-mono text-[#EDEDF5]">OWNER_EMAILS</code> to run live launch diagnostics.
                </p>
              </div>
            </div>

            <SignInDiagnostics diagnosis={authError} />

            <button
              type="button"
              disabled={authLoading}
              onClick={() => void onGoogleSignIn()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl ghost-gradient px-5 text-xs font-semibold text-white disabled:opacity-50"
            >
              <LogIn className="h-4 w-4" />
              <span>{authLoading ? 'Signing in...' : 'Sign in with Google'}</span>
            </button>
          </section>
        )}

        {/* Loading Skeleton */}
        {user && loading && !report && (
          <section className="space-y-3" aria-label="Running launch readiness checks">
            {[1, 2, 3, 4, 5].map((n) => (
              <div
                key={n}
                className="h-24 animate-pulse rounded-2xl border border-[#24242F] bg-[#14141C]"
              />
            ))}
          </section>
        )}

        {/* 403 Owner Access Denied / OWNER_EMAILS Unset */}
        {user && deniedState && (
          <section
            data-testid="launch-owner-denied"
            className="rounded-2xl border border-rose-500/40 bg-[#14141C] p-6 space-y-4"
          >
            <div className="flex items-start gap-3">
              <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-rose-400" />
              <div className="space-y-2">
                <h1 className="font-display text-lg font-bold text-[#EDEDF5]">
                  {deniedState.ownerConfigured
                    ? 'Owner Access Required'
                    : 'OWNER_EMAILS Not Configured'}
                </h1>
                <p className="text-sm text-[#9A9AB0]">{deniedState.message}</p>
              </div>
            </div>

            {deniedState.ownerConfigured ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-[#24242F] bg-[#0A0A0F] p-4 space-y-2 text-xs text-[#9A9AB0]">
                  <p className="text-[#EDEDF5]">
                    Signed in as:{' '}
                    <code className="font-mono text-cyan-300">
                      {user.email || 'Unknown email'}
                    </code>
                  </p>
                  <p className="font-semibold text-[#EDEDF5]">How to fix:</p>
                  <ol className="list-decimal space-y-1 pl-4">
                    <li>
                      If you meant to use a different Google account, switch accounts below.
                    </li>
                    <li>
                      Otherwise open AI Studio Secrets (or Cloud Run Environment Variables) and make sure{' '}
                      <code className="font-mono text-cyan-300">OWNER_EMAILS</code> equals that exact email without quotes.
                    </li>
                    <li>
                      After updating <code className="font-mono text-cyan-300">OWNER_EMAILS</code>, press{' '}
                      <strong className="text-[#EDEDF5]">Publish</strong> again so the live site gets the updated variable.
                    </li>
                  </ol>
                </div>

                {onSignOut && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={authLoading}
                      onClick={() => {
                        void onSignOut().then(() => onGoogleSignIn());
                      }}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-xl ghost-gradient px-4 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      <LogIn className="h-4 w-4" />
                      <span>Switch Google Account</span>
                    </button>
                    <button
                      type="button"
                      disabled={authLoading}
                      onClick={() => void onSignOut()}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#24242F] bg-[#0A0A0F] px-4 text-xs font-medium text-[#EDEDF5] hover:border-cyan-500/40 disabled:opacity-50"
                    >
                      <LogOut className="h-4 w-4" />
                      <span>Sign out</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-[#24242F] bg-[#0A0A0F] p-4 space-y-2 text-xs text-[#9A9AB0]">
                <p className="font-semibold text-[#EDEDF5]">How to enable /admin/launch:</p>
                <ol className="list-decimal space-y-1 pl-4">
                  <li>Open AI Studio Secrets or Cloud Run Environment Variables.</li>
                  <li>
                    Add <code className="font-mono text-cyan-300">OWNER_EMAILS</code> set to your verified Google email (comma-separated for multiple owners).
                  </li>
                  <li>Redeploy or restart the server, then reload this page.</li>
                </ol>
              </div>
            )}
          </section>
        )}

        {/* Generic Error */}
        {user && errorMessage && (
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-[#14141C] p-5 text-sm text-rose-200">
            <p className="min-w-0 flex-1">{errorMessage}</p>
            <button
              type="button"
              disabled={loading}
              onClick={() => void fetchReport()}
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-rose-400/40 bg-[#0A0A0F] px-3.5 text-xs font-semibold text-[#EDEDF5] hover:border-rose-300 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Retry</span>
            </button>
          </section>
        )}

        {/* Live Report */}
        {user && report && (
          <>
            {/* Overview Summary Grid */}
            <section
              data-testid="launch-summary-grid"
              className="rounded-2xl border border-[#24242F] bg-[#14141C] p-5 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#24242F] pb-4">
                <div>
                  <h1 className="font-display text-xl font-bold text-[#EDEDF5]">
                    @GHOST AI Launch Readiness
                  </h1>
                  <p className="mt-1 font-mono text-xs text-[#9A9AB0]">
                    Checked {new Date(report.checkedAtIso).toLocaleString()} · Host:{' '}
                    <span className="text-[#EDEDF5]">{report.currentHost}</span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-4 font-mono text-xs">
                  <span className="text-emerald-400">{countByStatus('ok')} OK</span>
                  <span className="text-amber-400">{countByStatus('warning')} Warning</span>
                  <span className="text-rose-400">{countByStatus('failed')} Failed</span>
                  <span className="text-[#9A9AB0]">
                    {countByStatus('unverified')} Cannot verify
                  </span>
                </div>
              </div>

              <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-[#24242F] bg-[#0A0A0F] p-3">
                  <div className="text-[#9A9AB0]">Project ID</div>
                  <div className="mt-1 truncate font-mono text-[#EDEDF5]">{report.projectId}</div>
                </div>
                <div className="rounded-xl border border-[#24242F] bg-[#0A0A0F] p-3">
                  <div className="text-[#9A9AB0]">Firestore DB</div>
                  <div className="mt-1 truncate font-mono text-[#EDEDF5]">
                    {report.databaseId}
                  </div>
                </div>
                <div className="rounded-xl border border-[#24242F] bg-[#0A0A0F] p-3">
                  <div className="text-[#9A9AB0]">Runtime Identity</div>
                  <div className="mt-1 truncate font-mono text-[#EDEDF5]">
                    {report.runtimeServiceAccountEmail || 'Not detected'}
                  </div>
                </div>
                <div className="rounded-xl border border-[#24242F] bg-[#0A0A0F] p-3">
                  <div className="text-[#9A9AB0]">Strict Rules Deployment</div>
                  <div
                    className={`mt-1 font-mono font-semibold ${
                      report.strictRulesSafeToDeploy ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  >
                    {report.strictRulesSafeToDeploy
                      ? 'Safe to deploy firestore.rules.strict'
                      : 'Keep current firestore.rules'}
                  </div>
                </div>
              </div>
            </section>

            {/* Automated Live Checks */}
            <section className="space-y-3">
              <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                Automated Live Checks ({report.checks.length})
              </h2>

              <div className="divide-y divide-[#24242F] overflow-hidden rounded-2xl border border-[#24242F] bg-[#14141C]">
                {report.checks.map((check) => (
                  <article key={check.id} className="p-4 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-0.5">
                        <h3 className="text-sm font-semibold text-[#EDEDF5]">{check.title}</h3>
                        <p className="font-mono text-xs text-cyan-300">{check.summary}</p>
                      </div>
                      <StatusBadge status={check.status} />
                    </div>

                    <p className="text-xs leading-relaxed text-[#9A9AB0]">{check.explanation}</p>

                    {check.fixSteps && check.fixSteps.length > 0 && (
                      <ol className="list-decimal space-y-1 pl-4 text-xs text-[#EDEDF5]">
                        {check.fixSteps.map((step, idx) => (
                          <li key={idx}>{step}</li>
                        ))}
                      </ol>
                    )}

                    {(check.copyValue || check.consoleUrl) && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {check.copyValue && (
                          <button
                            type="button"
                            onClick={() => void handleCopy(check.id, check.copyValue!)}
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#24242F] bg-[#0A0A0F] px-3 font-mono text-[11px] text-[#EDEDF5] hover:border-cyan-500/40"
                          >
                            {copiedId === check.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <ClipboardCopy className="h-3.5 w-3.5 text-cyan-400" />
                            )}
                            <span>
                              {copiedId === check.id
                                ? 'Copied'
                                : check.copyLabel || 'Copy value'}
                            </span>
                          </button>
                        )}

                        {check.consoleUrl && (
                          <a
                            href={check.consoleUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#24242F] bg-[#0A0A0F] px-3 text-xs font-medium text-cyan-300 hover:border-cyan-500/40"
                          >
                            <span>{check.consoleLabel || 'Open Console'}</span>
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </section>

            {/* Manual Checklist Items */}
            <section className="space-y-3">
              <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                Manual Launch Steps ({Object.values(completedManual).filter(Boolean).length}/
                {report.manualChecklist.length} checked)
              </h2>

              <div className="divide-y divide-[#24242F] overflow-hidden rounded-2xl border border-[#24242F] bg-[#14141C]">
                {report.manualChecklist.map((item) => {
                  const checked = Boolean(completedManual[item.id]);
                  return (
                    <div key={item.id} className="flex items-start gap-3 p-4">
                      <input
                        id={`manual-${item.id}`}
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleManualItem(item.id)}
                        className="mt-1 h-4 w-4 shrink-0 rounded border-[#24242F] bg-[#0A0A0F] accent-cyan-400"
                      />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <label
                          htmlFor={`manual-${item.id}`}
                          className={`block cursor-pointer text-sm font-semibold ${
                            checked ? 'text-[#9A9AB0] line-through' : 'text-[#EDEDF5]'
                          }`}
                        >
                          {item.title}
                        </label>
                        <p className="text-xs leading-relaxed text-[#9A9AB0]">
                          {item.description}
                        </p>

                        {(item.copyValue || item.consoleUrl) && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {item.copyValue && (
                              <button
                                type="button"
                                onClick={() => void handleCopy(item.id, item.copyValue!)}
                                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#24242F] bg-[#0A0A0F] px-3 font-mono text-[11px] text-[#EDEDF5] hover:border-cyan-500/40"
                              >
                                {copiedId === item.id ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                                ) : (
                                  <ClipboardCopy className="h-3.5 w-3.5 text-cyan-400" />
                                )}
                                <span>
                                  {copiedId === item.id
                                    ? 'Copied'
                                    : item.copyLabel || 'Copy command'}
                                </span>
                              </button>
                            )}
                            {item.consoleUrl && (
                              <a
                                href={item.consoleUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#24242F] bg-[#0A0A0F] px-3 text-xs font-medium text-cyan-300 hover:border-cyan-500/40"
                              >
                                <span>{item.consoleLabel || 'Open Console'}</span>
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Effective Non-Secret Settings Table */}
            <section className="space-y-3">
              <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                Effective Non-Secret Settings
              </h2>
              <div className="overflow-x-auto rounded-2xl border border-[#24242F] bg-[#14141C]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#24242F] text-[#9A9AB0]">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Setting</th>
                      <th className="px-4 py-2.5 text-right font-medium">Effective Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#24242F] font-mono">
                    <tr>
                      <td className="px-4 py-2.5 text-[#EDEDF5]">GEMINI_API_KEY configured</td>
                      <td className="px-4 py-2.5 text-right text-cyan-300">
                        {report.effectiveSettings.hasGeminiKey ? 'true' : 'false'}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 text-[#EDEDF5]">Video Studio disabled by default</td>
                      <td className="px-4 py-2.5 text-right text-cyan-300">
                        {report.effectiveSettings.videoDisabled ? 'true (disabled)' : 'false (enabled)'}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 text-[#EDEDF5]">Store modes (user / rate / global)</td>
                      <td className="px-4 py-2.5 text-right text-[#EDEDF5]">
                        {report.effectiveSettings.storeModes.userQuota} /{' '}
                        {report.effectiveSettings.storeModes.rateLimit} /{' '}
                        {report.effectiveSettings.storeModes.globalCap}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 text-[#EDEDF5]">Per-minute rate limits (user / IP)</td>
                      <td className="px-4 py-2.5 text-right text-[#EDEDF5]">
                        {report.effectiveSettings.rateLimits.userPerMin} /{' '}
                        {report.effectiveSettings.rateLimits.ipPerMin}
                      </td>
                    </tr>
                    {(['chat', 'image', 'video', 'voice', 'code', 'creator'] as const).map(
                      (bucket) => (
                        <tr key={bucket}>
                          <td className="px-4 py-2.5 text-[#EDEDF5]">
                            Daily {bucket} limit (per-user / global cap)
                          </td>
                          <td className="px-4 py-2.5 text-right text-[#EDEDF5]">
                            {report.effectiveSettings.dailyQuotas[bucket]} /{' '}
                            {report.effectiveSettings.globalDailyCaps[bucket]}
                          </td>
                        </tr>
                      )
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
};
