import type { NextFunction, Request, Response } from 'express';
import {
  cleanupExpiredUserCounters,
  incrementFirestoreMonotonicCounter,
  RATE_WINDOW_TTL_MS,
  recordMemoryFallbackMode,
} from './firestoreStore.ts';

const WINDOW_MS = 60_000;

function readPositiveInt(val: string | undefined, fallback: number): number {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function getIpRateLimitPerMin(): number {
  return readPositiveInt(process.env.RATE_LIMIT_IP_PER_MIN, 30);
}

export function getUserRateLimitPerMin(): number {
  return readPositiveInt(process.env.RATE_LIMIT_USER_PER_MIN, 12);
}

export function getGuestRateLimitPerMin(): number {
  return Math.min(readPositiveInt(process.env.RATE_LIMIT_GUEST_PER_MIN, 8), getUserRateLimitPerMin());
}

interface RateEntry {
  timestamps: number[];
}

const memoryRateStore = new Map<string, RateEntry>();

export function getClientIp(req: Request): string {
  const forwarded = req.header('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || req.ip || 'local';
}

function recordAndCheckMemoryKey(
  key: string,
  maxLimit: number,
  now: number
): { allowed: boolean; remaining: number } {
  const entry = memoryRateStore.get(key) ?? { timestamps: [] };
  entry.timestamps = entry.timestamps.filter((t) => now - t < WINDOW_MS);

  if (entry.timestamps.length >= maxLimit) {
    memoryRateStore.set(key, entry);
    return { allowed: false, remaining: 0 };
  }

  entry.timestamps.push(now);
  memoryRateStore.set(key, entry);

  if (memoryRateStore.size > 3000) {
    for (const [k, v] of memoryRateStore.entries()) {
      if (v.timestamps.length === 0 || now - v.timestamps[v.timestamps.length - 1] > WINDOW_MS) {
        memoryRateStore.delete(k);
      }
    }
  }

  return { allowed: true, remaining: Math.max(0, maxLimit - entry.timestamps.length) };
}

export async function checkUserAndIpRateLimit(params: {
  uid?: string;
  idToken?: string;
  ip: string;
  nowMs?: number;
  isGuest?: boolean;
}): Promise<{ allowed: boolean; remaining: number; limit: number; reason?: string; storeBackend: 'firestore' | 'memory-fallback' }> {
  const now = params.nowMs ?? Date.now();
  const ipLimit = getIpRateLimitPerMin();
  const userLimit = params.isGuest ? getGuestRateLimitPerMin() : getUserRateLimitPerMin();

  const ipCheck = recordAndCheckMemoryKey(`ip:${params.ip}`, ipLimit, now);
  if (!ipCheck.allowed) {
    return {
      allowed: false,
      remaining: 0,
      limit: ipLimit,
      reason: 'Too many requests from this network. Please wait a minute and retry.',
      storeBackend: 'memory-fallback',
    };
  }

  if (params.uid) {
    const epochMinute = Math.floor(now / WINDOW_MS);
    const expiresAtIso = new Date(now + RATE_WINDOW_TTL_MS).toISOString();
    try {
      const fsCheck = await incrementFirestoreMonotonicCounter({
        uid: params.uid,
        collection: 'rateWindows',
        docId: `min_${epochMinute}`,
        limit: userLimit,
        idToken: params.idToken,
        expiresAtIso,
        staticFields: {
          ownerId: { stringValue: params.uid },
          minute: { integerValue: String(epochMinute) },
        },
      });
      void cleanupExpiredUserCounters({ uid: params.uid, idToken: params.idToken, nowMs: now });
      if (!fsCheck.allowed) {
        return {
          allowed: false,
          remaining: 0,
          limit: userLimit,
          reason: 'Rate limit exceeded for your account. Please wait a minute before sending another request.',
          storeBackend: 'firestore',
        };
      }
      return {
        allowed: true,
        remaining: Math.max(0, userLimit - fsCheck.count),
        limit: userLimit,
        storeBackend: 'firestore',
      };
    } catch {
      recordMemoryFallbackMode('rateWindows');
      // Fall back to in-memory per-UID sliding window if Firestore is temporarily unreachable
    }
  }

  if (params.uid) {
    recordMemoryFallbackMode('rateWindows');
    const userCheck = recordAndCheckMemoryKey(`uid:${params.uid}`, userLimit, now);
    if (!userCheck.allowed) {
      return {
        allowed: false,
        remaining: 0,
        limit: userLimit,
        reason: 'Rate limit exceeded for your account. Please wait a minute before sending another request.',
        storeBackend: 'memory-fallback',
      };
    }
    return {
      allowed: true,
      remaining: userCheck.remaining,
      limit: userLimit,
      storeBackend: 'memory-fallback',
    };
  }

  return {
    allowed: true,
    remaining: ipCheck.remaining,
    limit: ipLimit,
    storeBackend: 'memory-fallback',
  };
}

export async function rateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
  const result = await checkUserAndIpRateLimit({
    uid: req.ghostUser?.uid,
    idToken: req.rawFirebaseToken,
    ip: getClientIp(req),
    isGuest: Boolean(req.ghostUser?.isGuest),
  });

  res.setHeader('X-RateLimit-Limit', String(result.limit));
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));
  res.setHeader('X-RateLimit-Store', result.storeBackend);

  if (!result.allowed) {
    res.status(429).json({
      error: result.reason || 'Too many requests. Please wait a minute and retry.',
    });
    return;
  }

  next();
}

