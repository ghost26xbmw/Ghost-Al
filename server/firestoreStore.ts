import fs from 'node:fs';
import path from 'node:path';
import { importPKCS8, SignJWT } from 'jose';

export interface FirestoreRestConfig {
  projectId: string;
  databaseId: string;
}

const GCP_PROJECT_ID_REGEX = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

export function resolveValidFirebaseProjectId(
  envValue: string | undefined,
  fileProjectId: string
): string {
  const cleaned = (envValue ?? '').trim().replace(/^["']+|["']+$/g, '').trim();
  if (cleaned && GCP_PROJECT_ID_REGEX.test(cleaned)) {
    return cleaned;
  }
  return fileProjectId;
}

function loadFirestoreRestConfig(): FirestoreRestConfig {
  let fileProjectId = '';
  let fileDatabaseId = '';
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string; firestoreDatabaseId?: string };
    fileProjectId = parsed.projectId || '';
    fileDatabaseId = parsed.firestoreDatabaseId || '';
  } catch {
    // Fallback to env vars
  }

  return {
    projectId: resolveValidFirebaseProjectId(process.env.FIREBASE_PROJECT_ID, fileProjectId),
    databaseId: process.env.FIRESTORE_DATABASE_ID || fileDatabaseId || '(default)',
  };
}

export const FIRESTORE_REST_CONFIG = loadFirestoreRestConfig();

export const RATE_WINDOW_TTL_MS = 10 * 60_000; // 10 minutes
export const DAILY_QUOTA_TTL_MS = 7 * 24 * 60 * 60_000; // 7 days
const CLEANUP_THROTTLE_MS = 60_000;
const cleanupLastRunByUser = new Map<string, number>();

export type FirestoreTypedValue =
  | { stringValue: string }
  | { integerValue: string }
  | { booleanValue: boolean }
  | { timestampValue: string };

interface FirestoreDocumentResponse {
  name: string;
  fields?: Record<string, FirestoreTypedValue>;
  updateTime?: string;
}

export interface AtomicCounterResult {
  allowed: boolean;
  count: number;
  source: 'firestore' | 'memory-fallback';
}

export interface AtomicCounterInput {
  uid?: string;
  collection: 'quotas' | 'rateWindows' | 'globalQuotas';
  docId: string;
  limit: number;
  idToken?: string;
  expiresAtIso?: string;
  staticFields: Record<string, FirestoreTypedValue>;
  fetchFn?: typeof fetch;
}

interface ServiceAccountJson {
  client_email?: string;
  private_key?: string;
}

export type AdminCredentialSource = 'adc' | 'service-account-json' | 'none';

export type ObservedCounterStoreMode =
  | 'firestore-admin'
  | 'firestore-user-token'
  | 'memory-fallback'
  | 'not-yet-used';

interface TokenCandidate {
  source: 'adc' | 'service-account-json' | 'user-token';
  token: string;
}

const METADATA_TOKEN_URL =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';
const METADATA_EMAIL_URL =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/email';

let cachedAdcToken: { token: string; expiresAtMs: number } | null = null;
let cachedSaJsonToken: { token: string; expiresAtMs: number } | null = null;
let adcUnavailableUntilMs = 0;
let adcForbiddenUntilMs = 0;

let observedUserQuotaStore: ObservedCounterStoreMode = 'not-yet-used';
let observedRateLimitStore: ObservedCounterStoreMode = 'not-yet-used';
let observedGlobalCapStore: ObservedCounterStoreMode = 'not-yet-used';

export function resetFirestoreTokenCachesForTests(): void {
  cachedAdcToken = null;
  cachedSaJsonToken = null;
  adcUnavailableUntilMs = 0;
  adcForbiddenUntilMs = 0;
  observedUserQuotaStore = 'not-yet-used';
  observedRateLimitStore = 'not-yet-used';
  observedGlobalCapStore = 'not-yet-used';
}

export function getObservedStoreModes(): {
  userQuota: ObservedCounterStoreMode;
  rateLimit: ObservedCounterStoreMode;
  globalCap: ObservedCounterStoreMode;
} {
  return {
    userQuota: observedUserQuotaStore,
    rateLimit: observedRateLimitStore,
    globalCap: observedGlobalCapStore,
  };
}

export function recordMemoryFallbackMode(
  collection: 'quotas' | 'rateWindows' | 'globalQuotas'
): void {
  if (collection === 'quotas') observedUserQuotaStore = 'memory-fallback';
  else if (collection === 'rateWindows') observedRateLimitStore = 'memory-fallback';
  else observedGlobalCapStore = 'memory-fallback';
}

