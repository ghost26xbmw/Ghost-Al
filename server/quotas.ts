import {
  cleanupExpiredUserCounters,
  DAILY_QUOTA_TTL_MS,
  incrementFirestoreMonotonicCounter,
  readFirestoreDocumentCount,
  recordMemoryFallbackMode,
} from './firestoreStore.ts';

export type QuotaBucket = 'chat' | 'image' | 'video' | 'voice' | 'code' | 'creator';

export interface QuotaCheckResult {
  allowed: boolean;
  remaining: number;
  limit: number;
  resetAtIso: string;
  storeBackend: 'firestore' | 'memory-fallback';
}

export const GLOBAL_CAPACITY_MESSAGE =
  '@GHOST AI is temporarily at capacity for today. Please try again tomorrow.';

export const PUBLIC_LAUNCH_QUOTA_DEFAULTS: Record<QuotaBucket, number> = {
  chat: 50,
  image: 10,
  video: 5,
  voice: 10,
  code: 25,
  creator: 20,
};

export const GUEST_LAUNCH_QUOTA_DEFAULTS: Record<QuotaBucket, number> = {
  chat: 15,
  image: 3,
  video: 0,
  voice: 3,
  code: 5,
  creator: 5,
};

export const PUBLIC_LAUNCH_GLOBAL_CAP_DEFAULTS: Record<QuotaBucket, number> = {
  chat: 1000,
  image: 150,
  video: 40,
  voice: 150,
  code: 400,
  creator: 300,
};

