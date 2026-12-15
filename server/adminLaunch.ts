import type { NextFunction, Request, Response } from 'express';
import type { VerifiedGhostUser } from './auth.ts';
import {
  FIRESTORE_REST_CONFIG,
  getAdcMetadataToken,
  getObservedStoreModes,
  getRuntimeServiceAccountEmail,
  getServiceAccountJsonToken,
  probeAdminFirestoreAccess,
  probeOwnerFirestoreRules,
} from './firestoreStore.ts';
import {
  getDailyQuotaLimit,
  getGlobalDailyCap,
  isVideoStudioDisabled,
  isVideoStudioEnabled,
} from './quotas.ts';
import {
  extractAppUrlHost,
  extractValidHostCandidate,
  getIpRateLimitPerMin,
  getUserRateLimitPerMin,
} from './security.ts';

export type ReadinessStatus = 'ok' | 'warning' | 'failed' | 'unverified';

export interface LaunchCheckItem {
  id: string;
  title: string;
  status: ReadinessStatus;
  summary: string;
  explanation: string;
  fixSteps?: string[];
  copyValue?: string;
  copyLabel?: string;
  consoleUrl?: string;
  consoleLabel?: string;
}

export interface ManualChecklistItem {
  id: string;
  title: string;
  description: string;
  consoleUrl?: string;
  consoleLabel?: string;
  copyValue?: string;
  copyLabel?: string;
}

export interface LaunchReadinessReport {
  checkedAtIso: string;
  projectId: string;
  databaseId: string;
  currentHost: string;
  runtimeServiceAccountEmail: string | null;
  adminAccessVerified: boolean;
  strictRulesSafeToDeploy: boolean;
  checks: LaunchCheckItem[];
  manualChecklist: ManualChecklistItem[];
  effectiveSettings: {
    hasGeminiKey: boolean;
    videoDisabled: boolean;
    videoEnabled: boolean;
    killSwitches: {
      global: boolean;
      image: boolean;
      video: boolean;
      voice: boolean;
    };
    rateLimits: {
      userPerMin: number;
      ipPerMin: number;
    };
    dailyQuotas: {
      chat: number;
      image: number;
      video: number;
      voice: number;
      code: number;
      creator: number;
    };
    globalDailyCaps: {
      chat: number;
      image: number;
      video: number;
      voice: number;
      code: number;
      creator: number;
    };
    storeModes: {
      userQuota: string;
      rateLimit: string;
      globalCap: string;
    };
  };
}