const STRICT_HOSTNAME_WITH_PORT_RE = /^[a-zA-Z0-9.-]+(?::[0-9]{1,5})?$/;
const STRICT_DNS_LABEL_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;

export function isValidHostnameWithOptionalPort(candidate: string): boolean {
  if (!candidate || typeof candidate !== 'string') return false;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length > 259) return false;
  if (!STRICT_HOSTNAME_WITH_PORT_RE.test(trimmed)) return false;

  const colonIdx = trimmed.indexOf(':');
  let hostname = trimmed;
  if (colonIdx !== -1) {
    // Reject multiple colons
    if (trimmed.indexOf(':', colonIdx + 1) !== -1) return false;
    const portStr = trimmed.slice(colonIdx + 1);
    if (!/^[1-9][0-9]{0,4}$/.test(portStr)) return false;
    const portNum = Number(portStr);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return false;
    hostname = trimmed.slice(0, colonIdx);
  }

  if (!hostname || hostname.length > 253) return false;
  if (hostname.startsWith('.') || hostname.endsWith('.') || hostname.includes('..')) {
    return false;
  }

  const labels = hostname.split('.');
  return labels.every((label) => STRICT_DNS_LABEL_RE.test(label));
}

export function extractValidHostCandidate(
  rawHost: string | undefined | Array<string | undefined>
): string | null {
  const list = Array.isArray(rawHost) ? rawHost : [rawHost];
  for (const item of list) {
    if (!item || typeof item !== 'string') continue;
    const first = item.split(',')[0]?.trim() ?? '';
    if (!first) continue;
    if (isValidHostnameWithOptionalPort(first)) {
      return first.toLowerCase();
    }
  }
  return null;
}