function recordFirestoreSuccessMode(
  collection: 'quotas' | 'rateWindows' | 'globalQuotas',
  source: TokenCandidate['source']
): void {
  const mode: ObservedCounterStoreMode =
    source === 'user-token' ? 'firestore-user-token' : 'firestore-admin';
  if (collection === 'quotas') observedUserQuotaStore = mode;
  else if (collection === 'rateWindows') observedRateLimitStore = mode;
  else observedGlobalCapStore = mode;
}

export function parseServiceAccountFromEnv(): ServiceAccountJson | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try {
    const trimmed = raw.trim();
    const jsonText = trimmed.startsWith('{')
      ? trimmed
      : Buffer.from(trimmed, 'base64').toString('utf8');
    const parsed = JSON.parse(jsonText) as ServiceAccountJson;
    if (parsed.client_email && parsed.private_key) return parsed;
  } catch {
    // Ignore malformed env config
  }
  return null;
}

export function hasConfiguredServiceAccount(): boolean {
  return Boolean(parseServiceAccountFromEnv());
}

async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs = 1500
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function getAdcMetadataToken(
  fetchFn: typeof fetch = fetch,
  options: { bypassCache?: boolean } = {}
): Promise<string | null> {
  if (process.env.DISABLE_GCP_METADATA === 'true') return null;

  const isCustomFetch = fetchFn !== fetch;
  const now = Date.now();
  const bypass = Boolean(options.bypassCache || isCustomFetch);

  if (!bypass) {
    if (now < adcUnavailableUntilMs || now < adcForbiddenUntilMs) {
      return null;
    }
    if (cachedAdcToken && now < cachedAdcToken.expiresAtMs - 60_000) {
      return cachedAdcToken.token;
    }
  }

  try {
    const metaRes = await fetchWithTimeout(
      fetchFn,
      METADATA_TOKEN_URL,
      { headers: { 'Metadata-Flavor': 'Google' } },
      1200
    );
    if (!metaRes.ok) {
      if (!bypass) adcUnavailableUntilMs = now + 60_000;
      return null;
    }
    const payload = (await metaRes.json()) as { access_token?: string; expires_in?: number };
    if (payload.access_token) {
      if (!isCustomFetch) {
        cachedAdcToken = {
          token: payload.access_token,
          expiresAtMs: now + (payload.expires_in ?? 300) * 1000,
        };
      }
      return payload.access_token;
    }
  } catch {
    if (!bypass) adcUnavailableUntilMs = now + 120_000;
  }

  return null;
}

export async function getServiceAccountJsonToken(
  fetchFn: typeof fetch = fetch,
  scope = 'https://www.googleapis.com/auth/datastore',
  options: { bypassCache?: boolean } = {}
): Promise<string | null> {
  const isCustomFetch = fetchFn !== fetch;
  const now = Date.now();
  const defaultScope = scope === 'https://www.googleapis.com/auth/datastore';

  if (!options.bypassCache && !isCustomFetch && defaultScope) {
    if (cachedSaJsonToken && now < cachedSaJsonToken.expiresAtMs - 60_000) {
      return cachedSaJsonToken.token;
    }
  }

  const sa = parseServiceAccountFromEnv();
  if (!sa?.client_email || !sa?.private_key) return null;

  try {
    const privateKey = await importPKCS8(sa.private_key, 'RS256');
    const assertion = await new SignJWT({ scope })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(sa.client_email)
      .setSubject(sa.client_email)
      .setAudience('https://oauth2.googleapis.com/token')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(privateKey);

    const tokenRes = await fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
    });
    if (tokenRes.ok) {
      const payload = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
      if (payload.access_token) {
        if (!isCustomFetch && defaultScope) {
          cachedSaJsonToken = {
            token: payload.access_token,
            expiresAtMs: now + (payload.expires_in ?? 3600) * 1000,
          };
        }
        return payload.access_token;
      }
    }
  } catch {
    // Ignore signing / exchange failure and allow safe fallback
  }

  return null;
}

/**
 * ADC-first token resolution:
 * 1) Runtime GCP metadata server (keyless ADC)
 * 2) Optional FIREBASE_SERVICE_ACCOUNT_JSON fallback
 */
