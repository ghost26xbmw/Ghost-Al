const GUEST_MODE_KEY = 'ghost_guest_mode_enabled';
const GUEST_TOKEN_KEY = 'ghost_guest_session_token';
const GUEST_EXPIRES_KEY = 'ghost_guest_session_expires_at';

let memoryGuestToken: string | null = null;
let memoryGuestExpiresAtMs = 0;

export const GUEST_MODE_EVENT = 'ghost-guest-mode-changed';

function notifyGuestModeChanged(active: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent<boolean>(GUEST_MODE_EVENT, { detail: active }));
  } catch {
    // Ignore CustomEvent issues
  }
}

export function isGuestModeActive(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(GUEST_MODE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function enableGuestMode(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(GUEST_MODE_KEY, 'true');
  } catch {
    // Ignore storage restriction
  }
  notifyGuestModeChanged(true);
}

export function clearGuestSession(): void {
  memoryGuestToken = null;
  memoryGuestExpiresAtMs = 0;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(GUEST_MODE_KEY);
    window.sessionStorage.removeItem(GUEST_TOKEN_KEY);
    window.sessionStorage.removeItem(GUEST_EXPIRES_KEY);
  } catch {
    // Ignore storage restriction
  }
  notifyGuestModeChanged(false);
}

function readCachedToken(): string | null {
  const now = Date.now();
  if (memoryGuestToken && memoryGuestExpiresAtMs > now + 60_000) {
    return memoryGuestToken;
  }
  if (typeof window === 'undefined') return null;
  try {
    const token = window.sessionStorage.getItem(GUEST_TOKEN_KEY);
    const expStr = window.sessionStorage.getItem(GUEST_EXPIRES_KEY);
    const expMs = expStr ? Number(expStr) : 0;
    if (token && Number.isFinite(expMs) && expMs > now + 60_000) {
      memoryGuestToken = token;
      memoryGuestExpiresAtMs = expMs;
      return token;
    }
  } catch {
    // Ignore storage restriction
  }
  return null;
}

function saveCachedToken(token: string, expiresAtIso: string): void {
  const expMs = Date.parse(expiresAtIso) || Date.now() + 11 * 60 * 60_000;
  memoryGuestToken = token;
  memoryGuestExpiresAtMs = expMs;
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(GUEST_TOKEN_KEY, token);
    window.sessionStorage.setItem(GUEST_EXPIRES_KEY, String(expMs));
  } catch {
    // Ignore storage restriction
  }
}

export async function forceRefreshGuestToken(): Promise<string> {
  const res = await fetch('/api/auth/guest', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
  });
  const data = (await res.json().catch(() => ({}))) as {
    token?: string;
    expiresAtIso?: string;
    error?: string;
  };
  if (!res.ok || !data.token) {
    throw new Error(data.error || 'Unable to start Guest Mode right now.');
  }
  saveCachedToken(data.token, data.expiresAtIso || '');
  enableGuestMode();
  return data.token;
}

export async function getOrCreateGuestToken(autoEnable = false): Promise<string | null> {
  if (!isGuestModeActive()) {
    if (!autoEnable) return null;
    enableGuestMode();
  }
  const cached = readCachedToken();
  if (cached) return cached;
  return forceRefreshGuestToken();
}