export function extractAppUrlHost(appUrl = process.env.APP_URL): string | null {
  if (!appUrl) return null;
  const cleanedEnv = appUrl.trim().replace(/^["']+|["']+$/g, '').trim();
  if (!cleanedEnv || cleanedEnv === 'MY_APP_URL') return null;
  for (const entry of cleanedEnv.split(',')) {
    const trimmed = entry.trim().replace(/^["']+|["']+$/g, '').trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
      const host = parsed.host.toLowerCase();
      if (isValidHostnameWithOptionalPort(host)) {
        return host;
      }
    } catch {
      // Ignore malformed APP_URL
    }
  }
  return null;
}

export function resolveSafeRequestHost(
  requestHost: string | Array<string | undefined>,
  appUrl = process.env.APP_URL
): string | null {
  const headerHost = extractValidHostCandidate(requestHost);
  if (headerHost) {
    return headerHost;
  }
  return extractAppUrlHost(appUrl);
}

export function isLocalhostHost(host: string): boolean {
  const valid = extractValidHostCandidate(host);
  if (!valid) return false;
  const hostnameOnly = valid.split(':')[0]?.toLowerCase() ?? '';
  return hostnameOnly === 'localhost' || hostnameOnly === '127.0.0.1' || hostnameOnly === '0.0.0.0';
}

export function httpsRedirectMiddleware(_req: Request, _res: Response, next: NextFunction) {
  // Cloud Run / AI Studio reverse proxies terminate TLS at the edge and may forward
  // internal hops with X-Forwarded-Proto: http. Redirecting 301 back to https://<host>
  // causes ERR_TOO_MANY_REDIRECTS; rely on edge HTTPS + HSTS instead.
  next();
}

function normalizeValidHostList(
  requestHost: string | Array<string | undefined>
): string[] {
  const rawList = Array.isArray(requestHost) ? requestHost : [requestHost];
  const hosts: string[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'string') continue;
    const first = item.split(',')[0]?.trim();
    if (!first || !isValidHostnameWithOptionalPort(first)) continue;
    const normalized = first.toLowerCase().replace(/:(80|443)$/, '');
    if (normalized) hosts.push(normalized);
  }
  return Array.from(new Set(hosts));
}

export function isAllowedOrigin(
  origin: string,
  requestHost: string | Array<string | undefined>
): boolean {
  if (!origin) return true; // Same-origin non-CORS or server-to-server requests omit Origin
  try {
    const parsedOrigin = new URL(origin);
    const originHost = parsedOrigin.host.toLowerCase();
    if (!isValidHostnameWithOptionalPort(originHost)) {
      return false;
    }

    const candidates = normalizeValidHostList(requestHost);
    if (candidates.some((h) => h === originHost)) {
      return true;
    }

    const rawAppUrl = process.env.APP_URL;
    const cleanedAppUrl = rawAppUrl ? rawAppUrl.trim().replace(/^["']+|["']+$/g, '').trim() : '';
    if (cleanedAppUrl && cleanedAppUrl !== 'MY_APP_URL') {
      for (const entry of cleanedAppUrl.split(',')) {
        const trimmed = entry.trim().replace(/^["']+|["']+$/g, '').trim();
        if (!trimmed) continue;
        try {
          const parsedAppUrl = new URL(trimmed);
          if (
            (parsedAppUrl.protocol === 'https:' || parsedAppUrl.protocol === 'http:') &&
            isValidHostnameWithOptionalPort(parsedAppUrl.host) &&
            parsedOrigin.origin.toLowerCase() === parsedAppUrl.origin.toLowerCase()
          ) {
            return true;
          }
        } catch {
          // Ignore invalid APP_URL entry
        }
      }
    }

    if (
      isLocalhostHost(parsedOrigin.host) &&
      candidates.some((h) => isLocalhostHost(h))
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function corsSameOriginMiddleware(req: Request, res: Response, next: NextFunction) {
  const origin = req.header('origin') || '';
  const hosts = [req.header('x-forwarded-host'), req.header('host')];

  if (origin) {
    if (!isAllowedOrigin(origin, hosts)) {
      res.status(403).json({ error: 'Cross-origin requests are not permitted.' });
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  next();
}

export function sanitizeHostHeader(host: string): string {
  return extractValidHostCandidate(host) ?? '';
}

export function buildCspDirectives(
  requestHost: string | Array<string | undefined>,
  fallbackAppUrl = process.env.APP_URL
): string {
  const safeHost = resolveSafeRequestHost(requestHost, fallbackAppUrl);
  const wsSources: string[] = [];

  if (safeHost) {
    if (isLocalhostHost(safeHost)) {
      wsSources.push(`ws://${safeHost}`, `wss://${safeHost}`, 'ws://localhost', 'wss://localhost');
      if (!safeHost.startsWith('localhost:')) {
        wsSources.push('ws://localhost:3000', 'wss://localhost:3000');
      }
      if (process.env.NODE_ENV !== 'production') {
        wsSources.push('ws://localhost:24678');
      }
    } else {
      wsSources.push(`wss://${safeHost}`);
    }
  }

  const uniqueWsPart = wsSources.length > 0 ? ` ${Array.from(new Set(wsSources)).join(' ')}` : '';

  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://apis.google.com https://accounts.google.com https://www.gstatic.com https://maps.googleapis.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://maps.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https://lh3.googleusercontent.com https://*.googleusercontent.com https://maps.gstatic.com https://maps.googleapis.com https://*.ggpht.com",
    `connect-src 'self'${uniqueWsPart} https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com https://people.googleapis.com https://www.googleapis.com https://apis.google.com https://accounts.google.com https://www.gstatic.com https://*.firebaseapp.com https://maps.googleapis.com https://places.googleapis.com https://routes.googleapis.com`,
    "frame-src 'self' https://accounts.google.com https://apis.google.com https://*.firebaseapp.com",
    "media-src 'self' blob: data: https://*.googleapis.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self' https://ai.studio https://*.ai.studio https://aistudio.google.com https://*.aistudio.google.com https://*.google.com https://*.googleusercontent.com",
  ].join('; ');
}

export const CSP_DIRECTIVES = buildCspDirectives('localhost:3000');

export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction) {
  const cspDirectives = buildCspDirectives([
    req.header('x-forwarded-host'),
    req.header('host'),
  ]);
  res.setHeader('Content-Security-Policy', cspDirectives);
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Permissions-Policy',
    'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=()'
  );

  const forwardedProtoRaw = req.header('x-forwarded-proto') || '';
  const outermostProto = forwardedProtoRaw.split(',')[0]?.trim().toLowerCase();
  const forwardedHeader = req.header('forwarded') || '';
  const isHttps =
    req.secure ||
    outermostProto === 'https' ||
    /proto=https/i.test(forwardedHeader);
  if (isHttps || process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }
  next();
}

export function sanitizeServerText(text: unknown, maxLen = 32000): string {
  if (typeof text !== 'string') return '';
  return text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').slice(0, maxLen);
}

// Lightweight TTL cache for idempotent prompt-enhancement / SEO queries
interface CacheRecord<T> {
  value: T;
  expiresAt: number;
}

const responseCache = new Map<string, CacheRecord<unknown>>();

export function getCachedValue<T>(key: string): T | null {
  const hit = responseCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return hit.value as T;
}

export function setCachedValue<T>(key: string, value: T, ttlMs = 120_000): void {
  if (responseCache.size >= 80) {
    const firstKey = responseCache.keys().next().value;
    if (firstKey) responseCache.delete(firstKey);
  }
  responseCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

const ANDROID_PACKAGE_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const SHA256_FINGERPRINT_RE = /^(?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}$/;

export interface AndroidAssetLinkEntry {
  relation: string[];
  target: {
    namespace: 'android_app';
    package_name: string;
    sha256_cert_fingerprints: string[];
  };
}

export function buildAndroidAssetLinksPayload(
  rawPackageName = process.env.ANDROID_PACKAGE_NAME,
  rawFingerprints = process.env.ANDROID_SHA256_FINGERPRINTS
): AndroidAssetLinkEntry[] {
  const pkgCandidate = (rawPackageName || 'com.ghostai.assistant').trim();
  const packageName = ANDROID_PACKAGE_NAME_RE.test(pkgCandidate)
    ? pkgCandidate
    : 'com.ghostai.assistant';

  const fingerprints = (rawFingerprints || '')
    .split(',')
    .map((fp) => fp.trim().toUpperCase())
    .filter((fp) => SHA256_FINGERPRINT_RE.test(fp));

  if (fingerprints.length === 0) {
    return [];
  }

  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: packageName,
        sha256_cert_fingerprints: Array.from(new Set(fingerprints)),
      },
    },
  ];
}