export async function getServerFirestoreAccessToken(
  fetchFn: typeof fetch = fetch,
  options: { bypassCache?: boolean } = {}
): Promise<{ token: string; source: 'adc' | 'service-account-json' } | null> {
  const adcToken = await getAdcMetadataToken(fetchFn, options);
  if (adcToken) {
    return { token: adcToken, source: 'adc' };
  }

  const saToken = await getServiceAccountJsonToken(
    fetchFn,
    'https://www.googleapis.com/auth/datastore',
    options
  );
  if (saToken) {
    return { token: saToken, source: 'service-account-json' };
  }

  return null;
}

export async function getRuntimeServiceAccountEmail(
  fetchFn: typeof fetch = fetch
): Promise<{
  email: string | null;
  source: AdminCredentialSource;
}> {
  if (process.env.DISABLE_GCP_METADATA !== 'true') {
    try {
      const res = await fetchWithTimeout(
        fetchFn,
        METADATA_EMAIL_URL,
        { headers: { 'Metadata-Flavor': 'Google' } },
        1200
      );
      if (res.ok) {
        const email = (await res.text()).trim();
        if (email && email.includes('@')) {
          return { email, source: 'adc' };
        }
      }
    } catch {
      // Metadata server unavailable
    }
  }

  const sa = parseServiceAccountFromEnv();
  if (sa?.client_email) {
    return { email: sa.client_email, source: 'service-account-json' };
  }

  return { email: null, source: 'none' };
}

async function resolveOrderedTokenCandidates(
  doFetch: typeof fetch,
  collection: 'quotas' | 'rateWindows' | 'globalQuotas',
  idToken?: string
): Promise<TokenCandidate[]> {
  const candidates: TokenCandidate[] = [];

  const adcToken = await getAdcMetadataToken(doFetch).catch(() => null);
  if (adcToken) {
    candidates.push({ source: 'adc', token: adcToken });
  }

  const saToken = await getServiceAccountJsonToken(doFetch).catch(() => null);
  if (saToken) {
    candidates.push({ source: 'service-account-json', token: saToken });
  }

  if (collection !== 'globalQuotas' && idToken) {
    candidates.push({ source: 'user-token', token: idToken });
  }

  return candidates;
}

export function buildFirestoreDocumentsBaseUrl(cfg = FIRESTORE_REST_CONFIG): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.databaseId)}/documents`;
}

function resolveDocRelativePath(input: AtomicCounterInput): string {
  if (input.collection === 'globalQuotas') {
    return `globalQuotas/${input.docId}`;
  }
  if (!input.uid) {
    throw new Error('User UID is required for user-scoped counter path.');
  }
  return `users/${input.uid}/${input.collection}/${input.docId}`;
}

async function runAtomicCounterWithToken(
  input: AtomicCounterInput,
  cfg: FirestoreRestConfig,
  doFetch: typeof fetch,
  authToken: string
): Promise<AtomicCounterResult> {
  const baseUrl = buildFirestoreDocumentsBaseUrl(cfg);
  const relativeDocPath = resolveDocRelativePath(input);
  const fullDocName = `projects/${cfg.projectId}/databases/${cfg.databaseId}/documents/${relativeDocPath}`;
  const docUrl = `${baseUrl}/${relativeDocPath}`;
  const commitUrl = `${baseUrl}:commit`;

  const expiresField: Record<string, FirestoreTypedValue> = input.expiresAtIso
    ? { expiresAt: { timestampValue: input.expiresAtIso } }
    : {};

  const maxAttempts = 4;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const getRes = await doFetch(docUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${authToken}`,
      },
    });

    if (getRes.status === 404) {
      if (input.limit <= 0) {
        return { allowed: false, count: 0, source: 'firestore' };
      }

      const createRes = await doFetch(commitUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: fullDocName,
                fields: {
                  ...input.staticFields,
                  ...expiresField,
                  count: { integerValue: '1' },
                },
              },
              updateTransforms: [
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
              currentDocument: { exists: false },
            },
          ],
        }),
      });

      if (createRes.ok) {
        return { allowed: true, count: 1, source: 'firestore' };
      }

      if (createRes.status === 400 || createRes.status === 409) {
        continue;
      }
      const err = new Error(`Firestore counter create failed (${createRes.status})`) as Error & {
        status?: number;
      };
      err.status = createRes.status;
      throw err;
    }

    if (!getRes.ok) {
      const err = new Error(`Firestore counter read failed (${getRes.status})`) as Error & {
        status?: number;
      };
      err.status = getRes.status;
      throw err;
    }

    const existing = (await getRes.json()) as FirestoreDocumentResponse;
    const currentCount = Number(
      (existing.fields?.count as { integerValue?: string } | undefined)?.integerValue ?? 0
    );

    if (currentCount >= input.limit) {
      return { allowed: false, count: currentCount, source: 'firestore' };
    }

    if (!existing.updateTime) {
      throw new Error('Missing Firestore updateTime for atomic counter update.');
    }

    const nextCount = currentCount + 1;
    const updateRes = await doFetch(commitUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: fullDocName,
              fields: {
                ...input.staticFields,
                ...expiresField,
                count: { integerValue: String(nextCount) },
              },
            },
            updateTransforms: [
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
            currentDocument: { updateTime: existing.updateTime },
          },
        ],
      }),
    });

    if (updateRes.ok) {
      return { allowed: true, count: nextCount, source: 'firestore' };
    }

    if (updateRes.status === 400 || updateRes.status === 409) {
      continue;
    }

    const err = new Error(`Firestore counter update failed (${updateRes.status})`) as Error & {
      status?: number;
    };
    err.status = updateRes.status;
    throw err;
  }

  throw new Error('Firestore atomic counter exceeded max concurrency retries.');
}