function stripSurroundingQuotes(value: string): string {
  return value.trim().replace(/^["']+|["']+$/g, '').trim();
}

export function parseOwnerEmails(rawEnv = process.env.OWNER_EMAILS): string[] {
  if (!rawEnv || typeof rawEnv !== 'string') return [];
  const cleanedEnv = stripSurroundingQuotes(rawEnv);
  return Array.from(
    new Set(
      cleanedEnv
        .split(/[\s,;]+/)
        .map((e) => stripSurroundingQuotes(e).toLowerCase())
        .filter((e) => e.length >= 3 && e.includes('@'))
    )
  );
}

export function isOwnerAuthorized(
  user: VerifiedGhostUser | undefined,
  ownerEmailsEnv = process.env.OWNER_EMAILS
): { allowed: boolean; ownerConfigured: boolean; reason: string } {
  const owners = parseOwnerEmails(ownerEmailsEnv);
  if (owners.length === 0) {
    return {
      allowed: false,
      ownerConfigured: false,
      reason:
        'OWNER_EMAILS is not configured on the server. Set OWNER_EMAILS in Cloud Run or AI Studio Secrets to enable owner-only diagnostics.',
    };
  }

  if (!user || !user.email || user.emailVerified !== true) {
    return {
      allowed: false,
      ownerConfigured: true,
      reason: 'A verified Google account listed in OWNER_EMAILS is required.',
    };
  }

  const normalizedEmail = user.email.trim().toLowerCase();
  if (!owners.includes(normalizedEmail)) {
    return {
      allowed: false,
      ownerConfigured: true,
      reason: 'Access denied. Your Google account is not listed in OWNER_EMAILS.',
    };
  }

  return { allowed: true, ownerConfigured: true, reason: 'Owner verified.' };
}

export function requireOwnerAccess(req: Request, res: Response, next: NextFunction) {
  const check = isOwnerAuthorized(req.ghostUser, process.env.OWNER_EMAILS);
  if (!check.allowed) {
    res.status(403).json({
      error: check.reason,
      ownerConfigured: check.ownerConfigured,
      setupGuide: check.ownerConfigured
        ? undefined
        : 'Add OWNER_EMAILS="you@gmail.com" (comma-separated for multiple owners) in AI Studio Secrets or Cloud Run environment variables, then reload.',
    });
    return;
  }
  next();
}

export function stripPortFromHost(hostWithPort: string): string {
  return hostWithPort.split(':')[0]?.toLowerCase() ?? '';
}

export async function checkFirebaseAuthorizedDomains(params: {
  projectId: string;
  currentHostname: string;
  fetchFn?: typeof fetch;
}): Promise<LaunchCheckItem> {
  const doFetch = params.fetchFn ?? fetch;
  const consoleUrl = `https://console.firebase.google.com/project/${encodeURIComponent(params.projectId)}/authentication/settings`;

  if (!params.projectId || !params.currentHostname) {
    return {
      id: 'authorized-domains',
      title: 'Current Hostname & Firebase Authorized Domains',
      status: 'unverified',
      summary: `Hostname: ${params.currentHostname || 'unknown'}`,
      explanation: 'Missing project ID or valid request hostname to query Authorized Domains.',
      consoleUrl,
      consoleLabel: 'Open Firebase Auth Settings',
    };
  }

  const token =
    (await getAdcMetadataToken(doFetch, { bypassCache: true })) ||
    (await getServiceAccountJsonToken(
      doFetch,
      'https://www.googleapis.com/auth/cloud-platform',
      { bypassCache: true }
    ));

  if (!token) {
    return {
      id: 'authorized-domains',
      title: 'Current Hostname & Firebase Authorized Domains',
      status: 'unverified',
      summary: `Cannot verify automatically (${params.currentHostname})`,
      explanation:
        'Runtime credentials are not available to read Firebase Identity Toolkit config. Confirm manually that this exact hostname is in Firebase Authorized Domains.',
      fixSteps: [
        `Copy "${params.currentHostname}" below.`,
        'Open Firebase Console → Authentication → Settings → Authorized domains → Add domain.',
      ],
      copyValue: params.currentHostname,
      copyLabel: 'Copy hostname',
      consoleUrl,
      consoleLabel: 'Open Firebase Auth Settings',
    };
  }

  try {
    const res = await doFetch(
      `https://identitytoolkit.googleapis.com/admin/v2/projects/${encodeURIComponent(params.projectId)}/config`,
      { headers: { Authorization: `Bearer ${token}` } }
    );

    if (!res.ok) {
      return {
        id: 'authorized-domains',
        title: 'Current Hostname & Firebase Authorized Domains',
        status: 'unverified',
        summary: `Cannot verify automatically (HTTP ${res.status})`,
        explanation:
          'Runtime service account lacks Identity Toolkit read permission (roles/firebaseauth.viewer or Editor). Check Authorized Domains manually or run scripts/launch-setup.sh.',
        fixSteps: [
          `Confirm "${params.currentHostname}" is listed under Authentication → Settings → Authorized domains.`,
          'Or run scripts/launch-setup.sh --apply in Cloud Shell to merge it automatically.',
        ],
        copyValue: params.currentHostname,
        copyLabel: 'Copy hostname',
        consoleUrl,
        consoleLabel: 'Open Firebase Auth Settings',
      };
    }

    const body = (await res.json()) as { authorizedDomains?: string[] };
    const domains = (body.authorizedDomains ?? []).map((d) => d.trim().toLowerCase());
    const target = params.currentHostname.toLowerCase();

    if (domains.includes(target)) {
      return {
        id: 'authorized-domains',
        title: 'Current Hostname & Firebase Authorized Domains',
        status: 'ok',
        summary: `${target} is authorized (${domains.length} total domains)`,
        explanation:
          'Google Sign-In popups are permitted on this exact hostname in Firebase Authentication.',
        copyValue: target,
        copyLabel: 'Copy hostname',
        consoleUrl,
        consoleLabel: 'Open Firebase Auth Settings',
      };
    }

    return {
      id: 'authorized-domains',
      title: 'Current Hostname & Firebase Authorized Domains',
      status: 'failed',
      summary: `${target} is NOT in Firebase Authorized Domains`,
      explanation:
        'Users attempting Google Sign-In on this host will encounter auth/unauthorized-domain until this hostname is added.',
      fixSteps: [
        `Copy "${target}".`,
        'Open Firebase Console → Authentication → Settings → Authorized domains → Add domain.',
        'Or run scripts/launch-setup.sh --hosts=' + target + ' --apply in Cloud Shell.',
      ],
      copyValue: target,
      copyLabel: 'Copy hostname',
      consoleUrl,
      consoleLabel: 'Open Firebase Auth Settings',
    };
  } catch {
    return {
      id: 'authorized-domains',
      title: 'Current Hostname & Firebase Authorized Domains',
      status: 'unverified',
      summary: `Cannot verify automatically (${params.currentHostname})`,
      explanation: 'Network error while querying Identity Toolkit config.',
      copyValue: params.currentHostname,
      copyLabel: 'Copy hostname',
      consoleUrl,
      consoleLabel: 'Open Firebase Auth Settings',
    };
  }
}

export function evaluateAppUrlCheck(
  currentHostWithPort: string,
  appUrlEnv = process.env.APP_URL
): LaunchCheckItem {
  const suggestedUrl = currentHostWithPort.startsWith('localhost')
    ? `http://${currentHostWithPort}`
    : `https://${currentHostWithPort}`;

  if (!appUrlEnv || appUrlEnv === 'MY_APP_URL' || !appUrlEnv.trim()) {
    return {
      id: 'app-url',
      title: 'APP_URL Configuration & Host Consistency',
      status: 'warning',
      summary: 'APP_URL is not set (using dynamic validated Host fallback)',
      explanation:
        'CORS already allows requests matching the incoming validated Host/X-Forwarded-Host. Setting APP_URL explicitly locks in your canonical published URL as well.',
      fixSteps: [
        `Set APP_URL="${suggestedUrl}" in Cloud Run Environment Variables or AI Studio Secrets after Publish.`,
      ],
      copyValue: suggestedUrl,
      copyLabel: 'Copy suggested APP_URL',
    };
  }

  const appUrlHost = extractAppUrlHost(appUrlEnv);
  if (!appUrlHost) {
    return {
      id: 'app-url',
      title: 'APP_URL Configuration & Host Consistency',
      status: 'failed',
      summary: 'APP_URL is invalid or malformed',
      explanation:
        'APP_URL must be a full http:// or https:// origin with a valid hostname.',
      fixSteps: [`Update APP_URL to "${suggestedUrl}".`],
      copyValue: suggestedUrl,
      copyLabel: 'Copy valid APP_URL',
    };
  }

  const normalizedCurrent = currentHostWithPort.toLowerCase().replace(/:(80|443)$/, '');
  const normalizedApp = appUrlHost.toLowerCase().replace(/:(80|443)$/, '');

  if (normalizedApp === normalizedCurrent) {
    return {
      id: 'app-url',
      title: 'APP_URL Configuration & Host Consistency',
      status: 'ok',
      summary: `Matches active host (${normalizedApp})`,
      explanation: 'APP_URL is set and consistent with the host serving this dashboard.',
      copyValue: appUrlEnv.trim(),
      copyLabel: 'Copy APP_URL',
    };
  }

  return {
    id: 'app-url',
    title: 'APP_URL Configuration & Host Consistency',
    status: 'warning',
    summary: `APP_URL host (${normalizedApp}) differs from current host (${normalizedCurrent})`,
    explanation:
      'If you set APP_URL to your published .ai.studio domain while previewing on .run.app, this mismatch is expected. Otherwise update APP_URL to match your live site.',
    fixSteps: [
      `If "${normalizedCurrent}" is your primary published domain, set APP_URL="${suggestedUrl}".`,
    ],
    copyValue: suggestedUrl,
    copyLabel: 'Copy current origin',
  };
}

export async function checkFirestoreTtlPolicies(params: {
  projectId: string;
  databaseId: string;
  fetchFn?: typeof fetch;
}): Promise<LaunchCheckItem> {
  const doFetch = params.fetchFn ?? fetch;
  const groups = ['rateWindows', 'quotas', 'globalQuotas'] as const;
  const consoleUrl = `https://console.cloud.google.com/firestore/databases/${encodeURIComponent(params.databaseId)}/ttl?project=${encodeURIComponent(params.projectId)}`;

  const token =
    (await getAdcMetadataToken(doFetch, { bypassCache: true })) ||
    (await getServiceAccountJsonToken(
      doFetch,
      'https://www.googleapis.com/auth/datastore',
      { bypassCache: true }
    ));

  if (!token) {
    return {
      id: 'firestore-ttl',
      title: 'Firestore TTL Policies on expiresAt',
      status: 'unverified',
      summary: 'Cannot verify automatically (no Admin token)',
      explanation:
        'Runtime credentials cannot query Firestore TTL policies automatically. Confirm TTL on expiresAt is ACTIVE for rateWindows, quotas, and globalQuotas.',
      fixSteps: [
        'Run scripts/launch-setup.sh --apply in Cloud Shell, or open Firestore TTL settings below.',
      ],
      copyValue: 'expiresAt',
      copyLabel: 'Copy field name',
      consoleUrl,
      consoleLabel: 'Open Firestore TTL Policies',
    };
  }

  const states: Record<string, string> = {};
  let permissionDenied = false;

  for (const group of groups) {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(params.projectId)}/databases/${encodeURIComponent(params.databaseId)}/collectionGroups/${group}/fields/expiresAt`;
    try {
      const res = await doFetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403) {
        permissionDenied = true;
        break;
      }
      if (res.status === 404) {
        states[group] = 'MISSING';
        continue;
      }
      if (!res.ok) {
        states[group] = `HTTP_${res.status}`;
        continue;
      }
      const data = (await res.json()) as { ttlConfig?: { state?: string } };
      states[group] = data.ttlConfig?.state || 'DISABLED';
    } catch {
      states[group] = 'ERROR';
    }
  }

  if (permissionDenied) {
    return {
      id: 'firestore-ttl',
      title: 'Firestore TTL Policies on expiresAt',
      status: 'unverified',
      summary: 'Cannot verify automatically (permission denied)',
      explanation:
        'Runtime service account lacks datastore.indexes.get permission to inspect TTL policies.',
      fixSteps: [
        'Run scripts/launch-setup.sh --apply in Cloud Shell or open Firestore TTL settings below.',
      ],
      copyValue: `bash scripts/launch-setup.sh --project=${params.projectId} --database=${params.databaseId} --apply`,
      copyLabel: 'Copy setup command',
      consoleUrl,
      consoleLabel: 'Open Firestore TTL Policies',
    };
  }

  const summaryParts = groups.map((g) => `${g}: ${states[g]}`);
  const allActive = groups.every((g) => states[g] === 'ACTIVE');
  const anyCreating = groups.some((g) => states[g] === 'CREATING');
  const missing = groups.filter((g) => states[g] !== 'ACTIVE' && states[g] !== 'CREATING');

  if (allActive) {
    return {
      id: 'firestore-ttl',
      title: 'Firestore TTL Policies on expiresAt',
      status: 'ok',
      summary: 'ACTIVE on rateWindows, quotas, and globalQuotas',
      explanation: summaryParts.join(' · '),
      consoleUrl,
      consoleLabel: 'Open Firestore TTL Policies',
    };
  }

  if (anyCreating && missing.length === 0) {
    return {
      id: 'firestore-ttl',
      title: 'Firestore TTL Policies on expiresAt',
      status: 'warning',
      summary: 'TTL policy creation in progress (normal — can take a while)',
      explanation: `${summaryParts.join(' · ')}. A "CREATING" status is normal after enabling TTL; expired per-user counters are already swept inline on server writes in the meantime.`,
      consoleUrl,
      consoleLabel: 'Open Firestore TTL Policies',
    };
  }

  return {
    id: 'firestore-ttl',
    title: 'Firestore TTL Policies on expiresAt',
    status: 'warning',
    summary: `Missing TTL on: ${missing.join(', ')}`,
    explanation: `Current states — ${summaryParts.join(' · ')}. Inline server cleanup still sweeps user counters, while native TTL sweeps expired globalQuotas automatically.`,
    fixSteps: [
      `Enable TTL on field "expiresAt" for: ${missing.join(', ')}.`,
      'Or run scripts/launch-setup.sh --apply in Cloud Shell.',
    ],
    copyValue: `bash scripts/launch-setup.sh --project=${params.projectId} --database=${params.databaseId} --apply`,
    copyLabel: 'Copy setup command',
    consoleUrl,
    consoleLabel: 'Open Firestore TTL Policies',
  };
}

export async function checkSelfSecurityHeadersAndPwa(params: {
  port: number;
  hostHeader: string;
  forwardedProto?: string;
  fetchFn?: typeof fetch;
}): Promise<{ securityCheck: LaunchCheckItem; pwaCheck: LaunchCheckItem }> {
  const doFetch = params.fetchFn ?? fetch;
  const baseUrl = `http://127.0.0.1:${params.port}`;

  // Security headers check on /healthz
  let securityCheck: LaunchCheckItem;
  try {
    const reqHeaders: Record<string, string> = {
      host: params.hostHeader,
    };
    if (params.forwardedProto) {
      reqHeaders['x-forwarded-proto'] = params.forwardedProto;
    }
    const res = await doFetch(`${baseUrl}/healthz`, { headers: reqHeaders });
    const required = [
      'content-security-policy',
      'x-content-type-options',
      'referrer-policy',
      'permissions-policy',
    ];
    const missing = required.filter((h) => !res.headers.get(h));
    const hasHsts = Boolean(res.headers.get('strict-transport-security'));
    const outermostProto = params.forwardedProto?.split(',')[0]?.trim().toLowerCase();
    const isHttpsContext =
      outermostProto === 'https' || process.env.NODE_ENV === 'production';

    if (missing.length > 0) {
      securityCheck = {
        id: 'security-headers',
        title: 'Security Response Headers',
        status: 'failed',
        summary: `Missing header(s): ${missing.join(', ')}`,
        explanation: 'Expected hardening headers were absent from /healthz.',
      };
    } else if (!hasHsts && !isHttpsContext) {
      securityCheck = {
        id: 'security-headers',
        title: 'Security Response Headers',
        status: 'warning',
        summary: 'CSP, nosniff, Referrer-Policy & Permissions-Policy active (HSTS on HTTPS/prod)',
        explanation:
          'All core security headers are present. Strict-Transport-Security is enabled automatically under HTTPS (Cloud Run) and NODE_ENV=production.',
      };
    } else if (!hasHsts) {
      securityCheck = {
        id: 'security-headers',
        title: 'Security Response Headers',
        status: 'warning',
        summary: '4/5 headers present; Strict-Transport-Security missing',
        explanation: 'CSP, nosniff, Referrer-Policy, and Permissions-Policy are active, but HSTS was not emitted.',
      };
    } else {
      securityCheck = {
        id: 'security-headers',
        title: 'Security Response Headers',
        status: 'ok',
        summary: 'All 5 security headers verified on self-request',
        explanation:
          'Strict-Transport-Security, Content-Security-Policy, X-Content-Type-Options, Referrer-Policy, and Permissions-Policy are active.',
      };
    }
  } catch (err) {
    securityCheck = {
      id: 'security-headers',
      title: 'Security Response Headers',
      status: 'failed',
      summary: 'Self-request to /healthz failed',
      explanation: err instanceof Error ? err.message : 'Unable to probe local server.',
    };
  }

  // PWA health check
  const pwaPaths = [
    '/manifest.webmanifest',
    '/sw.js',
    '/pwa-192x192.png',
    '/pwa-512x512.png',
    '/pwa-maskable-512x512.png',
    '/apple-touch-icon.png',
  ];

  const failures: string[] = [];
  for (const p of pwaPaths) {
    try {
      const r = await doFetch(`${baseUrl}${p}`);
      if (r.status !== 200) {
        failures.push(`${p} (${r.status})`);
      }
    } catch {
      failures.push(`${p} (error)`);
    }
  }

  const pwaCheck: LaunchCheckItem =
    failures.length === 0
      ? {
          id: 'pwa-health',
          title: 'PWA Manifest, Service Worker & Icons',
          status: 'ok',
          summary: `${pwaPaths.length}/${pwaPaths.length} PWA assets returned HTTP 200`,
          explanation:
            'manifest.webmanifest, sw.js, and all install icons (192px, 512px, maskable, apple-touch-icon) are served cleanly.',
        }
      : {
          id: 'pwa-health',
          title: 'PWA Manifest, Service Worker & Icons',
          status: 'failed',
          summary: `Failed assets: ${failures.join(', ')}`,
          explanation: 'One or more required PWA files did not return HTTP 200.',
          fixSteps: ['Run "npm run build" or ensure public/ icons and manifest exist.'],
        };

  return { securityCheck, pwaCheck };
}

export async function runLaunchReadinessReport(params: {
  req: Request;
  port: number;
  fetchFn?: typeof fetch;
}): Promise<LaunchReadinessReport> {
  const { req, port, fetchFn = fetch } = params;
  const projectId = FIRESTORE_REST_CONFIG.projectId || 'robotic-enterprise-1kpm1';
  const databaseId = FIRESTORE_REST_CONFIG.databaseId || '(default)';

  const validatedHost =
    extractValidHostCandidate([req.header('x-forwarded-host'), req.header('host')]) ||
    extractAppUrlHost(process.env.APP_URL) ||
    `localhost:${port}`;
  const hostnameOnly = stripPortFromHost(validatedHost);

  const [
    authDomainsCheck,
    rulesProbe,
    runtimeIdentity,
    adminProbe,
    ttlCheck,
    selfChecks,
  ] = await Promise.all([
    checkFirebaseAuthorizedDomains({ projectId, currentHostname: hostnameOnly, fetchFn }),
    probeOwnerFirestoreRules(req.ghostUser!.uid, req.rawFirebaseToken || '', fetchFn),
    getRuntimeServiceAccountEmail(fetchFn),
    probeAdminFirestoreAccess(fetchFn),
    checkFirestoreTtlPolicies({ projectId, databaseId, fetchFn }),
    checkSelfSecurityHeadersAndPwa({
      port,
      hostHeader: validatedHost,
      forwardedProto: req.header('x-forwarded-proto'),
      fetchFn,
    }),
  ]);

  const appUrlCheck = evaluateAppUrlCheck(validatedHost);
  const storeModes = getObservedStoreModes();

  const rulesCheck: LaunchCheckItem = rulesProbe.ok
    ? {
        id: 'firestore-rules',
        title: 'Firestore Reachability & Deployed Rules',
        status: 'ok',
        summary: 'Owner probe write, read, and delete succeeded',
        explanation: rulesProbe.detail,
        consoleUrl: `https://console.firebase.google.com/project/${encodeURIComponent(projectId)}/firestore/databases/${encodeURIComponent(databaseId)}/rules`,
        consoleLabel: 'Open Firestore Rules',
      }
    : {
        id: 'firestore-rules',
        title: 'Firestore Reachability & Deployed Rules',
        status: 'failed',
        summary: `Probe failed${rulesProbe.httpStatus ? ` (HTTP ${rulesProbe.httpStatus})` : ''}`,
        explanation: rulesProbe.detail,
        fixSteps: ['Verify firestore.rules is deployed for database ' + databaseId + '.'],
        consoleUrl: `https://console.firebase.google.com/project/${encodeURIComponent(projectId)}/firestore/databases/${encodeURIComponent(databaseId)}/rules`,
        consoleLabel: 'Open Firestore Rules',
      };

  const effectiveUserQuotaBackend = adminProbe.writable
    ? 'firestore-admin'
    : storeModes.userQuota === 'not-yet-used'
      ? 'firestore-user-token'
      : storeModes.userQuota;
  const effectiveRateBackend = adminProbe.writable
    ? 'firestore-admin'
    : storeModes.rateLimit === 'not-yet-used'
      ? 'firestore-user-token'
      : storeModes.rateLimit;
  const effectiveGlobalBackend = adminProbe.writable ? 'firestore-admin' : 'memory-fallback';

  const counterStoreCheck: LaunchCheckItem = adminProbe.writable
    ? {
        id: 'counter-store',
        title: 'Counter & Global Cap Store Modes',
        status: 'ok',
        summary: 'Firestore Admin active for quotas, rate limits & global caps',
        explanation: `Per-user quotas (${effectiveUserQuotaBackend}), rate limits (${effectiveRateBackend}), and global caps (${effectiveGlobalBackend}) persist across restarts and Cloud Run instances.`,
      }
    : {
        id: 'counter-store',
        title: 'Counter & Global Cap Store Modes',
        status: 'warning',
        summary: 'User counters: Firestore (user-token) · Global caps: memory fallback',
        explanation: `Per-user daily quotas (${effectiveUserQuotaBackend}) and rate limits (${effectiveRateBackend}) persist in Firestore. App-wide globalQuotas currently use per-instance memory fallback until Admin Firestore access is granted.`,
        fixSteps: [
          'Grant roles/datastore.user to the runtime service account (or configure FIREBASE_SERVICE_ACCOUNT_JSON).',
          'Once Admin access is verified, globalQuotas automatically switch to shared Firestore storage.',
        ],
      };

  const identityEmail = runtimeIdentity.email;
  const runtimeIdentityCheck: LaunchCheckItem = adminProbe.writable
    ? {
        id: 'runtime-identity',
        title: 'Runtime Identity & Admin Firestore Write Access',
        status: 'ok',
        summary: `${identityEmail || adminProbe.source} can write to Firestore — safe to deploy firestore.rules.strict`,
        explanation: `${adminProbe.detail} Client writes to quotas and rateWindows are ready to be locked down by deploying firestore.rules.strict.`,
        copyValue: identityEmail || undefined,
        copyLabel: identityEmail ? 'Copy service account email' : undefined,
        consoleUrl: `https://console.cloud.google.com/iam-admin/iam?project=${encodeURIComponent(projectId)}`,
        consoleLabel: 'Open GCP IAM',
      }
    : {
        id: 'runtime-identity',
        title: 'Runtime Identity & Admin Firestore Write Access',
        status: 'warning',
        summary: identityEmail
          ? `${identityEmail} lacks Firestore write access (HTTP ${adminProbe.httpStatus ?? 'N/A'})`
          : 'No runtime Admin service account access detected',
        explanation: `${adminProbe.detail} Keep current firestore.rules active until Admin access succeeds — do NOT deploy firestore.rules.strict yet.`,
        fixSteps: identityEmail
          ? [
              `Grant ONLY roles/datastore.user to "${identityEmail}" (or run scripts/launch-setup.sh --apply).`,
              'Re-check this dashboard until Admin Firestore Write shows OK, then ask to deploy firestore.rules.strict.',
            ]
          : [
              'In Cloud Run, the metadata server provides ADC automatically; ensure its service account has roles/datastore.user.',
            ],
        copyValue: identityEmail || undefined,
        copyLabel: identityEmail ? 'Copy service account email' : undefined,
        consoleUrl: `https://console.cloud.google.com/iam-admin/iam?project=${encodeURIComponent(projectId)}`,
        consoleLabel: 'Open GCP IAM',
      };

  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY);
  const videoDisabled = isVideoStudioDisabled();
  const settingsCheck: LaunchCheckItem = !hasGeminiKey
    ? {
        id: 'effective-settings',
        title: 'Runtime Settings, Quotas & Video Studio Guard',
        status: 'failed',
        summary: 'GEMINI_API_KEY is missing on server',
        explanation:
          'All AI endpoints require GEMINI_API_KEY in server environment variables / AI Studio Secrets.',
      }
    : !videoDisabled
      ? {
          id: 'effective-settings',
          title: 'Runtime Settings, Quotas & Video Studio Guard',
          status: 'warning',
          summary: 'GEMINI_API_KEY present · Video Studio is ENABLED',
          explanation:
            'DISABLE_VIDEO_STUDIO is set to "false". For conservative public launch cost control, keep DISABLE_VIDEO_STUDIO unset or "true".',
        }
      : {
          id: 'effective-settings',
          title: 'Runtime Settings, Quotas & Video Studio Guard',
          status: 'ok',
          summary: 'GEMINI_API_KEY present · Video Studio disabled by default',
          explanation:
            'Conservative public launch quotas, per-minute rate limits, and cost kill-switches are active.',
        };

  const checks: LaunchCheckItem[] = [
    authDomainsCheck,
    appUrlCheck,
    rulesCheck,
    counterStoreCheck,
    runtimeIdentityCheck,
    ttlCheck,
    settingsCheck,
    selfChecks.securityCheck,
    selfChecks.pwaCheck,
  ];

  const manualChecklist: ManualChecklistItem[] = [
    {
      id: 'oauth-production',
      title: 'Set Google Cloud OAuth Consent Screen to "In production"',
      description:
        'Open Google Auth Platform → Audience, verify @GHOST AI name + support email + Privacy/Terms URLs, and click Publish App. Also verify Authorized JavaScript origins include your published URL.',
      consoleUrl: `https://console.cloud.google.com/apis/credentials/consent?project=${encodeURIComponent(projectId)}`,
      consoleLabel: 'Open OAuth Consent Screen',
    },
    {
      id: 'cloud-shell-setup',
      title: 'Run scripts/launch-setup.sh in Cloud Shell (dry-run first, then --apply)',
      description:
        'Check "ls scripts/launch-setup.sh" in Cloud Shell first (upload/clone the project if missing). Run this dry-run command first, verify the Before and After authorizedDomains lists preserve all existing domains, then re-run with --apply.',
      copyValue: `bash scripts/launch-setup.sh --project=${projectId} --database=${databaseId} --hosts=${hostnameOnly}${identityEmail ? ` --service-account=${identityEmail}` : ''}`,
      copyLabel: 'Copy dry-run command',
    },
    {
      id: 'billing-budget',
      title: 'Verify GCP Billing Budget Alert (50%, 90%, 100%)',
      description:
        'If a billing account is linked to this project, verify a monthly budget alert notifies project owners at 50%, 90%, and 100% spend.',
      consoleUrl: `https://console.cloud.google.com/billing/budgets?project=${encodeURIComponent(projectId)}`,
      consoleLabel: 'Open Billing Budgets',
    },
    {
      id: 'publish-ai-studio',
      title: 'Set Production Env Vars (Without Quotes) & Press Publish',
      description:
        'In AI Studio Secrets, use exact English names (GEMINI_API_KEY, OWNER_EMAILS, DISABLE_VIDEO_STUDIO, APP_URL) and enter values without surrounding quotes (e.g. you@gmail.com, true, https://your-app.ai.studio), then press Publish.',
    },
    {
      id: 'deploy-strict-rules',
      title: 'Deploy firestore.rules.strict After Admin Write Shows OK',
      description:
        'Once "Runtime Identity & Admin Firestore Write Access" reports OK on this dashboard, deploy firestore.rules.strict so clients can no longer write quotas or rateWindows directly.',
    },
  ];

  return {
    checkedAtIso: new Date().toISOString(),
    projectId,
    databaseId,
    currentHost: validatedHost,
    runtimeServiceAccountEmail: identityEmail,
    adminAccessVerified: adminProbe.writable,
    strictRulesSafeToDeploy: adminProbe.writable,
    checks,
    manualChecklist,
    effectiveSettings: {
      hasGeminiKey,
      videoDisabled,
      videoEnabled: isVideoStudioEnabled(),
      killSwitches: {
        global: process.env.GHOST_KILL_SWITCH === 'true',
        image: process.env.DISABLE_IMAGE_STUDIO === 'true',
        video: videoDisabled,
        voice: process.env.DISABLE_VOICE_MODE === 'true',
      },
      rateLimits: {
        userPerMin: getUserRateLimitPerMin(),
        ipPerMin: getIpRateLimitPerMin(),
      },
      dailyQuotas: {
        chat: getDailyQuotaLimit('chat'),
        image: getDailyQuotaLimit('image'),
        video: getDailyQuotaLimit('video'),
        voice: getDailyQuotaLimit('voice'),
        code: getDailyQuotaLimit('code'),
        creator: getDailyQuotaLimit('creator'),
      },
      globalDailyCaps: {
        chat: getGlobalDailyCap('chat'),
        image: getGlobalDailyCap('image'),
        video: getGlobalDailyCap('video'),
        voice: getGlobalDailyCap('voice'),
        code: getGlobalDailyCap('code'),
        creator: getGlobalDailyCap('creator'),
      },
      storeModes: {
        userQuota: effectiveUserQuotaBackend,
        rateLimit: effectiveRateBackend,
        globalCap: effectiveGlobalBackend,
      },
    },
  };
}