function readPositiveInt(val: string | undefined, fallback: number): number {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function readNonNegativeInt(val: string | undefined, fallback: number): number {
  if (val === undefined || val.trim() === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

export function isVideoStudioEnabled(): boolean {
  return process.env.DISABLE_VIDEO_STUDIO === 'false';
}

export function isVideoStudioDisabled(): boolean {
  return !isVideoStudioEnabled();
}

export function getDailyQuotaLimit(bucket: QuotaBucket): number {
  switch (bucket) {
    case 'image':
      return readPositiveInt(process.env.DAILY_IMAGE_QUOTA, PUBLIC_LAUNCH_QUOTA_DEFAULTS.image);
    case 'video':
      return readPositiveInt(process.env.DAILY_VIDEO_QUOTA, PUBLIC_LAUNCH_QUOTA_DEFAULTS.video);
    case 'voice':
      return readPositiveInt(process.env.DAILY_VOICE_QUOTA, PUBLIC_LAUNCH_QUOTA_DEFAULTS.voice);
    case 'code':
      return readPositiveInt(process.env.DAILY_CODE_QUOTA, PUBLIC_LAUNCH_QUOTA_DEFAULTS.code);
    case 'creator':
      return readPositiveInt(process.env.DAILY_CREATOR_QUOTA, PUBLIC_LAUNCH_QUOTA_DEFAULTS.creator);
    case 'chat':
    default:
      return readPositiveInt(process.env.DAILY_CHAT_QUOTA, PUBLIC_LAUNCH_QUOTA_DEFAULTS.chat);
  }
}

export function getDailyQuotaLimitForUser(bucket: QuotaBucket, isGuest = false): number {
  const standardLimit = getDailyQuotaLimit(bucket);
  if (!isGuest) return standardLimit;
  if (bucket === 'video') return 0;

  let guestLimit: number;
  switch (bucket) {
    case 'image':
      guestLimit = readNonNegativeInt(
        process.env.GUEST_DAILY_IMAGE_QUOTA,
        GUEST_LAUNCH_QUOTA_DEFAULTS.image
      );
      break;
    case 'voice':
      guestLimit = readNonNegativeInt(
        process.env.GUEST_DAILY_VOICE_QUOTA,
        GUEST_LAUNCH_QUOTA_DEFAULTS.voice
      );
      break;
    case 'code':
      guestLimit = readNonNegativeInt(
        process.env.GUEST_DAILY_CODE_QUOTA,
        GUEST_LAUNCH_QUOTA_DEFAULTS.code
      );
      break;
    case 'creator':
      guestLimit = readNonNegativeInt(
        process.env.GUEST_DAILY_CREATOR_QUOTA,
        GUEST_LAUNCH_QUOTA_DEFAULTS.creator
      );
      break;
    case 'chat':
    default:
      guestLimit = readNonNegativeInt(
        process.env.GUEST_DAILY_CHAT_QUOTA,
        GUEST_LAUNCH_QUOTA_DEFAULTS.chat
      );
      break;
  }
  return Math.min(guestLimit, standardLimit);
}

export function getGlobalDailyCap(bucket: QuotaBucket): number {
  switch (bucket) {
    case 'image':
      return readNonNegativeInt(
        process.env.GLOBAL_DAILY_IMAGE_CAP,
        PUBLIC_LAUNCH_GLOBAL_CAP_DEFAULTS.image
      );
    case 'video':
      return readNonNegativeInt(
        process.env.GLOBAL_DAILY_VIDEO_CAP,
        PUBLIC_LAUNCH_GLOBAL_CAP_DEFAULTS.video
      );
    case 'voice':
      return readNonNegativeInt(
        process.env.GLOBAL_DAILY_VOICE_CAP,
        PUBLIC_LAUNCH_GLOBAL_CAP_DEFAULTS.voice
      );
    case 'code':
      return readNonNegativeInt(
        process.env.GLOBAL_DAILY_CODE_CAP,
        PUBLIC_LAUNCH_GLOBAL_CAP_DEFAULTS.code
      );
    case 'creator':
      return readNonNegativeInt(
        process.env.GLOBAL_DAILY_CREATOR_CAP,
        PUBLIC_LAUNCH_GLOBAL_CAP_DEFAULTS.creator
      );
    case 'chat':
    default:
      return readNonNegativeInt(
        process.env.GLOBAL_DAILY_CHAT_CAP,
        PUBLIC_LAUNCH_GLOBAL_CAP_DEFAULTS.chat
      );
  }
}

export function getKillSwitchReason(bucket?: QuotaBucket): string | null {
  if (process.env.GHOST_KILL_SWITCH === 'true') {
    return 'AI features are temporarily paused by the administrator.';
  }
  if (bucket === 'image' && process.env.DISABLE_IMAGE_STUDIO === 'true') {
    return 'Image Studio is temporarily disabled by the administrator.';
  }
  if (bucket === 'video' && isVideoStudioDisabled()) {
    return 'Video Studio is coming soon and is currently disabled.';
  }
  if (bucket === 'voice' && process.env.DISABLE_VOICE_MODE === 'true') {
    return 'Voice Mode is temporarily disabled by the administrator.';
  }
  return null;
}

export function getUtcDateKey(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function getNextUtcMidnightIso(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
  return new Date(next).toISOString();
}

export class DailyQuotaManager {
  private store = new Map<string, { dateKey: string; count: number }>();

  checkAndConsume(
    uid: string,
    bucket: QuotaBucket,
    nowMs = Date.now(),
    isGuest = false
  ): QuotaCheckResult {
    const limit = getDailyQuotaLimitForUser(bucket, isGuest);
    const dateKey = getUtcDateKey(nowMs);
    const key = `${uid}:${bucket}`;
    const existing = this.store.get(key);
    const currentCount = existing && existing.dateKey === dateKey ? existing.count : 0;

    if (limit <= 0 || currentCount >= limit) {
      return {
        allowed: false,
        remaining: 0,
        limit,
        resetAtIso: getNextUtcMidnightIso(nowMs),
        storeBackend: 'memory-fallback',
      };
    }

    const nextCount = currentCount + 1;
    this.store.set(key, { dateKey, count: nextCount });

    if (this.store.size > 5000) {
      for (const [k, v] of this.store.entries()) {
        if (v.dateKey !== dateKey) {
          this.store.delete(k);
        }
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, limit - nextCount),
      limit,
      resetAtIso: getNextUtcMidnightIso(nowMs),
      storeBackend: 'memory-fallback',
    };
  }

  getSummary(
    uid: string,
    nowMs = Date.now(),
    isGuest = false
  ): Record<QuotaBucket, { used: number; limit: number; remaining: number }> {
    const dateKey = getUtcDateKey(nowMs);
    const buckets: QuotaBucket[] = ['chat', 'image', 'video', 'voice', 'code', 'creator'];
    const summary = {} as Record<QuotaBucket, { used: number; limit: number; remaining: number }>;

    for (const b of buckets) {
      const limit = getDailyQuotaLimitForUser(b, isGuest);
      const entry = this.store.get(`${uid}:${b}`);
      const used = entry && entry.dateKey === dateKey ? entry.count : 0;
      summary[b] = {
        used,
        limit,
        remaining: Math.max(0, limit - used),
      };
    }
    return summary;
  }
}

export class GlobalQuotaManager {
  private store = new Map<string, { dateKey: string; count: number }>();

  checkAndConsume(bucket: QuotaBucket, nowMs = Date.now()): QuotaCheckResult {
    const limit = getGlobalDailyCap(bucket);
    const dateKey = getUtcDateKey(nowMs);
    const existing = this.store.get(bucket);
    const currentCount = existing && existing.dateKey === dateKey ? existing.count : 0;

    if (limit <= 0 || currentCount >= limit) {
      return {
        allowed: false,
        remaining: 0,
        limit,
        resetAtIso: getNextUtcMidnightIso(nowMs),
        storeBackend: 'memory-fallback',
      };
    }

    const nextCount = currentCount + 1;
    this.store.set(bucket, { dateKey, count: nextCount });
    return {
      allowed: true,
      remaining: Math.max(0, limit - nextCount),
      limit,
      resetAtIso: getNextUtcMidnightIso(nowMs),
      storeBackend: 'memory-fallback',
    };
  }
}

export const dailyQuotaManager = new DailyQuotaManager();
export const globalQuotaManager = new GlobalQuotaManager();

export async function checkAndConsumeGlobalCap(
  bucket: QuotaBucket,
  nowMs = Date.now()
): Promise<QuotaCheckResult> {
  const limit = getGlobalDailyCap(bucket);
  const dateKey = getUtcDateKey(nowMs);
  const docId = `${dateKey}_${bucket}`;
  const expiresAtIso = new Date(nowMs + DAILY_QUOTA_TTL_MS).toISOString();

  if (limit <= 0) {
    return {
      allowed: false,
      remaining: 0,
      limit: 0,
      resetAtIso: getNextUtcMidnightIso(nowMs),
      storeBackend: 'memory-fallback',
    };
  }

  try {
    const res = await incrementFirestoreMonotonicCounter({
      collection: 'globalQuotas',
      docId,
      limit,
      expiresAtIso,
      staticFields: {
        dateKey: { stringValue: dateKey },
        bucket: { stringValue: bucket },
      },
    });
    return {
      allowed: res.allowed,
      remaining: Math.max(0, limit - res.count),
      limit,
      resetAtIso: getNextUtcMidnightIso(nowMs),
      storeBackend: 'firestore',
    };
  } catch {
    recordMemoryFallbackMode('globalQuotas');
    return globalQuotaManager.checkAndConsume(bucket, nowMs);
  }
}

export async function checkAndConsumeQuota(
  uid: string,
  bucket: QuotaBucket,
  idToken?: string,
  nowMs = Date.now(),
  isGuest = false
): Promise<QuotaCheckResult> {
  const limit = getDailyQuotaLimitForUser(bucket, isGuest);
  const dateKey = getUtcDateKey(nowMs);
  const docId = `${dateKey}_${bucket}`;
  const expiresAtIso = new Date(nowMs + DAILY_QUOTA_TTL_MS).toISOString();

  if (limit <= 0) {
    return {
      allowed: false,
      remaining: 0,
      limit: 0,
      resetAtIso: getNextUtcMidnightIso(nowMs),
      storeBackend: 'memory-fallback',
    };
  }

  try {
    const res = await incrementFirestoreMonotonicCounter({
      uid,
      collection: 'quotas',
      docId,
      limit,
      idToken,
      expiresAtIso,
      staticFields: {
        ownerId: { stringValue: uid },
        dateKey: { stringValue: dateKey },
        bucket: { stringValue: bucket },
      },
    });
    void cleanupExpiredUserCounters({ uid, idToken, nowMs });
    return {
      allowed: res.allowed,
      remaining: Math.max(0, limit - res.count),
      limit,
      resetAtIso: getNextUtcMidnightIso(nowMs),
      storeBackend: 'firestore',
    };
  } catch {
    recordMemoryFallbackMode('quotas');
  }

  return dailyQuotaManager.checkAndConsume(uid, bucket, nowMs, isGuest);
}

export async function getQuotaSummary(
  uid: string,
  idToken?: string,
  nowMs = Date.now(),
  isGuest = false
): Promise<{
  storeBackend: 'firestore' | 'memory-fallback';
  quotas: Record<QuotaBucket, { used: number; limit: number; remaining: number }>;
}> {
  const dateKey = getUtcDateKey(nowMs);
  const buckets: QuotaBucket[] = ['chat', 'image', 'video', 'voice', 'code', 'creator'];

  try {
    const counts = await Promise.all(
      buckets.map((b) =>
        readFirestoreDocumentCount({
          uid,
          collection: 'quotas',
          docId: `${dateKey}_${b}`,
          idToken,
        })
      )
    );
    const quotas = {} as Record<QuotaBucket, { used: number; limit: number; remaining: number }>;
    buckets.forEach((b, idx) => {
      const limit = getDailyQuotaLimitForUser(b, isGuest);
      const used = counts[idx];
      quotas[b] = {
        used,
        limit,
        remaining: Math.max(0, limit - used),
      };
    });
    return { storeBackend: 'firestore', quotas };
  } catch {
    // Fall back to local memory summary if Firestore is unreachable
  }

  return {
    storeBackend: 'memory-fallback',
    quotas: dailyQuotaManager.getSummary(uid, nowMs, isGuest),
  };
}