export async function incrementFirestoreMonotonicCounter(
  input: AtomicCounterInput,
  cfg = FIRESTORE_REST_CONFIG
): Promise<AtomicCounterResult> {
  const doFetch = input.fetchFn ?? fetch;
  if (!cfg.projectId) {
    throw new Error('Missing Firebase project config.');
  }

  const candidates = await resolveOrderedTokenCandidates(doFetch, input.collection, input.idToken);
  if (candidates.length === 0) {
    throw new Error(
      input.collection === 'globalQuotas'
        ? 'Admin credentials required for globalQuotas.'
        : 'Missing Firebase auth token.'
    );
  }

  let lastError: Error | null = null;
  const isCustomFetch = doFetch !== fetch;

  for (const candidate of candidates) {
    try {
      const result = await runAtomicCounterWithToken(input, cfg, doFetch, candidate.token);
      recordFirestoreSuccessMode(input.collection, candidate.source);
      return result;
    } catch (err) {
      const status = (err as { status?: number })?.status;
      lastError = err instanceof Error ? err : new Error(String(err));
      if (candidate.source === 'adc' && (status === 401 || status === 403) && !isCustomFetch) {
        adcForbiddenUntilMs = Date.now() + 60_000;
      }
      if (status === 401 || status === 403) {
        continue;
      }
      throw lastError;
    }
  }

  throw lastError ?? new Error('Firestore counter update failed.');
}

