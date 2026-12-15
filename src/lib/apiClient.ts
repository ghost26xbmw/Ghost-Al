import { getFirebaseIdToken } from './firebase';
import {
  forceRefreshGuestToken,
  getOrCreateGuestToken,
} from './guestSession';

export class AuthRequiredError extends Error {
  constructor(message = 'Start Guest Mode or sign in with Google to use @GHOST AI.') {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

async function performAuthorizedRequest(
  input: RequestInfo | URL,
  init: RequestInit,
  token: string
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);

  try {
    return await fetch(input, {
      credentials: 'same-origin',
      ...init,
      headers,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw err;
    }
    throw new Error(
      'Unable to reach the @GHOST AI server (network or proxy connection interrupted). Reload the page and check your connection.'
    );
  }
}

export async function authorizedFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const requiresGoogleOnly = urlStr.includes('/api/admin/') || urlStr.includes('/api/studio/video');

  const firebaseToken = await getFirebaseIdToken();
  const usingGuest = !firebaseToken && !requiresGoogleOnly;
  let token: string | null = firebaseToken;
  if (!token && usingGuest) {
    try {
      token = await getOrCreateGuestToken(true);
    } catch {
      token = null;
    }
  }

  if (!token) {
    throw new AuthRequiredError(
      requiresGoogleOnly
        ? 'Sign in with Google to access this feature.'
        : 'Continue as Guest or sign in with Google before sending AI requests.'
    );
  }

  let response = await performAuthorizedRequest(input, init, token);

  if (response.status === 401 && usingGuest) {
    try {
      const refreshedGuestToken = await forceRefreshGuestToken();
      response = await performAuthorizedRequest(input, init, refreshedGuestToken);
    } catch {
      throw new AuthRequiredError('Guest session expired. Please retry or sign in with Google.');
    }
  }

  if (response.status === 401) {
    throw new AuthRequiredError('Please continue as Guest or sign in with Google to continue.');
  }

  return response;
}