export async function readFirestoreDocumentCount(
  params: {
    uid?: string;
    collection: 'quotas' | 'rateWindows' | 'globalQuotas';
    docId: string;
    idToken?: string;
    fetchFn?: typeof fetch;
  },
  cfg = FIRESTORE_REST_CONFIG
): Promise<number> {
  const doFetch = params.fetchFn ?? fetch;
  if (!cfg.projectId) return 0;

  const candidates = await resolveOrderedTokenCandidates(doFetch, params.collection, params.idToken);
  if (candidates.length === 0) return 0;

  const relPath =
    params.collection === 'globalQuotas'
      ? `globalQuotas/${params.docId}`
      : `users/${params.uid}/${params.collection}/${params.docId}`;
  const docUrl = `${buildFirestoreDocumentsBaseUrl(cfg)}/${relPath}`;

  let lastError: Error | null = null;
  const isCustomFetch = doFetch !== fetch;

  for (const candidate of candidates) {
    const res = await doFetch(docUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${candidate.token}` },
    });
    if (res.status === 404) {
      recordFirestoreSuccessMode(params.collection, candidate.source);
      return 0;
    }
    if (res.ok) {
      recordFirestoreSuccessMode(params.collection, candidate.source);
      const data = (await res.json()) as FirestoreDocumentResponse;
      return Number((data.fields?.count as { integerValue?: string } | undefined)?.integerValue ?? 0);
    }
    if (res.status === 401 || res.status === 403) {
      if (candidate.source === 'adc' && !isCustomFetch) {
        adcForbiddenUntilMs = Date.now() + 60_000;
      }
      lastError = new Error(`Firestore read failed (${res.status})`);
      continue;
    }
    throw new Error(`Firestore read failed (${res.status})`);
  }

  if (lastError) throw lastError;
  return 0;
}

export async function probeAdminFirestoreAccess(
  fetchFn: typeof fetch = fetch,
  cfg = FIRESTORE_REST_CONFIG
): Promise<{
  writable: boolean;
  source: AdminCredentialSource;
  httpStatus?: number;
  detail: string;
}> {
  if (!cfg.projectId) {
    return {
      writable: false,
      source: 'none',
      detail: 'Firebase project ID is missing.',
    };
  }

  const attempts: Array<{ source: 'adc' | 'service-account-json'; token: string | null }> = [
    { source: 'adc', token: await getAdcMetadataToken(fetchFn, { bypassCache: true }) },
    {
      source: 'service-account-json',
      token: await getServiceAccountJsonToken(
        fetchFn,
        'https://www.googleapis.com/auth/datastore',
        { bypassCache: true }
      ),
    },
  ];

  const baseUrl = buildFirestoreDocumentsBaseUrl(cfg);
  const fullDocName = `projects/${cfg.projectId}/databases/${cfg.databaseId}/documents/globalQuotas/_admin_launch_probe`;
  const commitUrl = `${baseUrl}:commit`;

  let lastStatus: number | undefined;
  let lastSource: AdminCredentialSource = 'none';

  for (const attempt of attempts) {
    if (!attempt.token) continue;
    lastSource = attempt.source;
    try {
      const nowIso = new Date().toISOString();
      const expIso = new Date(Date.now() + 5 * 60_000).toISOString();
      const writeRes = await fetchFn(commitUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${attempt.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: fullDocName,
                fields: {
                  probe: { booleanValue: true },
                  checkedAt: { timestampValue: nowIso },
                  expiresAt: { timestampValue: expIso },
                },
              },
            },
            {
              delete: fullDocName,
            },
          ],
        }),
      });

      lastStatus = writeRes.status;
      if (writeRes.ok) {
        return {
          writable: true,
          source: attempt.source,
          httpStatus: writeRes.status,
          detail:
            attempt.source === 'adc'
              ? 'Runtime ADC metadata credentials can write directly to Firestore.'
              : 'FIREBASE_SERVICE_ACCOUNT_JSON can write directly to Firestore.',
        };
      }
    } catch {
      lastStatus = undefined;
    }
  }

  return {
    writable: false,
    source: lastSource,
    httpStatus: lastStatus,
    detail:
      lastSource === 'none'
        ? 'Neither runtime metadata ADC nor FIREBASE_SERVICE_ACCOUNT_JSON is available.'
        : `Admin credential (${lastSource}) cannot write to Firestore (HTTP ${lastStatus ?? 'network error'}). Grant roles/datastore.user to enable server-only quota writes and persistent globalQuotas.`,
  };
}

export async function probeOwnerFirestoreRules(
  uid: string,
  idToken: string,
  fetchFn: typeof fetch = fetch,
  cfg = FIRESTORE_REST_CONFIG
): Promise<{ ok: boolean; httpStatus?: number; detail: string }> {
  if (!cfg.projectId || !uid || !idToken) {
    return { ok: false, detail: 'Missing project configuration or verified owner token.' };
  }

  const baseUrl = buildFirestoreDocumentsBaseUrl(cfg);
  const relPath = `users/${uid}/prompts/launch_readiness_probe`;
  const fullDocName = `projects/${cfg.projectId}/databases/${cfg.databaseId}/documents/${relPath}`;
  const docUrl = `${baseUrl}/${relPath}`;
  const commitUrl = `${baseUrl}:commit`;

  try {
    // 1. Create/Update probe prompt matching firestore.rules schema
    const writeRes = await fetchFn(commitUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: fullDocName,
              fields: {
                id: { stringValue: 'launch_readiness_probe' },
                ownerId: { stringValue: uid },
                title: { stringValue: 'Launch Readiness Probe' },
                category: { stringValue: 'Diagnostic' },
                body: { stringValue: 'Temporary verification probe created by /admin/launch.' },
              },
            },
            updateTransforms: [
              { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
        ],
      }),
    });

    if (!writeRes.ok) {
      return {
        ok: false,
        httpStatus: writeRes.status,
        detail: `Firestore rejected test document write (HTTP ${writeRes.status}). Check deployed firestore.rules and verified Google account status.`,
      };
    }

    // 2. Read back
    const getRes = await fetchFn(docUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    });

    // 3. Clean up regardless of read result
    await fetchFn(docUrl, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${idToken}` },
    }).catch(() => undefined);

    if (!getRes.ok) {
      return {
        ok: false,
        httpStatus: getRes.status,
        detail: `Firestore wrote the probe document but failed to read it back (HTTP ${getRes.status}).`,
      };
    }

    return {
      ok: true,
      httpStatus: 200,
      detail: 'Verified owner write, read, and delete succeeded against deployed Firestore rules.',
    };
  } catch (err) {
    return {
      ok: false,
      detail: `Unable to reach Firestore REST endpoint (${err instanceof Error ? err.message : 'network error'}).`,
    };
  }
}

export function identifyExpiredCounterDocNames(
  docs: Array<{
    name: string;
    fields?: {
      minute?: { integerValue?: string };
      dateKey?: { stringValue?: string };
      expiresAt?: { timestampValue?: string };
    };
  }>,
  kind: 'rateWindows' | 'quotas',
  nowMs = Date.now(),
  maxBatch = 10
): string[] {
  const expiredNames: string[] = [];
  const rateCutoffMinute = Math.floor((nowMs - RATE_WINDOW_TTL_MS) / 60_000);
  const quotaCutoffDateKey = new Date(nowMs - DAILY_QUOTA_TTL_MS).toISOString().slice(0, 10);

  for (const d of docs) {
    if (!d.name) continue;
    const expTs = d.fields?.expiresAt?.timestampValue;
    if (expTs && Date.parse(expTs) < nowMs) {
      expiredNames.push(d.name);
    } else if (kind === 'rateWindows') {
      const minuteVal = Number(d.fields?.minute?.integerValue);
      if (Number.isFinite(minuteVal) && minuteVal < rateCutoffMinute) {
        expiredNames.push(d.name);
      }
    } else if (kind === 'quotas') {
      const dateKey = d.fields?.dateKey?.stringValue;
      if (dateKey && dateKey < quotaCutoffDateKey) {
        expiredNames.push(d.name);
      }
    }

    if (expiredNames.length >= maxBatch) break;
  }

  return expiredNames;
}

/**
 * Deletes stale rateWindows (>10m) and quotas (>7d) for a user in small batches
 * directly during write requests (no background timers required for sleeping Cloud Run instances).
 */
export async function cleanupExpiredUserCounters(
  params: {
    uid: string;
    idToken?: string;
    nowMs?: number;
    bypassThrottle?: boolean;
    fetchFn?: typeof fetch;
  },
  cfg = FIRESTORE_REST_CONFIG
): Promise<{ deletedCount: number }> {
  const nowMs = params.nowMs ?? Date.now();
  if (!params.bypassThrottle) {
    const lastRun = cleanupLastRunByUser.get(params.uid) ?? 0;
    if (nowMs - lastRun < CLEANUP_THROTTLE_MS) {
      return { deletedCount: 0 };
    }
    cleanupLastRunByUser.set(params.uid, nowMs);
  }

  const doFetch = params.fetchFn ?? fetch;
  if (!cfg.projectId) return { deletedCount: 0 };

  const candidates = await resolveOrderedTokenCandidates(doFetch, 'quotas', params.idToken);
  if (candidates.length === 0) return { deletedCount: 0 };

  const baseUrl = buildFirestoreDocumentsBaseUrl(cfg);

  for (const candidate of candidates) {
    const deletes: Array<{ delete: string }> = [];
    let permissionRejected = false;

    for (const kind of ['rateWindows', 'quotas'] as const) {
      try {
        const listRes = await doFetch(`${baseUrl}/users/${params.uid}/${kind}?pageSize=25`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${candidate.token}` },
        });
        if (listRes.status === 401 || listRes.status === 403) {
          permissionRejected = true;
          break;
        }
        if (!listRes.ok) continue;
        const body = (await listRes.json()) as {
          documents?: Array<{
            name: string;
            fields?: {
              minute?: { integerValue?: string };
              dateKey?: { stringValue?: string };
              expiresAt?: { timestampValue?: string };
            };
          }>;
        };
        const staleNames = identifyExpiredCounterDocNames(body.documents ?? [], kind, nowMs, 10);
        for (const name of staleNames) {
          deletes.push({ delete: name });
        }
      } catch {
        // Non-critical cleanup failure should never break AI requests
      }
    }

    if (permissionRejected) continue;
    if (deletes.length === 0) return { deletedCount: 0 };

    try {
      const commitRes = await doFetch(`${baseUrl}:commit`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${candidate.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ writes: deletes.slice(0, 15) }),
      });
      if (commitRes.status === 401 || commitRes.status === 403) {
        continue;
      }
      return { deletedCount: commitRes.ok ? Math.min(deletes.length, 15) : 0 };
    } catch {
      return { deletedCount: 0 };
    }
  }

  return { deletedCount: 0 };
}
